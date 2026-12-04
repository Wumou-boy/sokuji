// The app's one word list: written as, translation, often heard as; and the session background beside it.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { stored, getSetting, setSetting } = vi.hoisted(() => {
  const stored = new Map<string, unknown>();
  return {
    stored,
    getSetting: vi.fn(async (key: string, def: unknown) => (stored.has(key) ? stored.get(key) : def)),
    setSetting: vi.fn(async (key: string, value: unknown) => { stored.set(key, value); return { success: true }; }),
  };
});
vi.mock('../../services/ServiceFactory', () => ({ ServiceFactory: { getSettingsService: () => ({ getSetting, setSetting }) } }));

import { WORDS_KEY, addWord, addWords, applyGlossaryImport, loadWordList, normaliseEntries, previewGlossaryImport, saveWordList, useWordList } from './list';

beforeEach(() => {
  stored.clear();
  useWordList.setState({ entries: [], background: '', loaded: false });
});

describe('the word list', () => {
  it('keeps what is typed, trimmed, and drops what cannot be an entry', () => {
    expect(normaliseEntries([
      { written: '  Kizuna AI ', translation: ' キズナ ', heardAs: '' },
      { written: '', translation: 'nothing written' },
      { written: 'Sokuji', heardAs: '  so kuji, soku G ' },
      { written: 'Kizuna AI', translation: 'キズナ' },
      { written: 'a = b, c\nd' },
      'not an entry', null, { translation: 'x' },
    ])).toEqual([
      { written: 'Kizuna AI', translation: 'キズナ' },
      { written: 'Sokuji', heardAs: 'so kuji, soku G' },
      { written: 'a = b, c\nd' },
    ]);
    expect(normaliseEntries('nonsense')).toEqual([]);
  });

  it('is stored as one value, and read back the same', async () => {
    const entries = [{ written: 'Soniox', translation: 'ソニオックス' }, { written: 'LiveKit', heardAs: 'live kid' }];
    expect(await saveWordList(entries)).toBe(true);
    expect(stored.get(WORDS_KEY)).toEqual({ version: 1, entries });
    expect(await loadWordList()).toEqual(entries);
    stored.set(WORDS_KEY, { version: 9, entries });
    expect(await loadWordList()).toEqual([]);
  });

  it('loads persistent terms without reviving a legacy agenda, and consumes only the matching draft', async () => {
    stored.set(WORDS_KEY, { version: 1, entries: [{ written: 'Soniox' }] });
    stored.set('settings.sessionBackground', 'A design review of the mobile app.');
    await useWordList.getState().load();
    expect(useWordList.getState()).toMatchObject({ entries: [{ written: 'Soniox' }], background: '', loaded: true });
    await useWordList.getState().setEntries([{ written: ' Qwen ' }, { written: '' }]);
    expect(useWordList.getState().entries).toEqual([{ written: 'Qwen' }]);
    expect(stored.get(WORDS_KEY)).toEqual({ version: 1, entries: [{ written: 'Qwen' }] });
    useWordList.getState().setBackground('Weekly sync.');
    await useWordList.getState().load();
    useWordList.getState().consumeBackground('Earlier meeting');
    expect(useWordList.getState().background).toBe('Weekly sync.');
    useWordList.getState().consumeBackground('Weekly sync.');
    expect(useWordList.getState().background).toBe('');
    expect(stored.get('settings.sessionBackground')).toBe('A design review of the mobile app.');
  });

  it('adds a word at the end, or into the entry already written that way', async () => {
    await useWordList.getState().setEntries([{ written: 'Soniox' }, { written: 'Kizuna AI', heardAs: 'kizuna eye' }]);
    await addWord({ written: 'Sokuji', heardAs: 'so cookie' });
    await addWord({ written: 'Kizuna AI', heardAs: 'kids una' });
    await addWord({ written: 'Kizuna AI', heardAs: 'kizuna eye' });
    await addWord({ written: 'Soniox', translation: 'ソニオックス' });
    expect(useWordList.getState().entries).toEqual([
      { written: 'Soniox', translation: 'ソニオックス' },
      { written: 'Kizuna AI', heardAs: 'kizuna eye, kids una' },
      { written: 'Sokuji', heardAs: 'so cookie' },
    ]);
  });

  it('adds many words with one write', async () => {
    await useWordList.getState().setEntries([{ written: 'Soniox' }]);
    setSetting.mockClear();
    await addWords([{ written: 'A' }, { written: 'B', translation: 'b' }, { written: 'Soniox', heardAs: 'sonic ox' }]);
    expect(setSetting).toHaveBeenCalledTimes(1);
    expect(useWordList.getState().entries).toEqual([{ written: 'Soniox', heardAs: 'sonic ox' }, { written: 'A' }, { written: 'B', translation: 'b' }]);
  });

  it('splits "often heard as" at full-width and ideographic commas too', async () => {
    await useWordList.getState().setEntries([{ written: '速记', heardAs: '速库季，苏库吉' }]);
    await addWord({ written: '速记', heardAs: '素记、速记 ' });
    expect(useWordList.getState().entries).toEqual([{ written: '速记', heardAs: '速库季, 苏库吉, 素记, 速记' }]);
  });
  it('keeps one entry for a word written and translated the same way, with the "often heard as" of both', () => {
    expect(normaliseEntries([
      { written: 'Kizuna AI', translation: 'キズナ', heardAs: 'kizuna eye' },
      { written: 'Kizuna AI', translation: 'キズナ', heardAs: 'kids una，kizuna eye' },
    ])).toEqual([{ written: 'Kizuna AI', translation: 'キズナ', heardAs: 'kizuna eye, kids una' }]);
  });

  it('keeps translations scoped to distinct target languages and drops a target tag without a translation', async () => {
    const entries = normaliseEntries([
      { written: 'May', translation: '五月', targetLanguage: 'zh' },
      { written: 'May', translation: 'may', targetLanguage: 'en' },
      { written: 'May', targetLanguage: 'ja' },
    ]);
    expect(entries).toEqual([
      { written: 'May', translation: '五月', targetLanguage: 'zh' },
      { written: 'May', translation: 'may', targetLanguage: 'en' },
      { written: 'May' },
    ]);
    await useWordList.getState().setEntries([{ written: 'May', translation: '五月', targetLanguage: 'zh' }]);
    await addWord({ written: 'May', translation: 'may', targetLanguage: 'en' });
    expect(useWordList.getState().entries).toEqual([
      { written: 'May', translation: '五月', targetLanguage: 'zh' },
      { written: 'May', translation: 'may', targetLanguage: 'en' },
    ]);
  });

  it('updates a saved regional translation even if the provider spells the language with underscores', async () => {
    await useWordList.getState().setEntries([{ written: 'May', translation: '舊譯', targetLanguage: 'zh-TW' }]);
    await addWord({ written: 'May', translation: '新譯', targetLanguage: 'zh_TW' });
    expect(useWordList.getState().entries).toEqual([{ written: 'May', translation: '新譯', targetLanguage: 'zh_TW' }]);
  });

  it('previews imports by written form and normalized target, preserves omitted fields, and counts each change', () => {
    const existing = [
      { written: 'May', translation: '五月', targetLanguage: 'zh-TW', heardAs: 'local heard' },
      { written: 'May', translation: 'may', targetLanguage: 'en' },
      { written: 'May', translation: '既存の曖昧な値', targetLanguage: 'ja' },
      { written: 'May', translation: '別の既存値', targetLanguage: 'JA' },
      { written: 'Kept', translation: '保留', targetLanguage: 'ja' },
    ];
    const preview = previewGlossaryImport(existing, [
      { written: ' May ', targetLanguage: 'zh_TW', heardAs: 'import heard' },
      { written: 'May', translation: 'MAY', targetLanguage: 'en' },
      { written: 'New', translation: '新', targetLanguage: 'ja' },
      { written: 'New', translation: 'new', targetLanguage: 'en', heardAs: 'new name' },
      { written: 'May', targetLanguage: 'ja' },
    ]);

    expect(preview.entries).toEqual([
      { written: 'May', translation: '五月', targetLanguage: 'zh-TW', heardAs: 'local heard, import heard' },
      { written: 'May', translation: 'MAY', targetLanguage: 'en' },
      { written: 'May', translation: '既存の曖昧な値', targetLanguage: 'ja' },
      { written: 'May', translation: '別の既存値', targetLanguage: 'JA' },
      { written: 'Kept', translation: '保留', targetLanguage: 'ja' },
      { written: 'New', translation: '新', targetLanguage: 'ja' },
      { written: 'New', translation: 'new', targetLanguage: 'en', heardAs: 'new name' },
    ]);
    expect(preview.added).toEqual(preview.entries.slice(5));
    expect(preview.updated).toEqual([
      { before: existing[0], after: preview.entries[0] },
      { before: existing[1], after: preview.entries[1] },
    ]);
    expect(preview.unchanged).toEqual(existing.slice(2, 4));
  });

  it('round-trips distinct translations for the same written form and target', async () => {
    const exported = [
      { written: 'bank', translation: '银行', targetLanguage: 'zh' },
      { written: 'bank', translation: '河岸', targetLanguage: 'zh' },
      { written: 'bank', translation: 'bank', targetLanguage: 'en', heardAs: 'bangk' },
      { written: 'bank', translation: 'bank', targetLanguage: 'EN', heardAs: 'bank' },
    ];
    const firstImport = previewGlossaryImport([], exported);
    const expected = [
      ...exported.slice(0, 2),
      { written: 'bank', translation: 'bank', targetLanguage: 'en', heardAs: 'bangk, bank' },
    ];
    expect(firstImport.entries).toEqual(expected);
    expect(firstImport.added).toEqual(expected);
    const repeated = previewGlossaryImport(firstImport.entries, exported);
    expect(repeated.entries).toEqual(firstImport.entries);
    expect(repeated.added).toEqual([]);
    expect(repeated.updated).toEqual([]);
    expect(repeated.unchanged).toEqual(firstImport.entries);

    const applied = await applyGlossaryImport(exported);
    expect(applied.ok).toBe(true);
    expect(applied.entries).toEqual(expected);
    setSetting.mockClear();
    expect(await applyGlossaryImport(exported)).toMatchObject({ ok: true, entries: applied.entries, counts: { added: 0, updated: 0, unchanged: 3 } });
    expect(setSetting).not.toHaveBeenCalled();
  });

  it('keeps interleaved rows in file order, including legacy rows without a target language', () => {
    const exported = [
      { written: 'A', translation: 'A1' },
      { written: 'B', translation: 'B1' },
      { written: 'A', heardAs: 'えー、エイ' },
      { written: 'A', translation: 'A2' },
      { written: 'C', translation: 'C1', targetLanguage: 'zh' },
      { written: 'C', translation: 'C2', targetLanguage: 'zh' },
    ];
    expect(previewGlossaryImport([], exported).entries).toEqual(exported);
    expect(previewGlossaryImport(exported, exported)).toMatchObject({ entries: exported, updated: [], added: [] });
    const oneTranslation = exported.slice(0, 3);
    expect(previewGlossaryImport([], oneTranslation).entries).toEqual(oneTranslation);
  });

  it('supplements every alternative when only its target language is specified and stores a bare spelling once', () => {
    const rows = [
      { written: 'bank', translation: '银行', targetLanguage: 'zh' },
      { written: 'bank', targetLanguage: 'zh', heardAs: 'bang' },
      { written: 'bank', translation: '河岸', targetLanguage: 'zh' },
      { written: 'OLED', targetLanguage: 'ja', heardAs: 'オレド' },
      { written: 'OLED', targetLanguage: 'en', heardAs: 'oh led' },
    ];
    const imported = previewGlossaryImport([], rows);
    expect(imported.entries).toEqual([
      { ...rows[0], heardAs: 'bang' }, { ...rows[2], heardAs: 'bang' }, { written: 'OLED', heardAs: 'オレド, oh led' },
    ]);
    expect(previewGlossaryImport(imported.entries, rows)).toMatchObject({ entries: imported.entries, added: [], updated: [] });
  });

  it('replaces a single existing translation, but preserves a multi-translation group when adding an ambiguous value', () => {
    expect(previewGlossaryImport(
      [{ written: 'bank', translation: '银行', targetLanguage: 'zh' }],
      [{ written: 'bank', translation: '金融机构', targetLanguage: 'zh' }],
    )).toMatchObject({
      entries: [{ written: 'bank', translation: '金融机构', targetLanguage: 'zh' }],
      updated: [{ before: { translation: '银行' }, after: { translation: '金融机构' } }],
      added: [],
    });

    const withAmbiguity = [
      { written: 'bank', translation: '银行', targetLanguage: 'zh' },
      { written: 'bank', translation: '河岸', targetLanguage: 'zh' },
    ];
    const ambiguousAddition = previewGlossaryImport(withAmbiguity, [
      { written: 'bank', translation: '金融机构', targetLanguage: 'zh' },
    ]);
    expect(ambiguousAddition.entries).toEqual([...withAmbiguity, { written: 'bank', translation: '金融机构', targetLanguage: 'zh' }]);
    expect(ambiguousAddition.updated).toEqual([]);
    expect(ambiguousAddition.added).toEqual([{ written: 'bank', translation: '金融机构', targetLanguage: 'zh' }]);
    expect(ambiguousAddition.unchanged).toEqual([]);
  });

  it('does not count untouched local entries in sparse import previews', () => {
    const existing = [
      { written: 'First', translation: '一', targetLanguage: 'zh' },
      { written: 'Second', translation: '二', targetLanguage: 'zh' },
      { written: 'Third', heardAs: 'third' },
    ];
    const preview = previewGlossaryImport(existing, [{ written: 'Fourth', translation: '四', targetLanguage: 'zh' }]);
    expect(preview.entries).toEqual([...existing, { written: 'Fourth', translation: '四', targetLanguage: 'zh' }]);
    expect(preview.added).toEqual([{ written: 'Fourth', translation: '四', targetLanguage: 'zh' }]);
    expect(preview.updated).toEqual([]);
    expect(preview.unchanged).toEqual([]);
  });

  it('applies an import against current state and leaves memory unchanged when persistence fails', async () => {
    await useWordList.getState().setEntries([{ written: 'May', translation: '本機譯名', targetLanguage: 'zh', heardAs: 'local' }]);
    setSetting.mockRejectedValueOnce(new Error('disk unavailable'));
    const failed = await applyGlossaryImport([{ written: 'May', targetLanguage: 'zh', heardAs: 'imported' }]);
    expect(failed.ok).toBe(false);
    expect(failed.entries).toEqual([{ written: 'May', translation: '本機譯名', targetLanguage: 'zh', heardAs: 'local' }]);
    expect(useWordList.getState().entries).toEqual(failed.entries);

    const applied = await applyGlossaryImport([{ written: 'May', targetLanguage: 'zh', heardAs: 'imported' }]);
    expect(applied.ok).toBe(true);
    expect(applied.entries).toEqual([{ written: 'May', translation: '本機譯名', targetLanguage: 'zh', heardAs: 'local, imported' }]);
    expect(stored.get(WORDS_KEY)).toEqual({ version: 1, entries: applied.entries });

    setSetting.mockClear();
    const duplicate = await applyGlossaryImport([{ written: 'May', targetLanguage: 'zh', heardAs: 'imported' }]);
    expect(duplicate).toMatchObject({ ok: true, entries: applied.entries, counts: { added: 0, updated: 0, unchanged: 1 } });
    expect(setSetting).not.toHaveBeenCalled();
  });

  it('rebases an import on edits made during storage and prevents the earlier write finishing last', async () => {
    let releaseFirstWrite!: (result: { success: boolean }) => void;
    setSetting.mockImplementationOnce(() => new Promise((resolve) => { releaseFirstWrite = resolve; }));
    const importing = applyGlossaryImport([{ written: 'Imported' }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const editing = useWordList.getState().setEntries([{ written: 'Local edit' }]);
    releaseFirstWrite({ success: true });

    const result = await importing;
    await editing;
    expect(result.ok).toBe(true);
    expect(useWordList.getState().entries).toEqual([{ written: 'Local edit' }, { written: 'Imported' }]);
    expect(stored.get(WORDS_KEY)).toEqual({ version: 1, entries: [{ written: 'Local edit' }, { written: 'Imported' }] });
  });

  it('takes a new translation for a word already in the list; a name added from the notes keeps the old one', async () => {
    await useWordList.getState().setEntries([{ written: 'Soniox', translation: 'ソニオクス' }]);
    await addWords([{ written: 'Soniox', translation: 'ソニオックス' }]);
    expect(useWordList.getState().entries).toEqual([{ written: 'Soniox', translation: 'ソニオックス' }]);
    await addWord({ written: 'Soniox', heardAs: 'sonic ox' });
    expect(useWordList.getState().entries).toEqual([{ written: 'Soniox', translation: 'ソニオックス', heardAs: 'sonic ox' }]);
  });
});
