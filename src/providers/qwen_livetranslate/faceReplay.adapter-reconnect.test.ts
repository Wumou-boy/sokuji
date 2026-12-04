import { expect, it } from 'vitest';
import { createQwenAdapter } from './adapter';
import { createQwenFaceReplay } from './faceReplay';
import { fakeHeaderSockets } from '../../lib/contract/testing/headerSocket';
import { flush } from '../../lib/contract/testing/drive';
import { trackedClock } from '../../lib/contract/testing/trackedClock';
import { MANUAL_CTX, SERVER, KEY, configFor } from './testing';

it('resubmits a committed auxiliary caption on the real Qwen adapter and ignores the old socket response', async () => {
  const seam = fakeHeaderSockets();
  const { clock } = trackedClock();
  const adapter = createQwenAdapter({ openHeaderSocket: seam.open, detect: async () => ({ endpoint: 'intl' }) });
  const replayEvents: import('../../lib/contract/adapter').AdapterEvents[] = [];
  const replay = createQwenFaceReplay({
    signal: new AbortController().signal,
    start: (events, signal) => {
      replayEvents.push(events);
      return adapter.start({ context: MANUAL_CTX, config: configFor(MANUAL_CTX), credentials: KEY, clock, signal }, { ...events, closed: () => {} });
    },
  });
  const handshake = async (id: string) => {
    for (let i = 0; i < 5; i += 1) await flush();
    const socket = seam.sockets.last();
    socket.open();
    await flush();
    socket.receive(SERVER.created(id));
    socket.receive(SERVER.updated());
    for (let i = 0; i < 6; i += 1) await flush();
    return socket;
  };

  try {
    const pcm = new Int16Array(4_800).fill(300);
    const outputs: string[] = [];
    let settled = false;
    const result = replay.translateStream((async function* () { yield pcm; })(), new AbortController().signal, (text) => outputs.push(text))
      .then((text) => { settled = true; return text; });
    const first = await handshake('sess_1');
    expect(first.sentJson().map((x: any) => x.type)).toContain('input_audio_buffer.commit');

    first.serverClose(1011, 'Internal error');
    const second = await handshake('sess_2');
    expect(second).not.toBe(first);
    for (let i = 0; i < 30 && !second.sentJson().some((x: any) => x.type === 'input_audio_buffer.commit'); i += 1) await flush();
    expect(second.sentJson().map((x: any) => x.type)).toContain('input_audio_buffer.commit');

    replayEvents[0].segmentOpened({ ref: 1, side: 'translation' });
    replayEvents[0].segmentText({ ref: 1, text: '过期字幕' });
    replayEvents[0].segmentClosed({ ref: 1 });
    replayEvents[0].frame({ direction: 'in', type: 'response.done', payload: { status: 'completed' } });
    for (let i = 0; i < 4; i += 1) await flush();
    expect(settled).toBe(false);
    expect(outputs).toEqual([]);

    second.receive(SERVER.textDelta('new-item', '霓虹'));
    second.receive(SERVER.textDone('new-item', '霓虹河'));
    second.receive(SERVER.responseDone());
    await expect(result).resolves.toBe('霓虹河');
    expect(outputs).toEqual(['霓虹', '霓虹河']);
  } finally {
    await replay.stop();
  }
}, 15_000);
