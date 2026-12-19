import { DEFAULT_MAX_SPEED, MAX_PLAYBACK_RATE, MIN_CATCH_UP_LIMIT } from './constants';

export interface TranslationCatchUp {
  enabled: boolean;
  maxRate: number;
}

/** Only an explicit opt-in may replace the user's manual speed. */
export function readCatchUp(value: unknown): TranslationCatchUp {
  const saved = value as Partial<TranslationCatchUp> | null;
  const max = saved?.maxRate;
  return {
    enabled: saved?.enabled === true,
    maxRate: typeof max === 'number' && Number.isFinite(max)
      ? Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_CATCH_UP_LIMIT, Math.round(max * 10) / 10))
      : DEFAULT_MAX_SPEED,
  };
}
