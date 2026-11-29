import { describe, expect, it } from 'vitest';
import { processSpeechPcm } from './speechTempo';

const RATE = 24_000;

function tone(hz: number, frames: number, phase = 0): Int16Array {
  return Int16Array.from({ length: frames }, (_, i) => Math.round(12_000 * Math.sin((2 * Math.PI * hz * i) / RATE + phase)));
}

function estimateHz(pcm: Int16Array, expectedHz: number, from = 24, to = pcm.length - 24): number {
  const firstLag = Math.floor(RATE / (expectedHz * 1.2));
  const lastLag = Math.ceil(RATE / (expectedHz * 0.8));
  let bestLag = firstLag;
  let bestScore = -Infinity;
  for (let lag = firstLag; lag <= lastLag && from + lag < to; lag++) {
    let dot = 0;
    let leftEnergy = 1e-12;
    let rightEnergy = 1e-12;
    for (let i = from; i + lag < to; i++) {
      const left = pcm[i];
      const right = pcm[i + lag];
      dot += left * right;
      leftEnergy += left * left;
      rightEnergy += right * right;
    }
    const score = dot / Math.sqrt(leftEnergy * rightEnergy);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return RATE / bestLag;
}

function rms(pcm: Int16Array, from = 0, to = pcm.length): number {
  let energy = 0;
  for (let i = from; i < to; i++) energy += pcm[i] * pcm[i];
  return Math.sqrt(energy / Math.max(1, to - from));
}

describe('processSpeechPcm', () => {
  it('passes 1x through by identity and rate-adjusts very short deltas', () => {
    const input = tone(440, 2400);
    expect(processSpeechPcm(input, 1)).toBe(input);
    const short = tone(440, 100);
    expect(processSpeechPcm(short, 0.5)).toHaveLength(short.length * 2);
    expect(processSpeechPcm(new Int16Array(0), 2)).toHaveLength(0);
  });

  it('changes duration at the requested 0.5–2x rates', () => {
    const input = tone(440, RATE / 10);
    for (const speed of [0.5, 0.75, 1.25, 1.5, 2]) {
      expect(processSpeechPcm(input, speed).length).toBe(Math.round(input.length / speed));
    }
  });

  it('keeps the source pitch and level on 100 ms deltas', () => {
    const input = tone(440, RATE / 10);
    for (const speed of [0.5, 0.75, 1.25, 1.5, 2]) {
      const output = processSpeechPcm(input, speed);
      const skip = Math.min(Math.round(output.length * 0.1), 120);
      const hz = estimateHz(output, 440, skip, output.length - skip);
      expect(Math.abs(hz - 440), `pitch at ${speed}x: ${hz}`).toBeLessThan(30);
      expect(rms(output, skip, output.length - skip) / rms(input, 120, input.length - 120)).toBeGreaterThan(0.85);
      expect(rms(output, skip, output.length - skip) / rms(input, 120, input.length - 120)).toBeLessThan(1.15);
    }
  });

  it('keeps typical voice fundamentals with non-period-aligned packet boundaries', () => {
    for (const hz of [90, 120, 180, 240]) {
      for (const packetFrames of [2419, 7680]) {
        const input = tone(hz, packetFrames, 0.37);
        for (const speed of [0.5, 0.75, 1.25, 1.5, 2]) {
          const output = processSpeechPcm(input, speed);
          if (output === input) continue;
          const skip = Math.min(96, Math.floor(output.length / 8));
          const measured = estimateHz(output, hz, skip, output.length - skip);
          expect(Math.abs(measured - hz), `${hz} Hz at ${speed}x, ${packetFrames} samples: ${measured} Hz`).toBeLessThan(20);
        }
      }
    }
  });

  it('keeps exact endpoints and bounded jumps when 100 ms deltas are joined', () => {
    const source = tone(440, RATE);
    for (const speed of [0.5, 0.75, 1.25, 1.5, 2]) {
      let prior: Int16Array | undefined;
      let worstSeam = 0;
      const parts: Int16Array[] = [];
      for (let at = 0; at < source.length; at += RATE / 10) {
        const delta = source.subarray(at, at + RATE / 10);
        const output = processSpeechPcm(delta, speed);
        expect(output[0]).toBe(delta[0]);
        expect(output[output.length - 1]).toBe(delta[delta.length - 1]);
        if (prior) worstSeam = Math.max(worstSeam, Math.abs(output[0] - prior[prior.length - 1]));
        prior = output;
        parts.push(output);
      }
      // One sample of the source 440 Hz wave advances by at most about 1,450 counts.
      expect(worstSeam, `boundary jump at ${speed}x`).toBeLessThan(2000);
      expect(parts.reduce((n, part) => n + part.length, 0)).toBe(Math.round(source.length / speed));
    }
  });

  it('keeps both sides of short and long packet seams locally source-shaped', () => {
    for (const hz of [90, 120, 180, 240]) {
      const full = tone(hz, RATE * 2, 0.37);
      for (const packetFrames of [733, 1037, 2419, 7680]) {
        for (const speed of [0.5, 1.5, 2]) {
          let prior: Int16Array | undefined;
          let worstLocalStep = 0;
          for (let at = 0; at < full.length; at += packetFrames) {
            const delta = full.subarray(at, Math.min(full.length, at + packetFrames));
            const output = processSpeechPcm(delta, speed);
            if (prior) {
              const from = Math.max(0, prior.length - 20);
              const to = Math.min(20, output.length);
              for (let i = from + 1; i < prior.length; i++) worstLocalStep = Math.max(worstLocalStep, Math.abs(prior[i] - prior[i - 1]));
              worstLocalStep = Math.max(worstLocalStep, Math.abs(output[0] - prior[prior.length - 1]));
              for (let i = 1; i < to; i++) worstLocalStep = Math.max(worstLocalStep, Math.abs(output[i] - output[i - 1]));
            }
            prior = output;
          }
          expect(worstLocalStep, `${hz} Hz seam at ${speed}x, ${packetFrames} samples`).toBeLessThan(2500);
        }
      }
    }
  });

  it('smooths the inner edges of both anchored crossfades', () => {
    const full = tone(240, RATE * 2, 0.37);
    for (const packetFrames of [120, 240, 480, 960, 1440, 2419, 7680]) {
      for (const speed of [0.5, 1.5, 2]) {
        for (let at = 0; at < full.length; at += packetFrames) {
          const delta = full.subarray(at, Math.min(full.length, at + packetFrames));
          const output = processSpeechPcm(delta, speed);
          const edge = Math.min(72, Math.floor(Math.min(480, delta.length) / 2), Math.floor(output.length / 4), Math.floor(delta.length / 2));
          const blend = Math.min(36, edge);
          const boundaries = [edge - blend, output.length - edge];
          for (const boundary of boundaries) {
            const from = Math.max(1, boundary - 20);
            const to = Math.min(output.length, boundary + blend + 20);
            let worst = 0;
            for (let i = from; i < to; i++) worst = Math.max(worst, Math.abs(output[i] - output[i - 1]));
            expect(worst, `${packetFrames} samples at ${speed}x near output ${boundary}`).toBeLessThan(2500);
          }
        }
      }
    }
  });

  it('handles shorter streamed deltas without losing their duration or edge samples', () => {
    const packetSizesMs = [5, 8, 12, 20, 35, 60, 100];
    for (const ms of packetSizesMs) {
      const input = tone(660, Math.round((RATE * ms) / 1000));
      for (const speed of [0.5, 1.5, 2]) {
        const output = processSpeechPcm(input, speed);
        expect(output.length).toBe(Math.max(1, Math.round(input.length / speed)));
        expect(output[0]).toBe(input[0]);
        expect(output[output.length - 1]).toBe(input[input.length - 1]);
      }
    }
  });

  it('rejects rates outside the advertised range', () => {
    for (const speed of [0, 0.49, 2.01, Infinity, NaN]) {
      expect(() => processSpeechPcm(tone(440, 2400), speed)).toThrow(RangeError);
    }
  });
});
