import { expect, it, vi } from 'vitest';
import { useProviderStore } from '../../stores/providerStore';
import { useWrittenTranslationStore } from '../../stores/writtenTranslationStore';
import * as transport from '../textModel/desktopTransport';
import { recognizeScreenshot, resolveScreenshotOcrRoute } from './screenshotOcr';
import type { WrittenProvider } from './models';

it('switches the OCR destination, model and authorization together for all three text providers', async () => {
  const accounts = useProviderStore.getState();
  const settings = useWrittenTranslationStore.getState();
  const pair = { source: 'en', target: 'zh' };
  const requests: transport.TextModelIpcRequest[] = [];
  const send = vi.spyOn(transport, 'platformScreenshotOcrTransport').mockImplementation((provider, baseUrl) =>
    transport.desktopScreenshotOcrTransport(async (_channel, args) => {
      requests.push(args as transport.TextModelIpcRequest);
      return { status: 200, body: JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'ABC' } }] }) };
    }, provider, baseUrl));
  try {
    useProviderStore.setState({ entries: {
      qwen_livetranslate: { settings: { connection: 'bailian-cn' }, credentials: { apiKey: 'test-bailian' }, pair },
      openai_text: { settings: {}, credentials: { apiKey: 'test-openai' }, pair },
      openai_compatible: { settings: {}, credentials: { baseUrl: 'http://127.0.0.1:9250/v1/chat/completions/' }, pair },
    } });
    const cases: Array<[WrittenProvider, string, string, string | undefined]> = [
      ['bailian', 'qwen3.5-ocr', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'Bearer test-bailian'],
      ['openai', 'gpt-4.1-mini', 'https://api.openai.com/v1', 'Bearer test-openai'],
      ['openai_compatible', 'local-vision', 'http://127.0.0.1:9250/v1', undefined],
    ];
    for (const [provider, model, baseUrl, auth] of cases) {
      settings.setProvider(provider);
      settings.setOcrModel(model);
      const selected = useWrittenTranslationStore.getState();
      const preview = await resolveScreenshotOcrRoute(selected.provider);
      expect(preview.baseUrl).toBe(baseUrl);
      const text = await recognizeScreenshot('data:image/png;base64,AA==', new AbortController().signal,
        selected.ocrModel, selected.provider, preview.baseUrl);
      expect(text).toBe('ABC');
      const request = requests[requests.length - 1];
      expect(request).toMatchObject({ baseUrl, screenshotOcrProvider: provider, path: '/chat/completions' });
      expect(JSON.parse(request.body!).model).toBe(model);
      expect(request.headers.authorization).toBe(auth);
    }
    expect(requests).toHaveLength(3);
  } finally {
    send.mockRestore();
    useProviderStore.setState(accounts, true);
    useWrittenTranslationStore.setState(settings, true);
  }
});
