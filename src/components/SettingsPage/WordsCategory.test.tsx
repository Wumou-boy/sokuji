// The word list in the settings: the table, pasting several, the session background, who uses what, the lock.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';

const { stored, getSetting, setSetting } = vi.hoisted(() => {
  const stored = new Map<string, unknown>();
  return {
    stored,
    getSetting: vi.fn(async (key: string, def: unknown) => (stored.has(key) ? stored.get(key) : def)),
    setSetting: vi.fn(async (key: string, value: unknown) => { stored.set(key, value); return { success: true }; }),
  };
});
vi.mock('../../services/ServiceFactory', () => ({ ServiceFactory: { getSettingsService: () => ({ getSetting, setSetting }) } }));

import '../../locales';
import { WORDS_KEY, useWordList } from '../../lib/words/list';
import { WordsCategory, parsePasted } from './WordsCategory';
import * as exportUtils from '../../utils/conversationExport';

const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const storedEntries = () => (stored.get(WORDS_KEY) as { entries: unknown[] } | undefined)?.entries;

beforeEach(() => {
  cleanup();
  stored.clear();
  useWordList.setState({ entries: [{ written: 'Soniox' }], background: '', loaded: true });
});

describe('the word list in the settings', () => {
  it('adds a row, saves what is written when a cell is left, and removes a row', async () => {
    render(<WordsCategory locked={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a row' }));
    const written = screen.getByLabelText('Written as 2');
    fireEvent.change(written, { target: { value: 'Kizuna AI' } });
    fireEvent.change(screen.getByLabelText('Translation 2'), { target: { value: 'キズナAI' } });
    fireEvent.blur(written);
    await settle();
    expect(storedEntries()).toEqual([{ written: 'Soniox' }, { written: 'Kizuna AI', translation: 'キズナAI' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove 1' }));
    await settle();
    expect(storedEntries()).toEqual([{ written: 'Kizuna AI', translation: 'キズナAI' }]);
  });

  it('keeps an optional translation language with its glossary entry', async () => {
    render(<WordsCategory locked={false} />);
    fireEvent.change(screen.getByLabelText('Translation 1'), { target: { value: 'ソニオックス' } });
    fireEvent.change(screen.getByLabelText('Translation language 1'), { target: { value: 'ja' } });
    fireEvent.blur(screen.getByLabelText('Written as 1'));
    await settle();
    expect(storedEntries()).toEqual([{ written: 'Soniox', translation: 'ソニオックス', targetLanguage: 'ja' }]);
  });

  it('writes nothing when a cell is left unchanged', async () => {
    render(<WordsCategory locked={false} />);
    setSetting.mockClear();
    fireEvent.blur(screen.getByLabelText('Written as 1'));
    await settle();
    expect(setSetting).not.toHaveBeenCalled();
  });

  it('keeps a row still being filled in when another one is saved', async () => {
    render(<WordsCategory locked={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a row' }));
    fireEvent.change(screen.getByLabelText('Translation 2'), { target: { value: 'only a translation yet' } });
    fireEvent.blur(screen.getByLabelText('Written as 1'));
    await settle();
    expect((screen.getByLabelText('Translation 2') as HTMLInputElement).value).toBe('only a translation yet');
  });

  it('adds pasted lines, "written" or "written = translation", into the list', async () => {
    expect(parsePasted('Sokuji\nKizuna AI = キズナAI\n\n  = nothing')).toEqual([{ written: 'Sokuji' }, { written: 'Kizuna AI', translation: 'キズナAI' }]);
    render(<WordsCategory locked={false} />);
    fireEvent.change(screen.getByLabelText(/Paste several/), { target: { value: 'Sokuji\nSoniox = ソニオックス' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add these' }));
    await settle();
    expect(storedEntries()).toEqual([{ written: 'Soniox', translation: 'ソニオックス' }, { written: 'Sokuji' }]);
  });

  it('keeps the meeting background editor out of persistent settings', async () => {
    render(<WordsCategory locked={false} />);
    expect(screen.queryByLabelText('Session background')).toBeNull();
  });

  it('says which services use which column', () => {
    render(<WordsCategory locked={false} />);
    const row = screen.getByRole('rowheader', { name: 'Doubao AST 2.0' }).closest('tr')!;
    expect(Array.from(row.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['✓', '✓', '✓', '—']);
    const qwen = screen.getByRole('rowheader', { name: 'Qwen LiveTranslate' }).closest('tr')!;
    expect(Array.from(qwen.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['—', '✓', '—', '—']);
  });

  it('marks a column some of a service’s models do not take as depending on the model, and says which take it', () => {
    render(<WordsCategory locked={false} />);
    const cells = (name: string) => Array.from(screen.getByRole('rowheader', { name }).closest('tr')!.querySelectorAll('td')).map((td) => td.textContent);
    expect(cells('OpenAI Realtime')).toEqual(['✓', '—', '—', 'Depends on model']);
    expect(cells('Gemini Live')).toEqual(['Depends on model', '—', '—', '—']);
    expect(cells('This device')).toEqual(['Depends on model', 'Depends on model', '—', 'Depends on model']);
    expect(cells('Soniox')).toEqual(['✓', '✓', '—', '✓']);
    expect(screen.getByText(/gemini-3\.8-live/)).toBeTruthy();
  });

  it('is locked during a session', () => {
    render(<WordsCategory locked />);
    expect(screen.getByLabelText('Written as 1')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add a row' })).toBeDisabled();
    expect(screen.queryByLabelText('Session background')).toBeNull();
    expect(screen.getByRole('button', { name: 'Import CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  });

  const selectCsv = (body: string) => fireEvent.change(screen.getByLabelText('Import CSV', { selector: 'input' }), {
    target: { files: [new File([body], 'project.csv', { type: 'text/csv' })] },
  });

  it('previews new terms and replacements, supports cancellation and applies only on confirmation', async () => {
    useWordList.setState({ entries: [{ written: 'sensor', translation: '旧译', targetLanguage: 'zh' }] });
    render(<WordsCategory locked={false} />);
    const csv = 'Written,Translation,Target Language,Heard As\nsensor,传感器,zh,\nsensor,センサー,ja,';
    selectCsv(csv);
    const preview = await screen.findByRole('region', { name: 'project.csv' });
    expect(preview).toHaveTextContent('New 1 · Updated 1 · Unchanged 0');
    expect(preview).toHaveTextContent('旧译 → 传感器');
    fireEvent.click(within(preview).getByRole('button', { name: 'Cancel' }));
    expect(storedEntries()).toBeUndefined();
    selectCsv(csv);
    fireEvent.click(await screen.findByRole('button', { name: 'Apply import' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Glossary imported.');
    expect(storedEntries()).toEqual([
      { written: 'sensor', translation: '传感器', targetLanguage: 'zh' },
      { written: 'sensor', translation: 'センサー', targetLanguage: 'ja' },
    ]);
  });

  it('reports the line in a broken file without storing a partial import', async () => {
    render(<WordsCategory locked={false} />);
    selectCsv('Written,Translation,Target Language,Heard As\ngood,,,\nbad,row');
    expect(await screen.findByRole('alert')).toHaveTextContent('Line 3');
    expect(screen.queryByRole('button', { name: 'Apply import' })).toBeNull();
    expect(storedEntries()).toBeUndefined();
  });

  it('keeps the preview available for retry after a failed save', async () => {
    render(<WordsCategory locked={false} />);
    selectCsv('Written\nOIS');
    setSetting.mockResolvedValueOnce({ success: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Apply import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the glossary');
    expect(screen.queryByRole('status')).toBeNull();
    expect(storedEntries()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Apply import' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Glossary imported.');
    expect(storedEntries()).toEqual([{ written: 'Soniox' }, { written: 'OIS' }]);
  });

  it('exports just the current glossary, including a header-only template when empty', () => {
    const download = vi.spyOn(exportUtils, 'downloadFile').mockImplementation(() => {});
    try {
      useWordList.setState({ background: 'private-context' });
      render(<WordsCategory locked={false} />);
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      expect(download).toHaveBeenCalledWith('\uFEFFWritten,Translation,Target Language,Heard As\r\nSoniox,,,\r\n', 'AED-glossary.csv', 'text/csv;charset=utf-8');
      act(() => useWordList.setState({ entries: [] }));
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
      expect(download.mock.lastCall?.[0]).toBe('\uFEFFWritten,Translation,Target Language,Heard As\r\n');
    } finally { download.mockRestore(); }
  });
});
