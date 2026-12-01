import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRightLeft, Bookmark, Check, ChevronDown, Copy, ImagePlus, Languages, Settings2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useWrittenTranslationStore, WRITTEN_INPUT_LIMIT, type WrittenTranslationCard } from '../../stores/writtenTranslationStore';
import { useWrittenViewStore } from '../../stores/writtenViewStore';
import { useLayoutStore } from '../../stores/layoutStore';
import { useNavigateToSettings } from '../../stores/settingsStore';
import { useRunPhase } from '../../app/useRun';
import { useFaceToFaceStore } from '../../stores/faceToFaceStore';
import { englishLanguageName, languageLabel } from '../../lib/language/label';
import { writtenLanguages } from '../../lib/writtenTranslation/service';
import { copyToClipboard } from '../../utils/conversationExport';
import ScreenshotPanel from './ScreenshotPanel';
import './WrittenTranslation.scss';

interface Props { onReturn?: () => void; returnLabel?: string }

const QUICK_LANGUAGES = ['zh', 'en', 'ja'];
const PROVIDERS = ['bailian', 'openai', 'openai_compatible'] as const;
const BAILIAN_MODELS: Record<string, string> = {
  'qwen-mt-flash': 'Qwen-MT Flash',
  'qwen-mt-plus': 'Qwen-MT Plus',
  'qwen-mt-lite': 'Qwen-MT Lite',
};

interface LanguagePickerProps {
  value: string;
  displayValue: string;
  options: readonly string[];
  label: string;
  languageName: (code: string) => string;
  onChange: (value: string) => void;
  t: (key: string, fallback: string) => string;
}

function LanguagePicker({ value, displayValue, options, label, languageName, onChange, t }: LanguagePickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filtered = options.filter(code => !normalizedQuery || [languageName(code), englishLanguageName(code.replace(/_/g, '-')), code]
    .some(labelValue => labelValue.toLocaleLowerCase().includes(normalizedQuery)));
  useEffect(() => { if (open) searchRef.current?.focus(); }, [open]);
  const close = (returnFocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (returnFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };
  const select = (code: string) => { onChange(code); close(true); };
  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
  };
  const focusOption = (index: number) => optionRefs.current[Math.max(0, Math.min(index, filtered.length - 1))]?.focus();

  return <div className="written-translation__picker" onBlur={event => {
    if (open && !event.currentTarget.contains(event.relatedTarget)) close(false);
  }}>
    <button ref={triggerRef} type="button" className="written-translation__picker-trigger"
      aria-label={`${label}: ${displayValue}`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => open ? close(false) : setOpen(true)}>
      <span>{displayValue}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="written-translation__picker-popover" role="dialog" aria-label={label} onKeyDown={onDialogKeyDown}>
      <input ref={searchRef} type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder={t('writtenTranslation.searchLanguages', 'Search languages')} aria-label={t('writtenTranslation.searchLanguages', 'Search languages')}
        onKeyDown={event => { if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' && filtered.length) { event.preventDefault(); focusOption(0); }
          if (event.key === 'Enter' && filtered.length === 1) { event.preventDefault(); select(filtered[0]); } }} />
      <div className="written-translation__picker-list" role="listbox" aria-label={label}>
        {filtered.length ? filtered.map((code, index) => <button ref={node => { optionRefs.current[index] = node; }} key={code} type="button" role="option" tabIndex={-1} aria-selected={code === value} onClick={() => select(code)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(code); }
            if (event.key === 'ArrowDown') { event.preventDefault(); focusOption(index + 1); }
            if (event.key === 'ArrowUp') { event.preventDefault(); index === 0 ? searchRef.current?.focus() : focusOption(index - 1); }
          }}>
          <span>{languageName(code)}</span><small>{code}</small>
        </button>) : <p>{t('writtenTranslation.noLanguagesFound', 'No languages found')}</p>}
      </div>
    </div>}
  </div>;
}

const CompletedCard = memo(function CompletedCard({ card, languageName, canReverse, onReverse }: {
  card: WrittenTranslationCard;
  languageName: (code: string) => string;
  canReverse: boolean;
  onReverse: (id: string) => void;
}) {
  const { t } = useTranslation();
  const saveCard = useWrittenTranslationStore(s => s.saveCard);
  const removeCard = useWrittenTranslationStore(s => s.removeCard);
  const [copied, setCopied] = useState<'result' | 'pair' | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy(side: 'result' | 'pair') {
    const ok = await copyToClipboard(side === 'pair' ? [card.text, card.result].join('\n\n') : card.result);
    setCopied(ok ? side : null);
    setCopyFailed(!ok);
  }

  const source = card.sourceDetected ?? card.source;
  const sourceLabel = languageName(source);
  const targetLabel = languageName(card.target);
  return <article className="written-translation__entry" aria-label={`${sourceLabel} → ${targetLabel}`}>
    <span className="written-translation__entry-language">{sourceLabel}</span>
    <p className="written-translation__entry-original" dir="auto" lang={source === 'auto' ? undefined : source.replace(/_/g, '-')}>{card.text}</p>
    <span className="written-translation__entry-language is-target">{targetLabel}</span>
    <p className="written-translation__entry-result" dir="auto" lang={card.target.replace(/_/g, '-')}>{card.result}</p>
    <div className="written-translation__output-actions">
      <button className="written-translation__copy" type="button" onClick={() => void copy('result')}>
        <Copy size={15} aria-hidden="true" />
        {copied === 'result' ? t('writtenTranslation.copied', 'Copied') : t('writtenTranslation.copy', 'Copy translation')}
      </button>
      <button type="button" onClick={() => void copy('pair')}>
        {copied === 'pair' ? t('writtenTranslation.copied', 'Copied') : t('writtenTranslation.copyBilingual', 'Copy bilingual')}
      </button>
      <button type="button" disabled={card.saved} onClick={() => void saveCard(card.id)}>
        {card.saved ? <Check size={15} aria-hidden="true" /> : <Bookmark size={15} aria-hidden="true" />}
        {card.saved ? t('writtenTranslation.saved', 'Saved') : t('writtenTranslation.save', 'Save')}
      </button>
      {source !== 'auto' && <button type="button" disabled={!canReverse} onClick={() => onReverse(card.id)}
        aria-label={t('writtenTranslation.reverseDraft', 'Use translation as a new reverse draft')} title={t('writtenTranslation.reverseDraft', 'Use translation as a new reverse draft')}>
        <ArrowRightLeft size={15} aria-hidden="true" />
      </button>}
      <button type="button" onClick={() => removeCard(card.id)}
        aria-label={t('writtenTranslation.removeCard', 'Remove card from this page')} title={t('writtenTranslation.removeCard', 'Remove card from this page')}>
        <X size={15} aria-hidden="true" />
      </button>
      {(card.inputTokens !== null || card.outputTokens !== null) && <small className="written-translation__usage" title={card.model}>
        {t('writtenTranslation.usage', 'Tokens: {{input}} input · {{output}} output', { input: card.inputTokens ?? '—', output: card.outputTokens ?? '—' })}
      </small>}
    </div>
    {copyFailed && <div className="written-translation__error" role="alert">{t('writtenTranslation.copyFailed', 'Could not copy. Check clipboard permissions.')}</div>}
    {card.saveError && <div className="written-translation__error" role="alert">{t('writtenTranslation.errors.saveFailed', 'Could not save this translation.')}</div>}
  </article>;
});

export default function WrittenTranslation({ onReturn, returnLabel }: Props) {
  const { t, i18n } = useTranslation();
  const text = useWrittenTranslationStore(s => s.text);
  const result = useWrittenTranslationStore(s => s.result);
  const source = useWrittenTranslationStore(s => s.source);
  const target = useWrittenTranslationStore(s => s.target);
  const sourceDetected = useWrittenTranslationStore(s => s.sourceDetected ?? null);
  const provider = useWrittenTranslationStore(s => s.provider);
  const model = useWrittenTranslationStore(s => s.model);
  const phase = useWrittenTranslationStore(s => s.phase);
  const error = useWrittenTranslationStore(s => s.error);
  const stale = useWrittenTranslationStore(s => s.stale);
  const cards = useWrittenTranslationStore(s => s.cards);
  const reverseCard = useWrittenTranslationStore(s => s.reverseCard);
  const setText = useWrittenTranslationStore(s => s.setText);
  const setSource = useWrittenTranslationStore(s => s.setSource);
  const setTarget = useWrittenTranslationStore(s => s.setTarget);
  const setProvider = useWrittenTranslationStore(s => s.setProvider);
  const setModel = useWrittenTranslationStore(s => s.setModel);
  const translate = useWrittenTranslationStore(s => s.translate);
  const stop = useWrittenTranslationStore(s => s.stop);
  const clear = useWrittenTranslationStore(s => s.clear);
  const swap = useWrittenTranslationStore(s => s.swap);
  const setVisible = useWrittenViewStore(s => s.setVisible);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [screenshot, setScreenshot] = useState<{ id: number; file?: File } | null>(null);
  const sequence = useRef(0);
  const [recognizing, setRecognizing] = useState(false);
  const screenshotAvailable = typeof window.electron?.invoke === 'function';
  const composing = useRef(false);
  const sourceTextRef = useRef<HTMLTextAreaElement>(null);
  const visible = useWrittenViewStore(s => s.visible);
  const navigateToSettings = useNavigateToSettings();
  const meetingPhase = useRunPhase();
  const facePhase = useFaceToFaceStore(s => s.phase);
  const workspaceMode = useFaceToFaceStore(s => s.mode === 'face-to-face' ? 'faceToFace' : 'meeting');
  const draftCard = useRef<HTMLElement>(null);
  const overlayOpen = useLayoutStore(s => s.showSettings || s.historyOpen || s.setupWizardOpen);
  const pageActive = visible && !overlayOpen;
  const latestId = cards[cards.length - 1]?.id;
  useEffect(() => {
    if (pageActive) sourceTextRef.current?.focus({ preventScroll: true });
  }, [pageActive]);
  useEffect(() => {
    if (!pageActive || !latestId) return;
    const focused = document.activeElement;
    if (focused === document.body || draftCard.current?.contains(focused)) {
      sourceTextRef.current?.focus({ preventScroll: true });
      draftCard.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [latestId, pageActive]);
  const allLanguages = writtenLanguages(provider, model);
  const languageOptions = [...new Set([...QUICK_LANGUAGES.filter(code => allLanguages.includes(code)), ...allLanguages])];
  const languageName = useCallback((code: string) => code === 'auto'
    ? t('writtenTranslation.autoDetect', 'Auto detect')
    : languageLabel(code.replace(/_/g, '-'), i18n.language), [t, i18n.language]);
  const reverseIntoDraft = useCallback((id: string) => {
    if (reverseCard(id)) sourceTextRef.current?.focus();
  }, [reverseCard]);
  const nameOfProvider = (id: typeof provider) => id === 'bailian'
    ? t('writtenTranslation.bailianName', 'Alibaba Bailian')
    : t(`providers.${id}.name`, id === 'openai' ? 'OpenAI' : 'OpenAI compatible');
  const providerName = nameOfProvider(provider);
  const charCount = Array.from(text).length;
  const serviceSummary = `${providerName} · ${(provider === 'bailian' ? BAILIAN_MODELS[model] : model) || t('writtenTranslation.modelNotSelected', 'No model selected')}`;
  const errorKey: Record<string, string> = {
    chooseSource: 'chooseSource', empty: 'emptyError', tooLong: 'tooLong', invalidLanguages: 'invalidLanguages',
    missingModel: 'missingModel', emptyResult: 'emptyResult', requestFailed: 'requestFailed', saveFailed: 'saveFailed',
    credentials: 'credentials', incomplete: 'incomplete',
  };
  const busy = phase === 'running';
  const draftIssue = source === target ? 'invalidLanguages' : charCount > WRITTEN_INPUT_LIMIT ? 'tooLong' : null;
  const available = !!text.trim() && !draftIssue;
  const visibleError = draftIssue ?? error;
  const showOutput = !!result || busy || phase === 'cancelled' || !!visibleError;
  const submitLabel = phase === 'error' || phase === 'cancelled' ? t('writtenTranslation.retry', 'Retry')
    : t('writtenTranslation.translate', 'Translate');
  const submit = () => {
    if (!available || busy || recognizing) return;
    void translate();
  };
  const closeScreenshot = () => {
    setScreenshot(null);
    sourceTextRef.current?.focus();
  };
  const insertRecognized = (recognized: string) => {
    // The user may have edited the draft while the image was being recognized.
    const draft = useWrittenTranslationStore.getState();
    draft.setText(draft.text ? draft.text + '\n\n' + recognized : recognized);
    closeScreenshot();
    sourceTextRef.current?.scrollIntoView?.({ block: 'nearest' });
  };
  const submitOnShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && event.ctrlKey && !event.shiftKey && !composing.current && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };
  const labelForError = (key: string) => t(`writtenTranslation.errors.${key}`, key === 'tooLong' ? 'Text is too long.' : 'Could not translate this text.');

  return <section className="written-translation" aria-label={t('writtenTranslation.title', 'Text translation')}>
    {(onReturn || meetingPhase !== 'idle' || ['starting', 'live', 'stopping'].includes(facePhase)) && <header className="written-translation__header">
      <button type="button" className="written-translation__link" onClick={() => onReturn ? onReturn() : setVisible(false)}>
        {returnLabel ?? t(workspaceMode === 'meeting' ? 'writtenTranslation.returnToMeeting' : 'writtenTranslation.returnToFaceToFace', workspaceMode === 'meeting' ? 'Return to online meeting' : 'Return to Face to Face')}
      </button>
    </header>}
    {(meetingPhase !== 'idle' || ['starting', 'live', 'stopping'].includes(facePhase)) && <div className="written-translation__runtime" role="status">
      {facePhase === 'live' ? t('writtenTranslation.faceToFaceLive', 'Face to Face is live') : facePhase === 'starting' || facePhase === 'stopping' ? t('writtenTranslation.faceToFaceStarting', 'Face to Face is {{phase}}', { phase: facePhase }) : t('writtenTranslation.meetingLive', 'Online meeting is {{phase}}', { phase: meetingPhase })}
    </div>}

    {cards.map(card => <CompletedCard key={card.id} card={card} languageName={languageName}
      canReverse={!busy && !text && allLanguages.includes(card.sourceDetected ?? card.source) && allLanguages.includes(card.target)}
      onReverse={reverseIntoDraft} />)}
    <div className="written-translation__sheet">
      <div className="written-translation__toolbar">
        <div className="written-translation__pair">
          <LanguagePicker
            value={source}
            displayValue={source === 'auto' && sourceDetected
              ? t('writtenTranslation.autoDetected', 'Auto · {{language}}', { language: languageName(sourceDetected) })
              : languageName(source)}
            options={['auto', ...languageOptions]}
            label={t('writtenTranslation.sourceLanguage', 'Source language')}
            languageName={languageName} onChange={setSource} t={t}
          />
          <button className="written-translation__swap" type="button" onClick={swap}
            aria-label={t('writtenTranslation.swap', 'Swap languages')} title={t('writtenTranslation.swap', 'Swap languages')}>
            <ArrowRightLeft size={16} aria-hidden="true" />
          </button>
          <LanguagePicker
            value={target} displayValue={languageName(target)} options={languageOptions}
            label={t('writtenTranslation.targetLanguage', 'Target language')}
            languageName={languageName} onChange={setTarget} t={t}
          />
        </div>
        <button className="written-translation__service-toggle" type="button"
          aria-label={`${t('writtenTranslation.currentService', 'Translation service')}: ${serviceSummary}`}
          title={serviceSummary} aria-expanded={settingsOpen} onClick={() => setSettingsOpen(open => !open)}>
          <Settings2 size={15} aria-hidden="true" /><span>{serviceSummary}</span>
        </button>
      </div>
      {settingsOpen && <div className="written-translation__settings">
        <label>{t('writtenTranslation.provider', 'Provider')}
          <select value={provider} onChange={e => setProvider(e.target.value as typeof provider)}>
            {PROVIDERS.map(value => <option key={value} value={value}>{nameOfProvider(value)}</option>)}
          </select>
        </label>
        <label>{t('writtenTranslation.model', 'Model')}
          {provider === 'bailian' ? <select value={model} onChange={e => setModel(e.target.value)}>
            {Object.entries(BAILIAN_MODELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select> : <input value={model} onChange={e => setModel(e.target.value)} />}
        </label>
        <p>{t('writtenTranslation.sharedCredentials', 'Uses the provider credentials already saved in account settings.')} <button type="button" onClick={() => navigateToSettings('accounts')}>{t('writtenTranslation.accountSettings', 'Open account settings')}</button></p>
      </div>}

      <div className="written-translation__columns">
        <section ref={draftCard} className="written-translation__input-card" aria-labelledby="written-translation-source-heading"
          onPaste={event => {
            if (!screenshotAvailable) return;
            const file = Array.from(event.clipboardData.files ?? []).find(item => item.type.startsWith('image/'))
              ?? Array.from(event.clipboardData.items ?? []).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
            if (!file) return;
            event.preventDefault();
            if (!busy && !recognizing) setScreenshot({ id: ++sequence.current, file });
          }}>
          <h2 id="written-translation-source-heading">{t('writtenTranslation.source', 'Original text')}</h2>
          <textarea dir="auto" rows={2} ref={sourceTextRef} className="written-translation__source-text"
            value={text} onChange={e => setText(e.target.value)} onKeyDown={submitOnShortcut}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            placeholder={t('writtenTranslation.inputHint', 'Type or paste text to translate')}
            aria-label={t('writtenTranslation.source', 'Original text')} />
          <div className="written-translation__input-actions">
            <button className="written-translation__primary" type="button" disabled={recognizing || (!busy && !available)}
              title={busy ? undefined : t('writtenTranslation.imeHint', 'Press Ctrl+Enter to translate')}
              onClick={() => busy ? stop() : submit()}>
              <Languages size={15} aria-hidden="true" />
              {busy ? t('writtenTranslation.stop', 'Stop') : submitLabel}
              {!busy && <kbd aria-hidden="true">Ctrl ↵</kbd>}
            </button>
            {screenshotAvailable && <button type="button" aria-expanded={!!screenshot} aria-controls="written-screenshot-panel" disabled={busy}
              onClick={() => screenshot ? closeScreenshot() : setScreenshot({ id: ++sequence.current })}>
              <ImagePlus size={15} aria-hidden="true" />{t('writtenTranslation.screenshot.title')}
            </button>}
            {(text || result) && <button type="button" onClick={() => { clear(); sourceTextRef.current?.focus(); }}>
              {t('writtenTranslation.clear', 'Clear')}
            </button>}
            {charCount > 0 && <small className={charCount > WRITTEN_INPUT_LIMIT ? 'written-translation__error' : undefined}>
              {charCount.toLocaleString()} / {WRITTEN_INPUT_LIMIT.toLocaleString()}
            </small>}
          </div>
          {screenshot && <ScreenshotPanel key={screenshot.id} initialFile={screenshot.file} translationRunning={busy}
            onRecognizing={setRecognizing} onInsert={insertRecognized} onClose={closeScreenshot} onAccounts={() => navigateToSettings('accounts')} />}
        </section>

        {showOutput && <section className="written-translation__output-card" aria-labelledby="written-translation-target-heading">
          <h2 id="written-translation-target-heading">{t('writtenTranslation.target', 'Translation')}</h2>
          {(result || busy) && <div dir="auto" className={`written-translation__result${stale ? ' is-stale' : ''}`}
            aria-live="polite" aria-busy={busy}>
            {result || t('writtenTranslation.translating', 'Translating…')}
          </div>}
          {busy && result && <div className="written-translation__notice" role="status">{t('writtenTranslation.translating', 'Translating…')}</div>}
          {stale && <div className="written-translation__notice" role="status">{t('writtenTranslation.stale', 'Translation is out of date')}</div>}
          {phase === 'cancelled' && <div className="written-translation__notice" role="status">{t('writtenTranslation.cancelled', 'Translation stopped. You can try again.')}</div>}
          {visibleError && !busy && <div role="alert" className="written-translation__error">{labelForError(errorKey[visibleError] ?? 'requestFailed')}</div>}
        </section>}
      </div>
    </div>
  </section>;
}
