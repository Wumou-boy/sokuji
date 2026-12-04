// electron/close-handshake.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { createCloseHandshake, DEFAULT_TIMEOUT_MS } = nodeRequire('./close-handshake.js');

function fakeWindow() {
  const w = {
    destroyed: false,
    sent: [],
    close: vi.fn(),
    isDestroyed: () => w.destroyed,
    webContents: {
      destroyed: false,
      crashed: false,
      isDestroyed: () => w.webContents.destroyed,
      isCrashed: () => w.webContents.crashed,
      send: (channel) => w.sent.push(channel),
    },
  };
  return w;
}
const event = () => ({ preventDefault: vi.fn() });

let timer;
let quitApp;
let hs;
let win;
let askSlowClose;
beforeEach(() => {
  timer = null;
  quitApp = vi.fn();
  askSlowClose = vi.fn();
  hs = createCloseHandshake({
    quitApp,
    askSlowClose,
    setTimer: (fn, ms) => { timer = { fn, ms }; return 1; },
    clearTimer: () => { timer = null; },
  });
  win = fakeWindow();
  hs.attachWindow(win);
});

describe('close handshake', () => {
  // Every case here runs mid-session; see 'only while a session is busy' below.
  beforeEach(() => hs.setSessionBusy(true));

  // Notes being written when the app is closed (stage 3, ruling 7): the page asks the user, who may take their time.
  it('waits as long as the page asks the user, then closes when told to', () => {
    hs.onWindowClose(event());
    hs.asking();
    expect(timer).toBeNull();
    hs.ready();
    expect(win.close).toHaveBeenCalledTimes(1);
  });

  it('lets a close through when the page that was asking is gone', () => {
    hs.onWindowClose(event());
    hs.asking();
    win.webContents.crashed = true;
    const again = event();
    hs.onWindowClose(again);
    expect(again.preventDefault).not.toHaveBeenCalled();
    expect(hs.onBeforeQuit(event())).toBe(true);
  });

  // Review: a reload keeps the window and its webContents; the page that was asking is gone, and the new one never answers.
  it('lets a close through after the page that was asking is reloaded', () => {
    hs.onWindowClose(event());
    hs.asking();
    hs.pageReplaced();
    const again = event();
    hs.onWindowClose(again);
    expect(again.preventDefault).not.toHaveBeenCalled();
    const quit = event();
    expect(hs.onBeforeQuit(quit)).toBe(true);
  });

  it('stays open when the user chooses to stay, and asks again at the next close', () => {
    const quit = event();
    expect(hs.onBeforeQuit(quit)).toBe(false);
    hs.asking();
    hs.cancelled();
    expect(win.close).not.toHaveBeenCalled();
    expect(quitApp).not.toHaveBeenCalled();
    const again = event();
    hs.onWindowClose(again);
    expect(again.preventDefault).toHaveBeenCalled();
    expect(win.sent).toEqual(['app:close-requested', 'app:close-requested']);
    hs.ready();
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(quitApp).not.toHaveBeenCalled();
  });

  it('holds a close, asks the renderer, and closes once it answers', () => {
    const e = event();
    hs.onWindowClose(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(win.sent).toEqual(['app:close-requested']);
    expect(timer.ms).toBe(DEFAULT_TIMEOUT_MS);

    hs.ready();
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(timer).toBeNull();

    const again = event();
    hs.onWindowClose(again); // the close() above re-enters 'close'
    expect(again.preventDefault).not.toHaveBeenCalled();
  });

  it('ignores repeated close clicks while waiting', () => {
    hs.onWindowClose(event());
    const second = event();
    hs.onWindowClose(second);
    expect(second.preventDefault).toHaveBeenCalled();
    expect(win.sent).toEqual(['app:close-requested']);
  });

  it('closes anyway when the renderer never answers', () => {
    hs.onWindowClose(event());
    timer.fn();
    expect(win.close).toHaveBeenCalledTimes(1);
  });

  it('keeps a slow save alive until the user explicitly chooses an early exit', async () => {
    hs.onBeforeQuit(event());
    hs.finalizing();
    expect(timer.ms).toBeGreaterThan(DEFAULT_TIMEOUT_MS);
    askSlowClose.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await timer.fn();
    expect(quitApp).not.toHaveBeenCalled();
    expect(timer.ms).toBeGreaterThan(DEFAULT_TIMEOUT_MS);
    await timer.fn();
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('dismisses a pending save reminder as soon as the notes question takes over', async () => {
    let answer;
    askSlowClose.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    hs.onWindowClose(event());
    hs.finalizing();
    const reminder = timer.fn();
    const [, signal] = askSlowClose.mock.calls[0];
    hs.asking();
    hs.cancelled();
    hs.onWindowClose(event());
    expect(signal.aborted).toBe(true);
    answer(true);
    await reminder;
    expect(win.close).not.toHaveBeenCalled();
    hs.ready();
    expect(win.close).toHaveBeenCalledTimes(1);
  });

  it('holds a quit, then re-issues it instead of closing the window', () => {
    const e = event();
    expect(hs.onBeforeQuit(e)).toBe(false);
    expect(e.preventDefault).toHaveBeenCalled();
    hs.ready();
    expect(quitApp).toHaveBeenCalledTimes(1);
    expect(win.close).not.toHaveBeenCalled();

    const again = event();
    expect(hs.onBeforeQuit(again)).toBe(true);
    expect(again.preventDefault).not.toHaveBeenCalled();
  });

  it('a quit that arrives while a close is pending wins', () => {
    hs.onWindowClose(event());
    expect(hs.onBeforeQuit(event())).toBe(false);
    hs.ready();
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('lets the close through when there is no live page to ask', () => {
    win.webContents.crashed = true;
    const e = event();
    expect(hs.onBeforeQuit(e)).toBe(true);
    hs.onWindowClose(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(win.sent).toEqual([]);
  });

  it('lets a quit through when no window is attached', () => {
    const bare = createCloseHandshake({ quitApp });
    expect(bare.onBeforeQuit(event())).toBe(true);
  });

  it('starts fresh for a new window (macOS re-creates it from the dock)', () => {
    hs.onWindowClose(event());
    hs.ready();
    const next = fakeWindow();
    hs.attachWindow(next);
    hs.setSessionBusy(true);
    const e = event();
    hs.onWindowClose(e);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(next.sent).toEqual(['app:close-requested']);
  });

  it('an answer with nothing pending does nothing', () => {
    hs.ready();
    expect(win.close).not.toHaveBeenCalled();
    expect(quitApp).not.toHaveBeenCalled();
  });
});

describe('only while a session is busy', () => {
  // The setup wizard, a loading page, an error screen and an idle main panel
  // have nothing to save and may have no listener to answer.
  it('lets a close and a quit through at once when no session is busy', () => {
    const close = event();
    hs.onWindowClose(close);
    const quit = event();
    expect(hs.onBeforeQuit(quit)).toBe(true);
    expect(close.preventDefault).not.toHaveBeenCalled();
    expect(quit.preventDefault).not.toHaveBeenCalled();
    expect(win.sent).toEqual([]);
    expect(timer).toBeNull();
  });

  it('stops holding once the renderer reports the session over', () => {
    hs.setSessionBusy(true);
    hs.setSessionBusy(false);
    const e = event();
    expect(hs.onBeforeQuit(e)).toBe(true);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(win.sent).toEqual([]);
  });

  it('a new window starts idle, whatever the old page reported', () => {
    hs.setSessionBusy(true);
    const next = fakeWindow();
    hs.attachWindow(next);
    const e = event();
    hs.onWindowClose(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(next.sent).toEqual([]);
  });
});
