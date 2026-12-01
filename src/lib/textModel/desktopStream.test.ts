import { describe, expect, it, vi } from 'vitest';
import { desktopTextModelStream, TEXT_MODEL_STREAM_CHANNEL, TEXT_MODEL_STREAM_CHUNK_CHANNEL } from './desktopStream';
import { TEXT_MODEL_CANCEL_CHANNEL } from './desktopTransport';

function harness(answer: (channel: string, data: any) => Promise<any> = async () => ({ status: 200 })) {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const calls: Array<{ channel: string; data: any }> = [];
  const invoke = vi.fn((channel: string, data: any) => {
    calls.push({ channel, data });
    return answer(channel, data);
  });
  const receive = (channel: string, listener: (...args: any[]) => void) => {
    const group = listeners.get(channel) ?? new Set();
    group.add(listener);
    listeners.set(channel, group);
  };
  const removeListener = (channel: string, listener: (...args: any[]) => void) => listeners.get(channel)?.delete(listener);
  return { calls, invoke, receive, removeListener, emit: (channel: string, data: unknown) => listeners.get(channel)?.forEach((listener) => listener(data)) };
}

const request = { baseUrl: 'https://api.example.com/v1', path: '/chat/completions' as const, method: 'POST' as const, headers: {}, body: '{}' };

describe('desktop SSE transport', () => {
  it('streams only matching request chunks and resolves after the final status', async () => {
    const h = harness(async (channel, data) => {
      if (channel === TEXT_MODEL_STREAM_CHANNEL) {
        h.emit(TEXT_MODEL_STREAM_CHUNK_CHANNEL, { id: 'stranger', chunk: 'ignored' });
        h.emit(TEXT_MODEL_STREAM_CHUNK_CHANNEL, { id: data.id, chunk: 'data: one\n' });
        return { status: 200 };
      }
      return true;
    });
    const chunks: string[] = [];
    await expect(desktopTextModelStream(h.invoke, h.receive, h.removeListener, request, new AbortController().signal, (chunk) => chunks.push(chunk))).resolves.toEqual({ status: 200 });
    expect(chunks).toEqual(['data: one\n']);
    expect(h.calls[0]).toMatchObject({ channel: TEXT_MODEL_STREAM_CHANNEL, data: { id: expect.any(String), ...request } });
    expect(h.removeListener).toBeDefined();
  });

  it('reports a structured desktop error without exposing request data', async () => {
    const h = harness(async () => ({ error: 'refused', message: 'Bad address.' }));
    await expect(desktopTextModelStream(h.invoke, h.receive, h.removeListener, request, new AbortController().signal, () => {})).resolves.toEqual({ error: 'refused', message: 'Bad address.' });
  });

  it('cancels the same request id and settles promptly when aborted', async () => {
    const h = harness((channel) => channel === TEXT_MODEL_STREAM_CHANNEL ? new Promise(() => {}) : Promise.resolve(true));
    const controller = new AbortController();
    const pending = desktopTextModelStream(h.invoke, h.receive, h.removeListener, request, controller.signal, () => {});
    controller.abort();
    await expect(pending).resolves.toMatchObject({ error: 'cancelled' });
    expect(h.calls.map((call) => call.channel)).toEqual([TEXT_MODEL_STREAM_CHANNEL, TEXT_MODEL_CANCEL_CHANNEL]);
    expect(h.calls[0].data.id).toBe(h.calls[1].data.id);
  });
});
