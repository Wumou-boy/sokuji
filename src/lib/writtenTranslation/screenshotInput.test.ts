import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canStartScreenSnip, MAX_SCREENSHOT_BYTES, readClipboardScreenshot, screenshotDataUrl, startScreenSnip,
} from './screenshotInput';

function png(width = 2, height = 3): Blob {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width, false);
  new DataView(bytes.buffer).setUint32(20, height, false);
  return new Blob([bytes], { type: 'image/png' });
}

function jpeg(width = 2, height = 3): Blob {
  // SOI + a minimal baseline SOF0 segment with valid 16-bit dimensions.
  return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, height, 0, width, 1, 0xff, 0xd9])], { type: 'image/jpeg' });
}

const originalCreateImageBitmap = globalThis.createImageBitmap;
afterEach(() => {
  if (originalCreateImageBitmap) vi.stubGlobal('createImageBitmap', originalCreateImageBitmap);
  else vi.unstubAllGlobals();
  delete (window as any).electron;
});

describe('written translation screenshot input', () => {
  it('turns a signature-matched, decodable PNG into an inline data URL', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 3, close: vi.fn() })));
    const result = await screenshotDataUrl(png());
    expect(result).toMatch(/^data:image\/png;base64,/);
  });

  it('accepts JPEG and rejects bad signatures, mismatched MIME, malformed headers, and decode failures', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async (_blob: Blob) => ({ width: 2, height: 3, close: vi.fn() })));
    await expect(screenshotDataUrl(jpeg())).resolves.toMatch(/^data:image\/jpeg;base64,/);
    await expect(screenshotDataUrl(new Blob(['not an image'], { type: 'image/png' }))).rejects.toThrow('only PNG and JPEG');
    await expect(screenshotDataUrl(new Blob([new Uint8Array(24)], { type: 'image/png' }))).rejects.toThrow('only PNG and JPEG');
    await expect(screenshotDataUrl(new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/jpeg' }))).rejects.toThrow('does not match');
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('decoder detail'); }));
    await expect(screenshotDataUrl(png())).rejects.toThrow('could not be decoded');
  });

  it('bounds file size and image dimensions before decoding', async () => {
    const decode = vi.fn(async () => ({ width: 2, height: 3, close: vi.fn() }));
    vi.stubGlobal('createImageBitmap', decode);
    await expect(screenshotDataUrl(new Blob([new Uint8Array(MAX_SCREENSHOT_BYTES + 1)], { type: 'image/png' }))).rejects.toThrow('5 MiB');
    await expect(screenshotDataUrl(png(16_384, 16_384))).rejects.toThrow('dimensions');
    expect(decode).not.toHaveBeenCalled();
  });

  it('allows JPEG display orientation to exchange the two validated axes', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 3, height: 2, close: vi.fn() })));
    await expect(screenshotDataUrl(jpeg(2, 3))).resolves.toMatch(/^data:image\/jpeg/);
    await expect(screenshotDataUrl(png(2, 3))).rejects.toThrow('could not be decoded');
    await expect(screenshotDataUrl(jpeg(2, 4))).rejects.toThrow('could not be decoded');
  });

  it('applies the same rotated JPEG dimensions check with the Image fallback', async () => {
    const revoke = vi.fn();
    vi.stubGlobal('createImageBitmap', undefined);
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL() { return 'blob:jpeg-preview'; }
      static revokeObjectURL = revoke;
    });
    vi.stubGlobal('Image', class {
      naturalWidth = 3;
      naturalHeight = 2;
      onload?: () => void;
      set src(_url: string) { this.onload?.(); }
    });
    try {
      await expect(screenshotDataUrl(jpeg())).resolves.toMatch(/^data:image\/jpeg/);
      await expect(screenshotDataUrl(jpeg(4, 2))).rejects.toThrow('could not be decoded');
      expect(revoke).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads only an explicitly supplied paste event or clipboard API result', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 3, close: vi.fn() })));
    const file = png();
    const event = { clipboardData: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }] } } as unknown as ClipboardEvent;
    await expect(readClipboardScreenshot(event)).resolves.toMatch(/^data:image\/png;base64,/);
    await expect(readClipboardScreenshot({ clipboardData: { items: [] } } as unknown as ClipboardEvent)).resolves.toBeNull();
    const read = vi.fn(async () => [{ types: ['image/png'], getType: async () => file }]);
    vi.stubGlobal('navigator', { clipboard: { read } });
    await expect(readClipboardScreenshot()).resolves.toMatch(/^data:image\/png;base64,/);
    expect(read).toHaveBeenCalledOnce();
  });

  it('exposes a Windows-only screen snip affordance and invokes no caller-provided command', async () => {
    window.electron = { osInfo: { platform: 'win32', arch: 'x64', systemVersion: '10.0.1' }, invoke: vi.fn(async (channel: string) => ({ ok: channel === 'screenshot:start-screen-snip' })) } as any;
    expect(canStartScreenSnip()).toBe(true);
    await expect(startScreenSnip()).resolves.toBeUndefined();
    expect(window.electron.invoke).toHaveBeenCalledExactlyOnceWith('screenshot:start-screen-snip');
    (window.electron as any).osInfo.platform = 'linux';
    expect(canStartScreenSnip()).toBe(false);
    await expect(startScreenSnip()).rejects.toThrow('Win+Shift+S');
  });
});
