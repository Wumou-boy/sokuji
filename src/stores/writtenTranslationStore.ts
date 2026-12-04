import { create } from 'zustand';
import { detectAll } from 'tinyld';
import { historyPort } from '../lib/history/port';
import { recordUsage } from '../lib/usage/ledger';
import { defaultWrittenModel, translateWritten, writtenLanguages, type WrittenProvider } from '../lib/writtenTranslation/service';
import { compatibleAddressProblem, normaliseBaseUrl } from '../lib/textModel/address';
import { getAppVersion } from '../utils/conversationExport';
import { useProviderStore } from './providerStore';
import { isBailianTextModel, WRITTEN_PROVIDERS } from '../lib/writtenTranslation/models';
import { isValidScreenshotOcrModel, normalizeScreenshotOcrModelId } from '../lib/writtenTranslation/screenshotModels';

type Phase = 'idle' | 'running' | 'done' | 'swapped' | 'cancelled' | 'error';
type ProviderModels = Partial<Record<WrittenProvider, string>>;
type Prefs = { provider: WrittenProvider; source: string; target: string; models: ProviderModels; ocrModels: ProviderModels };
const PREFS = 'aed.written.preferences.v1';
export const WRITTEN_INPUT_LIMIT = 16000;
function loadPrefs(): Prefs {
  const defaults: Prefs = { provider: 'bailian', source: 'auto', target: 'zh', models: {}, ocrModels: {} };
  try {
    const p = JSON.parse(globalThis.localStorage?.getItem(PREFS) ?? 'null');
    if (!p || !WRITTEN_PROVIDERS.includes(p.provider)) return defaults;
    const models: Prefs['models'] = {};
    const ocrModels: ProviderModels = {};
    for (const id of WRITTEN_PROVIDERS) {
      const model = p.models?.[id];
      if (typeof model === 'string' && (id !== 'bailian' || isBailianTextModel(model))) models[id] = model;
      // Before V0.5.6 screenshots always used Bailian, including when the text provider was OpenAI.
      const saved = p.ocrModels?.[id] ?? (id === 'bailian' ? p.ocrModel : undefined);
      if (isValidScreenshotOcrModel(id, saved)) ocrModels[id] = saved.trim();
    }
    const provider: WrittenProvider = p.provider;
    const langs = writtenLanguages(provider, models[provider]);
    return { provider, source: langs.includes(p.source) ? p.source : 'auto', target: langs.includes(p.target) ? p.target : 'zh', models, ocrModels };
  } catch { return defaults; }
}

interface WrittenState {
  provider: WrittenProvider; model: string; source: string; target: string;
  ocrModel: string; setOcrModel(value: string): void;
  text: string; result: string; phase: Phase; stale: boolean; saved: boolean; error: string | null;
  cards: WrittenTranslationCard[]; lastCompleted: WrittenTranslationCard | null; apiPhase: Phase; apiError: string | null;
  /** Locally detected source only when the active model explicitly supports that language. */
  sourceDetected: string | null;
  inputTokens: number | null; outputTokens: number | null;
  setProvider(value: WrittenProvider): void; setModel(value: string): void; setSource(value: string): void;
  setTarget(value: string): void; setText(value: string): void;
  stop(channel?: 'draft' | 'agent'): void; clear(): void; swap(): void; translate(): Promise<void>; translateRequest(request: { text: string; source?: string; target?: string }): Promise<void>;
  retranslate(): Promise<void>; save(): Promise<void>; saveCard(id: string): Promise<void>; reverseCard(id: string): boolean; removeCard(id: string): void;
}

export interface WrittenTranslationCard {
  id: string; at: number; key: string; provider: string; model: string; text: string;
  source: string; sourceDetected: string | null; target: string; result: string;
  inputTokens: number | null; outputTokens: number | null;
  saved: boolean; saveError: string | null;
}
type CompletedTranslation = WrittenTranslationCard;

function routeIdentity(provider: WrittenProvider): string | null {
  if (provider === 'openai') return 'https://api.openai.com/v1';
  const entries = useProviderStore.getState().entries;
  if (provider === 'openai_compatible') {
    const baseUrl = entries.openai_compatible?.credentials.baseUrl;
    if (typeof baseUrl !== 'string' || !baseUrl.trim()) return null;
    if (compatibleAddressProblem(baseUrl)) return null;
    try {
      const url = new URL(normaliseBaseUrl(baseUrl));
      return `${url.origin}${url.pathname}`;
    } catch {
      return null;
    }
  }
  const settings = entries.qwen_livetranslate?.settings as { connection?: unknown; workspaceId?: unknown } | undefined;
  return JSON.stringify([settings?.connection ?? null, settings?.workspaceId ?? null]);
}

function requestKey(request: { text: string; source: string; target: string; provider: WrittenProvider; model: string }): string {
  // Route identity deliberately excludes credentials, especially plaintext API keys.
  const route = routeIdentity(request.provider);
  return JSON.stringify([request.text, request.source, request.target, request.provider, request.model.trim(), route ?? `unresolved:${crypto.randomUUID()}`]);
}

function detectedSupportedSource(text: string, provider: WrittenProvider, model: string): string | null {
  const normalized = text.normalize('NFKC')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/\b[A-Z][A-Z\d_-]+\b/g, ' ')
    .trim();
  const letters = normalized.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 4) return null;
  const han = normalized.match(/\p{Script=Han}/gu)?.length ?? 0;
  const kanaCount = normalized.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  const kana = kanaCount > 0;
  const latinLetters = normalized.match(/\p{Script=Latin}/gu)?.length ?? 0;

  // One stray kana in a mostly Latin sentence can dominate tinyld's score.
  // Only treat Japanese script as decisive when it is a meaningful share of
  // the text; Han-only snippets stay ambiguous between Chinese and Japanese.
  if (kana && latinLetters >= 4 && (kanaCount < 2 || kanaCount / letters < 0.2)) return null;
  if (han > 0 && !kana && han < 6) return null;
  // Short Latin greetings are often indistinguishable across languages even
  // when a detector returns a winner, so require enough text to support it.
  if (latinLetters > 0 && latinLetters === letters && letters < 16) return null;

  const [best, next] = detectAll(normalized);
  if (!best || best.accuracy < 0.6 || (next && best.accuracy - next.accuracy < 0.2)) return null;
  if (best.lang === 'ja' && !kana) return null;
  if (best.lang === 'zh' && (han < 6 || kana)) return null;
  return writtenLanguages(provider, model).includes(best.lang) ? best.lang : null;
}

export const useWrittenTranslationStore = create<WrittenState>((set, get) => {
  const prefs = loadPrefs();
  const active: Partial<Record<'draft' | 'agent', AbortController>> = {};
  const saving = new Set<string>();
  function persistPrefs() {
    const { provider, source, target, model, ocrModel } = get();
    prefs.models[provider] = model;
    prefs.ocrModels[provider] = ocrModel;
    try { globalThis.localStorage?.setItem(PREFS, JSON.stringify({ provider, source, target, models: prefs.models, ocrModels: prefs.ocrModels })); } catch { /* preferences are optional */ }
  }
  function abort() {
    const pending = active.draft;
    delete active.draft;
    pending?.abort();
  }
  function change(patch: Partial<WrittenState>, persist = false) {
    abort();
    set({ stale: !!get().result, phase: 'idle', saved: false, error: null, sourceDetected: null, inputTokens: null, outputTokens: null, ...patch });
    if (persist) persistPrefs();
  }
  return {
    provider: prefs.provider, model: prefs.models[prefs.provider] ?? defaultWrittenModel(prefs.provider),
    ocrModel: normalizeScreenshotOcrModelId(prefs.ocrModels[prefs.provider], prefs.provider),
    setOcrModel(value) {
      const { provider, ocrModel } = get();
      if (value === ocrModel) return;
      if (!isValidScreenshotOcrModel(provider, value) && !(provider === 'openai_compatible' && value === '')) return;
      set({ ocrModel: value });
      persistPrefs();
    },
    source: prefs.source, target: prefs.target, text: '', result: '', stale: false, saved: false, phase: 'idle',
    cards: [], lastCompleted: null, apiPhase: 'idle', apiError: null,
    inputTokens: null, outputTokens: null, error: null, sourceDetected: null,
    setText(text) { if (text !== get().text) change({ text }); },
    setSource(source) { if (source !== get().source) change({ source }, true); },
    setTarget(target) { if (target !== get().target) change({ target }, true); },
    setModel(model) {
      const s = get();
      if (model === s.model || (s.provider === 'bailian' && !isBailianTextModel(model))) return;
      const langs = writtenLanguages(s.provider, model);
      change({ model, source: langs.includes(s.source) ? s.source : 'auto', target: langs.includes(s.target) ? s.target : 'zh' }, true);
    },
    setProvider(provider) {
      if (provider === get().provider || !WRITTEN_PROVIDERS.includes(provider)) return;
      const model = prefs.models[provider] ?? defaultWrittenModel(provider);
      const langs = writtenLanguages(provider, model);
      const { source, target } = get();
      change({ provider, model, ocrModel: normalizeScreenshotOcrModelId(prefs.ocrModels[provider], provider),
        source: langs.includes(source) ? source : 'auto', target: langs.includes(target) ? target : 'zh' }, true);
    },
    clear() { change({ text: '', result: '', stale: false, sourceDetected: null }); },
    stop(channel = 'draft') {
      const pending = active[channel];
      if (pending) {
        delete active[channel];
        pending.abort();
        if (channel === 'draft') set({ phase: 'cancelled' }); else set({ apiPhase: 'cancelled', apiError: null });
      }
    },
    swap() {
      const s = get();
      const source = s.source === 'auto' ? detectedSupportedSource(s.text, s.provider, s.model) : s.source;
      if (!source || !writtenLanguages(s.provider, s.model).includes(source) || !writtenLanguages(s.provider, s.model).includes(s.target)) {
        set({ error: 'chooseSource' }); return;
      }
      abort();
      set({ source: s.target, target: source, result: '', sourceDetected: null, inputTokens: null, outputTokens: null,
        phase: 'idle', stale: false, error: null, saved: false });
      persistPrefs();
    },
    async translate() { return runTranslation({ force: true, channel: 'draft' }); },
    async translateRequest(request) {
      const state = get();
      const source = request.source ?? state.source;
      const target = request.target ?? state.target;
      const key = requestKey({ text: request.text, source, target, provider: state.provider, model: state.model });
      if (active.agent) return;
      if (get().lastCompleted?.key === key) {
        set({ apiPhase: 'done', apiError: null });
        return;
      }
      await runTranslation({ force: false, channel: 'agent', request: { text: request.text, source, target }, key });
    },
    async retranslate() { return runTranslation({ force: true, channel: 'draft' }); },
    async save() {
      const run = get().lastCompleted;
      if (run) return get().saveCard(run.id);
    },
    async saveCard(id) {
      const card = get().cards.find((item) => item.id === id);
      if (!card || card.saved || saving.has(card.id)) return;
      saving.add(card.id);
      try {
        const port = historyPort();
        if (!port.saveWritten) throw new Error();
        await port.saveWritten({ id: card.id, startedAt: card.at, provider: card.provider, model: card.model,
          source: card.source, target: card.target, original: card.text, result: card.result,
          inputTokens: card.inputTokens, outputTokens: card.outputTokens, appVersion: getAppVersion() ?? '' });
        updateCard(id, { saved: true, saveError: null });
      } catch {
        updateCard(id, { saveError: 'saveFailed' });
      } finally { saving.delete(id); }
    },
    reverseCard(id) {
      const s = get();
      const card = s.cards.find((item) => item.id === id);
      if (!card || s.text.trim()) return false;
      const source = card.source === 'auto' ? card.sourceDetected : card.source;
      if (!source || source === 'auto') return false;
      const langs = writtenLanguages(s.provider, s.model);
      if (!langs.includes(card.target) || !langs.includes(source)) return false;
      abort();
      set({ text: card.result, result: '', source: card.target, target: source, phase: 'idle', stale: false, saved: false,
        error: null, sourceDetected: null, inputTokens: null, outputTokens: null });
      persistPrefs();
      return true;
    },
    removeCard(id) {
      const cards = get().cards.filter((card) => card.id !== id);
      if (cards.length === get().cards.length) return;
      const removedLatest = get().lastCompleted?.id === id;
      const lastCompleted = removedLatest ? cards[cards.length - 1] ?? null : get().lastCompleted;
      set({ cards, lastCompleted, ...(removedLatest && !active.agent ? { apiPhase: lastCompleted ? 'done' : 'idle', apiError: null } : {}) });
    },
  };

  function updateCard(id: string, patch: Partial<WrittenTranslationCard>) {
    const cards = get().cards.map((card) => card.id === id ? { ...card, ...patch } : card);
    const lastCompleted = get().lastCompleted?.id === id ? cards.find((card) => card.id === id) ?? get().lastCompleted : get().lastCompleted;
    set({ cards, lastCompleted: lastCompleted ?? null });
  }

  async function runTranslation(options: { force: boolean; channel: 'draft' | 'agent'; request?: { text: string; source: string; target: string }; key?: string }): Promise<void> {
    if (active[options.channel]) return;
    const state = get();
    const { provider, model } = state;
    const { text, source, target } = options.request ?? state;
    const langs = writtenLanguages(provider, model);
    const invalid = !text.trim() ? 'empty' : Array.from(text).length > WRITTEN_INPUT_LIMIT ? 'tooLong'
      : !langs.includes(target) || (source !== 'auto' && !langs.includes(source)) || source === target ? 'invalidLanguages'
        : !model.trim() ? 'missingModel' : null;
    if (invalid) {
      if (options.channel === 'draft') set({ phase: 'error', error: invalid });
      else set({ apiPhase: 'error', apiError: invalid });
      return;
    }
    const key = options.key ?? requestKey({ text, source, target, provider, model });
    if (!options.force && get().lastCompleted?.key === key) return;
    const controller = new AbortController();
    active[options.channel] = controller;
    let billedProvider: string = provider;
    let billedModel = model.trim();
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let reported = false;
    const at = Date.now();
    if (options.channel === 'draft') set({ phase: 'running', result: '', stale: false, saved: false, error: null, sourceDetected: null, inputTokens: null, outputTokens: null });
    else set({ apiPhase: 'running', apiError: null });
    try {
      const result = await translateWritten({ text, source, target, provider, model: model.trim(), signal: controller.signal,
        onText(result) { if (active[options.channel] === controller && options.channel === 'draft') set({ result }); },
        onUsage(usage) {
          if (reported) return;
          reported = true;
          billedProvider = usage.provider;
          billedModel = usage.model;
          inputTokens = usage.inputTokens;
          outputTokens = usage.outputTokens;
          recordUsage({ activity: 'text-translation', provider: usage.provider, model: usage.model, inputTokens, outputTokens,
            billableTokens: inputTokens + outputTokens });
          if (active[options.channel] === controller && options.channel === 'draft') set({ inputTokens, outputTokens });
        },
      });
      if (active[options.channel] !== controller) return;
      if (!result.trim()) throw new Error('emptyResult');
      const sourceDetected = source === 'auto' ? detectedSupportedSource(text, provider, model) : null;
      const card: CompletedTranslation = { id: crypto.randomUUID(), at, key, provider: billedProvider, model: billedModel,
        source: sourceDetected ?? source, sourceDetected, target, text, result, inputTokens, outputTokens, saved: false, saveError: null };
      set((current) => ({ cards: [...current.cards, card], lastCompleted: card,
        apiPhase: options.channel === 'agent' ? 'done' : active.agent ? current.apiPhase : 'done',
        apiError: options.channel === 'agent' ? null : active.agent ? current.apiError : null,
        ...(options.channel === 'draft' ? { phase: 'idle' as const, text: '', result: '', sourceDetected: null, inputTokens: null, outputTokens: null, stale: false, saved: false, error: null } : {}) }));
    } catch (error) {
      if (active[options.channel] === controller) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
        const message = code === 'credentials' ? 'credentials' : code === 'truncated' ? 'incomplete'
          : error instanceof Error && error.message === 'emptyResult' ? 'emptyResult' : 'requestFailed';
        if (options.channel === 'draft') set({ phase: 'error', error: message });
        else set({ apiPhase: 'error', apiError: message });
      }
    } finally {
      if (active[options.channel] === controller) delete active[options.channel];
    }
  }
});
