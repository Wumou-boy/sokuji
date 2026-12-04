// src/lib/notes/quitQuestion.ts
//
// The question asked when the app is closed while notes are being written: quit now, wait for notes then quit,
// or keep the app open. The session asks; a dialog at the top of the page shows the question and answers it.
import { create } from 'zustand';

export type QuitAnswer = 'quit' | 'stay' | 'wait';

/** A record whose notes are being written, as the question names it: by its title, or, with none, by when it started. */
export interface QuitRecord {
  title: string | null;
  startedAt: number;
}

interface QuitQuestionState {
  /** The question being asked: the records whose notes are being written. */
  asking: { records: readonly QuitRecord[]; answer(answer: QuitAnswer): void } | null;
  /** Notes are finishing before an automatic quit; the user can still cancel it. */
  waiting: { records: readonly QuitRecord[]; failed: false | 'notes' | 'history'; stay(): void } | null;
}

export const useQuitQuestion = create<QuitQuestionState>(() => ({ asking: null, waiting: null }));

let cancelWait: (() => void) | null = null;
let waitCancelled: Promise<void> | null = null;

function clearWait(): void {
  useQuitQuestion.setState({ waiting: null });
  cancelWait = null;
  waitCancelled = null;
}

function cancelPlannedQuit(): void {
  const resolve = cancelWait;
  useQuitQuestion.setState({ waiting: null });
  cancelWait = null;
  // Keep the resolved Promise until the close handler observes it. The user can press Stay before that handler's
  // continuation captures the Promise after the wait answer resolves.
  resolve?.();
}

/** Starts the persistent status shown while the selected notes finish. */
export function beginQuitWait(records: readonly QuitRecord[]): void {
  waitCancelled = new Promise<void>((resolve) => { cancelWait = resolve; });
  useQuitQuestion.setState({
    asking: null,
    waiting: { records, failed: false, stay: cancelPlannedQuit },
  });
}

/** Asks, and resolves with the user's answer. */
export function askQuitWhileNotes(records: readonly QuitRecord[]): Promise<QuitAnswer> {
  return new Promise((resolve) => {
    useQuitQuestion.setState({
      asking: {
        records,
        answer(answer) {
          if (answer === 'wait') {
            beginQuitWait(records);
          } else {
            useQuitQuestion.setState({ asking: null, waiting: null });
          }
          resolve(answer);
        },
      },
    });
  });
}

/** The session races this against the selected notes finishing. */
export function waitForQuitWaitCancellation(): Promise<void> {
  // A test/custom dialog may answer `wait` without mounting the default dialog. In that case there is no cancel
  // control, so only note completion can release the close operation.
  return waitCancelled ?? new Promise<void>(() => {});
}

/** Called when all selected notes were written successfully and the session is about to exit. */
export function completeQuitWait(): void {
  clearWait();
}

/** Leave the app open and keep the dialog visible when notes reach a failed terminal state. */
export function failQuitWait(records?: readonly QuitRecord[], reason: 'notes' | 'history' = 'notes'): void {
  const waiting = useQuitQuestion.getState().waiting;
  if (waiting) useQuitQuestion.setState({ waiting: { ...waiting, failed: reason } });
  else if (records) {
    useQuitQuestion.setState({ asking: null, waiting: { records, failed: reason, stay: cancelPlannedQuit } });
  }
}
