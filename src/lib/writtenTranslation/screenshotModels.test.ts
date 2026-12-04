import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCREENSHOT_OCR_MODEL,
  getScreenshotOcrModelLabel,
  normalizeScreenshotOcrModelId,
  screenshotOcrModelsFor,
  isValidScreenshotOcrModel,
} from './screenshotModels';

describe('screenshot OCR model catalog', () => {
  it('lists the supported Beijing Bailian model choices and retains the existing default', () => {
    expect(screenshotOcrModelsFor('bailian')).toEqual([
      { id: 'qwen-vl-ocr', label: 'Qwen VL OCR' },
      { id: 'qwen3.5-ocr', label: 'Qwen3.5 OCR' },
    ]);
    expect(DEFAULT_SCREENSHOT_OCR_MODEL).toBe('qwen-vl-ocr');
  });

  it('selects a default only from that provider and requires an explicit compatible model', () => {
    expect(screenshotOcrModelsFor('openai').map(item => item.id)).toEqual(['gpt-4o-mini', 'gpt-4.1-mini']);
    expect(normalizeScreenshotOcrModelId('qwen3.5-ocr', 'openai')).toBe('gpt-4o-mini');
    expect(isValidScreenshotOcrModel('openai', 'qwen3.5-ocr')).toBe(false);
    expect(isValidScreenshotOcrModel('bailian', 'gpt-4o-mini')).toBe(false);
    expect(normalizeScreenshotOcrModelId(undefined, 'openai_compatible')).toBe('');
    expect(getScreenshotOcrModelLabel('department/vision', 'openai_compatible')).toBe('department/vision');
  });

  it('normalizes supported IDs and falls back to the default for invalid values', () => {
    expect(normalizeScreenshotOcrModelId('qwen3.5-ocr')).toBe('qwen3.5-ocr');
    for (const value of [undefined, null, 42, 'unknown', ' Qwen3.5 OCR ']) {
      expect(normalizeScreenshotOcrModelId(value)).toBe(DEFAULT_SCREENSHOT_OCR_MODEL);
    }
  });

  it('returns a display label for a supported ID and a safe default for invalid input', () => {
    expect(getScreenshotOcrModelLabel('qwen3.5-ocr')).toBe('Qwen3.5 OCR');
    expect(getScreenshotOcrModelLabel('unknown')).toBe('Qwen VL OCR');
  });
});
