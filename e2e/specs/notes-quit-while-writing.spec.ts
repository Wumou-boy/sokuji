import type { Page } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { baseStorage, mainAction, newUserData, type Sokuji } from '../support/app';
import { readHistory, readNotes } from '../support/history';
import { notesAnswer } from '../support/openai';
import { meeting, seedHistory } from '../support/seed';
import { expect, test } from '../support/test';

/** When the record started: a record nobody renamed is named by it, in the History list and in the question. */
const STARTED = new Date(Date.now() - 3_600_000).setSeconds(0, 0);

/** A saved three-minute meeting eligible for notes. */
function withARecord() {
  const userData = newUserData();
  seedHistory(userData, [{ id: 'e2e-0002-bbbb', startedAt: STARTED, durationMs: 180_000, sentences: meeting(18) }]);
  return userData;
}

// Desktop notes travel through the main process. A loopback server exercises that transport and lets the test
// release the model's answer only after the user chooses what should happen to the app.
async function localNotes(fail = false) {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests++;
    await gate;
    if (fail) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Test model refused the request' } }));
      return;
    }
    const answer = notesAnswer({ path: '/chat/completions', body });
    if ('answer' in answer && !res.destroyed) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer.answer) }, finish_reason: 'stop' }] }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP port');
  const storage = baseStorage('fake');
  const lineup = JSON.parse(storage['settings.lineup']);
  lineup.stages.summarisation = 'compatible_notes';
  return {
    seed: { storage: { ...storage, 'settings.lineup': JSON.stringify(lineup), 'settings.notes.afterSession': 'true',
      'settings.notes.compatible': JSON.stringify({ baseUrl: `http://127.0.0.1:${address.port}/v1`, model: 'meeting-notes', apiKey: '' }) } },
    release, requests: () => requests,
    async dispose() {
      release();
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

const openTheRecord = async (page: Page) => {
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await page.locator('[data-record] .history-row__open').first().click();
};

/** The window's close button, as the user presses it: the window is asked to close and the app decides. */
const closeTheWindow = (sokuji: Sokuji) => sokuji.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.close(); });

/** Quitting the app itself (⌘Q on macOS, the Quit menu item elsewhere): closing the last window does not end the app on
 *  macOS, so the quit is asked of the app. It asks the same question first. */
const quitTheApp = (sokuji: Sokuji) => sokuji.app.evaluate(({ app }) => { app.quit(); });

test('closing the app while notes are being written asks first: Stay keeps writing, Quit stops that version', async ({ launchApp }) => {
  const userData = withARecord();
  const model = await localNotes();
  try {
    const sokuji = await launchApp({ userData, seed: model.seed });
    const { page } = sokuji;
    await openTheRecord(page);
    await page.getByRole('button', { name: 'Write notes' }).click();
    await page.getByRole('group', { name: 'Before notes are written' }).getByRole('button', { name: 'Write notes' }).click();
    const notes = page.getByRole('region', { name: 'Notes' });
    await expect(notes.getByRole('status')).toContainText('Writing notes');
    await expect.poll(model.requests).toBeGreaterThan(0);

    // Closing asks, naming the record the notes are for: this one has no title of its own, so by when it started.
    await closeTheWindow(sokuji);
    const question = page.getByRole('alertdialog');
    const when = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(STARTED);
    await expect(question).toContainText(when);

    // Stay: the app and the notes being written stay as they were.
    await question.getByRole('button', { name: 'Stay' }).click();
    await expect(question).toBeHidden();
    await expect(notes.getByRole('status')).toContainText('Writing notes');
    expect(sokuji.app.process().exitCode).toBeNull();

    await closeTheWindow(sokuji);
    await question.getByRole('button', { name: /wait/i }).click();
    await expect(question.getByRole('status')).toBeVisible();
    await question.getByRole('button', { name: 'Stay in app' }).click();
    await expect(question).toBeHidden();
    await expect(notes.getByRole('status')).toContainText('Writing notes');

    // Quitting the app asks the same question; Quit: the app ends.
    const child = sokuji.app.process();
    const ended = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    await quitTheApp(sokuji);
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Quit' }).click();
    await ended;

    // Opened again, the version that was being written is there, stopped, and notes can be written again.
    const again = await launchApp({ userData });
    await openTheRecord(again.page);
    const reopened = again.page.getByRole('region', { name: 'Notes' });
    await expect(reopened.getByText('Writing these notes was stopped.')).toBeVisible();
    await expect(reopened.getByRole('button', { name: 'Write notes' })).toBeVisible();
    expect(sokuji.errors).toEqual([]);
    expect(again.errors).toEqual([]);
    await again.close();
  } finally { await model.dispose(); }
});

for (const action of ['close during meeting', 'close immediately after Stop', 'model refuses after choosing wait'] as const) {
  test(action, async ({ launchApp }) => {
    const fail = action === 'model refuses after choosing wait';
    const model = await localNotes(fail);
    try {
      const sokuji = await launchApp({ seed: model.seed });
      const { page, userData, app } = sokuji;
      await mainAction(page).click();
      await expect(page.getByText('こんにちは、お元気ですか？').first()).toBeVisible();
      // These existing fake-provider exchanges run five seconds apart; advance their observed wall time only.
      // This yields an eligible >1 minute transcript without slowing down the test's real timers.
      await page.clock.setSystemTime(Date.now() + 125_000);
      await expect(page.getByText('元気です。ありがとう。').first()).toBeVisible();
      const ended = once(app.process(), 'exit');
      if (action === 'close immediately after Stop') {
        await mainAction(page).evaluate(button => {
          (button as HTMLButtonElement).click();
          void window.electron.invoke('window:close');
        });
      } else {
        await closeTheWindow(sokuji);
      }
      const question = page.getByRole('alertdialog');
      await expect(question).toBeVisible();
      await expect.poll(model.requests).toBeGreaterThan(0);
      await question.getByRole('button', { name: /wait/i }).click();
      await expect(question.getByRole('status')).toBeVisible();
      expect(app.process().exitCode).toBeNull();
      model.release();
      if (fail) {
        await expect(question.getByRole('alert')).toBeVisible();
        expect(app.process().exitCode).toBeNull();
        await question.getByRole('button').click();
        await quitTheApp(sokuji);
      }
      await ended;
      const records = readHistory(userData);
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ state: 'closed' });
      expect(records[0].heard.map(s => s.text).join(' ')).toContain('Thank you.');
      expect(readNotes(userData)).toMatchObject([{ recordId: records[0].id,
        ...(fail ? { state: 'failed' } : { state: 'complete', title: 'Fake notes title' }) }]);
    } finally { await model.dispose(); }
  });
}

for (const scenario of ['auto notes off', 'short meeting'] as const) {
  test(`closing with ${scenario} saves without a notes dialog or model call`, async ({ launchApp }) => {
    const model = await localNotes();
    try {
      if (scenario === 'auto notes off') model.seed.storage['settings.notes.afterSession'] = 'false';
      const sokuji = await launchApp({ seed: model.seed });
      await mainAction(sokuji.page).click();
      await expect(sokuji.page.getByText('こんにちは、お元気ですか？').first()).toBeVisible();
      if (scenario === 'auto notes off') {
        await sokuji.page.clock.setSystemTime(Date.now() + 125_000);
        await expect(sokuji.page.getByText('元気です。ありがとう。').first()).toBeVisible();
      }
      const ended = sokuji.app.waitForEvent('close', { timeout: 12_000 });
      await closeTheWindow(sokuji);
      await ended;
      expect(model.requests()).toBe(0);
      expect(readNotes(sokuji.userData)).toEqual([]);
      expect(readHistory(sokuji.userData)).toMatchObject([{ state: 'closed' }]);
    } finally { await model.dispose(); }
  });
}

test('a failed history save leaves the window open and the transcript on screen', async ({ launchApp }) => {
  const userData = newUserData();
  seedHistory(userData, []);
  const db = new DatabaseSync(path.join(userData, 'history', 'history.db'));
  try {
    db.exec("CREATE TRIGGER refuse_close BEFORE UPDATE OF state ON records WHEN NEW.state='closed' BEGIN SELECT RAISE(ABORT,'Test write failure'); END");
  } finally { db.close(); }
  const sokuji = await launchApp({ userData, seed: { storage: baseStorage('fake') } });
  await mainAction(sokuji.page).click();
  await expect(sokuji.page.getByText('こんにちは、お元気ですか？').first()).toBeVisible();
  await closeTheWindow(sokuji);
  const question = sokuji.page.getByRole('alertdialog');
  await expect(question).toContainText('could not be written to disk');
  await question.getByRole('button', { name: 'Stay in app' }).click();
  await expect(sokuji.page.getByText('こんにちは、お元気ですか？').first()).toBeVisible();
  expect(sokuji.app.process().exitCode).toBeNull();
  await sokuji.close();
});
