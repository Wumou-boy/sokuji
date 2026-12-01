import { describe, expect, it, vi } from 'vitest';
import { registerScreenshotIpc, SCREEN_SNIP_CHANNEL, SCREEN_SNIP_URI } from './screenshot-ipc.js';

function setup({ platform = 'win32', trusted = true, openExternal = vi.fn(async () => {}), window = null } = {}) {
  let handler;
  const ipcMain = { handle: vi.fn((channel, fn) => { expect(channel).toBe(SCREEN_SNIP_CHANNEL); handler = fn; }) };
  const sender = { mainFrame: {} };
  registerScreenshotIpc({ ipcMain, shell: { openExternal }, platform, isTrustedSender: (value) => trusted && value === sender, getMainWindow: () => window });
  return { handler, sender, openExternal };
}

describe('screen snip IPC', () => {
  it('launches only the fixed Windows rectangle capture URI from the trusted main frame', async () => {
    const { handler, sender, openExternal } = setup();
    await expect(handler({ sender, senderFrame: sender.mainFrame }, { command: 'arbitrary', url: 'https://example.com' })).resolves.toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(SCREEN_SNIP_URI);
  });

  it('rejects untrusted frames and non-Windows platforms without opening a URI', async () => {
    const denied = setup({ trusted: false });
    await expect(denied.handler({ sender: denied.sender, senderFrame: denied.sender.mainFrame })).resolves.toMatchObject({ code: 'invalid' });
    const child = setup();
    await expect(child.handler({ sender: child.sender, senderFrame: {} })).resolves.toMatchObject({ code: 'invalid' });
    const unsupported = setup({ platform: 'linux' });
    await expect(unsupported.handler({ sender: unsupported.sender, senderFrame: unsupported.sender.mainFrame })).resolves.toMatchObject({ code: 'unsupported' });
    expect(denied.openExternal).not.toHaveBeenCalled();
    expect(child.openExternal).not.toHaveBeenCalled();
    expect(unsupported.openExternal).not.toHaveBeenCalled();
  });

  it('reports a missing or broken URI handler without exposing its details', async () => {
    const window = { isDestroyed: () => false, minimize: vi.fn(), restore: vi.fn(), focus: vi.fn() };
    const failure = setup({ window, openExternal: vi.fn(async () => { throw new Error('OS handler detail'); }) });
    await expect(failure.handler({ sender: failure.sender, senderFrame: failure.sender.mainFrame })).resolves.toEqual({ ok: false, code: 'unavailable' });
    expect(window.minimize).toHaveBeenCalledOnce();
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
  });

  it('keeps AED minimized after a successful launch so the user can paste after snipping', async () => {
    const window = { isDestroyed: () => false, minimize: vi.fn(), restore: vi.fn(), focus: vi.fn() };
    const success = setup({ window });
    await expect(success.handler({ sender: success.sender, senderFrame: success.sender.mainFrame })).resolves.toEqual({ ok: true });
    expect(window.minimize).toHaveBeenCalledOnce();
    expect(window.restore).not.toHaveBeenCalled();
  });
});
