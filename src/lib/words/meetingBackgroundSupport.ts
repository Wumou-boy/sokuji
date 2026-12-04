import type { PlanState } from '../plan/fromStores';
import { localTranslationStagesOf } from '../lineup/localStages';
import { getManifestEntry } from '../local-inference/modelManifest';
import { resolveLocal } from '../../providers/localInference/config';
import type { LocalInferenceSettings } from '../../providers/localInference/settings';
import { localModels } from '../../stores/localModels';
import { supportsTranscriptionContext } from '../../providers/openai/transcription';

const SONIOX = new Set(['soniox', 'kizunaai_soniox']);
const TEXT_TRANSLATORS = new Set(['openai_text', 'gemini_text']);
const LOCAL_INFERENCE = 'local_inference';
const OPENAI_REALTIME = 'openai';

/** Whether any active meeting stage actually sends its shared background to its provider. */
export function meetingSupportsBackground(found: PlanState): boolean {
  if (found.state !== 'ready') return false;

  const { plan, accounts } = found;
  const transcription = plan.byStage.transcription.provider;
  const translation = plan.byStage.translation.provider;

  // Soniox accepts the session background in its context text on either active pipeline stage.
  if (SONIOX.has(transcription.id) || SONIOX.has(translation.id)) return true;

  // OpenAI Realtime includes the background in the legacy transcription prompt. The newer models
  // selected by supportsTranscriptionContext accept terms/languages, but that branch omits background.
  if (transcription.id === OPENAI_REALTIME) {
    const settings = accounts[transcription.id]?.settings as { transcriptModel?: string } | undefined;
    if (settings?.transcriptModel && !supportsTranscriptionContext(settings.transcriptModel)) return true;
  }

  // Online text model translation builds its system prompt from the session words, including background.
  if (TEXT_TRANSLATORS.has(translation.id)) return true;

  // The local translation builder always assembles the note, but only Qwen-family workers consume a custom prompt.
  // Resolve against the current installed-model selection using the same resolver as the local provider.
  if (translation.id === LOCAL_INFERENCE) {
    const pair = accounts[translation.id]?.pair;
    const settings = accounts[translation.id]?.settings as LocalInferenceSettings | undefined;
    if (!pair || !settings) return false;
    const modelId = resolveLocal(pair, settings, localTranslationStagesOf(null), localModels).translation?.modelId;
    const model = modelId ? getManifestEntry(modelId) : undefined;
    const worker = model?.translationWorkerType || (model?.multilingual ? 'qwen' : 'opus-mt');
    return model?.type === 'translation' && (worker === 'qwen' || worker === 'qwen35');
  }

  return false;
}
