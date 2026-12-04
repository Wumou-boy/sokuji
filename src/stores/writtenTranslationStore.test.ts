import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranslateWrittenRequest } from '../lib/writtenTranslation/service';
import { useProviderStore } from './providerStore';

const f = vi.hoisted(() => ({
  call: vi.fn<(request: TranslateWrittenRequest) => Promise<string>>(),
  record: vi.fn(), save: vi.fn(),
}));
vi.mock('../lib/writtenTranslation/service', () => ({
  defaultWrittenModel: () => 'qwen-mt-flash',
  writtenLanguages: () => ['zh', 'en', 'ja', 'de', 'fr', 'ko'],
  translateWritten: f.call,
}));
vi.mock('../lib/usage/ledger', () => ({ recordUsage: f.record }));
vi.mock('../lib/history/port', () => ({ historyPort: () => ({ saveWritten: f.save }) }));
import { useWrittenTranslationStore as store } from './writtenTranslationStore';

const english = 'This is a sufficiently long English sentence for reliable language detection.';
const usage = { provider: 'bailian-workspace-beijing', model: 'reported-qwen-mt', inputTokens: 9, outputTokens: 2 };
let providerEntriesBeforeTest: ReturnType<typeof useProviderStore.getState>['entries'];

beforeEach(() => {
  providerEntriesBeforeTest = useProviderStore.getState().entries;
  vi.clearAllMocks();
  localStorage.clear();
  const state = store.getState();
  state.stop('agent');
  for (const card of state.cards) state.removeCard(card.id);
  state.clear();
  useProviderStore.setState({ entries: { ...providerEntriesBeforeTest, openai_compatible: {
    settings: {}, credentials: { baseUrl: 'https://test-endpoint.example/v1', apiKey: 'test-key' },
    pair: { source: 'en', target: 'zh' },
  } as never } });
  state.setProvider('bailian');
  state.setModel('qwen-mt-flash');
  state.setSource('auto');
  state.setTarget('zh');
  store.setState({ lastCompleted: null, apiPhase: 'idle', apiError: null, phase: 'idle', result: '', text: '', cards: [] });
});

afterEach(() => useProviderStore.setState({ entries: providerEntriesBeforeTest }));

describe('written translation cards', () => {
  it('migrates the old shared OCR option to Bailian and remembers both models per provider across restarts', async () => {
    localStorage.setItem('aed.written.preferences.v1', JSON.stringify({
      provider: 'openai_compatible', source: 'en', target: 'zh', models: { openai_compatible: 'company-model' },
      ocrModel: 'qwen3.5-ocr',
    }));
    vi.resetModules();
    const { useWrittenTranslationStore: upgraded } = await import('./writtenTranslationStore');
    expect(upgraded.getState()).toMatchObject({ provider: 'openai_compatible', source: 'en', target: 'zh', model: 'company-model', ocrModel: '' });
    upgraded.getState().setOcrModel('company/vision');
    upgraded.getState().setProvider('bailian');
    expect(upgraded.getState().ocrModel).toBe('qwen3.5-ocr');
    upgraded.getState().setProvider('openai');
    expect(upgraded.getState().ocrModel).toBe('gpt-4o-mini');
    upgraded.getState().setOcrModel('gpt-4.1-mini');
    upgraded.getState().setModel('text-choice');
    vi.resetModules();
    const { useWrittenTranslationStore: reopened } = await import('./writtenTranslationStore');
    expect(reopened.getState()).toMatchObject({ provider: 'openai', model: 'text-choice', ocrModel: 'gpt-4.1-mini' });
    reopened.getState().setProvider('openai_compatible');
    expect(reopened.getState()).toMatchObject({ provider: 'openai_compatible', model: 'company-model', ocrModel: 'company/vision' });
  });

  it('creates one in-memory card per explicit success, snapshots usage, and resets the draft', async () => {
    f.call.mockImplementationOnce(async (request) => {
      request.onText('streamed partial');
      request.onUsage(usage);
      request.onUsage(usage);
      return '测试译文';
    });
    const state = store.getState();
    state.setText(english);
    await state.translate();

    expect(store.getState()).toMatchObject({ text: '', result: '', phase: 'idle', stale: false, cards: [
      { text: english, result: '测试译文', source: 'en', sourceDetected: 'en', target: 'zh',
        provider: 'bailian-workspace-beijing', model: 'reported-qwen-mt', inputTokens: 9, outputTokens: 2, saved: false },
    ] });
    expect(f.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ activity: 'text-translation', billableTokens: 11 }));
    expect(f.save).not.toHaveBeenCalled();
    expect(localStorage.getItem('aed.written.preferences.v1')).toBeNull();
  });

  it('allows the same text to be explicitly translated into a second card', async () => {
    f.call.mockResolvedValueOnce('第一次').mockResolvedValueOnce('第二次');
    store.getState().setText(english);
    await store.getState().translate();
    store.getState().setText(english);
    await store.getState().translate();
    expect(f.call).toHaveBeenCalledTimes(2);
    expect(store.getState().cards.map(({ text, result }) => ({ text, result }))).toEqual([
      { text: english, result: '第一次' }, { text: english, result: '第二次' },
    ]);
  });

  it('keeps failures and cancellations out of cards and allows retry', async () => {
    f.call.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async (request) => {
      request.onText('partial');
      store.getState().stop();
      return 'late result';
    }).mockResolvedValueOnce('retry result');
    store.getState().setText(english);
    await store.getState().translate();
    expect(store.getState()).toMatchObject({ phase: 'error', text: english, cards: [] });
    await store.getState().translate();
    expect(store.getState()).toMatchObject({ phase: 'cancelled', text: english, cards: [] });
    await store.getState().translate();
    expect(store.getState().cards.map((card) => card.result)).toEqual(['retry result']);
    expect(f.record).not.toHaveBeenCalled();
  });

  it('aborts a draft when swapping direction, lets the new direction run, and ignores a late old response', async () => {
    const requests: TranslateWrittenRequest[] = [];
    const resolvers: Array<(value: string) => void> = [];
    f.call.mockImplementation((request) => {
      requests.push(request);
      return new Promise((resolve) => resolvers.push(resolve));
    });
    store.getState().setSource('en');
    store.getState().setTarget('zh');
    store.getState().setText(english);

    const oldRequest = store.getState().translate();
    store.getState().swap();
    expect(requests[0].signal.aborted).toBe(true);
    expect(store.getState()).toMatchObject({ source: 'zh', target: 'en', phase: 'idle', text: english });

    const newRequest = store.getState().translate();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ source: 'zh', target: 'en' });

    resolvers[0]('late old direction');
    await oldRequest;
    expect(store.getState().cards).toEqual([]);
    expect(store.getState().text).toBe(english);

    resolvers[1]('new direction result');
    await newRequest;
    expect(store.getState().cards.map(({ source, target, result }) => ({ source, target, result }))).toEqual([
      { source: 'zh', target: 'en', result: 'new direction result' },
    ]);
  });

  it('keeps CLI text and result separate from the page draft and deduplicates an identical CLI retry', async () => {
    f.call.mockImplementationOnce(async (request) => { request.onUsage(usage); return 'CLI result'; });
    store.getState().setText('unsent page draft');
    store.getState().setSource('de');
    await store.getState().translateRequest({ text: english, source: 'en', target: 'zh' });
    await store.getState().translateRequest({ text: english, source: 'en', target: 'zh' });
    expect(f.call).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ text: 'unsent page draft', source: 'de', target: 'zh', apiPhase: 'done' });
    expect(store.getState().lastCompleted).toMatchObject({ text: english, result: 'CLI result', inputTokens: 9, outputTokens: 2 });
    expect(store.getState().cards).toHaveLength(1);
    expect(f.record).toHaveBeenCalledOnce();
  });

  it('clears the prior Agent error when a successful request is served from cache', async () => {
    const request = { text: 'A valid request that can be cached.', source: 'en', target: 'zh' };
    f.call.mockResolvedValueOnce('cached translation');
    store.setState({ provider: 'openai_compatible', model: 'same-model' });

    await store.getState().translateRequest(request);
    await store.getState().translateRequest({ text: 'invalid request', source: 'en', target: 'en' });
    expect(store.getState()).toMatchObject({ apiPhase: 'error', apiError: 'invalidLanguages' });

    await store.getState().translateRequest(request);
    expect(f.call).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ apiPhase: 'done', apiError: null, lastCompleted: { result: 'cached translation' } });
  });

  it('keys compatible Agent translations by base URL without storing the API key', async () => {
    const request = { text: 'Translate against the selected endpoint.', source: 'en', target: 'zh' };
    const originalEntries = useProviderStore.getState().entries;
    const compatibleEntry = (baseUrl: string) => ({
      settings: {}, credentials: { baseUrl, apiKey: 'plaintext-secret-for-test' },
      pair: { source: 'en', target: 'zh' },
    });
    useProviderStore.setState({ entries: { ...originalEntries, openai_compatible: compatibleEntry('https://endpoint-a.example/v1') } as never });
    store.setState({ provider: 'openai_compatible', model: 'same-model' });
    f.call.mockImplementation(async () => `translated by ${useProviderStore.getState().entries.openai_compatible?.credentials.baseUrl}`);

    await store.getState().translateRequest(request);
    useProviderStore.setState({ entries: { ...useProviderStore.getState().entries, openai_compatible: compatibleEntry('https://endpoint-b.example/v1') } as never });
    await store.getState().translateRequest(request);

    expect(f.call).toHaveBeenCalledTimes(2);
    expect(store.getState().lastCompleted?.result).toContain('endpoint-b.example');
    expect(store.getState().cards[0].key).toContain('https://endpoint-a.example/v1');
    expect(store.getState().cards[0].key).not.toContain('plaintext-secret-for-test');
  });

  it('does not use a valid cached translation when the same route is changed to an invalid URL', async () => {
    const request = { text: 'Same endpoint path, invalid address.', source: 'en', target: 'zh' };
    const originalEntries = useProviderStore.getState().entries;
    const compatibleEntry = (baseUrl: string) => ({
      settings: {}, credentials: { baseUrl, apiKey: 'plaintext-secret-for-test' },
      pair: { source: 'en', target: 'zh' },
    });
    useProviderStore.setState({ entries: { ...originalEntries, openai_compatible: compatibleEntry('https://endpoint-a.example/v1') } as never });
    store.setState({ provider: 'openai_compatible', model: 'same-model' });
    f.call.mockResolvedValueOnce('valid endpoint translation').mockRejectedValueOnce(Object.assign(new Error('invalid address'), { code: 'credentials' }));

    await store.getState().translateRequest(request);
    useProviderStore.setState({ entries: { ...useProviderStore.getState().entries, openai_compatible: compatibleEntry('https://user:password@endpoint-a.example/v1?token=query-secret#fragment') } as never });
    await store.getState().translateRequest(request);

    expect(f.call).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ apiPhase: 'error', apiError: 'credentials', lastCompleted: { result: 'valid endpoint translation' } });
    expect(store.getState().cards[0].key).not.toMatch(/password|query-secret|fragment|plaintext-secret-for-test/);
  });

  it('does not cancel or replace an active Agent request when a different request arrives', async () => {
    let finish!: (value: string) => void;
    f.call.mockImplementation((request) => new Promise((resolve) => {
      expect(request.signal.aborted).toBe(false);
      finish = resolve;
    }));
    store.setState({ provider: 'openai_compatible', model: 'same-model' });

    const active = store.getState().translateRequest({ text: 'First agent request.', source: 'en', target: 'zh' });
    await store.getState().translateRequest({ text: 'Second agent request.', source: 'en', target: 'zh' });
    expect(f.call).toHaveBeenCalledOnce();
    finish('first translation');
    await active;
    expect(store.getState().cards.map(({ text, result }) => ({ text, result }))).toEqual([
      { text: 'First agent request.', result: 'first translation' },
    ]);
  });

  it('does not reuse a cache key made before a compatible endpoint is loaded', async () => {
    const request = { text: 'Request before route load.', source: 'en', target: 'zh' };
    const entries = { ...useProviderStore.getState().entries };
    delete entries.openai_compatible;
    useProviderStore.setState({ entries });
    store.setState({ provider: 'openai_compatible', model: 'same-model' });
    f.call.mockResolvedValueOnce('first endpoint result').mockResolvedValueOnce('loaded endpoint result');

    await store.getState().translateRequest(request);
    expect(store.getState().cards[0].key).toContain('unresolved:');
    useProviderStore.setState({ entries: { ...entries, openai_compatible: {
      settings: {}, credentials: { baseUrl: 'https://new-endpoint.example/v1', apiKey: 'secret' },
      pair: { source: 'en', target: 'zh' },
    } as never } });
    await store.getState().translateRequest(request);

    expect(f.call).toHaveBeenCalledTimes(2);
    expect(store.getState().lastCompleted?.result).toBe('loaded endpoint result');
  });

  it('runs a CLI request and a page translation concurrently without aborting either', async () => {
    const requests: TranslateWrittenRequest[] = [];
    const resolvers: Array<(value: string) => void> = [];
    f.call.mockImplementation((request) => { requests.push(request); return new Promise((resolve) => resolvers.push(resolve)); });
    store.getState().setText(english);
    const cli = store.getState().translateRequest({ text: 'CLI source text', source: 'en', target: 'zh' });
    const page = store.getState().translate();
    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(false);
    expect(requests[1].signal.aborted).toBe(false);
    resolvers[0]('CLI translation');
    resolvers[1]('Page translation');
    await Promise.all([cli, page]);
    expect(store.getState().cards.map((card) => card.result)).toEqual(['CLI translation', 'Page translation']);
  });

  it('saves a selected card once and attaches an async outcome by id after new cards are added', async () => {
    f.call.mockResolvedValueOnce('first result').mockResolvedValueOnce('second result');
    store.getState().setText(english);
    await store.getState().translate();
    const firstId = store.getState().cards[0].id;
    let finish!: () => void;
    f.save.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const saving = store.getState().saveCard(firstId);
    await store.getState().saveCard(firstId);
    store.getState().setText('A second long enough English request to translate.');
    await store.getState().translate();
    expect(f.save).toHaveBeenCalledOnce();
    finish();
    await saving;
    expect(store.getState().cards.map(({ saved }) => saved)).toEqual([true, false]);
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ original: english, result: 'first result' }));
  });

  it('does not resurrect a card removed while its explicit save is in flight', async () => {
    f.call.mockResolvedValueOnce('saved candidate');
    store.getState().setText(english);
    await store.getState().translate();
    const id = store.getState().cards[0].id;
    let finish!: () => void;
    f.save.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const saving = store.getState().saveCard(id);
    store.getState().removeCard(id);
    finish();
    await saving;
    expect(store.getState()).toMatchObject({ cards: [], lastCompleted: null, apiPhase: 'idle' });
  });

  it('reverses a card into an empty draft only, keeps the card, and can translate it again', async () => {
    f.call.mockResolvedValueOnce('你好').mockResolvedValueOnce('Hello again');
    store.getState().setText(english);
    await store.getState().translate();
    const id = store.getState().cards[0].id;
    expect(store.getState().reverseCard(id)).toBe(true);
    expect(store.getState()).toMatchObject({ text: '你好', source: 'zh', target: 'en', cards: [{ id }] });
    await store.getState().translate();
    expect(store.getState().cards.map((card) => card.result)).toEqual(['你好', 'Hello again']);
  });

  it('does not reverse into a nonempty draft or a card with an unresolved auto source', async () => {
    f.call.mockResolvedValueOnce('译文');
    store.getState().setText('Guten Morgen');
    await store.getState().translate();
    const id = store.getState().cards[0].id;
    store.getState().setText('keep this draft');
    expect(store.getState().reverseCard(id)).toBe(false);
    store.getState().clear();
    expect(store.getState().reverseCard(id)).toBe(false);
    expect(store.getState().cards).toHaveLength(1);
  });

  it('swaps the language selector for the current draft without using a prior card result', () => {
    const state = store.getState();
    state.setSource('en');
    state.setTarget('ja');
    state.setText('keep this exact draft');
    state.swap();
    expect(store.getState()).toMatchObject({ source: 'ja', target: 'en', text: 'keep this exact draft', cards: [], error: null });
    expect(f.call).not.toHaveBeenCalled();
  });

  it('requires a reliable source when swapping an auto source in an empty or ambiguous draft', () => {
    store.getState().swap();
    expect(store.getState().error).toBe('chooseSource');
    store.getState().setText('Guten Morgen');
    store.getState().swap();
    expect(store.getState()).toMatchObject({ source: 'auto', target: 'zh', text: 'Guten Morgen', error: 'chooseSource' });
  });

  it('clears only the current draft and inherits the selected language pair and provider', async () => {
    f.call.mockResolvedValueOnce('result');
    store.getState().setProvider('openai');
    store.getState().setSource('en');
    store.getState().setTarget('ja');
    store.getState().setText('private text');
    await store.getState().translate();
    store.getState().setText('next draft');
    store.getState().clear();
    expect(store.getState()).toMatchObject({ text: '', source: 'en', target: 'ja', provider: 'openai', cards: [{ text: 'private text' }] });
  });
});
