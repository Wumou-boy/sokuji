import { recordUsage } from '../usage/ledger';
import { platformScreenshotOcrTransport } from '../textModel/desktopTransport';
import { resolveBailianWrittenRoute } from './service';
import { TextModelTransportError } from '../textModel/client';

export const SCREENSHOT_OCR_MODEL = 'qwen-vl-ocr';
export const SCREENSHOT_OCR_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 60_000;
const PROMPT = 'Extract all readable text from this screenshot. Preserve the original language, reading order, and line breaks. Do not translate, summarize, interpret, or add text. Do not guess illegible content.';

export type ScreenshotOcrErrorCode = 'credentials' | 'image' | 'empty' | 'incomplete' | 'request' | 'cancelled' | 'timeout' | 'refused' | 'truncated';

export class ScreenshotOcrError extends Error {
  constructor(message: string, readonly code: ScreenshotOcrErrorCode) {
    super(message);
    this.name = 'ScreenshotOcrError';
  }
}

function fail(code: ScreenshotOcrErrorCode): never {
  const words: Record<ScreenshotOcrErrorCode, string> = {
    credentials: 'Select a Bailian Beijing account and configure its credentials.',
    image: 'Choose an inline PNG or JPEG image no larger than 5 MiB.',
    empty: 'No readable text was found in the screenshot.',
    incomplete: 'The OCR service returned an incomplete response.',
    request: 'The OCR request could not be completed.',
    cancelled: 'The OCR request was cancelled.',
    timeout: 'The OCR service did not answer in time.',
    refused: 'The desktop app refused this OCR request.',
    truncated: 'The OCR response was cut short.',
  };
  throw new ScreenshotOcrError(words[code], code);
}

function validatedImage(dataUrl: string): { mime: 'image/png' | 'image/jpeg'; dataUrl: string } {
  if (typeof dataUrl !== 'string' || dataUrl.length > Math.ceil(SCREENSHOT_OCR_MAX_IMAGE_BYTES / 3) * 4 + 64) fail('image');
  const prefix = dataUrl.startsWith('data:image/png;base64,') ? 'data:image/png;base64,'
    : dataUrl.startsWith('data:image/jpeg;base64,') ? 'data:image/jpeg;base64,' : '';
  const encoded = prefix ? dataUrl.slice(prefix.length) : '';
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) fail('image');
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const size = Math.floor(encoded.length * 3 / 4) - padding;
  if (size <= 0 || size > SCREENSHOT_OCR_MAX_IMAGE_BYTES) fail('image');
  return { mime: prefix.includes('png') ? 'image/png' : 'image/jpeg', dataUrl };
}

function counts(value: unknown): { inputTokens: number; outputTokens: number } | null {
  if (!value || typeof value !== 'object') return null;
  const usage = value as Record<string, unknown>;
  const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens);
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens);
  return Number.isSafeInteger(inputTokens) && inputTokens >= 0 && Number.isSafeInteger(outputTokens) && outputTokens >= 0
    ? { inputTokens, outputTokens } : null;
}

function textOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return null;
  const pieces: string[] = [];
  for (const part of value) {
    if (!part || typeof part !== 'object' || typeof (part as { text?: unknown }).text !== 'string') return null;
    pieces.push((part as { text: string }).text);
  }
  return pieces.join('');
}

function transportCode(error: unknown, signal: AbortSignal): ScreenshotOcrErrorCode {
  if (signal.aborted) {
    const reason = signal.reason as { name?: unknown } | undefined;
    return reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
  }
  if (error instanceof TextModelTransportError) {
    if (error.code === 'timeout') return 'timeout';
    if (error.code === 'refused') return 'refused';
  }
  return 'request';
}

/** Recognize inline screenshot text using only the explicitly selected Bailian Beijing account. */
export async function recognizeScreenshot(dataUrl: string, signal: AbortSignal): Promise<string> {
  if (signal.aborted) fail(transportCode(undefined, signal));
  const image = validatedImage(dataUrl);

  let route: Awaited<ReturnType<typeof resolveBailianWrittenRoute>>;
  try { route = await resolveBailianWrittenRoute(); }
  catch { fail('credentials'); }
  if (signal.aborted) fail(transportCode(undefined, signal));
  const transport = platformScreenshotOcrTransport();
  if (!transport) fail('refused');

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new DOMException('OCR request timed out.', 'TimeoutError')); }, REQUEST_TIMEOUT_MS);
  const abort = () => controller.abort(signal.reason ?? new DOMException('OCR request cancelled.', 'AbortError'));
  signal.addEventListener('abort', abort, { once: true });
  try {
    if (signal.aborted) abort();
    let response;
    try {
      response = await transport(`${route.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${route.apiKey}` },
        signal: controller.signal,
        body: JSON.stringify({
          model: SCREENSHOT_OCR_MODEL,
          max_tokens: 4096,
          messages: [{ role: 'user', content: [
            { type: 'image_url', image_url: { url: image.dataUrl } },
            { type: 'text', text: PROMPT },
          ] }],
        }),
      });
    } catch (error) {
      if (timedOut) fail('timeout');
      fail(transportCode(error, signal));
    }
    if (signal.aborted || controller.signal.aborted) fail(timedOut ? 'timeout' : transportCode(undefined, signal));
    const raw = await response.text();
    if (signal.aborted || controller.signal.aborted) fail(timedOut ? 'timeout' : transportCode(undefined, signal));
    if (response.status === 401 || response.status === 403) fail('credentials');
    if (response.status < 200 || response.status >= 300) fail('request');

    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { fail('incomplete'); }
    if (!parsed || typeof parsed !== 'object') fail('incomplete');
    const result = parsed as { choices?: unknown; usage?: unknown };
    const usage = counts(result.usage);
    if (usage) {
      try {
        recordUsage({ activity: 'screenshot-ocr', provider: route.usageProvider, model: SCREENSHOT_OCR_MODEL,
          ...usage, billableTokens: usage.inputTokens + usage.outputTokens });
      } catch { /* Usage storage must never interrupt image recognition. */ }
    }
    if (!Array.isArray(result.choices) || result.choices.length === 0) fail('incomplete');
    const choice = result.choices[0] as { finish_reason?: unknown; message?: { content?: unknown } };
    if (choice.finish_reason === 'length') fail('truncated');
    if (choice.finish_reason !== 'stop') fail('incomplete');
    const text = textOf(choice.message?.content);
    if (text === null) fail('incomplete');
    if (!text.trim()) fail('empty');
    return text;
  } catch (error) {
    if (error instanceof ScreenshotOcrError) throw error;
    if (timedOut) fail('timeout');
    fail(transportCode(error, signal));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
