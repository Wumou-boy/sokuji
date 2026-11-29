/**
 * Pitch-preserving playback-rate conversion for translated 24 kHz mono PCM.
 *
 * Each incoming audio delta is complete on its own: this deliberately keeps
 * no cross-call state or tail waiting, because the live speech contract has no
 * reliable end-of-audio event. WSOLA overlaps short grains from the same delta
 * and searches for a nearby waveform match before each overlap. Short edge
 * grains are pinned to the source so adjacent deltas retain their local
 * waveform shape at the boundaries.
 */
export const SPEECH_TEMPO_MIN = 0.5;
export const SPEECH_TEMPO_MAX = 2;

const SAMPLE_RATE = 24_000;
const MAX_FRAME = Math.round(SAMPLE_RATE * 0.02);
const MIN_VOICE_F0_HZ = 80;
const EDGE_SAMPLES = Math.round(SAMPLE_RATE * 0.003);
const EDGE_BLEND_SAMPLES = Math.round(SAMPLE_RATE * 0.0015);

/**
 * Return this translated-speech delta at `speed` while preserving its pitch.
 * A value above 1 is faster and shorter; a value below 1 is slower and longer.
 * At 1x, the original array is returned without copying or changing a sample.
 * Short deltas use proportionally smaller grains so their returned duration
 * still follows the requested rate; quality improves with more local context.
 */
export function processSpeechPcm(pcm: Int16Array, speed: number): Int16Array {
  if (!Number.isFinite(speed) || speed < SPEECH_TEMPO_MIN || speed > SPEECH_TEMPO_MAX) {
    throw new RangeError(`Speech playback speed must be between ${SPEECH_TEMPO_MIN} and ${SPEECH_TEMPO_MAX}`);
  }
  if (speed === 1 || pcm.length === 0) return pcm;

  const outputLength = Math.max(1, Math.round(pcm.length / speed));
  const frameLength = Math.min(MAX_FRAME, pcm.length);
  const overlap = Math.floor(frameLength / 2);
  const synthesisHop = frameLength - overlap;
  const maxSourceAt = Math.max(0, pcm.length - frameLength);
  // Half a low male voice period lets WSOLA lock to the waveform phase even
  // when a short hop lands near the opposite side of the same cycle.
  const searchRadius = Math.ceil(SAMPLE_RATE / (2 * MIN_VOICE_F0_HZ));
  const window = new Float32Array(frameLength);
  for (let i = 0; i < frameLength; i++) {
    // Raised cosine; per-sample weight normalization below keeps constant
    // signals constant through both ordinary and partial overlaps.
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / frameLength);
  }

  const sum = new Float64Array(outputLength);
  const weights = new Float64Array(outputLength);

  const sourceSample = (at: number): number => pcm[Math.min(pcm.length - 1, Math.max(0, at))] / 32768;
  const sampleOutput = (at: number): number => weights[at] > 0 ? sum[at] / weights[at] : 0;

  for (let outputAt = 0; outputAt < outputLength; outputAt += synthesisHop) {
    const expected = outputAt === 0 ? 0 : Math.round(outputAt * speed);
    let sourceAt = expected;

    if (outputAt > 0) {
      // A slow voice may need to reuse a period at 0.5x. The expected
      // absolute position keeps the search on time across successive grains.
      const first = Math.max(0, Math.min(maxSourceAt, expected - searchRadius));
      const last = Math.min(maxSourceAt, expected + searchRadius);
      let bestScore = -Infinity;
      let bestCandidate = first;
      const scoreCandidate = (candidate: number): number => {
        let dot = 0;
        let leftEnergy = 1e-12;
        let rightEnergy = 1e-12;
        const end = Math.min(overlap, outputLength - outputAt);
        for (let i = 0; i < end; i++) {
          const existing = sampleOutput(outputAt + i);
          const incoming = sourceSample(candidate + i);
          dot += existing * incoming;
          leftEnergy += existing * existing;
          rightEnergy += incoming * incoming;
        }
        return dot / Math.sqrt(leftEnergy * rightEnergy);
      };

      // Coarse scan keeps the expanded low-F0 search bounded, then the local
      // one-sample refinement avoids quantizing phase to the coarse stride.
      for (let candidate = first; candidate <= last; candidate += 4) {
        const score = scoreCandidate(candidate);
        if (score > bestScore) {
          bestScore = score;
          bestCandidate = candidate;
        }
      }
      const coarsePeak = bestCandidate;
      for (let candidate = Math.max(first, coarsePeak - 3); candidate <= Math.min(last, coarsePeak + 3); candidate++) {
        const score = scoreCandidate(candidate);
        if (score > bestScore) {
          bestScore = score;
          bestCandidate = candidate;
        }
      }
      sourceAt = bestCandidate;
    }

    const end = Math.min(frameLength, outputLength - outputAt);
    for (let i = 0; i < end; i++) {
      const weight = window[i];
      sum[outputAt + i] += sourceSample(sourceAt + i) * weight;
      weights[outputAt + i] += weight;
    }
  }

  const output = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const value = weights[i] > 0 ? sum[i] / weights[i] : sourceSample(Math.round(i * speed));
    output[i] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
  }
  // Keep a short original edge from each side. Crossfade each edge into the
  // stretched interior so pinning the source phase does not create a new click
  // at the point where the anchor ends.
  const edgeSamples = Math.min(EDGE_SAMPLES, Math.floor(frameLength / 2), Math.floor(outputLength / 4), Math.floor(pcm.length / 2));
  if (edgeSamples > 0) {
    const blendSamples = Math.min(EDGE_BLEND_SAMPLES, edgeSamples);
    const smooth = (t: number) => t * t * (3 - 2 * t);
    for (let i = 0; i < edgeSamples; i++) {
      const startBlend = i < edgeSamples - blendSamples ? 0 : smooth((i - edgeSamples + blendSamples) / blendSamples);
      const startWarped = output[i];
      output[i] = Math.round(pcm[i] * (1 - startBlend) + startWarped * startBlend);

      const outputAt = output.length - edgeSamples + i;
      const endBlend = i < blendSamples ? smooth(i / blendSamples) : 1;
      const endWarped = output[outputAt];
      const source = pcm[pcm.length - edgeSamples + i];
      output[outputAt] = Math.round(endWarped * (1 - endBlend) + source * endBlend);
    }
  }
  output[0] = pcm[0];
  output[output.length - 1] = pcm[pcm.length - 1];
  return output;
}
