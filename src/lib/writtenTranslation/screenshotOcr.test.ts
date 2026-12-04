import { afterEach, describe, expect, it, vi } from 'vitest';
import { recognizeScreenshot, resolveScreenshotOcrRoute, SCREENSHOT_OCR_MAX_IMAGE_BYTES, SCREENSHOT_OCR_MODEL } from './screenshotOcr';
import { TextModelTransportError } from '../textModel/client';

const f = vi.hoisted(() => ({
  transport: vi.fn(),
  transportFactory: vi.fn(),
  route: vi.fn(),
  recordUsage: vi.fn(),
}));

vi.mock('../textModel/desktopTransport', () => ({ platformScreenshotOcrTransport: (...args: unknown[]) => { f.transportFactory(...args); return f.transport; } }));
vi.mock('./service', () => ({ resolveWrittenRoute: (provider: string) => f.route(provider) }));
vi.mock('../usage/ledger', () => ({ recordUsage: (...args: unknown[]) => f.recordUsage(...args) }));

const png = (bytes = 1) => `data:image/png;base64,${Buffer.alloc(bytes).toString('base64')}`;
const response = (status: number, value: unknown) => ({ status, text: async () => JSON.stringify(value) });
const completed = (content = 'Hello\n你好', usage = { prompt_tokens: 12, completion_tokens: 4 }, finish_reason = 'stop') => ({
  choices: [{ finish_reason, message: { content } }], usage,
});

f.route.mockImplementation(async (provider: string) => provider === 'openai'
  ? { baseUrl: 'https://api.openai.com/v1', apiKey: 'openai-secret', usageProvider: 'openai' }
  : provider === 'openai_compatible'
    ? { baseUrl: 'https://vision.example.net/custom/v1', apiKey: 'compatible-secret', usageProvider: 'openai_compatible' }
    : { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey: 'test-secret', usageProvider: 'bailian-beijing' });
f.transport.mockResolvedValue(response(200, completed()));

afterEach(() => {
  vi.clearAllMocks();
  f.route.mockImplementation(async (provider: string) => provider === 'openai'
    ? { baseUrl: 'https://api.openai.com/v1', apiKey: 'openai-secret', usageProvider: 'openai' }
    : provider === 'openai_compatible'
      ? { baseUrl: 'https://vision.example.net/custom/v1', apiKey: 'compatible-secret', usageProvider: 'openai_compatible' }
      : { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey: 'test-secret', usageProvider: 'bailian-beijing' });
  f.transport.mockResolvedValue(response(200, completed()));
});

describe('screenshot OCR', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the selected Bailian endpoint a fixed qwen-vl-ocr inline-image chat request and records separate usage', async () => {
    f.route.mockResolvedValue({ baseUrl: 'https://llm-team123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', apiKey: 'selected-key', usageProvider: 'bailian-workspace-beijing' });
    const result = await recognizeScreenshot(png(), new AbortController().signal);
    expect(result).toBe('Hello\n你好');
    const [url, init] = f.transport.mock.calls[0];
    expect(url).toBe('https://llm-team123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer selected-key');
    const body = JSON.parse(init.body);
    expect(body.model).toBe(SCREENSHOT_OCR_MODEL);
    expect(body.max_tokens).toBe(4096);
    expect(body.messages[0].content[0]).toEqual({ type: 'image_url', image_url: { url: png() } });
    expect(body.messages[0].content[1].text).toContain('Do not translate');
    expect(f.recordUsage).toHaveBeenCalledExactlyOnceWith({ activity: 'screenshot-ocr', provider: 'bailian-workspace-beijing', model: SCREENSHOT_OCR_MODEL,
      inputTokens: 12, outputTokens: 4, billableTokens: 16 });
  });

  it('sends the selected supported OCR model and records usage under that model', async () => {
    const result = await recognizeScreenshot(png(), new AbortController().signal, 'qwen3.5-ocr');
    expect(result).toBe('Hello\n你好');
    const body = JSON.parse(f.transport.mock.calls[0][1].body);
    expect(body.model).toBe('qwen3.5-ocr');
    expect(f.recordUsage).toHaveBeenCalledExactlyOnceWith({ activity: 'screenshot-ocr', provider: 'bailian-beijing', model: 'qwen3.5-ocr',
      inputTokens: 12, outputTokens: 4, billableTokens: 16 });
  });

  it('uses the default only when the model is missing and rejects an invalid explicit Bailian model', async () => {
    await recognizeScreenshot(png(), new AbortController().signal);
    expect(JSON.parse(f.transport.mock.calls[0][1].body).model).toBe(SCREENSHOT_OCR_MODEL);
    f.transport.mockClear();
    await expect(recognizeScreenshot(png(), new AbortController().signal, null)).rejects.toMatchObject({ code: 'request' });
    await expect(recognizeScreenshot(png(), new AbortController().signal, 'unknown-model')).rejects.toMatchObject({ code: 'request' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('routes official OpenAI vision to its fixed endpoint with its selected model and usage identity', async () => {
    await recognizeScreenshot(png(), new AbortController().signal, 'gpt-4.1-mini', 'openai');
    const [url, init] = f.transport.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer openai-secret');
    expect(JSON.parse(init.body).model).toBe('gpt-4.1-mini');
    expect(f.transportFactory).toHaveBeenCalledWith('openai', 'https://api.openai.com/v1');
    expect(f.recordUsage).toHaveBeenCalledExactlyOnceWith({ activity: 'screenshot-ocr', provider: 'openai', model: 'gpt-4.1-mini',
      inputTokens: 12, outputTokens: 4, billableTokens: 16 });
  });

  it('routes compatible vision to its configured endpoint with an explicitly entered model', async () => {
    await recognizeScreenshot(png(), new AbortController().signal, 'tenant-vision-model', 'openai_compatible');
    const [url, init] = f.transport.mock.calls[0];
    expect(url).toBe('https://vision.example.net/custom/v1/chat/completions');
    expect(init.headers.authorization).toBe('Bearer compatible-secret');
    expect(JSON.parse(init.body).model).toBe('tenant-vision-model');
    expect(f.transportFactory).toHaveBeenCalledWith('openai_compatible', 'https://vision.example.net/custom/v1');
    expect(f.recordUsage).toHaveBeenCalledExactlyOnceWith({ activity: 'screenshot-ocr', provider: 'openai_compatible', model: 'tenant-vision-model',
      inputTokens: 12, outputTokens: 4, billableTokens: 16 });
  });

  it('requires an explicit model for compatible services and never sends an empty model', async () => {
    await expect(recognizeScreenshot(png(), new AbortController().signal, undefined, 'openai_compatible'))
      .rejects.toMatchObject({ code: 'request' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('resolves a credential-free route for preview and refuses a route changed before submit', async () => {
    await expect(resolveScreenshotOcrRoute('openai_compatible')).resolves.toEqual({ baseUrl: 'https://vision.example.net/custom/v1', usageProvider: 'openai_compatible' });
    await expect(recognizeScreenshot(png(), new AbortController().signal, 'tenant-vision-model', 'openai_compatible', 'https://other.example/v1'))
      .rejects.toMatchObject({ code: 'refused' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it.each(['data:image/gif;base64,R0lGODlh', 'data:text/plain;base64,QQ==', 'https://example.com/a.png', 'data:image/png;base64,AAAA!'])
  ('rejects non-whitelisted or malformed image input (%s)', async (input) => {
    await expect(recognizeScreenshot(input, new AbortController().signal)).rejects.toMatchObject({ code: 'image' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('accepts PNG and JPEG up to 5 MiB and rejects a larger decoded image', async () => {
    await expect(recognizeScreenshot(png(SCREENSHOT_OCR_MAX_IMAGE_BYTES), new AbortController().signal)).resolves.toBe('Hello\n你好');
    await expect(recognizeScreenshot(`data:image/jpeg;base64,${Buffer.alloc(SCREENSHOT_OCR_MAX_IMAGE_BYTES).toString('base64')}`, new AbortController().signal)).resolves.toBe('Hello\n你好');
    await expect(recognizeScreenshot(png(SCREENSHOT_OCR_MAX_IMAGE_BYTES + 1), new AbortController().signal)).rejects.toMatchObject({ code: 'image' });
  });

  it('requires the user selected Bailian account and does not fall through to another provider', async () => {
    f.route.mockRejectedValue(new Error('not configured'));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'credentials' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('classifies abort, timeout, refusal, authentication, request failure and malformed responses with controlled codes', async () => {
    const aborted = new AbortController();
    aborted.abort();
    await expect(recognizeScreenshot(png(), aborted.signal)).rejects.toMatchObject({ code: 'cancelled' });
    const timedOut = new AbortController();
    timedOut.abort(new DOMException('time limit', 'TimeoutError'));
    await expect(recognizeScreenshot(png(), timedOut.signal)).rejects.toMatchObject({ code: 'timeout' });

    f.transport.mockRejectedValueOnce(new TextModelTransportError('timeout', 'timeout'));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'timeout' });
    f.transport.mockRejectedValueOnce(new TextModelTransportError('refused', 'refused'));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'refused' });
    f.transport.mockResolvedValueOnce(response(401, { error: { message: 'private response text' } }));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'credentials' });
    f.transport.mockResolvedValueOnce(response(429, { error: { message: 'private response text' } }));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'request' });
    f.transport.mockResolvedValueOnce({ status: 200, text: async () => 'not json' });
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'incomplete' });
  });

  it('distinguishes empty, incomplete and cut-short outputs while retaining usage from a truncated answer', async () => {
    f.transport.mockResolvedValueOnce(response(200, completed('   ')));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'empty' });
    f.transport.mockResolvedValueOnce(response(200, { choices: [{ finish_reason: 'stop' }] }));
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'incomplete' });
    f.transport.mockResolvedValueOnce(response(200, completed('partial', { prompt_tokens: 2, completion_tokens: 3 }, 'length')));
    f.recordUsage.mockClear();
    await expect(recognizeScreenshot(png(), new AbortController().signal)).rejects.toMatchObject({ code: 'truncated' });
    expect(f.recordUsage).toHaveBeenCalledExactlyOnceWith({ activity: 'screenshot-ocr', provider: 'bailian-beijing', model: SCREENSHOT_OCR_MODEL,
      inputTokens: 2, outputTokens: 3, billableTokens: 5 });
  });
});
