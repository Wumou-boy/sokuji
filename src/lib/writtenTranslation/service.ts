import { currentAuth } from '../../app/currentAuth';
import { readCredentials, isMissing } from '../provider/credentials';
import type { AnyProvider } from '../provider/types';
import { chatCompletion, type TextModelService } from '../textModel/client';
import { platformTextModelTransport } from '../textModel/desktopTransport';
import { TEXT_MODEL_PREFERENCES } from '../textModel/models';
import { useProviderStore } from '../../stores/providerStore';
import { useWordList, type WordEntry } from '../words/list';
import { TEXT_MODEL_LANGUAGES } from '../textModel/languages';
import { openaiTextProvider } from '../../providers/openai_text/provider';
import { openaiCompatibleProvider } from '../../providers/openai_compatible/provider';
import { qwenLiveTranslateProvider } from '../../providers/qwen_livetranslate/provider';
import { BAILIAN_ENDPOINT_ID, BAILIAN_WORKSPACE_CONNECTION, bailianWorkspaceNotesBaseUrl } from '../../providers/qwen_livetranslate/endpoints';
import { platformTextModelStream } from '../textModel/desktopStream';
import { bailianRequestBody, consumeWrittenSse, finishWrittenSse, writtenPrompt, type StreamState } from './wire';

export type WrittenProvider = 'bailian' | 'openai' | 'openai_compatible';

export interface WrittenUsage {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  id?: string;
}

export interface TranslateWrittenRequest {
  text: string;
  source: string;
  target: string;
  provider: WrittenProvider;
  model: string;
  signal: AbortSignal;
  onText: (full: string) => void;
  onUsage: (usage: WrittenUsage) => void;
}

const bailianDefault = 'qwen-mt-flash';

// Model Studio's Qwen-MT language tables, using app locale zh_TW for the zh_tw wire code.
const mtFlashLanguages = (
  'en zh zh_TW ru ja ko es fr pt de it th vi id ms ar hi he my ta ur bn pl nl ro tr km lo yue cs el sv hu da ' +
  'fi uk bg sr te af hy as ast eu be bs ca ceb hr arz et gl ka gu is jv kn kk lv lt lb mk mai mt mr acm ary ars ' +
  'ne az apc uz nb nn oc or pag scn sd si sk sl ajp sw tl acq sq aeb vec war cy fa'
).split(' ');
const mtLiteLanguages = 'en zh zh_TW ru ja ko es fr pt de it th vi id ms ar hi he ur bn pl nl tr km cs sv hu da fi tl fa'.split(' ');
const generalLanguages = TEXT_MODEL_LANGUAGES.map(language => language.value);

export function writtenLanguages(provider: WrittenProvider, model = bailianDefault): readonly string[] {
  if (provider === 'bailian') return model === 'qwen-mt-lite' ? mtLiteLanguages : mtFlashLanguages;
  return generalLanguages;
}

function selectedModel(provider: WrittenProvider): string {
  if (provider === 'bailian') return bailianDefault;
  const id = provider === 'openai' ? 'openai_text' : 'openai_compatible';
  const entry = useProviderStore.getState().entries[id];
  const choice = (entry?.settings as { translationModel?: { listed?: string; typed?: string } } | undefined)?.translationModel;
  const selected = choice?.typed?.trim() || choice?.listed?.trim();
  if (selected) return selected;
  if (provider === 'openai') return TEXT_MODEL_PREFERENCES.openai[0];
  return useProviderStore.getState().models.openai_compatible?.[0]?.id || '';
}

export function defaultWrittenModel(provider: WrittenProvider): string {
  return selectedModel(provider);
}

async function loaded(provider: AnyProvider) {
  if (!useProviderStore.getState().entries[provider.id]) await useProviderStore.getState().load(provider);
  return useProviderStore.getState().entries[provider.id];
}

function credentialsError(message: string): Error {
  return new WrittenTranslationError(message, 'credentials');
}

export class WrittenTranslationError extends Error {
  constructor(message: string, readonly code: 'credentials' | 'request' | 'response' | 'cancelled' | 'truncated') {
    super(message);
    this.name = 'WrittenTranslationError';
  }
}

async function route(provider: WrittenProvider): Promise<{ baseUrl: string; apiKey?: string; usageProvider: string }> {
  if (provider === 'openai') {
    const entry = await loaded(openaiTextProvider as AnyProvider);
    if (!entry) throw credentialsError('Enter your OpenAI API key in Accounts and keys.');
    const key = readCredentials(openaiTextProvider, entry.settings, entry.credentials, currentAuth() ?? { signedIn: false, getToken: async () => null });
    if (isMissing(key)) throw credentialsError(key.missing);
    return { baseUrl: 'https://api.openai.com/v1', apiKey: key.apiKey, usageProvider: 'openai' };
  }
  if (provider === 'openai_compatible') {
    const entry = await loaded(openaiCompatibleProvider as AnyProvider);
    if (!entry) throw credentialsError('Configure the compatible service in Accounts and keys.');
    const key = readCredentials(openaiCompatibleProvider, entry.settings, entry.credentials, currentAuth() ?? { signedIn: false, getToken: async () => null });
    if (isMissing(key)) throw credentialsError(key.missing);
    const baseUrl = key.baseUrl?.trim();
    if (!baseUrl) throw credentialsError('Configure the compatible service in Accounts and keys.');
    return { baseUrl, ...(key.apiKey ? { apiKey: key.apiKey } : {}), usageProvider: 'openai_compatible' };
  }

  const entry = await loaded(qwenLiveTranslateProvider as AnyProvider);
  if (!entry) throw credentialsError('Enter a Bailian API key in Accounts and keys.');
  const settings = entry.settings as { connection?: unknown; workspaceId?: unknown } | undefined;
  const workspace = settings?.connection === BAILIAN_WORKSPACE_CONNECTION;
  if (!workspace && settings?.connection !== BAILIAN_ENDPOINT_ID) {
    throw credentialsError('Choose a Bailian connection in the Qwen account settings before translating text.');
  }
  const credentials = readCredentials(qwenLiveTranslateProvider, entry.settings, entry.credentials, currentAuth() ?? { signedIn: false, getToken: async () => null });
  if (isMissing(credentials)) throw credentialsError(credentials.missing);
  const baseUrl = workspace ? bailianWorkspaceNotesBaseUrl(settings?.workspaceId) : 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  if (!baseUrl) throw credentialsError('The Bailian workspace ID is invalid.');
  return { baseUrl, apiKey: credentials.apiKey, usageProvider: workspace ? 'bailian-workspace-beijing' : 'bailian-beijing' };
}

/** OCR shares only the explicitly selected Bailian connection and credentials; it has its own fixed model. */
export async function resolveBailianWrittenRoute(): Promise<{ baseUrl: string; apiKey: string; usageProvider: string }> {
  const resolved = await route('bailian');
  if (!resolved.apiKey) throw credentialsError('Enter a Bailian API key in Accounts and keys.');
  return { baseUrl: resolved.baseUrl, apiKey: resolved.apiKey, usageProvider: resolved.usageProvider };
}

function bodyError(status: number, body: string, apiKey?: string): string {
  let message = '';
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const error = parsed?.error;
    message = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : typeof parsed?.message === 'string' ? parsed.message : '';
  } catch { /* Use status words when a gateway returns non-JSON. */ }
  if (apiKey) message = message.split(apiKey).join('[key]');
  const details = message.trim().slice(0, 300);
  if (status === 401 || status === 403) return details || 'The provider rejected the API key.';
  if (status === 404) return details || 'The provider could not find the selected model or endpoint.';
  if (status === 429) return details || 'The provider is rate limiting requests or has no quota available.';
  return details || `The provider returned HTTP ${status}.`;
}

function wordsForTarget(entries: readonly WordEntry[], target: string, text: string): WordEntry[] {
  // Send only source terms present in this text; legacy translations have no target and are ambiguous.
  return entries.filter((entry) => text.includes(entry.written) && (!entry.translation || entry.targetLanguage === target));
}

function translatedText(text: string): string {
  if (!text.trim()) throw new WrittenTranslationError('The service completed the request without a translation.', 'response');
  return text;
}

function notifyBufferedUsage(result: Awaited<ReturnType<typeof chatCompletion>>, provider: string, model: string, onUsage: (usage: WrittenUsage) => void): void {
  if (!result.usage || typeof result.usage !== 'object') return;
  const usage = result.usage as { prompt_tokens?: unknown; completion_tokens?: unknown; input_tokens?: unknown; output_tokens?: unknown };
  const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens);
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens);
  if (Number.isSafeInteger(inputTokens) && inputTokens >= 0 && Number.isSafeInteger(outputTokens) && outputTokens >= 0) {
    onUsage({ provider, model, inputTokens, outputTokens, ...(result.id ? { id: result.id } : {}) });
  }
}

function notifyStreamUsage(state: StreamState, provider: string, model: string, onUsage: (usage: WrittenUsage) => void): void {
  if (state.inputTokens === undefined || state.outputTokens === undefined) return;
  onUsage({ provider, model, inputTokens: state.inputTokens, outputTokens: state.outputTokens, ...(state.id ? { id: state.id } : {}) });
}

async function translateBailian(request: TranslateWrittenRequest, routeInfo: Awaited<ReturnType<typeof route>>, entries: readonly WordEntry[]): Promise<string> {
  if (!platformTextModelTransport()) throw new WrittenTranslationError('Standalone translation is available in the desktop app only.', 'request');
  const state: StreamState = { text: '', pending: '', done: false };
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream', ...(routeInfo.apiKey ? { authorization: `Bearer ${routeInfo.apiKey}` } : {}) };
  const response = await platformTextModelStream({
    baseUrl: routeInfo.baseUrl,
    path: '/chat/completions', method: 'POST', headers,
    body: JSON.stringify(bailianRequestBody({ text: request.text, model: request.model, source: request.source, target: request.target, glossary: entries })),
  }, request.signal, (chunk) => consumeWrittenSse(state, chunk, request.onText));
  // Include usage even when the service reports length or the stream later proves incomplete.
  notifyStreamUsage(state, routeInfo.usageProvider, request.model, request.onUsage);
  if (request.signal.aborted) throw new WrittenTranslationError('The request was cancelled.', 'cancelled');
  if ('error' in response) throw new WrittenTranslationError(response.message, response.error === 'cancelled' ? 'cancelled' : 'request');
  if (response.status < 200 || response.status >= 300) throw new WrittenTranslationError(bodyError(response.status, response.body ?? '', routeInfo.apiKey),
    response.status === 401 || response.status === 403 ? 'credentials' : 'response');
  try { finishWrittenSse(state, request.onText); } catch (error) {
    throw new WrittenTranslationError(error instanceof Error ? error.message : 'The translation stream was incomplete.', 'truncated');
  }
  return translatedText(state.text);
}

export async function translateWritten(request: TranslateWrittenRequest): Promise<string> {
  const text = request.text;
  const model = request.model.trim();
  if (!text.trim()) throw new WrittenTranslationError('Enter text to translate.', 'request');
  if (!model) throw new WrittenTranslationError('Choose or enter a model before translating.', 'request');
  if (request.signal.aborted) throw new WrittenTranslationError('The request was cancelled.', 'cancelled');
  if (request.provider === 'bailian' && !/^qwen-mt-(?:flash|lite|plus)$/.test(model)) {
    throw new WrittenTranslationError('Choose a Bailian Qwen-MT model for standalone translation.', 'request');
  }
  if (!useWordList.getState().loaded) await useWordList.getState().load();
  const routeInfo = await route(request.provider);
  const entries = wordsForTarget(useWordList.getState().entries, request.target, text);
  if (request.provider === 'bailian') {
    return translateBailian({ ...request, text, model }, routeInfo, entries);
  }
  const service: TextModelService = request.provider === 'openai' ? 'openai' : 'compatible';
  const { system, user } = writtenPrompt({
    text,
    source: request.source,
    target: request.target,
    model,
    glossary: entries,
  });
  const result = await chatCompletion({
    service, baseUrl: routeInfo.baseUrl, ...(routeInfo.apiKey ? { apiKey: routeInfo.apiKey } : {}),
    signal: request.signal, ...(service === 'compatible' ? { transport: platformTextModelTransport() ?? undefined } : {}),
    model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], maxTokens: 2048,
  });
  notifyBufferedUsage(result, routeInfo.usageProvider, model, request.onUsage);
  if (!result.ok) throw new WrittenTranslationError(result.failure.message, result.failure.code === 'auth' ? 'credentials' : 'response');
  if (result.finishReason && result.finishReason !== 'stop') {
    if (result.text) request.onText(result.text);
    throw new WrittenTranslationError('The service stopped before completing the translation.', 'truncated');
  }
  const answer = translatedText(result.text);
  request.onText(answer);
  return answer;
}
