import { describe, it, expect, vi } from 'vitest';
import { SAMPLE_RATE } from '../contract/adapter';
import { createVirtualClock } from '../contract/clock';
import { ClipQueue, LEAD_S, type AudioTimeline } from './clipQueue';

const reportErrorSpy = vi.hoisted(() => vi.fn());
vi.mock('../diagnostics/report', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../diagnostics/report')>();
  return { ...actual, reportError: reportErrorSpy };
});

/** A timeline the test moves by hand; a clip ends once the clock passes its end, or when stopped. */
function fakeTimeline() {
  let now = 0;
  const plays: Array<{ pcm: Int16Array; at: number; onEnded: () => void; stopped: boolean; done: boolean }> = [];
  const timeline: AudioTimeline = {
    now: () => now,
    play(pcm, at, onEnded) {
      const play = { pcm, at, onEnded, stopped: false, done: false };
      plays.push(play);
      return () => {
        play.stopped = true;
        if (!play.done) {
          play.done = true;
          play.onEnded();
        }
      };
    },
  };
  const advance = (seconds: number) => {
    now += seconds;
    for (const play of plays) {
      if (!play.done && play.at + play.pcm.length / SAMPLE_RATE <= now) {
        play.done = true;
        play.onEnded();
      }
    }
  };
  return { timeline, plays, advance };
}

/** `ms` milliseconds of pcm. */
const pcm = (ms: number) => new Int16Array((SAMPLE_RATE * ms) / 1000);

describe('ClipQueue', () => {
  it('catches up smoothly beyond 2s even with only 1.5s scheduled, respects the limit and resets on idle', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const clock = createVirtualClock(0);
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.setPlaybackRate(0.5, 1.1);
    const packet = pcm(100).fill(4000);
    for (let i = 0; i < 100; i++) queue.enqueue(String(i), packet);
    for (let i = 0; i < 220; i++) {
      clock.advance(50);
      advance(0.05);
    }
    expect(queue.pending).toBe(0);
    expect(plays).toHaveLength(100);
    const rates = plays.map(p => packet.length / p.pcm.length);
    expect(rates[0]).toBe(1);
    expect(Math.max(...rates)).toBeCloseTo(1.1, 3);
    expect(rates[rates.length - 1]).toBeLessThan(1.1);
    expect(plays.reduce((n, p) => n + p.pcm.length, 0)).toBeLessThan(SAMPLE_RATE * 9.7);
    for (let i = 1; i < plays.length; i++) {
      expect(plays[i].at).toBeCloseTo(plays[i - 1].at + plays[i - 1].pcm.length / SAMPLE_RATE, 6);
      expect(Math.abs(rates[i] - rates[i - 1])).toBeLessThan(0.004);
    }
    queue.enqueue('fresh', packet);
    expect(plays[plays.length - 1].pcm).toBe(packet);
    queue.clear();
    queue.enqueue('next', pcm(1200));
    clock.advance(0);
    expect(plays.slice(-12).every(p => p.pcm.length === packet.length)).toBe(true);
  });

  it('counts large provider deltas once and honors a mid-stream return to the saved fixed speed', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const clock = createVirtualClock(0);
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.setPlaybackRate(0.8, 1.5);
    queue.enqueue('long', pcm(4000).fill(5000));
    clock.advance(0);
    expect(plays[0].pcm.length).toBeLessThan(pcm(100).length);
    advance(LEAD_S + 0.02);
    queue.setPlaybackRate(0.8);
    clock.advance(0);
    expect(queue.position()?.key).toBe('long');
    expect(plays[0].stopped).toBe(false);
    expect(plays.slice(1).filter(p => !p.stopped).every(p => p.pcm.length === pcm(125).length)).toBe(true);
    queue.clear();
    queue.setPlaybackRate(0.8, 1.5);
    queue.enqueue('after clear', pcm(900));
    clock.advance(0);
    expect(plays.slice(-9).every(p => p.pcm.length === pcm(100).length)).toBe(true);
  });

  it('groups short speech deltas at 2×, keeping their distinct subtitle keys on a continuous timeline', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const clock = createVirtualClock(0);
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.setPlaybackRate(2);
    for (const id of ['a', 'b', 'c', 'd']) queue.enqueue(id, pcm(20), 'utterance');
    expect(queue.pending).toBe(4);
    clock.advance(0);
    expect(plays.map(p => p.pcm.length)).toEqual(Array(4).fill(240));
    advance(LEAD_S + 0.025);
    expect(queue.position()?.key).toBe('c');
    clock.advance(100);
    expect(plays).toHaveLength(4);
  });

  it('flushes a short last packet without needing a provider end event, and cancels it on clear', () => {
    const { timeline, plays } = fakeTimeline();
    const clock = createVirtualClock(0);
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.setPlaybackRate(0.5);
    queue.enqueue('a', pcm(20));
    expect(queue.pending).toBe(1);
    expect(plays).toHaveLength(0);
    clock.advance(80);
    expect(plays.map(p => p.pcm.length)).toEqual([960]);
    queue.enqueue('b', pcm(20));
    queue.clear();
    clock.advance(100);
    expect(plays).toHaveLength(1);
    expect(queue.pending).toBe(0);
  });

  it('plays clips back to back in the order they were enqueued, the first one lead ahead of the clock', () => {
    const { timeline, plays } = fakeTimeline();
    const clock = createVirtualClock();
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.enqueue('a', pcm(200));
    queue.enqueue('b', pcm(100));
    clock.advance(0);
    expect(plays.map((p) => p.at)).toEqual([LEAD_S, LEAD_S + 0.1, LEAD_S + 0.2]);
    expect(queue.pending).toBe(2);
  });

  it('says which clip plays and how far into it, and null before it starts and once it has ended', () => {
    const { timeline, advance } = fakeTimeline();
    const clock = createVirtualClock();
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.enqueue('a', pcm(200));
    clock.advance(0);
    expect(queue.position()).toBeNull();
    advance(LEAD_S + 0.05);
    expect(queue.position()?.key).toBe('a');
    expect(queue.position()?.t).toBeCloseTo(50, 6);
    advance(0.2);
    expect(queue.position()).toBeNull();
    expect(queue.pending).toBe(0);
  });

  it("reports the clip's whole duration, on the audio clock, independent of pcm length", () => {
    const { timeline, advance } = fakeTimeline();
    const clock = createVirtualClock();
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.enqueue('a', pcm(200));
    clock.advance(0);
    advance(LEAD_S + 0.05);
    expect(queue.position()?.ms).toBeCloseTo(200, 6);
  });

  it('moves to the next clip at the boundary', () => {
    const { timeline, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(100));
    queue.enqueue('b', pcm(100));
    advance(LEAD_S + 0.15);
    expect(queue.position()?.key).toBe('b');
    expect(queue.position()?.t).toBeCloseTo(50, 6);
  });

  it('is null in a gap: a clip enqueued after the queue drained starts one lead ahead of the clock, not at the old tail', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(100));
    advance(1);
    expect(queue.position()).toBeNull();
    queue.enqueue('b', pcm(100));
    expect(plays[1].at).toBeCloseTo(1 + LEAD_S, 9);
  });

  it('tells subscribers when a clip is enqueued and when one ends', () => {
    const { timeline, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    const heard = vi.fn();
    const off = queue.subscribe(heard);
    queue.enqueue('a', pcm(100));
    expect(heard).toHaveBeenCalledTimes(1);
    advance(1);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    queue.enqueue('b', pcm(100));
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('clear stops every clip, drops them, tells subscribers once, and the next clip starts fresh', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const clock = createVirtualClock();
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.enqueue('a', pcm(500));
    queue.enqueue('b', pcm(500));
    clock.advance(0);
    advance(LEAD_S + 0.1);
    const heard = vi.fn();
    queue.subscribe(heard);
    queue.clear();
    expect(plays.every((p) => p.done || p.stopped)).toBe(true);
    expect(queue.pending).toBe(0);
    expect(queue.position()).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    queue.enqueue('c', pcm(100));
    expect(plays[plays.length - 1].at).toBeCloseTo(LEAD_S + 0.1 + LEAD_S, 9);
  });

  it('ignores an empty clip', () => {
    const { timeline, plays } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', new Int16Array(0));
    expect(plays).toHaveLength(0);
    expect(queue.pending).toBe(0);
  });

  it('continues back to back while two render quanta are still buffered, and starts fresh once starved', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(100));
    expect(plays[0].at).toBeCloseTo(LEAD_S, 9);
    advance(0.12);
    queue.enqueue('b', pcm(100));
    expect(plays[1].at).toBeCloseTo(LEAD_S + 0.1, 9);
    advance(0.125); // now 0.245; b ends at 0.25 — less than STARVED_S left
    queue.enqueue('c', pcm(100));
    expect(plays[2].at).toBeCloseTo(0.245 + LEAD_S, 9);
  });

  it('a timeline that throws leaves no clip behind', () => {
    let calls = 0;
    const ats: number[] = [];
    const timeline: AudioTimeline = {
      now: () => 0,
      play: (_pcm, at) => {
        calls += 1;
        ats.push(at);
        if (calls === 1) throw new Error('sink gone');
        return () => {};
      },
    };
    const queue = new ClipQueue(timeline);
    expect(() => queue.enqueue('a', pcm(100))).toThrow();
    expect(queue.pending).toBe(0);
    queue.enqueue('b', pcm(100));
    expect(queue.pending).toBe(1);
    expect(ats[1]).toBeCloseTo(LEAD_S, 9);
  });

  it('a clip the timeline ends at once is not kept', () => {
    const timeline: AudioTimeline = {
      now: () => 0,
      play: (_pcm, _at, onEnded) => {
        onEnded();
        return () => {};
      },
    };
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(100));
    expect(queue.pending).toBe(0);
  });

  it('a subscriber that throws is reported and does not keep the next from hearing', () => {
    const { timeline } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    reportErrorSpy.mockClear();
    queue.subscribe(() => { throw new Error('buggy karaoke'); });
    const heard = vi.fn();
    queue.subscribe(heard);
    queue.enqueue('a', pcm(100));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(reportErrorSpy).toHaveBeenCalledTimes(1);
  });

  it("an early onended does not blank the position: the next clip is found from its own end, not the lagging clock", () => {
    const { timeline, plays, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(100));
    queue.enqueue('b', pcm(100));
    advance(LEAD_S + 0.099); // one render quantum short of 'a's scheduled end
    // Chromium can fire a clip's onended while ctx.currentTime is still short
    // of its scheduled end; 'a' is gone from the queue before the clock says so.
    plays[0].onEnded();
    expect(queue.position()?.key).toBe('b');
    expect(queue.position()?.t).toBeCloseTo(0, 1);
  });

  it('clear() resets the clamp: a later clip is judged against the real clock, not a stale ended time', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(100));
    advance(LEAD_S + 0.099);
    plays[0].onEnded(); // early onended: the clamp jumps to 'a's scheduled end
    queue.clear();
    // A timeline reset (a rebuilt AudioContext) can read an earlier `now`
    // than the stale clamp; simulate that by winding the clock back.
    advance(-(LEAD_S + 0.099));
    queue.enqueue('b', pcm(200));
    // 'b' has not started yet on the real (reset) clock: a leftover clamp
    // from before the reset must not report it as already playing.
    expect(queue.position()).toBeNull();
  });

  it('a clip stopped by clear() does not move the clamp: only a natural end proves the clock has passed', () => {
    const { timeline, advance } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    queue.enqueue('a', pcm(1000)); // ends far in the future
    advance(LEAD_S + 0.05); // well before 'a' would naturally end
    queue.clear(); // stops 'a' early
    queue.enqueue('b', pcm(100));
    // If clearing had advanced the clamp to 'a's scheduled end, 'b' would be
    // misreported as already playing.
    expect(queue.position()).toBeNull();
  });

  it('counts every clear(), even one on an idle queue, and tells subscribers each time', () => {
    const { timeline } = fakeTimeline();
    const queue = new ClipQueue(timeline);
    expect(queue.clears).toBe(0);
    const heard = vi.fn();
    queue.subscribe(heard);
    queue.clear();
    expect(queue.clears).toBe(1);
    expect(heard).toHaveBeenCalledTimes(1);
    queue.enqueue('a', pcm(100));
    queue.clear();
    expect(queue.clears).toBe(2);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it.each([
    { durationMs: 10_000, packetMs: 20 }, { durationMs: 10_000, packetMs: 100 },
    { durationMs: 30_000, packetMs: 20 }, { durationMs: 30_000, packetMs: 100 },
  ])('retimes $durationMs ms of $packetMs ms packets without rendering the backlog in the rate-change task', ({ durationMs, packetMs }) => {
    const { timeline, plays } = fakeTimeline();
    const clock = createVirtualClock(0);
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    const count = durationMs / packetMs;
    for (let i = 0; i < count; i++) queue.enqueue(String(i), pcm(packetMs), 'utterance');
    const before = plays.length;

    const started = performance.now();
    queue.setPlaybackRate(0.5);
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(100);
    expect(plays.length).toBe(before);
    expect(queue.pending).toBe(count);
    clock.advance(0);
    expect(plays.length - before).toBeLessThan(count);
    expect(queue.pending).toBe(count);
    queue.clear();
  });

  it('slices one 10 s input into ordered parts with a continuous caption clock across repeated rate changes', () => {
    const { timeline, plays, advance } = fakeTimeline();
    const clock = createVirtualClock();
    const queue = new ClipQueue(timeline, LEAD_S, clock);
    queue.setPlaybackRate(0.5);
    queue.enqueue('long', pcm(10_000), 'utterance');
    expect(queue.pending).toBe(1);
    clock.advance(0);
    expect(plays.length).toBeGreaterThan(1);
    expect(plays.every(play => play.pcm.length <= SAMPLE_RATE * 0.2)).toBe(true);
    const firstSchedule = plays.filter(play => !play.stopped);
    for (let i = 1; i < firstSchedule.length; i++) {
      expect(firstSchedule[i].at).toBeCloseTo(firstSchedule[i - 1].at + firstSchedule[i - 1].pcm.length / SAMPLE_RATE, 9);
    }
    advance(0.25);
    expect(queue.position()?.key).toBe('long');
    expect(queue.position()?.t).toBeCloseTo(200, 3);
    expect(queue.position()?.ms).toBeCloseTo(20_000, 3);

    queue.setPlaybackRate(2);
    clock.advance(0);
    expect(queue.pending).toBe(1);
    const liveSchedule = plays.filter(play => !play.stopped && !play.done).sort((a, b) => a.at - b.at);
    for (let i = 1; i < liveSchedule.length; i++) {
      expect(liveSchedule[i].at).toBeCloseTo(liveSchedule[i - 1].at + liveSchedule[i - 1].pcm.length / SAMPLE_RATE, 9);
    }
    advance(0.05);
    expect(queue.position()?.key).toBe('long');
    expect(queue.position()?.t).toBeCloseTo(250, 3);
    expect(queue.position()?.ms).toBeCloseTo(5_300, 3);
    queue.clear();
    expect(queue.pending).toBe(0);
  });
});
