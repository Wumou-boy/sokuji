import catalog from '../../../shared/screenshot-ocr-models.json';
import type { WrittenProvider } from './models';

export const DEFAULT_SCREENSHOT_OCR_MODEL = 'qwen-vl-ocr';
export function defaultScreenshotOcrModel(provider: WrittenProvider): string {
  if (provider === 'openai_compatible') return '';
  return provider === 'bailian' ? DEFAULT_SCREENSHOT_OCR_MODEL : 'gpt-4o-mini';
}

export function screenshotOcrModelsFor(provider: WrittenProvider): readonly { id: string; label: string }[] {
  return provider === 'openai_compatible' ? [] : Object.entries(catalog[provider]).map(([id, label]) => ({ id, label }));
}

export function isValidScreenshotOcrModel(provider: WrittenProvider, value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  if (provider === 'openai_compatible') return value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
  return Object.prototype.hasOwnProperty.call(catalog[provider], value);
}

/** Resolve old or missing preferences strictly within the selected service. */
export function normalizeScreenshotOcrModelId(value: unknown, provider: WrittenProvider = 'bailian'): string {
  return isValidScreenshotOcrModel(provider, value) ? value.trim() : defaultScreenshotOcrModel(provider);
}

export function getScreenshotOcrModelLabel(modelId: unknown, provider: WrittenProvider = 'bailian'): string {
  const id = normalizeScreenshotOcrModelId(modelId, provider);
  return screenshotOcrModelsFor(provider).find(model => model.id === id)?.label ?? id;
}
