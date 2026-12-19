// Adapted from Sokuji v0.58.0 (#922, #923). AED keeps its live WSOLA queue.
import { GAIN_PER_S, RATE_SLEW_PER_S, TARGET_BACKLOG_S } from './constants';

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** c(B) = clamp(1 + GAIN_PER_S·(B − TARGET_BACKLOG_S), 1, cap), `cap` the user's maximum speed. */
export function autoFactor(backlogS: number, cap: number): number {
  return clamp(1 + GAIN_PER_S * (backlogS - TARGET_BACKLOG_S), 1, cap);
}

/** `applied` moved toward `target` by at most RATE_SLEW_PER_S × `seconds` of output. */
export function slew(applied: number, target: number, seconds: number): number {
  const reach = RATE_SLEW_PER_S * Math.max(0, seconds);
  const diff = target - applied;
  return Math.abs(diff) <= reach ? target : applied + Math.sign(diff) * reach;
}
