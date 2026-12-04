import { expect, it, vi } from 'vitest';
import { useProviderStore } from '../../stores/providerStore';
import { useWordList } from '../words/list';
import { platformTextModelStream } from '../textModel/desktopStream';
import { translateWritten } from './service';
import { useWrittenTranslationStore } from '../../stores/writtenTranslationStore';

vi.mock('../textModel/desktopTransport', () => ({ platformTextModelTransport: () => vi.fn() }));
vi.mock('../textModel/desktopStream', () => ({ platformTextModelStream: vi.fn() }));

it('delivers a saved regional glossary entry through the Bailian translation service', async () => {
  const oldWords = useWordList.getState();
  const oldProviders = useProviderStore.getState();
  try {
    useWordList.setState({ loaded: true, background: 'A weekly meeting.', entries: [
      { written: 'NeonRiver', translation: '霓虹河', targetLanguage: 'zh-TW' },
      { written: 'NeonRiver', translation: '另一译名', targetLanguage: 'zh-CN' },
    ] });
    useProviderStore.setState({ entries: { qwen_livetranslate: {
      settings: { connection: 'bailian-cn' }, credentials: { apiKey: 'test-only' }, pair: { source: 'en', target: 'zh' },
    } } });
    vi.mocked(platformTextModelStream).mockImplementation(async (request, _signal, onChunk) => {
      expect(JSON.parse(request.body!).translation_options).toMatchObject({
        target_lang: 'Traditional Chinese', terms: [{ source: 'NeonRiver', target: '霓虹河' }],
      });
      expect(JSON.stringify(JSON.parse(request.body!))).not.toContain('A weekly meeting.');
      onChunk('data: {"choices":[{"delta":{"content":"霓虹河"}}]}\n\ndata: [DONE]\n');
      return { status: 200, body: '' };
    });
    await expect(translateWritten({
      text: 'NeonRiver', source: 'en', target: 'zh_TW', provider: 'bailian', model: 'qwen-mt-flash',
      signal: new AbortController().signal, onText: vi.fn(), onUsage: vi.fn(),
    })).resolves.toBe('霓虹河');
  } finally {
    useWordList.setState(oldWords, true);
    useProviderStore.setState(oldProviders, true);
  }
});

it('uses the chosen text model on the wire even when the OCR model changes', async () => {
  const original = useWrittenTranslationStore.getState();
  const providers = useProviderStore.getState();
  const words = useWordList.getState();
  try {
    useWordList.setState({ loaded: true, entries: [] });
    useProviderStore.setState({ entries: { qwen_livetranslate: {
      settings: { connection: 'bailian-cn' }, credentials: { apiKey: 'test-only' }, pair: { source: 'en', target: 'zh' },
    } } });
    vi.mocked(platformTextModelStream).mockImplementation(async (request, _signal, onChunk) => {
      expect(JSON.parse(request.body!).model).toBe('qwen-mt-plus');
      onChunk('data: {"choices":[{"delta":{"content":"译文"}}]}\n\ndata: [DONE]\n');
      return { status: 200, body: '' };
    });
    original.setProvider('bailian');
    original.setModel('qwen-mt-plus');
    original.setOcrModel('qwen3.5-ocr');
    original.setText('Sample text from an image');
    await original.translate();
    expect(useWrittenTranslationStore.getState().lastCompleted).toMatchObject({ model: 'qwen-mt-plus', result: '译文' });
  } finally {
    useProviderStore.setState(providers, true);
    useWordList.setState(words, true);
    useWrittenTranslationStore.setState(original, true);
  }
});
