export const WRITTEN_PROVIDERS = ['bailian', 'openai', 'openai_compatible'] as const;
export type WrittenProvider = typeof WRITTEN_PROVIDERS[number];

export const DEFAULT_BAILIAN_TEXT_MODEL = 'qwen-mt-flash';
export const BAILIAN_MODELS: Record<string, string> = {
  [DEFAULT_BAILIAN_TEXT_MODEL]: 'Qwen-MT Flash',
  'qwen-mt-plus': 'Qwen-MT Plus',
  'qwen-mt-lite': 'Qwen-MT Lite',
};

export function isBailianTextModel(value: string): boolean {
  return Object.prototype.hasOwnProperty.call(BAILIAN_MODELS, value);
}
