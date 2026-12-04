/**
 * The app's session (plan 1e-3a): the one composition root every surface
 * reaches — MainPanel, the Electron takeover, the settings lock, the close
 * handshake — without a React tree. Nothing is built at import;
 * `getAppSession()` builds on its first call, and the playback loads on the
 * first `audio()` or leg.
 */
import { useWordList } from '../lib/words/list';
import { getAppAudio, type AppAudio } from '../lib/audio/appAudio';
import { createAppCapture, type AppCapture } from '../lib/audio/appCapture';
import type { Playback } from '../lib/audio/playback';
import { realClock, type Clock } from '../lib/contract/clock';
import { redact } from '../lib/diagnostics/redact';
import { describeCause, reportError, reportWarning } from '../lib/diagnostics/report';
import { historyPort, type HistoryPort } from '../lib/history/port';
import { createHistoryWriter, myLanguageOf } from '../lib/history/capture/writer';
import { captureFactsFromStores } from '../lib/history/capture/facts';
import { createHistoryRecorder, type HistoryRecorder } from '../lib/history/recording/recorder';
import { opusRecordingSupported, webCodecsOpusEncoder } from '../lib/history/recording/opusEncoder';
import type { OpusEncoderFactory } from '../lib/history/recording/track';
import { autoSaveConversation } from '../lib/export/appAutoSave';
import { appNotesRunner, notesChatFromStores, notesLanguageOf } from '../lib/notes/appNotes';
import { createLiveNotes, type LiveNotes, type LiveNotesDeps } from '../lib/notes/live/loop';
import { useLiveNotes } from '../lib/notes/live/liveStore';
import { emptyLive, type LiveSentence } from '../lib/notes/live/state';
import { notesSpeakerLabel } from '../lib/notes/runner';
import type { HistorySentence } from '../lib/history/types';
import { askQuitWhileNotes, waitForQuitWaitCancellation, completeQuitWait, failQuitWait, type QuitAnswer, type QuitRecord } from '../lib/notes/quitQuestion';
import type { NotesRunner } from '../lib/notes/runner';
import { planFromStores } from '../lib/plan/fromStores';
import type { RunPlan } from '../lib/plan/types';
import type { AuthContext } from '../lib/run/types';
import { openDesktopCapture } from '../lib/screen/desktopFrames';
import { openTabCapture } from '../lib/screen/tabFrames';
import { appMicMuted, appParticipantSpeech, appReplayAudio, ensureReadyFromStores, faceToFaceFromStores, persistIfUnchanged, planRefusalFromStores, readShapeFromStores, turnScreenContextOff, watchLegsFromStores, watchSpeechFromStores } from '../lib/session/appShape';
import type { LegName } from '../lib/conversation/types';
import { createLiveTally, type LiveTally } from '../lib/notes/live/tally';
import { setAppTrack } from './appTrack';
import type { AnalyticsPort, ControlMethod, FramePort } from '../lib/session/ports';
import { createRunner, type Runner } from '../lib/session/runner';
import type { OpenSource } from '../lib/session/source';
import { appSubtitleSession } from '../lib/subtitle/appSession';
import type { SubtitleSession } from '../lib/subtitle/session';
import type { AutoSaveNotifier } from '../lib/transcript/autoSave';
import { PANEL_NOTE_CODES, panelNoteWriter, usePanelNotesStore } from '../stores/panelNotesStore';
import { historyNote, shownRecordOf } from './historyNotes';
import { beginSessionTokens, finishSessionTokens, linkSessionTokens, unlinkSessionTokens } from '../lib/usage/sessionTokens';
import { appProjectionSettings } from '../lib/view/appViewSettings';
import { createConversationView, type ConversationViewState, type Readable } from '../lib/view/conversationView';
import { createKaraoke, type KaraokeState } from '../lib/view/karaoke';
import { presentProviders } from '../providers/registry';
import { useLineUpStore } from '../stores/lineUpStore';
import { localModels } from '../stores/localModels';
import { nativeModels } from '../stores/nativeModels';
import useSettingsStore from '../stores/settingsStore';
import { getApiUrl, getEnvironment, isElectron } from '../utils/environment';
import { trackBusy } from './busy';
import { createAppPunctuation, type AppPunctuation } from './punctuation';
import { createBrowserNetwork } from './network';
import { driveReadiness } from './readiness';
import { registerAuth } from './currentAuth';
import { registerRunPhase } from './runPhase';
import { prepareScreenContext, releaseScreenContext, screenContextWanted, type PickedSource, type PickReason } from './screenContext';
import { watchSonioxVoiceAccount } from './sonioxVoiceAccount';
import { watchVoiceLeaseRecovery } from './voiceLeaseRecovery';
import { registerSubtitleFeed } from './subtitleFeed';
import { appStartInputs, createFrameLog, decorateSessionAnalytics, teeFrames, type FrameLog } from './telemetry';
import { ORG_REFUSAL_CODES } from '../lib/session/orgNotice';
import { useFaceToFaceStore } from '../stores/faceToFaceStore';

/** What only React can reach, handed in by `useAppSessionBridges`. */
export interface AppBridges {
  auth: AuthContext;
  track: AnalyticsPort['track'];
  /** The account's balance, refetched after a run and after a start the service refused on the wallet; absent where there is none (the preview). */
  refetchQuota?(): Promise<void>;
  /**
   * The screen-context picker (MainPanel's modal): a source, the portal's button, or null for Start without. Absent — the
   * extension, tests — no modal, which only the desktop asks for. `null` takes it away (the panel unmounting): `setBridges`
   * never erases with `undefined`.
   */
  pickScreenSource?: ((reason?: PickReason) => Promise<PickedSource | null>) | null;
}

export interface AppSessionOptions {
  /** The preview's stand-in for the legs' capture, given the app's own: the fake source, or the app's wrapped to count what it delivers. Absent: the app's. */
  capture?(app: OpenSource): OpenSource;
  /** Whether a start needs a chosen microphone (1e-3 ruling 5). Absent: it does; the preview's fake source does not. */
  microphoneRequired?(): boolean;
  /** The preview's `&refuse=1`: true, and every start is refused with no shape. */
  refuse?(): boolean;
  /** Also sees every frame the Logs panel does: the preview's page-lifetime seal line. */
  observeFrames?: FramePort;
  /** Tests: the clock every timer reads. Absent: the real one. */
  clock?: Clock;
  /** Tests: each run's session id. Absent: a random UUID. */
  newSessionId?(): string;
  /** Where each run is written as a History record; default the desktop's port in Electron, none elsewhere; `null` for none. */
  history?: HistoryPort | null;
  /** Tests: the recording's Opus encoder. Absent: the browser's, when the page can encode Opus; `null`: no recording. */
  historyEncoder?: OpusEncoderFactory | null;
  /** Who writes a closed record's notes; default the app's notes runner on the desktop; `null` for none. */
  notes?: Pick<NotesRunner, 'start' | 'cancel' | 'running' | 'subscribe'> & Partial<Pick<NotesRunner, 'whenWriting' | 'outcome'>> | null;
  /** Asks whether to quit while notes are written (their records, to be named); default the page's dialog. */
  askQuit?(records: readonly QuitRecord[]): Promise<QuitAnswer>;
  /** Makes the live notes' loop; default the app's on the desktop; `null` for none. */
  liveNotes?: ((deps: LiveNotesDeps) => Pick<LiveNotes, 'sentences' | 'stop' | 'dispose'>) | null;
  /** Electron's IPC, for the busy flag and the close request; default `window.electron` in Electron, none elsewhere; `null` for none. */
  ipc?: {
    invoke(channel: string, data?: unknown): Promise<unknown>;
    receive?(channel: string, fn: (...args: unknown[]) => void): void;
    removeListener?(channel: string, fn: (...args: unknown[]) => void): void;
  } | null;
}

/** The page's playback with the legs' capture over it. */
export interface LoadedAudio extends AppAudio {
  capture: AppCapture;
}

export interface AppSession {
  readonly runner: Runner;
  readonly view: Readable<ConversationViewState>;
  readonly karaoke: Readable<KaraokeState>;
  readonly subtitle: Readable<SubtitleSession>;
  readonly punctuation: AppPunctuation;
  readonly frames: FrameLog;
  /** The page's playback and capture, loaded on the first call; a failed load is retried on the next. */
  audio(): Promise<LoadedAudio>;
  /** The already-loaded playback and capture, without triggering a load. */
  audioIfLoaded(): LoadedAudio | null;
  /**
   * The one start every surface calls (ruling 11): resolves without starting
   * unless `subtitle.get().canStart`, and otherwise forwards to
   * `runner.start(method)`. The runner re-checks at start what it can — the
   * start gate's refusal, the provider's entry, its readiness — and ends a
   * start it refuses with a notice; the microphone rule is the surfaces'
   * alone.
   */
  start(method?: ControlMethod): Promise<void>;
  setBridges(next: Partial<AppBridges>): void;
  /** The live sign-in the surfaces last handed `setBridges`. */
  auth(): AuthContext;
  /** Wires the page's lifetime into the session: legs on the audio mode, readiness for every kind, and the sign-in's flips (loading finished included), the provider held during a run, a source's end as an `audio_error`, a start the service refused on the wallet as a balance refetch, `pagehide`, the subtitle feed the extension overlay's publisher reads, and Electron's busy flag and close request. Returns the detach. */
  attach(): () => void;
}

// Hoisted so `get()` returns the same object every call — `useSyncExternalStore` requires it.
const IDLE: KaraokeState = { lit: new Map(), replaying: null };
/** At a quit, how long the cancelled notes versions may take to be saved. */
const NOTES_CANCEL_WAIT_MS = 5000;
type NotesOutcome = 'complete' | 'skipped' | 'failed' | 'cancelled';

/**
 * The plan the app's readiness driver checks: the plan as the stores stand (`planFromStores`), none while it is
 * loading or the stored line-up is refused.
 */
export function readinessPlan(): RunPlan | null {
  const found = planFromStores();
  return found.state === 'ready' ? found.plan : null;
}

export function createAppSession(options: AppSessionOptions = {}): AppSession {
  const clock = options.clock ?? realClock;
  const bridges: AppBridges = {
    auth: { signedIn: false, getToken: async () => null },
    track: () => {},
  };
  /** Heard when the sign-in or the account flips (F1): the readiness driver forgets managed providers' answers. */
  const signInWatchers = new Set<() => void>();
  const frames = createFrameLog();
  const punctuation = createAppPunctuation({ track: () => bridges.track, onModelCall: () => frames.countModelCall() });

  // Until the playback loads, a clip has nowhere to go; a leg never opens before it.
  let playback: Playback | null = null;
  let openLeg: OpenSource | null = null;
  let loading: Promise<LoadedAudio> | null = null;
  let loadedAudio: LoadedAudio | null = null;
  /** The runs' voice-idle listeners; the playback, once loaded, is subscribed once and forwards here. */
  const voiceIdleListeners = new Set<(voice: LegName) => void>();
  /** One live `attach()` at a time. */
  let attached = false;

  const refetchQuota = () => {
    const refetch = bridges.refetchQuota;
    if (!refetch) return;
    // Not awaited: the ending is bounded, a network call is not.
    void refetch().catch((error: unknown) => reportWarning('AppSession', `Refreshing the account after the session failed: ${describeCause(error)}`, { cause: error, dedupeKey: 'session:refetch' }));
  };

  // The recording hears what goes to recognition; the recorder takes it once History can encode it.
  const recordingTap: { recorder: HistoryRecorder | null } = { recorder: null };
  const historyPortOrNull = options.history === undefined ? (isElectron() ? historyPort() : null) : options.history;
  let tokenSession: string | null = null;
  /** The online-meeting draft read by the run as it entered `starting`; kept if that start fails. */
  let meetingBackgroundStarting: string | null = null;

  const runner: Runner = createRunner({
    clock,
    audioTap: { pcm: (leg, pcm) => recordingTap.recorder?.pcm(leg, pcm) },
    platform: getEnvironment(),
    network: createBrowserNetwork(),
    readShape: () => {
      if (options.refuse?.()) {
        meetingBackgroundStarting = null;
        return null;
      }
      const observed = readShapeFromStores(bridges.auth);
      // The legacy beside-the-other-side route can share this runner, but its provider must not receive the online
      // meeting's agenda. Keep glossary entries on the run while excluding the meeting-only context.
      const shape = observed?.faceToFace && observed.shared.words
        ? { ...observed, shared: { ...observed.shared, words: { ...observed.shared.words, background: '' } } }
        : observed;
      // Bind consumption to the exact frozen shape the runner will open. A draft edit after this point belongs to
      // the next meeting, and a legacy side-by-side run must never take the online meeting's agenda.
      meetingBackgroundStarting = shape && !shape.faceToFace && useFaceToFaceStore.getState().mode === 'meeting'
        ? shape.shared.words?.background ?? ''
        : null;
      return shape;
    },
    planRefusal: () => (options.refuse?.() ? null : planRefusalFromStores()),
    ensureReady: ensureReadyFromStores,
    persistIfUnchanged,
    replayAudio: appReplayAudio,
    micMuted: appMicMuted,
    participantSpeech: appParticipantSpeech,
    openSource: async (leg, signal) => {
      await audio();
      return openLeg!(leg, signal);
    },
    playback: {
      audio: (leg, ref, pcm, voice) => playback?.audio(leg, ref, pcm, voice) ?? [],
      held: (held) => playback?.held(held),
      clear: () => playback?.clear(),
      live: (on) => playback?.live(on),
      onVoiceIdle: (listener) => {
        voiceIdleListeners.add(listener);
        return () => { voiceIdleListeners.delete(listener); };
      },
    },
    analytics: decorateSessionAnalytics(() => bridges.track, { frames, startInputs: () => appStartInputs(punctuation.lastReady) }),
    frames: teeFrames(frames.port, options.observeFrames),
    punctuate: punctuation.punctuate,
    punctuationReady: () => punctuation.ready(),
    localModels,
    nativeModels,
    newSessionId: options.newSessionId ?? (() => crypto.randomUUID()),
    onRunEnded: async (legs) => {
      const historyId = legs[0]?.session;
      if (tokenSession && historyId && historyPortOrNull) linkSessionTokens('meeting', tokenSession, historyId);
      // The results of the auto-save are panel notes (spec 2026-10-05 §5): drawn
      // after the conversation, cleared by Clear and by the next start. The
      // writer is this run's: a save that outlives the runner's bound answers
      // after the next run may have started, and that answer is dropped.
      const notes: AutoSaveNotifier = { note: panelNoteWriter() };
      try {
        // The one auto-save per run (roadmap, plan 1d-3).
        await autoSaveConversation(legs, runner.conversation.info, notes);
      } finally {
        refetchQuota();
      }
    },
  });

  // History (desktop): every run becomes a record while it runs, written by an observer of the runner.
  /** The record whose conversation is on screen: the run's session, until Clear after the run. */
  const shownRecord = shownRecordOf(runner.conversation, runner.state);
  const historyRecorder = historyPortOrNull && options.historyEncoder !== null
    ? createHistoryRecorder({
      port: historyPortOrNull,
      clock,
      encoder: options.historyEncoder ?? webCodecsOpusEncoder,
      report: (message, cause) => reportError('History', message, { cause }),
      // Shown on the record's own conversation only: a record can fail after the next session started.
      tell: historyNote({
        code: PANEL_NOTE_CODES.historyRecordingStopped,
        message: 'The recording of this session stopped: it could not be written to disk.',
      }, shownRecord),
    })
    : null;
  if (historyRecorder) {
    if (options.historyEncoder) recordingTap.recorder = historyRecorder;
    else {
      void opusRecordingSupported().then((ok) => {
        if (ok) recordingTap.recorder = historyRecorder;
        else reportWarning('History', 'This page cannot encode Opus: sessions are kept without their recording.', { dedupeKey: 'history:no-opus' });
      });
    }
  }
  /** Records whose run the app's own closing ended: no notes are written for them (spec §5.1). */
  const closedByApp = new Set<string>();
  // The writer reports failed writes even when settled() resolves. Notice those that occur during this close.
  let historySaveFailures = 0;

  // Live notes (stage 4): a loop per record while its session runs, fed the sentences as the record numbers them.
  const liveFactory = options.liveNotes === undefined ? (isElectron() ? createLiveNotes : null) : options.liveNotes;
  type LiveLoop = Pick<LiveNotes, 'sentences' | 'stop' | 'dispose'> & Partial<Pick<LiveNotes, 'quiet'>>;
  /**
   * A record's live notes: its loop once the notes service is read (`loading` until then); `stopped` at Stop, `gone`
   * once let go.
   */
  type LiveRun = {
    recordId: string; loop: LiveLoop | null; pending: LiveSentence[]; seen: LiveSentence[]; loading: boolean; stopped: boolean; gone: boolean;
    /** The notes on screen it goes on from, when turned on again in the same session. */
    resumed: { recordId: string; seen: LiveSentence[] } | null;
    /** Reading the notes service failed: the next sentence tries again (review). */
    failed: boolean;
    /** Counts of its updates, sent as one event when the session's live notes end. */
    tally?: LiveTally;
  };
  let live: LiveRun | null = null;
  /** Runs stopped whose last update has not come yet (their service may still be loading). */
  const finishing = new Set<LiveRun>();
  /** Live notes turned off during this record's session: what they go on from when turned on again in it. */
  let paused: { recordId: string; seen: LiveSentence[] } | null = null;
  /**
   * Clear came once the session was stopping or over: the live notes are gone for it, and a sentence that comes
   * after (a last final the service sends while the run stops) does not start them again. A new run lets them go.
   */
  let clearedAfterRun = false;
  /** The switch is watched only while a loop runs or gives its last update. */
  let unwatchSwitch: (() => void) | null = null;
  const unwatch = () => { unwatchSwitch?.(); unwatchSwitch = null; };
  const unwatchIfIdle = () => { if (!live && finishing.size === 0) unwatch(); };
  /** A stopped run's last update is done (or will not come): the panel shows it ended. */
  const finished = (run: LiveRun) => {
    finishing.delete(run);
    unwatchIfIdle();
    useLiveNotes.getState().end(run.recordId);
    sendTally(run);
  };
  /** Sends a run's tally once: turned off mid-session or ended, whichever comes first. */
  const sendTally = (run: LiveRun) => {
    const summary = run.tally?.summary();
    run.tally = undefined;
    // Counting must never break the session's end: a callback that throws is dropped.
    if (summary) { try { bridges.track('live_notes_summary', summary); } catch { /* analytics only */ } }
  };
  // Turned off during a session: the loop goes at once, and the panel says so. Turned on again in the same session,
  // live notes start with the next sentence and go on from the notes on screen. Turned off while a stopped session's
  // last update is on its way, that loop goes at once too: nothing more is sent.
  const watchSwitch = () => {
    unwatch();
    unwatchSwitch = useSettingsStore.subscribe((now, before) => {
      if (!before.liveNotes || now.liveNotes) return;
      for (const run of [...finishing]) {
        run.gone = true;
        // A loop's Stop returns once it is let go (and `finished` follows it); one not made yet has nothing to wait for.
        if (run.loop) run.loop.dispose();
        else finished(run);
      }
      if (live) {
        live.gone = true;
        live.loop?.dispose();
        useLiveNotes.getState().turnedOff(live.recordId);
        sendTally(live);
        paused = { recordId: live.recordId, seen: live.seen };
        live = null;
      }
      unwatchIfIdle();
    });
  };
  // The switch alone: the line-up always names a notes service (owner, 2026-11-17: no "None").
  const liveWanted = () => useSettingsStore.getState().liveNotes;
  const asHistory = (s: LiveSentence): HistorySentence => ({
    ...s, segmentId: s.segmentId ?? null, speakerByUser: null, speakerName: null, language: s.language ?? null, translation: null, heard: null,
  });
  /** The speaker labels for a loop, built again only when sentences were added (an update asks for each it sends). */
  const labelsFor = (seen: readonly LiveSentence[]) => {
    let label: ((s: HistorySentence) => string) | null = null;
    let builtFor = -1;
    return (s: LiveSentence): string => {
      if (!label || builtFor !== seen.length) {
        label = notesSpeakerLabel(seen.map(asHistory));
        builtFor = seen.length;
      }
      return label(asHistory(s));
    };
  };
  /** A run's loop, once the notes service is read; a Stop before it answers keeps the sentences for the last update. */
  const setUpLoop = (begun: LiveRun) => {
    const factory = liveFactory;
    if (!factory) return;
    const recordId = begun.recordId;
    const resumed = begun.resumed;
    begun.loading = true;
    begun.failed = false;
    void notesChatFromStores(recordId, { onBalance: (microUsd) => useLiveNotes.getState().balanceAfter(recordId, microUsd) }).then((service) => {
      begun.loading = false;
      if (begun.gone) return;
      if (!service) {
        if (begun.stopped) { finished(begun); return; }
        live = null;
        unwatchIfIdle();
        useLiveNotes.getState().turnedOff(recordId);
        return;
      }
      const shown = useLiveNotes.getState();
      begun.tally ??= createLiveTally(service.service);
      const tally = begun.tally;
      begun.loop = factory({
        ...(resumed ? { from: { state: (shown.recordId === recordId ? shown.state : null) ?? emptyLive(), seen: resumed.seen } } : {}),
        // The record's own "my language", as the notes after the session use (spec §6.5).
        chat: service.chat, clock, language: notesLanguageOf({ myLanguage: myLanguageOf(runner.conversation.snapshot()) }),
        speakerLabel: labelsFor(begun.seen),
        // The word list as it stands at the session's start, like what the services were sent (stage 5).
        names: useWordList.getState().entries,
        // Keyed by the record: the last update after Stop still lands, and nothing lands once another session shows.
        onState: (state) => useLiveNotes.getState().update(recordId, state),
        onHint: (shown) => useLiveNotes.getState().setHint(recordId, shown),
        // Kizuna AI refused for the account (the balance ran out…): the loop has stopped; the panel says why.
        onStopped: (why) => useLiveNotes.getState().stoppedFor(recordId, why),
        onUsage: (usage) => useLiveNotes.getState().addUsage(recordId, usage),
        log: (line) => { tally.add(line); console.info('[Sokuji] [LiveNotes]', JSON.stringify(line)); },
      });
      begun.loop.sentences(begun.pending);
      begun.pending = [];
      if (begun.stopped) { void begun.loop.stop().finally(() => finished(begun)); return; }
      if (runner.state.getState().phase === 'stopping') begun.loop.quiet?.();
    }, (error: unknown) => {
      begun.loading = false;
      reportError('LiveNotes', 'Live notes could not start', { cause: error });
      if (begun.stopped && !begun.gone) finished(begun);
      // Still going: the run stays (its panel, its sentences); the next sentence tries again (review).
      else begun.failed = true;
    });
  };
  const onLiveSentences = (recordId: string, list: LiveSentence[]) => {
    if (!liveFactory) return;
    if (!live || live.recordId !== recordId) {
      // Another record's loop still here (its run's end was not seen): it has its last update now.
      if (live) endLive(live.recordId, false);
      if (!liveWanted() || clearedAfterRun) return;
      const resumed = paused?.recordId === recordId && useLiveNotes.getState().recordId === recordId ? paused : null;
      paused = null;
      const begun: LiveRun = {
        recordId, loop: null, pending: [], seen: resumed ? [...resumed.seen] : [], loading: true, stopped: false, gone: false, resumed, failed: false,
      };
      live = begun;
      watchSwitch();
      if (resumed) useLiveNotes.getState().resume(recordId);
      else useLiveNotes.getState().begin(recordId);
      setUpLoop(begun);
    }
    else if (live.failed && !live.loading && !live.loop && !live.stopped) setUpLoop(live);
    live.seen.push(...list);
    if (live.loop) live.loop.sentences(list);
    else live.pending.push(...list);
  };
  /** The record's session ended: its last update, unless the app's closing ended it. */
  const endLive = (recordId: string, closing: boolean) => {
    if (paused?.recordId === recordId) paused = null;
    if (!live || live.recordId !== recordId) return;
    const ending = live;
    live = null;
    if (closing) {
      ending.gone = true;
      ending.loop?.dispose();
      unwatchIfIdle();
      useLiveNotes.getState().end(recordId);
      return;
    }
    ending.stopped = true;
    finishing.add(ending);
    // Its loop not made yet (the notes service still loading): it is made, and stops, when the service answers.
    if (ending.loop) void ending.loop.stop().finally(() => finished(ending));
    else if (!ending.loading) finished(ending);
  };
  // A new run: the last session's live notes leave the screen, and its late answers no longer land there.
  // Stopping: the loop sends nothing more on its own; its last update comes when the run has ended.
  runner.state.subscribe((now, before) => {
    if (now.phase === 'starting' && before.phase === 'idle') { paused = null; clearedAfterRun = false; useLiveNotes.getState().reset(); }
    if (now.phase === 'stopping' && before.phase !== 'stopping') live?.loop?.quiet?.();
  });
  /** The notes runner: the app's on the desktop unless one is given. */
  const notesRunner = () => (options.notes === undefined ? (isElectron() ? appNotesRunner() : null) : options.notes);
  /** The records whose notes are being written, as far as History can tell, for the question to name: a record nobody
   *  titled is named by its start. */
  const recordsOf = async (ids: readonly string[]): Promise<QuitRecord[]> => {
    if (!historyPortOrNull) return [];
    const records = await Promise.all(ids.map((id) => historyPortOrNull.getRecord(id)
      .then((r) => (r ? { title: r.title || null, startedAt: r.startedAt } : null), () => null)));
    return records.filter((r): r is QuitRecord => r !== null);
  };
  /** The versions cancelled at a quit have been saved, or 5 s have passed. */
  const notesCancelled = (notes: NonNullable<ReturnType<typeof notesRunner>>, ids: readonly string[]): Promise<void> =>
    new Promise<void>((resolve) => {
      const done = () => { off(); cancel(); resolve(); };
      const check = () => { if (!notes.running().some((id) => ids.includes(id))) done(); };
      const off = notes.subscribe(check);
      const cancel = clock.setTimeout(done, NOTES_CANCEL_WAIT_MS);
      check();
    });

  const historyWriter = historyPortOrNull
    ? createHistoryWriter({
      state: runner.state,
      conversation: runner.conversation,
      port: historyPortOrNull,
      clock,
      facts: () => {
        const phase = runner.state.getState();
        return captureFactsFromStores({ info: runner.conversation.info, participantSpeech: 'participantSpeech' in phase ? phase.participantSpeech : false });
      },
      report: (message, cause) => reportError('History', message, { cause }),
      tell: historyNote({
        code: PANEL_NOTE_CODES.historyTranscriptStopped,
        message: 'Part of this session’s transcript could not be saved: it could not be written to disk.',
      }, shownRecord),
      ...(historyRecorder ? { recorder: historyRecorder } : {}),
      // Notes after the session: when the switch is on and the line-up names a notes service.
      onSentences: onLiveSentences,
      // The live notes end with the run, whether or not History keeps the record.
      onEnded: (recordId) => endLive(recordId, closedByApp.has(recordId)),
      // The live notes panel is told what became of the record, and whether its full notes are being written.
      onNotKept: (recordId) => {
        unlinkSessionTokens(recordId);
        useLiveNotes.getState().closed(recordId, { kept: false, fullNotes: false });
      },
      onCloseFailed: (recordId) => {
        historySaveFailures++;
        useLiveNotes.getState().closed(recordId, { kept: true, fullNotes: false });
      },
      onCloseSkipped: (recordId) => {
        historySaveFailures++;
        useLiveNotes.getState().closed(recordId, { kept: null, fullNotes: false });
      },
      onClosed: (recordId) => {
        const notes = notesRunner();
        const writing = !closedByApp.has(recordId) && Boolean(notes)
          && useSettingsStore.getState().notesAfterSession;
        if (writing) notes!.start(recordId);
        useLiveNotes.getState().closed(recordId, { kept: true, fullNotes: writing });
      },
    })
    : null;
  /** Closing waits for the writer's actual terminal write; Electron owns the visible stall recovery. */
  const historySettled = (): Promise<void> => historyWriter?.settled() ?? Promise.resolve();

  /** Waits for a fixed set of notes versions to leave the runner, with no polling timer. */
  const notesSettled = (notes: NonNullable<ReturnType<typeof notesRunner>>, ids: readonly string[]): Promise<void> =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (!notes.running().some((id) => ids.includes(id))) {
          off();
          resolve();
        }
      };
      const off = notes.subscribe(check);
      check();
    });

  /** NotesRunner exposes each result only while the job is registered; retain its promise at the first running edge. */
  const noteOutcomes = new Map<string, Promise<NotesOutcome>>();
  const captureNoteOutcomes = (notes: NonNullable<ReturnType<typeof notesRunner>>, ids: readonly string[]) => {
    for (const id of ids) {
      const outcome = notes.outcome?.(id);
      if (outcome) noteOutcomes.set(id, outcome);
    }
  };

  /** NotesRunner keeps a record running during preflight too; only eligible writes should prompt or delay close. */
  const eligibleNotes = async (notes: NonNullable<ReturnType<typeof notesRunner>>, ids: readonly string[]) => {
    const unique = [...new Set(ids)];
    captureNoteOutcomes(notes, unique);
    if (!notes.whenWriting) return { writing: unique, failed: [] as string[] };
    const results = await Promise.all(unique.map(async (id) => {
      try { return { id, writing: await notes.whenWriting!(id) }; }
      catch { return { id, writing: false }; }
    }));
    const writing = results.filter((result) => result.writing).map((result) => result.id);
    const skipped = results.filter((result) => !result.writing).map((result) => result.id);
    const outcomes = await Promise.all(skipped.map(async (id) => {
      const outcome = noteOutcomes.get(id) ?? notes.outcome?.(id);
      if (outcome) return outcome.catch(() => 'failed' as const);
      return 'skipped' as const;
    }));
    return { writing, failed: skipped.filter((_, i) => outcomes[i] === 'failed' || outcomes[i] === 'cancelled') };
  };

  /** Returns failed terminal writes using the runner's per-job result, with History as a test/legacy fallback. */
  const failedNotes = async (notes: NonNullable<ReturnType<typeof notesRunner>>, ids: readonly string[]): Promise<string[]> => {
    const unique = [...new Set(ids)];
    captureNoteOutcomes(notes, unique);
    if (notes.outcome) {
      const outcomes = await Promise.all(unique.map(async (id) => {
        const outcome = noteOutcomes.get(id) ?? notes.outcome?.(id);
        if (outcome) return outcome.catch(() => 'failed' as const);
        return null;
      }));
      const failed = unique.filter((_, i) => outcomes[i] === 'failed' || outcomes[i] === 'cancelled');
      const missing = unique.filter((_, i) => outcomes[i] === null);
      return [...failed, ...(missing.length > 0 ? await failedHistoryNotes(missing) : [])];
    }
    return failedHistoryNotes(unique);
  };

  const failedHistoryNotes = async (ids: readonly string[]): Promise<string[]> => {
    if (!historyPortOrNull) return [];
    const records = await Promise.all(ids.map(async (id) => {
      try { return await historyPortOrNull.getRecord(id); }
      catch { return { notesState: 'unreadable' as const }; }
    }));
    return ids.filter((_, i) => ['failed', 'cancelled', 'unreadable'].includes(records[i]?.notesState ?? ''));
  };

  // The screen context lives as long as its run (spec 2026-10-22 §3.1): every way back to idle lets it go — a stop, a
  // leg's end, a start refused or failed, `abandon()` — not only the runs that went live, which alone reach `onRunEnded`.
  runner.state.subscribe((now, before) => {
    if (now.phase === 'starting' && before.phase === 'idle') {
      tokenSession = beginSessionTokens('meeting', clock.now(), Boolean(historyPortOrNull));
      // The shape (and this snapshot) was frozen synchronously before the runner published `starting`.
      // Keep the editable draft while the start is pending; only consume this exact value once the run is live.
    }
    if (now.phase === 'running' && before.phase === 'starting') {
      if (meetingBackgroundStarting !== null) useWordList.getState().consumeBackground(meetingBackgroundStarting);
      meetingBackgroundStarting = null;
    }
    if (now.phase === 'idle' && before.phase !== 'idle' && tokenSession) {
      finishSessionTokens('meeting', tokenSession, clock.now());
      tokenSession = null;
    }
    // A refusal, failed connect, or cancellation never consumes the draft.
    if (now.phase === 'idle' && before.phase !== 'idle') meetingBackgroundStarting = null;
    if (now.phase === 'idle' && before.phase !== 'idle') releaseScreenContext();
  });

  /** The picker, through the bridge MainPanel sets; without one there is no modal, and the run starts without. */
  const pickScreenSource = (reason?: PickReason): Promise<PickedSource | null> => {
    if (bridges.pickScreenSource) return bridges.pickScreenSource(reason);
    reportWarning('ScreenContext', 'No screen picker is mounted; the session starts without screen context.', { dedupeKey: 'screen-context:no-picker' });
    return Promise.resolve(null);
  };
  /** A start choosing its screen, until its run has started: a second Start meanwhile is the same start, not a second picker. */
  let choosing: Promise<void> | null = null;

  const view = createConversationView(runner.conversation, appProjectionSettings(), clock);
  const subtitle = appSubtitleSession(runner, view, { microphoneRequired: options.microphoneRequired ?? (() => true) });

  // Karaoke over the playback's queues, behind one identity: nothing lit until
  // the playback loads. The root bridges into the real karaoke only while the
  // proxy itself has at least one listener:
  // `createKaraoke` only samples at its interval while *something* is
  // subscribed to it, so an unconditional bridging subscription here would
  // keep it sampling at 10 Hz even with nobody watching the proxy.
  let karaokeReal: Readable<KaraokeState> | null = null;
  let karaokeUnsubscribeReal: (() => void) | null = null;
  const karaokeListeners = new Set<() => void>();
  const notifyKaraoke = () => { for (const listener of [...karaokeListeners]) listener(); };
  const karaoke: Readable<KaraokeState> = {
    get: () => karaokeReal?.get() ?? IDLE,
    subscribe(listener) {
      karaokeListeners.add(listener);
      if (karaokeListeners.size === 1 && karaokeReal && !karaokeUnsubscribeReal) {
        karaokeUnsubscribeReal = karaokeReal.subscribe(notifyKaraoke);
      }
      return () => {
        karaokeListeners.delete(listener);
        if (karaokeListeners.size === 0 && karaokeUnsubscribeReal) {
          karaokeUnsubscribeReal();
          karaokeUnsubscribeReal = null;
        }
      };
    },
  };

  function audio(): Promise<LoadedAudio> {
    loading ??= getAppAudio().then(
      (app) => {
        const capture = createAppCapture(app.playback, getEnvironment(), {
          // The mic strip shows whether the voice is fed into processing
          // (the owner's rule, 2026-09-26): flat under push-to-talk until a
          // turn is held; the participant's strip shows what it captures.
          meterGate: (leg) => leg !== 'speaker' || runner.speakerAudioInUse(),
          participantBeside: faceToFaceFromStores,
        });
        playback = app.playback;
        playback.onVoiceIdle((voice) => { for (const listener of [...voiceIdleListeners]) listener(voice); });
        openLeg = options.capture ? options.capture(capture.openSource) : capture.openSource;
        if (!karaokeReal) {
          const real = createKaraoke(app.playback.queues, view, clock);
          karaokeReal = real;
          if (karaokeListeners.size > 0) karaokeUnsubscribeReal = real.subscribe(notifyKaraoke);
          // Notifies the proxy's own listeners (if any — a no-op otherwise):
          // the real karaoke exists now, behind the same identity.
          notifyKaraoke();
        }
        loadedAudio = { ...app, capture };
        return loadedAudio;
      },
      (error: unknown) => {
        loading = null;
        throw error;
      },
    );
    return loading;
  }

  return {
    runner, view, karaoke, subtitle, punctuation, frames,
    audio,
    audioIfLoaded: () => loadedAudio,
    start(method) {
      const faceToFace = useFaceToFaceStore.getState();
      if (faceToFace.mode !== 'meeting' || faceToFace.phase === 'starting' || faceToFace.phase === 'live' || faceToFace.phase === 'stopping') {
        reportWarning('AppSession', 'Switch to Online meeting before starting a meeting translation session.', { dedupeKey: 'session:face-to-face-exclusive' });
        return Promise.resolve();
      }
      if (choosing) return choosing;
      if (!subtitle.get().canStart) return Promise.resolve();
      if (!screenContextWanted()) return runner.start(method);
      // The screen before the runner (spec 2026-10-22 §3.1): the area held, or the picker's; the run's shape reads the source it leaves in the store.
      const starting = (async () => {
        try {
          await prepareScreenContext(getEnvironment(), { legs: readShapeFromStores(bridges.auth)?.legs ?? ['speaker'] }, {
            pick: pickScreenSource,
            // The user's Start without, in the picker: the switch goes off. A null from no picker (none mounted, or one
            // taken away by an unmount, which answers the open pick first) is nobody's choice, and leaves it on.
            turnOff: () => { if (bridges.pickScreenSource) turnScreenContextOff(); },
            clock,
            invoke: (channel, data) => window.electron.invoke(channel, data),
            openDesktop: openDesktopCapture,
            openTab: openTabCapture,
          });
          await runner.start(method);
        } finally {
          choosing = null;
          // A start the runner refused without leaving idle (no provider, the last run still stopping) has no end to
          // release on; one that went anywhere is released by its own way back to idle.
          if (runner.state.getState().phase === 'idle') releaseScreenContext();
        }
      })();
      choosing = starting;
      return starting;
    },
    auth: () => bridges.auth,
    setBridges(next) {
      // Never `Object.assign`: a caller that omits a key (rather than naming
      // it `undefined`) must not erase what an earlier caller set — a
      // second `useAppSessionBridges()` bare of `refetchQuota` would
      // otherwise switch the balance refetch off.
      const signedIn = bridges.auth.signedIn;
      const userId = bridges.auth.userId ?? null;
      const loaded = bridges.auth.loaded !== false;
      for (const key of Object.keys(next) as (keyof AppBridges)[]) {
        const value = next[key];
        if (value !== undefined) (bridges as Record<keyof AppBridges, unknown>)[key] = value;
      }
      if (next.track) setAppTrack(next.track);
      // A microtask later: `useAppSessionBridges` calls this while React renders, and a store write there would update other components mid-render.
      if (bridges.auth.signedIn !== signedIn || (bridges.auth.userId ?? null) !== userId || (bridges.auth.loaded !== false) !== loaded) {
        queueMicrotask(() => { for (const watcher of [...signInWatchers]) watcher(); });
      }
    },
    attach() {
      // One live attach at a time: a second one while the
      // first is still live would double the pagehide listener, the
      // readiness driver and the busy tracker. 1e-3b picks the owner; until
      // then this makes a wrong second caller visible instead of silent.
      if (attached) {
        reportWarning('AppSession', 'A second attach() while one is already live did nothing.', { dedupeKey: 'session:attach' });
        return () => {};
      }
      attached = true;
      const offs: Array<() => void> = [
        // The panel's readiness is about the legs a start would open: the audio mode's.
        watchLegsFromStores(),
        // The languages on offer follow whether a start would speak (Stage 2 Volcengine AST2, choice 1).
        watchSpeechFromStores(),
        driveReadiness({
          runner, providers: () => presentProviders(), plan: readinessPlan, auth: () => bridges.auth, clock,
          watchSignIn: (fn) => { signInWatchers.add(fn); return () => { signInWatchers.delete(fn); }; },
        }),
        // A custom voice filed under the previous account is checked against the new one (voice reconcile).
        watchSonioxVoiceAccount({
          auth: () => bridges.auth, providers: () => presentProviders(),
          watchSignIn: (fn) => { signInWatchers.add(fn); return () => { signInWatchers.delete(fn); }; },
        }),
        // A voice-only lease a previous launch never ended still holds the account: ended once the sign-in is there.
        watchVoiceLeaseRecovery({
          auth: () => bridges.auth, apiUrl: getApiUrl,
          watchSignIn: (fn) => { signInWatchers.add(fn); return () => { signInWatchers.delete(fn); }; },
        }),
      ];
      // The line-up store's own guard (plan 1e-3b-1 ruling 7): what runs is fixed while a run is not idle.
      const lock = () => useLineUpStore.getState().setLocked(runner.state.getState().phase !== 'idle');
      lock();
      offs.push(runner.state.subscribe(lock), () => useLineUpStore.getState().setLocked(false));
      // The extension overlay's publisher reaches the session through this
      // leaf, for as long as the page is attached: the side panel's surface
      // class cannot import the root (plan 1e-4 ruling 1).
      offs.push(registerSubtitleFeed({
        sources: { entries: { get: () => view.get().entries, subscribe: view.subscribe }, session: subtitle, karaoke },
        clear: () => runner.clear(),
        press: () => runner.press(),
        release: () => runner.release(),
      }));
      // A new run starts a new record: the previous run's panel notes go with the
      // conversation they belonged to (spec 2026-10-05 §5). On every start, a
      // refused one too: the conversation is replaced only once a start gets past
      // its refusals, so the reset below misses those.
      offs.push(runner.state.subscribe((now, before) => {
        if (now.phase === 'starting' && before.phase === 'idle') usePanelNotesStore.getState().clear();
      }));
      // The conversation emptied — Clear from any surface (the subtitle bar's
      // reaches the runner, not MainPanel's handler) — and the notes go with it
      // (the live notes only once the session is over: liveStore's clear).
      offs.push(runner.conversation.onReset(() => {
        usePanelNotesStore.getState().clear();
        const { phase } = runner.state.getState();
        const sessionRunning = phase === 'starting' || phase === 'running';
        useLiveNotes.getState().clear(sessionRunning);
        if (!sessionRunning) clearedAfterRun = true;
      }));
      // A source that ended the run (a device unplugged, a switch that failed): today's `audio_error` (ruling 10).
      offs.push(runner.state.subscribe((now, before) => {
        if (now.phase !== 'idle' || before.phase === 'idle' || now.lastEnd?.reason !== 'source-ended' || !now.lastEnd.notice) return;
        bridges.track('audio_error', { error_type: 'device_access', error_message: redact(now.lastEnd.notice.message), device_info: now.lastEnd.notice.leg });
      }));
      // A start the service refused on the wallet (a balance spent elsewhere,
      // a wallet frozen since the last fetch): the wallet the gate and the
      // account button read is stale, so fetch it now — as the old app's
      // failed-start teardown did — rather than let every press meet the same
      // refusal until the idle poll. A run that went live also refetches in
      // `onRunEnded`.
      offs.push(runner.state.subscribe((now, before) => {
        if (now.phase !== 'idle' || before.phase === 'idle') return;
        const reason = now.lastEnd?.reason;
        const code = now.lastEnd?.notice?.code;
        if (code === undefined) return;
        if (reason === 'start-failed' && (code === 'insufficient_balance' || code === 'wallet_frozen' || ORG_REFUSAL_CODES.has(code))) refetchQuota();
        // A run the organization's wallet ended mid-session (frozen, removed, held, spent): its status is stale too.
        else if (reason === 'leg-failed' && ORG_REFUSAL_CODES.has(code)) refetchQuota();
      }));
      // A reload, the window or side panel closing, a page frozen into the
      // back/forward cache: close every leg and capture now; nothing is saved
      // (spec: "Stopping, and closing the window"; ruling 14).
      const onPageHide = () => runner.abandon();
      window.addEventListener('pagehide', onPageHide);
      offs.push(() => window.removeEventListener('pagehide', onPageHide));
      const ipc = options.ipc === undefined ? (isElectron() ? window.electron : null) : options.ipc;
      if (ipc) {
        // Busy while a run is live, notes are being written, or an accepted close is finalizing.
        const notes = notesRunner();
        let runBusy = false;
        let closeBusy = false;
        let finalizing = false;
        const notesStartedDuringClose = new Set<string>();
        const faceBusy = () => ['starting', 'live', 'stopping'].includes(useFaceToFaceStore.getState().phase);
        const sendBusy = () => {
          const busy = closeBusy || runBusy || faceBusy() || (notes?.running().length ?? 0) > 0;
          void ipc.invoke('app:session-busy', busy).catch((error: unknown) =>
            reportWarning('AppSession', `Telling the app the session is ${busy ? 'busy' : 'idle'} failed: ${describeCause(error)}`, { cause: error, dedupeKey: 'session:busy' }));
        };
        // The runner may be idle while History still owns its last transcript and recorder writes. Keep Electron's
        // close gate busy through the writer's actual drain, so a close immediately after Stop cannot slip through.
        offs.push(trackBusy({
          state: runner.state,
          settled: async () => { await runner.settled(); await historySettled(); },
        }, (busy) => { runBusy = busy; sendBusy(); }));
        if (faceBusy()) sendBusy();
        offs.push(useFaceToFaceStore.subscribe((state, previous) => {
          if (state.phase !== previous.phase) sendBusy();
        }));
        if (notes) offs.push(notes.subscribe(() => {
          const running = notes.running();
          if (finalizing) {
            captureNoteOutcomes(notes, running);
            for (const id of running) notesStartedDuringClose.add(id);
          }
          sendBusy();
        }));
        if (ipc.receive) {
          // Close requests are one operation even if a platform sends a duplicate. The active-session notes question
          // is asked before Stop, so Stay leaves that meeting live. `wait` means Stop normally, then keep the app
          // open until every resulting notes version has a saved terminal outcome.
          let closeTask: Promise<void> | null = null;
          const onCloseRequested = async () => {
            if (closeTask) return closeTask;
            closeTask = (async () => {
              let close = true;
              const failuresBeforeClose = historySaveFailures;
              let notesDecision: 'continue' | 'wait' | 'discard' = 'continue';
              let waitCancellation: Promise<void> | null = null;
              const finishOrCancel = async (work: Promise<unknown>, drainAfterCancel = true): Promise<boolean> => {
                if (notesDecision !== 'wait' || !waitCancellation) { await work; return true; }
                const completed = await Promise.race([
                  work.then(() => true),
                  waitCancellation.then(() => false),
                ]);
                if (completed) return true;
                close = false;
                await ipc.invoke('app:close-cancelled');
                if (drainAfterCancel) {
                  try { await work; } catch { /* the app stays open; preserve the completed session state */ }
                }
                return false;
              };
              try {
                closeBusy = true;
                finalizing = true;
                notesStartedDuringClose.clear();
                sendBusy();
                await ipc.invoke('app:close-finalizing');

                const initialNotes = notes ? await eligibleNotes(notes, notes.running()) : { writing: [], failed: [] };
                if (notes && initialNotes.failed.length > 0) {
                  close = false;
                  failQuitWait(await recordsOf(initialNotes.failed));
                  await ipc.invoke('app:close-cancelled');
                  return;
                }
                const writing = initialNotes.writing;
                if (notes && writing.length > 0) {
                  await ipc.invoke('app:close-asking');
                  const answer = await (options.askQuit ?? askQuitWhileNotes)(await recordsOf(writing));
                  if (answer === 'stay') {
                    close = false;
                    await ipc.invoke('app:close-cancelled');
                    return;
                  }
                  if (answer === 'wait') {
                    notesDecision = 'wait';
                    waitCancellation = waitForQuitWaitCancellation();
                  } else if (answer === 'quit') notesDecision = 'discard';
                }

                // A normal quit finalizes the meeting through Stop so History can save its final transcript.
                // Explicitly discarding pre-existing notes also suppresses this run's new auto-notes version.
                if (notesDecision === 'discard') {
                  const liveRecord = runner.conversation.snapshot()[0]?.session;
                  if (liveRecord) closedByApp.add(liveRecord);
                }
                const closingFace = faceBusy();
                if (closingFace) {
                  const { stopFaceToFaceRuntime } = await import('../lib/faceToFace/runtime');
                  if (!await finishOrCancel(stopFaceToFaceRuntime({ normalEnd: true, writeNotes: notesDecision !== 'discard' }))) return;
                }
                if (!await finishOrCancel(runner.stop('window'))) return;
                if (!await finishOrCancel(runner.settled())) return;
                // History's onClosed callback starts auto-notes only after the record is fully finalized.
                if (!await finishOrCancel(historySettled())) return;
                if (historySaveFailures !== failuresBeforeClose || (closingFace && useFaceToFaceStore.getState().historyStatus === 'partial')) {
                  close = false;
                  failQuitWait([], 'history');
                  await ipc.invoke('app:close-cancelled');
                  return;
                }

                const eligibilityWork = notes ? eligibleNotes(notes, [...notesStartedDuringClose, ...notes.running()]) : Promise.resolve({ writing: [], failed: [] });
                const eligibilityResult = await Promise.race([
                  eligibilityWork.then((result) => ({ cancelled: false as const, result })),
                  ...(notesDecision === 'wait' && waitCancellation ? [waitCancellation.then(() => ({ cancelled: true as const }))] : []),
                ]);
                if (eligibilityResult.cancelled) {
                  close = false;
                  await ipc.invoke('app:close-cancelled');
                  return;
                }
                const newlyStarted = eligibilityResult.result;
                if (notes && newlyStarted.failed.length > 0) {
                  close = false;
                  failQuitWait(await recordsOf(newlyStarted.failed));
                  await ipc.invoke('app:close-cancelled');
                  return;
                }
                const remaining = newlyStarted.writing;
                const stillWriting = notes?.running().filter((id) => remaining.includes(id)) ?? [];
                if (notes && stillWriting.length > 0) {
                  if (notesDecision === 'discard') {
                    const cancelIds = notes.running();
                    for (const id of cancelIds) notes.cancel(id);
                    await notesCancelled(notes, cancelIds);
                  } else {
                    // With no notes running at the first close request, the normal Stop may create a new notes job.
                    // Ask once for that newly-created work; Stay here leaves the meeting stopped but keeps the app open.
                    if (notesDecision === 'continue' && writing.length === 0) {
                      await ipc.invoke('app:close-asking');
                      const answer: QuitAnswer = await (options.askQuit ?? askQuitWhileNotes)(await recordsOf(stillWriting));
                      if (answer === 'stay') {
                        close = false;
                        await ipc.invoke('app:close-cancelled');
                        return;
                      }
                      if (answer === 'quit') {
                        notesDecision = 'discard';
                        const cancelIds = notes.running();
                        for (const id of cancelIds) notes.cancel(id);
                        await notesCancelled(notes, cancelIds);
                      } else {
                        notesDecision = 'wait';
                        waitCancellation = waitForQuitWaitCancellation();
                      }
                    }
                  }
                }
                const noteIds = [...new Set([...writing, ...remaining])];
                if (notes && notesDecision !== 'discard' && noteIds.length > 0) {
                  const finished = notesSettled(notes, noteIds);
                  if (!await finishOrCancel(finished, false)) return;
                  const outcomesWork = failedNotes(notes, noteIds);
                  const outcomesResult = await Promise.race([
                    outcomesWork.then((failed) => ({ cancelled: false as const, failed })),
                    ...(notesDecision === 'wait' && waitCancellation ? [waitCancellation.then(() => ({ cancelled: true as const }))] : []),
                  ]);
                  if (outcomesResult.cancelled) {
                    close = false;
                    await ipc.invoke('app:close-cancelled');
                    return;
                  }
                  const failed = outcomesResult.failed;
                  if (failed.length > 0) {
                    close = false;
                    failQuitWait(await recordsOf(failed));
                    await ipc.invoke('app:close-cancelled');
                    reportWarning('AppSession', 'The app stayed open because one or more notes versions did not finish successfully.', { dedupeKey: 'session:close-notes-failed' });
                    return;
                  }
                  if (notesDecision === 'wait') completeQuitWait();
                } else if (notesDecision === 'wait' && waitCancellation) {
                  if (await Promise.race([
                    Promise.resolve('finished' as const),
                    waitCancellation.then(() => 'cancelled' as const),
                  ]) === 'cancelled') {
                    close = false;
                    await ipc.invoke('app:close-cancelled');
                    return;
                  }
                  completeQuitWait();
                }
              } catch (error) {
                close = false;
                if (notesDecision === 'wait') failQuitWait();
                await ipc.invoke('app:close-cancelled');
                reportWarning('AppSession', `Finalizing the meeting before close failed: ${describeCause(error)}`, { cause: error, dedupeKey: 'session:close-finalizing' });
              } finally {
                if (close) {
                  void ipc.invoke('app:close-ready').catch((error: unknown) =>
                    reportWarning('AppSession', `Answering the close request failed: ${describeCause(error)}`, { cause: error, dedupeKey: 'session:close-ready' }));
                } else {
                  finalizing = false;
                  closeBusy = false;
                  sendBusy();
                }
                noteOutcomes.clear();
                closeTask = null;
              }
            })();
            return closeTask;
          };
          ipc.receive('app:close-requested', onCloseRequested);
          offs.push(() => ipc.removeListener?.('app:close-requested', onCloseRequested));
        }
      }
      let detached = false;
      return () => {
        if (detached) return;
        detached = true;
        attached = false;
        for (const off of offs.reverse()) off();
      };
    },
  };
}

let configured: AppSessionOptions = {};
let session: AppSession | null = null;

/** The preview's stand-ins, before the page's session is built. Once built, a later call changes nothing — a hot reload re-runs the preview's module. */
export function configureAppSession(options: AppSessionOptions): void {
  if (session) return;
  configured = options;
}

/** The page's one session, built on the first call. */
export function getAppSession(): AppSession {
  if (!session) {
    session = createAppSession(configured);
    // The building call only: code outside React reads this session's phase from now on (ruling 5).
    registerRunPhase(() => session!.runner.state.getState().phase);
    registerAuth(() => session!.auth());
  }
  return session;
}
