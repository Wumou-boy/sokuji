import { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, FolderOpen, ScanLine, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { canStartScreenSnip, readClipboardScreenshot, screenshotDataUrl, startScreenSnip } from '../../lib/writtenTranslation/screenshotInput';
import { recognizeScreenshot, resolveScreenshotOcrRoute } from '../../lib/writtenTranslation/screenshotOcr';
import { isValidScreenshotOcrModel, getScreenshotOcrModelLabel } from '../../lib/writtenTranslation/screenshotModels';
import { useProviderStore } from '../../stores/providerStore';
import { useWrittenTranslationStore } from '../../stores/writtenTranslationStore';
import { WrittenTranslationModels } from './WrittenTranslationModels';

interface Props {
  initialFile?: File;
  translationRunning: boolean;
  onRecognizing: (value: boolean) => void;
  onInsert: (text: string) => void;
  onClose: () => void;
  onAccounts: () => void;
}

type Problem = 'badImage' | 'clipboard' | 'noImage' | 'launch' | 'credentials' | 'empty' | 'incomplete' | 'request';

export default function ScreenshotPanel({ initialFile, translationRunning, onRecognizing, onInsert, onClose, onAccounts }: Props) {
  const { t } = useTranslation();
  const provider = useWrittenTranslationStore(state => state.provider);
  const ocrModel = useWrittenTranslationStore(state => state.ocrModel);
  const routeEntryId = provider === 'bailian' ? 'qwen_livetranslate' : provider === 'openai' ? 'openai_text' : 'openai_compatible';
  const routeEntry = useProviderStore(state => state.entries[routeEntryId]);
  const fileInput = useRef<HTMLInputElement>(null);
  const submitArea = useRef<HTMLDivElement>(null);
  const operation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const [image, setImage] = useState('');
  const [phase, setPhase] = useState<'ready' | 'loading' | 'recognizing'>('ready');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [snipping, setSnipping] = useState(false);
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);
  const [routeBaseUrl, setRouteBaseUrl] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeUnavailable, setRouteUnavailable] = useState(false);
  const recognizing = phase === 'recognizing';
  const validOcrModel = isValidScreenshotOcrModel(provider, ocrModel);
  const providerLabel = provider === 'bailian' ? t('writtenTranslation.bailianName', 'Alibaba Bailian')
    : provider === 'openai' ? 'OpenAI' : t(`providers.${provider}.name`, 'OpenAI compatible');
  const visibleDestination = (value: string) => {
    try {
      const url = new URL(value);
      return `${url.origin}${url.pathname.replace(/\/$/, '')}`;
    } catch { return ''; }
  };
  const resolvedDestination = routeBaseUrl ? visibleDestination(routeBaseUrl) : '';
  const windowsSnip = canStartScreenSnip();
  useEffect(() => {
    const area = submitArea.current;
    if (image && area?.getClientRects().length) area.scrollIntoView({ block: 'nearest' });
  }, [image]);

  useEffect(() => {
    let current = true;
    setRouteBaseUrl(null);
    setRouteUnavailable(false);
    if (!image) {
      setRouteLoading(false);
      return () => { current = false; };
    }
    setRouteLoading(true);
    void resolveScreenshotOcrRoute(provider).then(route => {
      if (current) setRouteBaseUrl(route.baseUrl);
    }).catch(() => {
      if (current) setRouteUnavailable(true);
    }).finally(() => {
      if (current) setRouteLoading(false);
    });
    return () => { current = false; };
  }, [image, provider, routeEntry]);

  async function loadImage(read: () => Promise<string | null>, fallback: Problem) {
    const id = ++operation.current;
    setImage('');
    setProblem(null);
    setSnipping(false);
    setPhase('loading');
    try {
      const data = await read();
      if (id !== operation.current) return;
      if (data) setImage(data);
      else setProblem('noImage');
    } catch {
      if (id === operation.current) setProblem(fallback);
    } finally {
      if (id === operation.current) setPhase('ready');
    }
  }

  useEffect(() => {
    if (initialFile) void loadImage(() => screenshotDataUrl(initialFile), 'badImage');
    return () => {
      operation.current++;
      pending.current?.abort();
      onRecognizing(false);
    };
  }, [initialFile, onRecognizing]);

  async function capture() {
    const id = ++operation.current;
    setImage('');
    setProblem(null);
    setSnipping(false);
    setPhase('loading');
    try {
      await startScreenSnip();
      if (id === operation.current) setSnipping(true);
    } catch {
      if (id === operation.current) setProblem('launch');
    } finally {
      if (id === operation.current) setPhase('ready');
    }
  }

  async function recognize() {
    if (!image || !routeBaseUrl || !validOcrModel || phase !== 'ready' || pending.current || translationRunning) return;
    const controller = new AbortController();
    pending.current = controller;
    setPhase('recognizing');
    onRecognizing(true);
    setProblem(null);
    try {
      const text = await recognizeScreenshot(image, controller.signal, ocrModel, provider, routeBaseUrl);
      if (!controller.signal.aborted) onInsert(text);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'truncated' || code === 'incomplete') setProblem('incomplete');
      else if (code === 'credentials' || code === 'empty') setProblem(code);
      else setProblem(code === 'image' ? 'badImage' : 'request');
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setPhase('ready');
        onRecognizing(false);
      }
    }
  }

  return <section id="written-screenshot-panel" className="written-translation__screenshot" aria-label={t('writtenTranslation.screenshot.title')}>
    <div className="written-translation__image-actions">
      {windowsSnip && <button type="button" disabled={recognizing} onClick={() => void capture()}>
        <ScanLine size={16} aria-hidden="true" />{t('writtenTranslation.screenshot.capture')}
      </button>}
      <button type="button" disabled={recognizing} onClick={() => void loadImage(() => readClipboardScreenshot(), 'clipboard')}>
        <ClipboardPaste size={15} aria-hidden="true" />{t('writtenTranslation.screenshot.paste')}
      </button>
      <button type="button" disabled={recognizing} onClick={() => fileInput.current?.click()}>
        <FolderOpen size={15} aria-hidden="true" />{t('writtenTranslation.screenshot.file')}
      </button>
      <input ref={fileInput} type="file" accept="image/png,image/jpeg" hidden
        aria-label={t('writtenTranslation.screenshot.file')} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void loadImage(() => screenshotDataUrl(file), 'badImage');
        }} />
      <button className="written-translation__image-close" type="button" onClick={onClose} aria-label={t('writtenTranslation.screenshot.close')} title={t('writtenTranslation.screenshot.close')}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
    <div className="written-translation__ocr-model">
      <span>{t('writtenTranslation.models.ocr', 'Screenshot OCR model')}: <strong>{getScreenshotOcrModelLabel(ocrModel, provider) || t('writtenTranslation.models.modelIdPlaceholder', 'Enter a model ID')}</strong></span>
      <button type="button" aria-expanded={modelSettingsOpen} aria-controls="written-screenshot-model-settings"
        onClick={() => setModelSettingsOpen(open => !open)}>
        {t(modelSettingsOpen ? 'writtenTranslation.models.hide' : 'writtenTranslation.models.change', modelSettingsOpen ? 'Hide model settings' : 'Change models')}
      </button>
    </div>
    {modelSettingsOpen && <div id="written-screenshot-model-settings" className="written-translation__settings">
      <WrittenTranslationModels inFlight={recognizing} translationInFlight={translationRunning} />
    </div>}
    {image && <div className="written-translation__image-preview">
      <img src={image} alt={t('writtenTranslation.screenshot.preview')} />
    </div>}
    {!image && <p className="written-translation__image-hint" role="status">
      {t(snipping ? 'writtenTranslation.screenshot.afterSnip' : windowsSnip ? 'writtenTranslation.screenshot.snipHint' : 'writtenTranslation.screenshot.hint')}
    </p>}
    {image && <div ref={submitArea} className="written-translation__image-submit">
      <p className="written-translation__image-hint">
        {routeLoading ? t('writtenTranslation.screenshot.routeLoading', 'Checking the selected provider route…')
          : resolvedDestination ? t('writtenTranslation.screenshot.destination', 'Recognition destination: {{provider}} · {{url}}', { provider: providerLabel, url: resolvedDestination })
          : t('writtenTranslation.screenshot.needsRoute', 'Configure the selected provider in Accounts and keys before recognizing screenshots.')}
      </p>
      {!validOcrModel && <p className="written-translation__image-hint" role="status">
        {t('writtenTranslation.screenshot.needsOcrModel', 'Enter a screenshot recognition model ID before sending this image.')}
      </p>}
      {!!routeBaseUrl && validOcrModel && <button className="written-translation__primary" type="button" disabled={recognizing || translationRunning || routeLoading}
        onClick={() => void recognize()}>{t(recognizing ? 'writtenTranslation.screenshot.recognizing' : 'writtenTranslation.screenshot.recognize')}</button>}
      {(routeUnavailable || problem === 'credentials') && <button type="button" onClick={onAccounts}>{t('writtenTranslation.accountSettings')}</button>}
    </div>}
    {problem && <p role="alert" className="written-translation__error">{t(`writtenTranslation.screenshot.${problem}`)}</p>}
  </section>;
}
