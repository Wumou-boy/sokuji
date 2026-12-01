const SCREEN_SNIP_CHANNEL = 'screenshot:start-screen-snip';
const SCREEN_SNIP_URI = 'ms-screenclip://capture/image?rectangle&api-version=1.2&user-agent=AEDTranslator';

/** Register the one fixed Windows screenshot action exposed to the renderer. */
function registerScreenshotIpc({ ipcMain, shell, platform, isTrustedSender, getMainWindow }) {
  ipcMain.handle('screenshot:start-screen-snip', async (event) => {
    const sender = event?.sender;
    if (!sender || !isTrustedSender(sender) || event.senderFrame !== sender.mainFrame) {
      return { ok: false, code: 'invalid' };
    }
    if (platform !== 'win32') return { ok: false, code: 'unsupported' };
    try {
      const window = getMainWindow?.();
      if (window && !window.isDestroyed()) {
        window.minimize();
        // Let Windows composite the desktop after the AED window disappears,
        // so the region overlay can capture the other app unobstructed.
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      // No renderer-supplied command or URI. This only opens the Windows
      // snipping UI; results are intentionally pasted by the user later.
      await shell.openExternal(SCREEN_SNIP_URI);
      return { ok: true };
    } catch {
      const window = getMainWindow?.();
      if (window && !window.isDestroyed()) {
        window.restore();
        window.focus();
      }
      return { ok: false, code: 'unavailable' };
    }
  });
}

module.exports = { SCREEN_SNIP_CHANNEL, SCREEN_SNIP_URI, registerScreenshotIpc };
