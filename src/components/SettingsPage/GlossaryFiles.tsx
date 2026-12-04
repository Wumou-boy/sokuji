import { useMemo, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { GlossaryCsvError, encodeGlossaryCsv, parseGlossaryCsv } from '../../lib/words/glossaryCsv';
import { applyGlossaryImport, previewGlossaryImport, type WordEntry } from '../../lib/words/list';
import { downloadFile } from '../../utils/conversationExport';

const csvErrorKeys = {
  invalid_header: 'settingsPage.wordList.csvHeaderError',
  invalid_row: 'settingsPage.wordList.csvRowError',
  invalid_csv: 'settingsPage.wordList.csvSyntaxError',
} as const;

function readCsv(file: File): Promise<string> {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      try { resolve(new TextDecoder('utf-8', { fatal: true }).decode(reader.result as ArrayBuffer)); }
      catch (error) { reject(error); }
    };
    reader.readAsArrayBuffer(file);
  });
}

export function GlossaryFiles({ entries, locked, loaded }: { entries: WordEntry[]; locked: boolean; loaded: boolean }) {
  const { t } = useTranslation();
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; rows: WordEntry[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ key: string; line?: number } | null>(null);
  const [imported, setImported] = useState(false);
  const preview = useMemo(() => file && previewGlossaryImport(entries, file.rows), [entries, file]);

  const openFile = async (selected: File) => {
    setBusy(true);
    setFile(null);
    setError(null);
    setImported(false);
    try {
      setFile({ name: selected.name, rows: parseGlossaryCsv(await readCsv(selected)) });
    } catch (cause) {
      setError(cause instanceof GlossaryCsvError
        ? { key: csvErrorKeys[cause.code], line: cause.line }
        : { key: 'settingsPage.wordList.csvReadError' });
    } finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!file || locked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await applyGlossaryImport(file.rows);
      if (result.ok) {
        setFile(null);
        setImported(true);
      } else { setError({ key: 'settingsPage.wordList.csvSaveError' }); }
    } catch { setError({ key: 'settingsPage.wordList.csvSaveError' }); }
    finally { setBusy(false); }
  };

  return <>
    <input ref={picker} type="file" accept=".csv,text/csv" hidden
      aria-label={t('settingsPage.wordList.csvImport')}
      onChange={e => {
        const selected = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (selected && loaded && !locked && !busy) void openFile(selected);
      }} />
    <button type="button" className="model-row__btn" disabled={!loaded || locked || busy} onClick={() => picker.current?.click()}>
      <Upload size={14} aria-hidden="true" /> {t('settingsPage.wordList.csvImport')}
    </button>
    <button type="button" className="model-row__btn" disabled={!loaded || busy}
      onClick={() => downloadFile(encodeGlossaryCsv(entries), 'AED-glossary.csv', 'text/csv;charset=utf-8')}>
      <Download size={14} aria-hidden="true" /> {t('settingsPage.wordList.csvExport')}
    </button>
    <small className="words-category__file-hint">{t('settingsPage.wordList.csvHint')}</small>
    {file && preview && <section className="words-category__preview" aria-label={file.name}>
      <div><strong>{file.name}</strong> · {t('settingsPage.wordList.csvCounts', {
        added: preview.added.length, updated: preview.updated.length, unchanged: preview.unchanged.length,
      })}</div>
      {preview.updated.length > 0 && <details>
        <summary>{t('settingsPage.wordList.csvUpdates')}</summary>
        <ul>{preview.updated.map(({ before, after }) => <li key={JSON.stringify([before.written, before.targetLanguage, before.translation])}>
          <strong>{after.written}</strong> {after.targetLanguage && <span>({after.targetLanguage})</span>}
          {before.translation !== after.translation && <div>{t('settingsPage.wordList.translation')} · {before.translation || '—'} → {after.translation || '—'}</div>}
          {before.heardAs !== after.heardAs && <div>{t('settingsPage.wordList.heardAs')} · {before.heardAs || '—'} → {after.heardAs || '—'}</div>}
        </li>)}</ul>
      </details>}
      <div className="words-category__actions">
        <button type="button" className="model-row__btn" disabled={locked || busy || !(preview.added.length || preview.updated.length)}
          onClick={() => void confirm()}>{t('settingsPage.wordList.csvConfirm')}</button>
        <button type="button" className="model-row__btn" disabled={busy}
          onClick={() => { setFile(null); setError(null); }}>{t('common.cancel')}</button>
      </div>
    </section>}
    {error && <div className="words-category__file-status" role="alert">{t(error.key, { line: error.line })}</div>}
    {imported && <div className="words-category__file-status" role="status">{t('settingsPage.wordList.csvDone')}</div>}
  </>;
}
