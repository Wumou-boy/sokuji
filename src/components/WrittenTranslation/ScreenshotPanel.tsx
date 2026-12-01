import { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, FolderOpen, ScanLine, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { canStartScreenSnip, readClipboardScreenshot, screenshotDataUrl, startScreenSnip } from '../../lib/writtenTranslation/screenshotInput';
import { recognizeScreenshot } from '../../lib/writtenTranslation/screenshotOcr';
import { BAILIAN_ENDPOINT_ID, BAILIAN_WORKSPACE_CONNECTION } from '../../providers/qwen_livetranslate/endpoints';
import { useProviderStore } from '../../stores/providerStore';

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
  const connection = useProviderStore(state =>
    (state.entries.qwen_livetranslate?.settings as { connection?: string } | undefined)?.connection);
  const hasRoute = connection === BAILIAN_ENDPOINT_ID || connection === BAILIAN_WORKSPACE_CONNECTION;
  const fileInput = useRef<HTMLInputElement>(null);
  const submitArea = useRef<HTMLDivElement>(null);
  const operation = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const [image, setImage] = useState('');
  const [phase, setPhase] = useState<'ready' | 'loading' | 'recognizing'>('ready');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [snipping, setSnipping] = useState(false);
  const recognizing = phase === 'recognizing';
  const windowsSnip = canStartScreenSnip();
  useEffect(() => {
    const area = submitArea.current;
    if (image && area?.getClientRects().length) area.scrollIntoView({ block: 'nearest' });
  }, [image]);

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
    if (!image || !hasRoute || phase !== 'ready' || pending.current || translationRunning) return;
    const controller = new AbortController();
    pending.current = controller;
    setPhase('recognizing');
    onRecognizing(true);
    setProblem(null);
    try {
      const text = await recognizeScreenshot(image, controller.signal);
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
    {image && <div className="written-translation__image-preview">
      <img src={image} alt={t('writtenTranslation.screenshot.preview')} />
    </div>}
    {!image && <p className="written-translation__image-hint" role="status">
      {t(snipping ? 'writtenTranslation.screenshot.afterSnip' : windowsSnip ? 'writtenTranslation.screenshot.snipHint' : 'writtenTranslation.screenshot.hint')}
    </p>}
    {image && <div ref={submitArea} className="written-translation__image-submit">
      <p className="written-translation__image-hint">{t(!hasRoute ? 'writtenTranslation.screenshot.needsRoute' :
        connection === BAILIAN_WORKSPACE_CONNECTION ? 'writtenTranslation.screenshot.workspace' : 'writtenTranslation.screenshot.shared')}</p>
      {hasRoute && <button className="written-translation__primary" type="button" disabled={recognizing || translationRunning}
        onClick={() => void recognize()}>{t(recognizing ? 'writtenTranslation.screenshot.recognizing' : 'writtenTranslation.screenshot.recognize')}</button>}
      {(!hasRoute || problem === 'credentials') && <button type="button" onClick={onAccounts}>{t('writtenTranslation.accountSettings')}</button>}
    </div>}
    {problem && <p role="alert" className="written-translation__error">{t(`writtenTranslation.screenshot.${problem}`)}</p>}
  </section>;
}
