// src/lib/words/list.ts
//
// The app's one word list (spec §9): each entry is how a word is written, optionally its translation and what it is
// often heard as. It is sent to each service in the field that service has for each column (`forService.ts`), and
// the notes prefer its spellings. Only the entries persist. The optional meeting draft lives in this renderer.
import { create } from 'zustand';
import { HEARD_AS_SEPARATOR } from './forService';
import { glossaryLanguageKey } from '../language/code';
import { persistSetting } from '../../services/persistSetting';
import { ServiceFactory } from '../../services/ServiceFactory';

export const WORDS_KEY = 'settings.words';

export interface WordEntry {
  written: string;
  translation?: string;
  /** Language this translation belongs to; absent on legacy, ambiguous entries. */
  targetLanguage?: string;
  heardAs?: string;
}

interface StoredWords { version: 1; entries: WordEntry[] }

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "Often heard as" forms joined, each once. */
function joinHeard(...values: Array<string | undefined>): string {
  const all = values.filter((h): h is string => !!h).flatMap((h) => h.split(HEARD_AS_SEPARATOR).map((x) => x.trim())).filter(Boolean);
  return [...new Set(all)].join(', ');
}

/**
 * The entries as the list keeps them: cells trimmed, an entry with nothing written dropped, empty optional cells
 * left out, and the same written form with the same translation kept once, with the "often heard as" of each. What
 * is typed inside a cell (commas, `=`, line breaks) is kept as typed: each service's sender escapes it for that service.
 */
export function normaliseEntries(raw: unknown): WordEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: WordEntry[] = [];
  const at = new Map<string, number>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const written = text(r.written);
    if (!written) continue;
    const translation = text(r.translation);
    const targetLanguage = text(r.targetLanguage);
    const heardAs = text(r.heardAs);
    const scopedTarget = translation ? glossaryLanguageKey(targetLanguage) : '';
    const key = JSON.stringify([written, translation, scopedTarget]);
    const known = at.get(key);
    if (known !== undefined) {
      const joined = joinHeard(out[known].heardAs, heardAs);
      if (joined) out[known] = { ...out[known], heardAs: joined };
      continue;
    }
    at.set(key, out.length);
    out.push({ written, ...(translation ? { translation } : {}), ...(translation && targetLanguage ? { targetLanguage } : {}), ...(heardAs ? { heardAs } : {}) });
  }
  return out;
}

export interface GlossaryImportPreview {
  /** The complete list that would be saved. */
  entries: WordEntry[];
  added: WordEntry[];
  updated: Array<{ before: WordEntry; after: WordEntry }>;
  unchanged: WordEntry[];
}

export function glossaryImportCounts(preview: GlossaryImportPreview) {
  return { added: preview.added.length, updated: preview.updated.length, unchanged: preview.unchanged.length, total: preview.entries.length };
}

function glossaryEntryKey(entry: WordEntry): string {
  return JSON.stringify([entry.written, glossaryLanguageKey(entry.targetLanguage)]);
}

function sameEntry(a: WordEntry, b: WordEntry): boolean {
  return a.written === b.written
    && a.translation === b.translation
    && glossaryLanguageKey(a.targetLanguage) === glossaryLanguageKey(b.targetLanguage)
    && a.heardAs === b.heardAs;
}

/** Keep an explicitly supplied scope while matching import rows, even when that row omits its translation cell. */
function importRows(raw: unknown): WordEntry[] {
  if (!Array.isArray(raw)) return [];
  const rows: WordEntry[] = [];
  for (const item of raw) {
    const normalized = normaliseEntries([item])[0];
    if (!normalized || !item || typeof item !== 'object') continue;
    const targetLanguage = text((item as Record<string, unknown>).targetLanguage);
    rows.push({ ...normalized, ...(targetLanguage ? { targetLanguage } : {}) });
  }
  return rows;
}

/** Preserve stored spelling and punctuation when an import brings no new commonly misheard forms. */
function importHeardAs(existing: string | undefined, incoming: string | undefined): string | undefined {
  if (!incoming || existing === incoming) return existing;
  if (!existing) return incoming;
  const combined = joinHeard(existing, incoming);
  return combined === joinHeard(existing) ? existing : combined;
}

/** Match exact translations first. Replace a single alternative only if the file also supplies a single value.
 * Existing entries stay in place; additions follow file order, including legacy entries without a target.
 */
export function previewGlossaryImport(existing: readonly WordEntry[], incoming: unknown): GlossaryImportPreview {
  const original = normaliseEntries(existing);
  const entries = [...original];
  const rows = importRows(incoming);
  type Group = { original: number[]; byTranslation: Map<string, number>; incoming: Set<string>; heardAs?: string };
  const groups = new Map<string, Group>();
  function groupFor(row: WordEntry): Group {
    const key = glossaryEntryKey(row);
    let group = groups.get(key);
    if (!group) {
      group = { original: [], byTranslation: new Map(), incoming: new Set() };
      groups.set(key, group);
    }
    return group;
  }
  original.forEach((entry, index) => {
    const group = groupFor(entry);
    group.original.push(index);
    group.byTranslation.set(entry.translation ?? '', index);
  });
  for (const row of rows) {
    const group = groupFor(row);
    group.incoming.add(row.translation ?? '');
    if (row.targetLanguage && !row.translation) group.heardAs = importHeardAs(group.heardAs, row.heardAs);
  }

  const touched = new Set<number>();
  function addHeardAs(index: number, incoming?: string) {
    const entry = entries[index];
    const heardAs = importHeardAs(entry.heardAs, incoming);
    if (heardAs !== entry.heardAs) entries[index] = { ...entry, heardAs };
    if (index < original.length) touched.add(index);
  }
  for (const row of rows) {
    let group = groupFor(row);
    const value = row.translation ?? '';
    if (row.targetLanguage && !value) {
      // A targeted row with no translation supplies spellings for the translations in that language.
      for (const index of group.original) addHeardAs(index, row.heardAs);
      if (group.original.length || group.incoming.size > 1) continue;
      // The stored format keeps a standalone spelling without a language tag.
      group = groupFor({ written: row.written });
    }
    const exact = group.byTranslation.get(value);
    if (exact !== undefined) {
      addHeardAs(exact, row.heardAs);
      continue;
    }
    const hasOneIncomingValue = group.incoming.size === 1
      || (!!row.targetLanguage && group.incoming.size === 2 && group.incoming.has(''));
    if (value && hasOneIncomingValue && group.original.length === 1) {
      const index = group.original[0];
      const before = entries[index];
      group.byTranslation.delete(before.translation ?? '');
      group.byTranslation.set(value, index);
      entries[index] = { ...before, translation: value, ...(row.targetLanguage ? { targetLanguage: row.targetLanguage } : {}) };
      addHeardAs(index, row.heardAs);
      continue;
    }
    const added = normaliseEntries([row])[0];
    group.byTranslation.set(value, entries.length);
    entries.push(added);
    if (value) addHeardAs(entries.length - 1, group.heardAs);
  }

  const updated: GlossaryImportPreview['updated'] = [];
  const unchanged: WordEntry[] = [];
  original.forEach((before, index) => {
    if (!touched.has(index)) return;
    if (sameEntry(before, entries[index])) unchanged.push(before);
    else updated.push({ before, after: entries[index] });
  });
  return { entries, added: entries.slice(original.length), updated, unchanged };
}

export async function loadWordList(): Promise<WordEntry[]> {
  const value = await ServiceFactory.getSettingsService().getSetting<unknown>(WORDS_KEY, null);
  if (!value || typeof value !== 'object' || (value as { version?: unknown }).version !== 1) return [];
  return normaliseEntries((value as StoredWords).entries);
}

export function saveWordList(entries: readonly WordEntry[]): Promise<boolean> {
  const value: StoredWords = { version: 1, entries: normaliseEntries(entries) };
  return persistSetting(WORDS_KEY, value);
}

export interface WordListStore {
  entries: WordEntry[];
  background: string;
  loaded: boolean;
  load(): Promise<void>;
  setEntries(entries: readonly WordEntry[]): Promise<boolean>;
  setBackground(background: string): void;
  consumeBackground(snapshot: string): void;
}

// Incremented whenever a local edit becomes visible. An import retries from the newest list if an edit lands while
// its storage write is in flight, so a stale preview cannot replace a concurrent edit.
let wordListRevision = 0;
let wordListWriteQueue: Promise<void> = Promise.resolve();
let pendingLoad: Promise<void> | undefined;

function serializeWordListWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = wordListWriteQueue.then(write, write);
  wordListWriteQueue = result.then(() => undefined, () => undefined);
  return result;
}

export const useWordList = create<WordListStore>()((set, get) => ({
  entries: [],
  background: '',
  loaded: false,
  load() {
    if (pendingLoad) return pendingLoad;
    const revision = wordListRevision;
    pendingLoad = loadWordList().then((entries) => {
      set({ ...(revision === wordListRevision ? { entries } : {}), loaded: true });
    }).finally(() => { pendingLoad = undefined; });
    return pendingLoad;
  },
  setEntries(entries) {
    const kept = normaliseEntries(entries);
    wordListRevision += 1;
    const revision = wordListRevision;
    set({ entries: kept });
    return serializeWordListWrite(async () => {
      // A later edit or an import transaction already includes/reconciles this state; do not let this older snapshot
      // finish after it and overwrite the persisted list.
      if (revision !== wordListRevision) return true;
      return saveWordList(kept);
    });
  },
  setBackground(background) {
    set({ background });
  },
  consumeBackground(snapshot) {
    if (snapshot && get().background === snapshot) set({ background: '' });
  },
}));

export type GlossaryImportApplyResult =
  | { ok: true; entries: WordEntry[]; counts: ReturnType<typeof glossaryImportCounts> }
  | { ok: false; entries: WordEntry[]; error: 'session_busy' | 'persist_failed' };

/** Apply an import against the latest store value and only publish it after persistence succeeds. */
export async function applyGlossaryImport(incoming: unknown, isLocked?: () => boolean): Promise<GlossaryImportApplyResult> {
  return serializeWordListWrite(async () => {
    for (;;) {
      const current = useWordList.getState().entries;
      if (isLocked?.()) return { ok: false, entries: current, error: 'session_busy' };
      const revision = wordListRevision;
      const preview = previewGlossaryImport(current, incoming);
      const counts = glossaryImportCounts(preview);
      if (!counts.added && !counts.updated) return { ok: true, entries: current, counts };

      const saved = await saveWordList(preview.entries);
      if (!saved) return { ok: false, entries: useWordList.getState().entries, error: 'persist_failed' };

      if (revision !== wordListRevision || useWordList.getState().entries !== current) continue;
      wordListRevision += 1;
      useWordList.setState({ entries: preview.entries });
      return { ok: true, entries: preview.entries, counts };
    }
  });
}

/**
 * One entry into a list: appended, or into the entry already written that way: a translation given replaces the one
 * there (the user's latest word on it), and the "often heard as" forms are joined.
 */
function merged(entries: readonly WordEntry[], added: WordEntry): WordEntry[] {
  const targetKey = glossaryLanguageKey(added.targetLanguage);
  const at = entries.findIndex((e) => e.written === added.written && glossaryLanguageKey(e.targetLanguage) === targetKey);
  if (at < 0) return [...entries, added];
  const known = entries[at];
  const heardAs = joinHeard(known.heardAs, added.heardAs);
  const translation = added.translation || known.translation;
  const targetLanguage = translation ? (added.targetLanguage || (added.translation ? undefined : known.targetLanguage)) : undefined;
  const one: WordEntry = {
    written: known.written,
    ...(translation ? { translation } : {}),
    ...(targetLanguage ? { targetLanguage } : {}),
    ...(heardAs ? { heardAs } : {}),
  };
  return entries.map((e, i) => (i === at ? one : e));
}

/** Adds entries, each appended or merged into the one already written that way, with one write. */
export function addWords(entries: readonly WordEntry[]): Promise<boolean> {
  const added = normaliseEntries(entries);
  if (added.length === 0) return Promise.resolve(false);
  return useWordList.getState().setEntries(added.reduce(merged, useWordList.getState().entries));
}

/** Adds one entry: appended, or merged into the entry already written that way. */
export function addWord(entry: WordEntry): Promise<boolean> {
  return addWords([entry]);
}
