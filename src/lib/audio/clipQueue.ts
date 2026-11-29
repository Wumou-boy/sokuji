/**
 * The clip queue (spec: "Playback" → "The clip queue"). A clip is one speech
 * entry — one `audio` event's pcm — so it is whole when it is enqueued: L0
 * has no "this segment's audio is complete" event (`segmentClosed` marks the
 * text final, and a local engine's speech for a closed segment arrives after
 * it), so a clip spanning a segment could never be sealed. Clips play back to
 * back in the order they were enqueued. While a clip is pending the queue
 * retains its original PCM so a speed change never stretches an already
 * stretched signal. The conversation owns any audio retained for replay.
 */
import { SAMPLE_RATE } from '../contract/adapter';
import { realClock, type Clock } from '../contract/clock';
import { describeCause, reportError } from '../diagnostics/report';
import { processSpeechPcm } from './speechTempo';

/** The clock a queue schedules on: the graph's `AudioContext` in the app, a fake in tests. Seconds. */
export interface AudioTimeline {
  now(): number;
  /**
   * Plays 24 kHz mono pcm from `at`. `onEnded` fires once, when it has played
   * out or been stopped; the returned function stops it.
   */
  play(pcm: Int16Array, at: number, onEnded: () => void): () => void;
}

/** What a queue is playing: which clip, and how far into it. */
export interface Playing<K extends string = string> {
  key: K;
  /** Milliseconds into the clip, on the audio clock. */
  t: number;
  /** The clip's whole duration in milliseconds, on the audio clock — `(end - at) * 1000` of the scheduled clip, never the pcm's length (retention may have dropped it). */
  ms: number;
}

/** A read-only view of a queue, for karaoke and the playing indicator. */
export interface QueueView<K extends string = string> {
  /** Exact, against the audio clock; null in a gap and when idle. */
  position(): Playing<K> | null;
  /** How many clips are scheduled or playing. */
  readonly pending: number;
  /** How many times `clear()` has run: a live queue's held karaoke ends when this moves — `clear()` is the explicit "stop speaking". */
  readonly clears: number;
  /** Called when a clip is enqueued, a clip ends, or the queue is cleared: time to read `position()` again. */
  subscribe(listener: () => void): () => void;
}

/** How far ahead of the clock a clip is scheduled when the queue is idle: absorbs main-thread jitter. */
export const LEAD_S = 0.05;

/** Two render quanta (128 samples each, at SAMPLE_RATE): below this much buffer left at the tail, a new clip starts fresh instead of continuing there, which could otherwise land on the render thread late. */
export const STARVED_S = (2 * 128) / SAMPLE_RATE;

interface Input<K> {
  key: K;
  original: Int16Array;
  group: string;
}

interface Scheduled<K> extends Input<K> {
  at: number;
  end: number;
  stop: () => void;
  done: boolean;
}

const SHORT_BATCH_SAMPLES = SAMPLE_RATE * 0.08;

/** Keep subtitle keys even when several packets share one stretch window.
 * Cumulative offsets avoid losing a sample at each fractional boundary. */
function renderInputs<K>(inputs: Input<K>[], rate: number): Int16Array[] {
  if (rate === 1) return inputs.map(input => input.original);
  const result: Int16Array[] = [];
  for (let first = 0; first < inputs.length;) {
    let end = first + 1;
    let samples = inputs[first].original.length;
    while (samples < SHORT_BATCH_SAMPLES && end < inputs.length &&
      inputs[end].group === inputs[first].group && inputs[end].original.length < SHORT_BATCH_SAMPLES) {
      samples += inputs[end++].original.length;
    }
    if (end === first + 1) {
      result.push(processSpeechPcm(inputs[first].original, rate));
    } else {
      const joined = new Int16Array(samples);
      let offset = 0;
      for (let i = first; i < end; i++) {
        joined.set(inputs[i].original, offset);
        offset += inputs[i].original.length;
      }
      const audio = processSpeechPcm(joined, rate);
      let from = 0;
      offset = 0;
      for (let i = first; i < end; i++) {
        offset += inputs[i].original.length;
        const to = Math.round(offset * audio.length / samples);
        result.push(audio.subarray(from, to));
        from = to;
      }
    }
    first = end;
  }
  return result;
}

export class ClipQueue<K extends string = string> implements QueueView<K> {
  private clips: Scheduled<K>[] = [];
  private rate = 1;
  private short: Input<K>[] = [];
  private shortSamples = 0;
  private cancelFlush?: () => void;
  /** When the last scheduled clip ends: the next one starts there, or one lead ahead of the clock if that has passed. */
  private tail = 0;
  /**
   * The latest natural clip end seen so far. A clip's own `onended` proves
   * the audio clock has passed that clip's end, even when the main thread's
   * `currentTime` has not caught up yet (Chromium can fire `onended` a
   * render quantum early); `position()` clamps to this so the gap between
   * one clip's early end and the clock catching up never reads as silence.
   */
  private endedAt = 0;
  /** How many times `clear()` has run. */
  private clearCount = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly timeline: AudioTimeline, private readonly leadS = LEAD_S, private readonly clock: Pick<Clock, 'setTimeout'> = realClock) {}

  enqueue(key: K, pcm: Int16Array, group: string = key): void {
    if (pcm.length === 0) return;
    const input = { key, original: pcm, group };
    if (this.short.length && this.short[0].group !== group) this.flushShort();
    if (this.rate !== 1 && pcm.length < SHORT_BATCH_SAMPLES) {
      // Some providers stream 10–20 ms packets, shorter than a voice period
      // plus the overlap window. Stretch adjacent packets of one utterance together.
      this.short.push(input);
      this.shortSamples += pcm.length;
      if (this.shortSamples >= SHORT_BATCH_SAMPLES) this.flushShort();
      else {
        this.cancelFlush ??= this.clock.setTimeout(() => {
          try { this.flushShort(); }
          catch (error) {
            reportError('ClipQueue', `Could not play buffered speech: ${describeCause(error)}`, { cause: error, dedupeKey: 'clipQueue:shortSpeech' });
          }
        }, 80);
        this.notify();
      }
      return;
    }
    this.flushShort();
    this.append([input], [processSpeechPcm(pcm, this.rate)]);
  }

  private flushShort(): void {
    if (!this.short.length) return;
    const inputs = this.short;
    this.discardShort();
    this.append(inputs, renderInputs(inputs, this.rate));
  }

  private discardShort(): void {
    this.cancelFlush?.();
    this.cancelFlush = undefined;
    this.short = [];
    this.shortSamples = 0;
  }

  private append(inputs: Input<K>[], rendered: Int16Array[]): void {
    const now = this.timeline.now();
    // Continue at the tail while at least two render quanta of it are still
    // ahead of the clock; otherwise start fresh, one lead ahead. Streaming
    // TTS usually leaves less than a full lead buffered, so gluing every
    // clip to `tail` (the old rule) opened a gap of up to LEAD_S between
    // back-to-back clips whenever less was buffered.
    let at = this.tail > now + STARVED_S ? this.tail : now + this.leadS;
    try {
      for (const [i, input] of inputs.entries()) {
        if (!rendered[i].length) continue;
        const clip = this.schedule(input, rendered[i], at);
        if (clip.done) continue;
        at = this.tail = clip.end;
        this.clips.push(clip);
      }
    } finally {
      this.notify();
    }
  }

  /** Keep the audible clip intact. Replace waiting clips at their next boundary
   * as a batch, so karaoke and the voice-idle gate never see a false stop. */
  setPlaybackRate(rate: number): void {
    if (rate === this.rate) return;
    const firstWaiting = () => {
      const now = Math.max(this.timeline.now(), this.endedAt);
      return this.clips.findIndex(clip => clip.at > now + STARVED_S);
    };
    const start = firstWaiting();
    const rendered = start < 0 ? [] : renderInputs(this.clips.slice(start), rate);
    // The audio thread keeps playing during DSP. A chunk that has since started
    // stays on its original schedule, even after a long queue on a slow machine.
    const first = start < 0 ? -1 : firstWaiting();
    if (first >= 0) {
      const waiting = this.clips.slice(first);
      const replacements: Scheduled<K>[] = [];
      let at = waiting[0].at;
      try {
        for (const [index, clip] of waiting.entries()) {
          const pcm = rendered[first - start + index];
          if (!pcm.length) continue;
          const next = this.schedule(clip, pcm, at);
          if (!next.done) replacements.push(next);
          at = next.end;
        }
      } catch (error) {
        this.stopClips(replacements);
        throw error;
      }
      this.stopClips(waiting);
      this.clips.splice(first, waiting.length, ...replacements);
      this.tail = this.clips[this.clips.length - 1]?.end ?? 0;
    }
    this.rate = rate;
    if (rate === 1) this.flushShort();
    if (first >= 0) this.notify();
  }

  private schedule({ key, original, group }: Input<K>, pcm: Int16Array, at: number): Scheduled<K> {
    const clip: Scheduled<K> = { key, original, group, at, end: at + pcm.length / SAMPLE_RATE, stop: () => {}, done: false };
    // Play before recording anything: if this throws, nothing is left
    // behind (no stuck `pending`); if `onEnded` already fired inside `play`
    // (`clip.done`), there is nothing to keep either.
    clip.stop = this.timeline.play(pcm, at, () => this.finish(clip));
    return clip;
  }

  /** Stops what plays and drops what is queued. Counted every time, whether or not it held clips: a live queue's held karaoke ends here. */
  clear(): void {
    this.discardShort();
    const clips = this.clips;
    this.clips = [];
    this.tail = 0;
    this.endedAt = 0;
    this.clearCount += 1;
    this.stopClips(clips);
    this.notify();
  }

  private stopClips(clips: Scheduled<K>[]): void {
    for (const clip of clips) {
      clip.done = true;
      clip.stop();
    }
  }

  position(): Playing<K> | null {
    const now = Math.max(this.timeline.now(), this.endedAt);
    const clip = this.clips.find((c) => c.at <= now && now < c.end);
    return clip ? { key: clip.key, t: (now - clip.at) * 1000, ms: (clip.end - clip.at) * 1000 } : null;
  }

  get pending(): number {
    return this.clips.length + this.short.length;
  }

  get clears(): number {
    return this.clearCount;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private finish(clip: Scheduled<K>): void {
    if (clip.done) return;
    clip.done = true;
    // A clip that `clear()` stopped already had `done` set true before this
    // ran, so only a natural end reaches here and moves the clamp.
    this.endedAt = Math.max(this.endedAt, clip.end);
    this.clips = this.clips.filter((c) => c !== clip);
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        reportError('ClipQueue', `A queue subscriber threw: ${describeCause(error)}`, { cause: error, dedupeKey: 'clipQueue:subscriber' });
      }
    }
  }
}
