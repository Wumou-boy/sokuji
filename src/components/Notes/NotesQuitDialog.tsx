// src/components/Notes/NotesQuitDialog.tsx
//
// The question asked when the app is closed while notes are being written (ruling 7): Quit stores them as cancelled,
// Stay keeps the app. The session asks through `askQuitWhileNotes`; this shows it over the page.
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuitQuestion } from '../../lib/notes/quitQuestion';
import { formatDateTime } from '../History/format';
import './NotesQuitDialog.scss';

export function NotesQuitDialog() {
  const { t, i18n } = useTranslation();
  const asking = useQuitQuestion((s) => s.asking);
  const waiting = useQuitQuestion((s) => s.waiting);
  const quitRef = useRef<HTMLButtonElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const waitRef = useRef<HTMLButtonElement>(null);
  // Focus goes to the safe action while the question or wait status is open, then back after dismissal.
  useEffect(() => {
    if (!asking && !waiting) return undefined;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    stayRef.current?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, [asking, waiting]);
  if (!asking && !waiting) return null;
  // Each record as History names it: its title, or, when nobody gave it one, when it started.
  const records = (asking ?? waiting)!.records;
  const names = records.map((r) => r.title ?? formatDateTime(r.startedAt, i18n.language));
  const questionText = names.length > 0
    ? t('notesQuit.named', 'Notes are being written for “{{title}}”. Quit now and cancel them, wait for them to finish, then quit, or stay in the app?', { title: names.join('”, “') })
    : t('notesQuit.unnamed', 'Notes are being written. Quit now and cancel them, wait for them to finish, then quit, or stay in the app?');
  const waitingText = names.length > 0
    ? t('notesQuit.waitingNamed', 'Waiting for notes for “{{title}}” to finish. The app will close when they are done.', { title: names.join('”, “') })
    : t('notesQuit.waitingUnnamed', 'Waiting for notes to finish. The app will close when they are done.');
  const failureText = waiting?.failed === 'history' ? t('history.transcriptStopped')
    : t('notesQuit.failed', 'Notes could not be completed. The app is still open.');
  return (
    <div className="notes-quit" role="alertdialog" aria-modal="true" aria-labelledby="notes-quit-text"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); if (asking) asking.answer('stay'); else waiting?.stay(); return; }
        // Tab goes round the available actions and never behind the question.
        if (e.key !== 'Tab') return;
        const available = (asking ? [quitRef.current, waitRef.current, stayRef.current] : [stayRef.current])
          .filter((button): button is HTMLButtonElement => button !== null);
        const [first, last] = [available[0], available[available.length - 1]];
        const at = document.activeElement;
        if (e.shiftKey ? at === first || !e.currentTarget.contains(at) : at === last || !e.currentTarget.contains(at)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        }
      }}>
      <div className="notes-quit__box">
        <p id="notes-quit-text">{waiting?.failed ? failureText : waiting ? waitingText : questionText}</p>
        {waiting && waiting.failed !== 'history' && <p role={waiting.failed ? 'alert' : 'status'} aria-live={waiting.failed ? 'assertive' : 'polite'} className="notes-quit__status">
          {waiting.failed ? t('notesQuit.failedDetail', 'Automatic exit was cancelled. You can stay in the app and check the notes.') : t('notesQuit.waitingStatus', 'Please wait…')}
        </p>}
        {asking ? <div className="notes-quit__actions">
          <button type="button" ref={quitRef} className="notes-quit__button" onClick={() => asking.answer('quit')}>{t('notesQuit.quit', 'Quit')}</button>
          <button type="button" ref={waitRef} className="notes-quit__button" onClick={() => asking.answer('wait')}>{t('notesQuit.wait', 'Wait')}</button>
          <button type="button" ref={stayRef} className="notes-quit__button notes-quit__button--primary" onClick={() => asking.answer('stay')}>{t('notesQuit.stay', 'Stay')}</button>
        </div> : <div className="notes-quit__actions">
          <button type="button" ref={stayRef} className="notes-quit__button notes-quit__button--primary" onClick={() => waiting?.stay()}>{t('notesQuit.stayInApp', 'Stay in app')}</button>
        </div>}
      </div>
    </div>
  );
}

export default NotesQuitDialog;
