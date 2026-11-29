import { isElectron, isWindows } from '../../utils/environment';

/** Services users can configure in this edition's Accounts and keys page. */
export const ACCOUNT_SERVICES = ['qwen_livetranslate', 'openai', 'openai_compatible'] as const;

/** The OpenAI services share one key, so one row; OpenAI's text models use it too. */
export const OPENAI_IDS: readonly string[] = ['openai', 'openai_translate', 'openai_live', 'openai_text'];
const AED_SERVICES = new Set<string>([...ACCOUNT_SERVICES, ...OPENAI_IDS, 'local_inference', 'local_native']);

export function isAedService(id: string): boolean {
  return AED_SERVICES.has(id);
}

/** AED's restricted provider choices apply only to its Windows desktop product. */
export function usesAedPickerPolicy(): boolean {
  return isElectron() && isWindows();
}
