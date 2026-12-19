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
import { processSpeechPcm, SPEECH_TEMPO_MAX, SPEECH_TEMPO_MIN } from './speechTempo';
import { autoFactor, slew } from './speed/control';
import { MIN_CATCH_UP_LIMIT } from './speed/constants';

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
  /** Milliseconds into the logical speech entry, on the audio clock. */
  t: number;
  /** The logical speech entry's full rendered duration in milliseconds, including any bounded scheduled pieces. */
  ms: number;
}

/** A read-only view of a queue, for karaoke and the playing indicator. */
export interface QueueView<K extends string = string> {
  /** Exact, against the audio clock; null in a gap and when idle. */
  position(): Playing<K> | null;
  /** How many logical speech entries are scheduled, waiting to render, or playing. */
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
  id: number;
  key: K;
  original: Int16Array;
  group: string;
}

interface Scheduled<K> extends Input<K> {
  at: number;
  end: number;
  outputSamples: number;
  logicalOffsetSamples: number;
  stop: () => void;
  done: boolean;
}

const SHORT_BATCH_SAMPLES = SAMPLE_RATE * 0.08;
/** Keep enough audio scheduled to bridge ordinary background timer throttling. */
const LOOKAHEAD_S = 1.5;
/** A rate conversion batch stays small enough to yield frequently to rendering and input. */
const MAX_RENDER_BATCH_SAMPLES = SAMPLE_RATE * 0.1;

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
  /** Effective rate of the last rendered batch. Only automatic playback varies it. */
  private rate = 1;
  private catchUpMax?: number;
  /** Original clips waiting for a bounded scheduling window. */
  private waiting: Input<K>[] = [];
  private waitingSamples = 0;
  /** Logical clips stay pending while any source pieces remain scheduled or queued. */
  private readonly pendingIds = new Set<number>();
  private readonly partsRemaining = new Map<number, number>();
  /** Rendered output duration gives split pieces one continuous karaoke clock. */
  private readonly logicalOutputSamples = new Map<number, number>();
  private nextInputId = 1;
  private short: Input<K>[] = [];
  private shortSamples = 0;
  private cancelFlush?: () => void;
  private cancelPump?: () => void;
  private pumpGeneration = 0;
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
    if (this.catchUpMax !== undefined && this.pending === 0) this.rate = 1;
    const input: Input<K> = { id: this.nextInputId++, key, original: pcm, group };
    this.pendingIds.add(input.id);
    this.partsRemaining.set(input.id, 1);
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
    const now = Math.max(this.timeline.now(), this.endedAt);
    const at = this.tail > now + STARVED_S ? this.tail : now + this.leadS;
    if (this.rate === 1 && pcm.length <= MAX_RENDER_BATCH_SAMPLES && !this.waiting.length && !this.cancelPump && at < now + LOOKAHEAD_S) {
      try {
        this.append([input], [pcm]);
      } catch (error) {
        this.pendingIds.delete(input.id);
        this.partsRemaining.delete(input.id);
        this.logicalOutputSamples.delete(input.id);
        throw error;
      }
      return;
    }
    this.waiting.push(input);
    this.waitingSamples += input.original.length;
    this.notify();
    if (!this.clips.length && !this.cancelPump) this.pump();
    else this.requestPump();
  }

  private flushShort(): void {
    if (!this.short.length) return;
    const inputs = this.short;
    this.waitingSamples += this.shortSamples;
    this.discardShort();
    this.waiting.push(...inputs);
    if (!this.clips.length && !this.cancelPump) this.pump();
    else this.requestPump();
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
    const priorCount = this.clips.length;
    const priorTail = this.tail;
    const priorOffsets = new Map<number, number | undefined>();
    try {
      for (const [i, input] of inputs.entries()) {
        if (!rendered[i].length) continue;
        const output = rendered[i];
        const logicalOffset = this.logicalOutputSamples.get(input.id) ?? 0;
        if (!priorOffsets.has(input.id)) priorOffsets.set(input.id, this.logicalOutputSamples.get(input.id));
        this.logicalOutputSamples.set(input.id, logicalOffset + output.length);
        const clip = this.schedule(input, output, at, logicalOffset);
        if (clip.done) continue;
        at = this.tail = clip.end;
        this.clips.push(clip);
      }
    } catch (error) {
      const added = this.clips.splice(priorCount);
      this.tail = priorTail;
      this.stopClips(added);
      for (const [id, offset] of priorOffsets) {
        if (offset === undefined) this.logicalOutputSamples.delete(id);
        else this.logicalOutputSamples.set(id, offset);
      }
      throw error;
    } finally {
      this.notify();
    }
  }

  /** Keep the audible clip intact. Replace waiting clips at their next boundary
   * as a batch, so karaoke and the voice-idle gate never see a false stop. */
  setPlaybackRate(rate: number, catchUpMax?: number): void {
    if (catchUpMax === this.catchUpMax && (catchUpMax !== undefined || rate === this.rate)) return;
    if (!Number.isFinite(rate) || rate < SPEECH_TEMPO_MIN || rate > SPEECH_TEMPO_MAX) {
      throw new RangeError(`Speech playback speed must be between ${SPEECH_TEMPO_MIN} and ${SPEECH_TEMPO_MAX}`);
    }
    if (catchUpMax !== undefined && (!Number.isFinite(catchUpMax) || catchUpMax < MIN_CATCH_UP_LIMIT || catchUpMax > SPEECH_TEMPO_MAX)) {
      throw new RangeError('Invalid automatic playback speed limit');
    }
    this.cancelPump?.();
    this.cancelPump = undefined;
    this.pumpGeneration += 1;
    const now = Math.max(this.timeline.now(), this.endedAt);
    // Keep only audio already audible or too close to replace safely. Preserve
    // the originals for every other clip, then rerender them a small batch at a time.
    const firstWaiting = this.clips.findIndex(clip => clip.at > now + STARVED_S);
    if (firstWaiting >= 0) {
      const oldWaiting = this.clips.splice(firstWaiting);
      for (const clip of oldWaiting) {
        this.waitingSamples += clip.original.length;
        const remaining = (this.logicalOutputSamples.get(clip.id) ?? 0) - clip.outputSamples;
        if (remaining > 0) this.logicalOutputSamples.set(clip.id, remaining);
        else this.logicalOutputSamples.delete(clip.id);
      }
      this.waiting = [...oldWaiting.map(({ id, key, original, group }) => ({ id, key, original, group })), ...this.waiting];
      this.stopClips(oldWaiting);
    }
    this.tail = this.clips[this.clips.length - 1]?.end ?? 0;
    this.rate = catchUpMax === undefined ? rate : this.catchUpMax === undefined ? 1 : Math.min(this.rate, catchUpMax);
    this.catchUpMax = catchUpMax;
    if (this.rate === 1) this.flushShort();
    this.notify();
    if (this.waiting.length) this.requestPump();
  }

  private requestPump(delay = 0): void {
    if (this.cancelPump) return;
    const generation = this.pumpGeneration;
    this.cancelPump = this.clock.setTimeout(() => {
      this.cancelPump = undefined;
      if (generation === this.pumpGeneration) this.pump();
    }, delay);
  }

  /** Schedule a bounded lookahead. Rate conversion yields between small batches. */
  private pump(): void {
    const now = Math.max(this.timeline.now(), this.endedAt);
    const at = this.tail > now + STARVED_S ? this.tail : now + this.leadS;
    if (!this.waiting.length || at >= now + LOOKAHEAD_S) {
      if (this.waiting.length && this.clips.length) {
        const delay = Math.max(16, (this.tail - now - LOOKAHEAD_S) * 1000);
        this.requestPump(delay);
      }
      return;
    }

    // A multi-second provider delta is split before rendering or scheduling so
    // neither WSOLA nor AudioBufferSourceNode creation monopolizes one task.
    const first = this.waiting[0];
    if (first.original.length > MAX_RENDER_BATCH_SAMPLES) {
      const partCount = Math.ceil(first.original.length / MAX_RENDER_BATCH_SAMPLES);
      const parts: Input<K>[] = [];
      for (let offset = 0; offset < first.original.length; offset += MAX_RENDER_BATCH_SAMPLES) {
        const end = Math.min(first.original.length, offset + MAX_RENDER_BATCH_SAMPLES);
        parts.push({ ...first, original: first.original.subarray(offset, end) });
      }
      this.waiting.splice(0, 1, ...parts);
      this.partsRemaining.set(first.id, partCount);
    }

    // WSOLA batches are capped around 100 ms and run in their own task, allowing
    // pointer, paint, and audio callbacks to run between batches.
    let count = 1;
    let samples = this.waiting[0].original.length;
    while (count < this.waiting.length && samples < MAX_RENDER_BATCH_SAMPLES) {
      const next = this.waiting[count];
      if (this.rate !== 1 && (next.group !== this.waiting[0].group || next.original.length >= SHORT_BATCH_SAMPLES)) break;
      if (samples + next.original.length > MAX_RENDER_BATCH_SAMPLES) break;
      samples += next.original.length;
      count += 1;
    }
    // Like Sokuji's speed stage, count rendered audio on the audio clock and
    // unrendered audio at 1x. The 1.5 s scheduling horizon alone can never
    // see the 2 s threshold. Each voice owns its own backlog and slew.
    const previousRate = this.rate;
    if (this.catchUpMax !== undefined) {
      const ahead = Math.max(0, this.tail - now);
      const backlog = ahead + (this.waitingSamples + this.shortSamples) / SAMPLE_RATE;
      const target = autoFactor(backlog, this.catchUpMax);
      this.rate = slew(previousRate, target, samples / SAMPLE_RATE / previousRate);
    }
    const inputs = this.waiting.splice(0, count);
    this.waitingSamples -= samples;
    try {
      this.append(inputs, renderInputs(inputs, this.rate));
    } catch (error) {
      // Put the source clips back so a transient sink failure does not corrupt
      // queue order or discard audio. The next enqueue/rate change can retry.
      this.waiting.unshift(...inputs);
      this.waitingSamples += samples;
      this.rate = previousRate;
      reportError('ClipQueue', `Could not play buffered speech: ${describeCause(error)}`, { cause: error, dedupeKey: 'clipQueue:bufferedSpeech' });
      return;
    }

    if (this.waiting.length) {
      this.requestPump(this.tail >= now + LOOKAHEAD_S
        ? Math.max(16, (this.tail - now - LOOKAHEAD_S) * 1000)
        : 0);
    }
  }

  private schedule(input: Input<K>, pcm: Int16Array, at: number, logicalOffsetSamples: number): Scheduled<K> {
    const clip: Scheduled<K> = {
      ...input, at, end: at + pcm.length / SAMPLE_RATE, outputSamples: pcm.length,
      logicalOffsetSamples, stop: () => {}, done: false,
    };
    // Play before recording anything: if this throws, nothing is left
    // behind (no stuck `pending`); if `onEnded` already fired inside `play`
    // (`clip.done`), there is nothing to keep either.
    clip.stop = this.timeline.play(pcm, at, () => this.finish(clip));
    return clip;
  }

  /** Stops what plays and drops what is queued. Counted every time, whether or not it held clips: a live queue's held karaoke ends here. */
  clear(): void {
    this.discardShort();
    this.cancelPump?.();
    this.cancelPump = undefined;
    this.pumpGeneration += 1;
    this.waiting = [];
    this.waitingSamples = 0;
    if (this.catchUpMax !== undefined) this.rate = 1;
    this.pendingIds.clear();
    this.partsRemaining.clear();
    this.logicalOutputSamples.clear();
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
    if (!clip) return null;
    const remainingSamples = [...this.waiting, ...this.short]
      .filter(input => input.id === clip.id)
      .reduce((samples, input) => samples + Math.round(input.original.length / this.rate), 0);
    const totalSamples = (this.logicalOutputSamples.get(clip.id) ?? 0) + remainingSamples;
    return {
      key: clip.key,
      t: clip.logicalOffsetSamples / SAMPLE_RATE * 1000 + (now - clip.at) * 1000,
      ms: totalSamples / SAMPLE_RATE * 1000,
    };
  }

  get pending(): number {
    return this.pendingIds.size;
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
    const partsLeft = (this.partsRemaining.get(clip.id) ?? 1) - 1;
    if (partsLeft <= 0) {
      this.partsRemaining.delete(clip.id);
      this.pendingIds.delete(clip.id);
      this.logicalOutputSamples.delete(clip.id);
    } else {
      this.partsRemaining.set(clip.id, partsLeft);
    }
    this.notify();
    if (this.waiting.length) this.requestPump();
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
