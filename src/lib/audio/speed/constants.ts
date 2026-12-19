// Adapted from Sokuji v0.58.0 (#922, #923). AED keeps its live WSOLA queue.
/** Target queued speech per voice, seconds. */
export const TARGET_BACKLOG_S = 2;
/** Default upper limit for automatic catch-up, independent of the user's fixed rate. */
export const DEFAULT_MAX_SPEED = 1.5;
export const MIN_CATCH_UP_LIMIT = 1.1;
export const MAX_PLAYBACK_RATE = 2;
/** Auto-speed factor gained per second of backlog above the target, ratio per second. */
export const GAIN_PER_S = 0.5;
/** Largest change of the applied rate per second of output audio, ratio per second. */
export const RATE_SLEW_PER_S = 0.03;
/** Length of one silence-detection frame, milliseconds. */
export const FRAME_MS = 10;
/** RMS below which a frame is silent, fraction of full scale (-40 dBFS). */
export const SILENCE_RMS = 0.01;
/** Most silence kept at the start of an idle clip or at the end of a clip, milliseconds. */
export const EDGE_KEEP_MS = 150;
/** Most silence kept in one pause, wherever it falls in the stream, milliseconds. */
export const PAUSE_KEEP_MS = 350;
/** Length of the crossfade that joins a cut, milliseconds. */
export const FADE_MS = 5;
