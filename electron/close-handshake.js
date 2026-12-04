// electron/close-handshake.js
//
// Closing the main window, or quitting, while a session runs used to drop the
// session: nothing ended it, so nothing captured its final lines and the
// session-end auto-save never ran. The main process now holds the close, asks
// the renderer to finalize it, and waits for its answer. If the save stalls,
// a native dialog offers the user a way out.
//
// The hold applies only while the renderer reports a session as running or
// tearing down ('app:session-busy'). Anything else — the setup wizard, a page
// still loading, an error screen, an idle main panel — closes at once: there is
// nothing to save, and there may be no listener to answer.
//
// The initial deadline is for a renderer that never acknowledges the close.
// Once acknowledged, the meeting may still need to flush a long recording.
const DEFAULT_TIMEOUT_MS = 16000;
const SAVE_REMINDER_MS = 90000;

function createCloseHandshake({
  quitApp,
  askSlowClose,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let win = null;
  let state = 'idle'; // 'idle' | 'waiting' | 'approved'
  let quitPending = false;
  let sessionBusy = false;
  let timer = null;
  let slowQuestion = null;

  const hasLivePage = () =>
    !!win && !win.isDestroyed() && !win.webContents.isDestroyed() && !win.webContents.isCrashed();

  function clearWait() {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    if (slowQuestion) {
      slowQuestion.abort();
      slowQuestion = null;
    }
  }

  function finalizing() {
    if (state !== 'waiting') return;
    clearWait();
    if (!askSlowClose) return;
    timer = setTimer(async () => {
      timer = null;
      const question = new AbortController();
      slowQuestion = question;
      let quit = false;
      try {
        quit = await askSlowClose(win, question.signal);
      } catch {
        // A dismissed or unavailable OS dialog leaves the save running.
      }
      if (slowQuestion !== question) return;
      slowQuestion = null;
      if (quit) finish();
      else finalizing();
    }, SAVE_REMINDER_MS);
  }

  function finish() {
    if (state !== 'waiting') return;
    clearWait();
    state = 'approved';
    if (quitPending) {
      quitApp();
    } else if (win && !win.isDestroyed()) {
      win.close();
    }
  }

  function askRenderer() {
    state = 'waiting';
    win.webContents.send('app:close-requested');
    timer = setTimer(() => finish(), timeoutMs);
  }

  /** True when the close/quit may proceed now; otherwise it is held. */
  function hold(event, quit) {
    if (state === 'approved') return true;
    // The page that was to answer is gone (crashed, reloaded mid-question): nothing will answer, so let it close.
    if (state === 'waiting' && !hasLivePage()) {
      clearWait();
      state = 'approved';
      return true;
    }
    if (state === 'waiting') {
      event.preventDefault();
      if (quit) quitPending = true;
      return false;
    }
    if (!hasLivePage() || !sessionBusy) return true;
    event.preventDefault();
    quitPending = quit;
    askRenderer();
    return false;
  }

  /** A fresh page: whatever the last one was asked is gone with it, and the new one is idle until it says otherwise. */
  function freshPage() {
    clearWait();
    state = 'idle';
    quitPending = false;
    sessionBusy = false;
  }

  return {
    /** A new main window starts a fresh handshake, and a fresh page is idle. */
    attachWindow(nextWin) {
      win = nextWin;
      freshPage();
    },
    /**
     * The main window's page was replaced (a reload): the window and its webContents stay, but the page that was asked
     * is gone and will never answer. The handshake starts again, as for a new window.
     */
    pageReplaced() {
      freshPage();
    },
    /** The main window's 'close' listener. */
    onWindowClose(event) {
      hold(event, false);
    },
    /** From 'before-quit': true means proceed with the quit (and its cleanup). */
    onBeforeQuit(event) {
      return hold(event, true);
    },
    /** The renderer has ended its session ('app:close-ready'). */
    ready() {
      finish();
    },
    finalizing,
    /**
     * The renderer is asking the user first ('app:close-asking': notes are being written). The user may take their
     * time, so the close waits for the answer with no timeout.
     */
    asking() {
      if (state === 'waiting') clearWait();
    },
    /** The user chose to stay ('app:close-cancelled'): nothing closes, quits or installs; the next close asks again. */
    cancelled() {
      if (state !== 'waiting') return;
      clearWait();
      state = 'idle';
      quitPending = false;
    },
    /** The renderer's session is running or tearing down ('app:session-busy'). */
    setSessionBusy(busy) {
      sessionBusy = !!busy;
    },
  };
}

module.exports = { createCloseHandshake, DEFAULT_TIMEOUT_MS };
