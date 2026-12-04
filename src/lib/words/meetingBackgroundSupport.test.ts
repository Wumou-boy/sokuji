import { afterEach, describe, expect, it, vi } from 'vitest';
import { planOf } from '../plan/testing';
import type { PlanState } from '../plan/fromStores';
import { openaiProvider } from '../../providers/openai/provider';
import { openaiTextProvider } from '../../providers/openai_text/provider';
import { geminiTextProvider } from '../../providers/gemini_text/provider';
import { sonioxProvider } from '../../providers/soniox/provider';
import { qwenLiveTranslateProvider } from '../../providers/qwen_livetranslate/provider';
import { localInferenceProvider } from '../../providers/localInference/provider';
import { localModels } from '../../stores/localModels';
import { meetingSupportsBackground } from './meetingBackgroundSupport';

const pair = { source: 'en', target: 'ja' };

function ready(provider: Parameters<typeof planOf>[0], settings = provider.settings.defaults): PlanState {
  return {
    state: 'ready',
    plan: planOf(provider),
    accounts: { [provider.id]: { settings, credentials: {}, pair } },
  };
}

describe('meeting background support', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is false until the plan is ready', () => {
    expect(meetingSupportsBackground({ state: 'loading' })).toBe(false);
    expect(meetingSupportsBackground({ state: 'refused', refusal: { refused: 'lineup_no_unit', stage: 'translation' } })).toBe(false);
  });

  it('recognizes Soniox and online text model translation, while Qwen live does not consume background', () => {
    expect(meetingSupportsBackground(ready(sonioxProvider))).toBe(true);
    expect(meetingSupportsBackground(ready(openaiTextProvider))).toBe(true);
    expect(meetingSupportsBackground(ready(geminiTextProvider))).toBe(true);
    expect(meetingSupportsBackground(ready(qwenLiveTranslateProvider))).toBe(false);
  });

  it('follows OpenAI Realtime actual prompt behavior for legacy versus context-capable transcription models', () => {
    expect(meetingSupportsBackground(ready(openaiProvider, { ...openaiProvider.settings.defaults, transcriptModel: 'whisper-1' }))).toBe(true);
    expect(meetingSupportsBackground(ready(openaiProvider, { ...openaiProvider.settings.defaults, transcriptModel: 'gpt-live-transcribe' }))).toBe(false);
  });

  it('resolves the active local translation model and enables background only for prompt-capable Qwen workers', () => {
    const resolve = vi.spyOn(localModels, 'resolve');
    resolve.mockReturnValue({
      asr: null,
      translation: { modelId: 'qwen3.5-0.8b-translation', source: 'explicit' },
      tts: null,
      notes: [],
      prunes: [],
    });
    expect(meetingSupportsBackground(ready(localInferenceProvider))).toBe(true);
    resolve.mockReturnValue({
      asr: null,
      translation: { modelId: 'opus-mt-en-jap', source: 'explicit' },
      tts: null,
      notes: [],
      prunes: [],
    });
    expect(meetingSupportsBackground(ready(localInferenceProvider))).toBe(false);
  });
});
