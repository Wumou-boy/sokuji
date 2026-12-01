import { isElectron } from '../../utils/environment';
import { TEXT_MODEL_CANCEL_CHANNEL } from './desktopTransport';

export const TEXT_MODEL_STREAM_CHANNEL = 'text-model:stream';
export const TEXT_MODEL_STREAM_CHUNK_CHANNEL = 'text-model:stream-chunk';

type Bridge = {
  invoke(channel: string, data?: unknown): Promise<unknown>;
  receive(channel: string, listener: (...args: any[]) => void): void;
  removeListener(channel: string, listener: (...args: any[]) => void): void;
};

let nextId = 0;
const LOAD = Math.random().toString(36).slice(2, 10);

export interface DesktopStreamRequest {
  baseUrl: string;
  path: '/chat/completions';
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}

export type DesktopStreamAnswer = { status: number; body?: string } | { error: string; message: string };

/** Send a text completion through Electron main, where CORS cannot block SSE and AbortSignal can close the socket. */
export function desktopTextModelStream(
  invoke: Bridge['invoke'],
  receive: Bridge['receive'],
  removeListener: Bridge['removeListener'],
  request: DesktopStreamRequest,
  signal: AbortSignal,
  onChunk: (chunk: string) => void,
): Promise<DesktopStreamAnswer> {
  if (signal.aborted) return Promise.resolve({ error: 'cancelled', message: 'The request was cancelled.' });
  nextId += 1;
  const id = `written-${LOAD}-${nextId}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: DesktopStreamAnswer) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      removeListener(TEXT_MODEL_STREAM_CHUNK_CHANNEL, chunk);
      resolve(result);
    };
    const chunk = (packet: unknown) => {
      if (!packet || typeof packet !== 'object') return;
      const data = packet as { id?: unknown; chunk?: unknown };
      if (data.id !== id || typeof data.chunk !== 'string') return;
      try { onChunk(data.chunk); } catch (error) {
        void invoke(TEXT_MODEL_CANCEL_CHANNEL, { id }).catch(() => {});
        finish({ error: 'response', message: error instanceof Error ? error.message : 'The translation stream could not be read.' });
      }
    };
    const abort = () => {
      void invoke(TEXT_MODEL_CANCEL_CHANNEL, { id }).catch(() => {});
      finish({ error: 'cancelled', message: 'The request was cancelled.' });
    };
    receive(TEXT_MODEL_STREAM_CHUNK_CHANNEL, chunk);
    signal.addEventListener('abort', abort, { once: true });
    void invoke(TEXT_MODEL_STREAM_CHANNEL, { ...request, id }).then((raw) => {
      if (!raw || typeof raw !== 'object') return finish({ error: 'network', message: 'The desktop app did not answer the request.' });
      const answer = raw as Record<string, unknown>;
      if (typeof answer.status === 'number') finish({ status: answer.status, ...(typeof answer.body === 'string' ? { body: answer.body } : {}) });
      else finish({ error: typeof answer.error === 'string' ? answer.error : 'network', message: typeof answer.message === 'string' ? answer.message : 'The desktop app did not answer the request.' });
    }, () => finish({ error: 'network', message: 'The desktop app could not reach the service.' }));
  });
}

export function platformTextModelStream(request: DesktopStreamRequest, signal: AbortSignal, onChunk: (chunk: string) => void): Promise<DesktopStreamAnswer> {
  const bridge = typeof window !== 'undefined' ? window.electron as Bridge | undefined : undefined;
  if (!isElectron() || typeof bridge?.invoke !== 'function' || typeof bridge.receive !== 'function' || typeof bridge.removeListener !== 'function') {
    return Promise.resolve({ error: 'refused', message: 'Standalone translation is available in the desktop app only.' });
  }
  return desktopTextModelStream((channel, data) => bridge.invoke(channel, data), bridge.receive.bind(bridge), bridge.removeListener.bind(bridge), request, signal, onChunk);
}
