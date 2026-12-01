import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { ChevronLeft, Copy } from 'lucide-react';
import type { HistoryRecord, WrittenRecordBody } from '../../lib/history/types';
import { LanguagePairText } from '../LanguagePairText/LanguagePairText';
import { languageDirection } from './languageDirection';
import { formatDateTime } from './format';
import { copyToClipboard } from '../../utils/conversationExport';

export function WrittenRecordPage({ record, body, onBack }: { record: HistoryRecord; body: WrittenRecordBody; onBack(): void }) {
  const { t, i18n } = useTranslation();
  const [copied, setCopied] = useState<boolean | null>(null);
  return <section className="settings-page__content written-record">
    <button type="button" className="history-button history-button--quiet" onClick={onBack}>
      <ChevronLeft size={16} aria-hidden="true" />{t('history.backToList', 'Back to the list')}
    </button>
    <header>
      <h2><LanguagePairText {...languageDirection(record, i18n.language, t)} /></h2>
      <p>{formatDateTime(record.startedAt, i18n.language)} · {record.services.models.translation}</p>
    </header>
    <div className="written-record__pair">
      <section>
        <h3>{t('writtenTranslation.source', 'Original text')}</h3>
        <p dir="auto">{body.original}</p>
      </section>
      <section>
        <h3>{t('writtenTranslation.target', 'Translation')}</h3>
        <p dir="auto">{body.result}</p>
        <button type="button" className="history-button" onClick={async () => setCopied(await copyToClipboard(body.result))}>
          <Copy size={14} aria-hidden="true" />{t('writtenTranslation.copy', 'Copy translation')}
        </button>
        {copied === true && <span role="status">{t('writtenTranslation.copied', 'Copied')}</span>}
        {copied === false && <span role="alert">{t('history.copyFailed', 'Could not copy. Check the clipboard permission.')}</span>}
      </section>
    </div>
    <p className="written-record__usage">{body.inputTokens !== null && body.outputTokens !== null
      ? t('history.tokenCounts', '{{input}} input · {{output}} output tokens', { input: body.inputTokens, output: body.outputTokens })
      : t('history.noUsage', 'Token use unavailable')}</p>
  </section>;
}
