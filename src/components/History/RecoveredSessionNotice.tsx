import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { historyPort } from '../../lib/history/port';
import { Banner } from '../Banner/Banner';

export function RecoveredSessionNotice({ open }: { open(record: string | null): void }) {
  const { t } = useTranslation();
  const [records, setRecords] = useState<string[]>([]);
  useEffect(() => {
    let mounted = true;
    void historyPort().status().then(({ recovered }) => {
      if (mounted && recovered?.length && sessionStorage.getItem('history.recoverySeen') !== recovered.join(',')) {
        setRecords(recovered);
      }
    }).catch(() => { /* History shows its own availability when opened. */ });
    return () => { mounted = false; };
  }, []);
  if (!records.length) return null;
  const dismiss = () => {
    sessionStorage.setItem('history.recoverySeen', records.join(','));
    setRecords([]);
  };
  return <Banner id="recovered-history" tone="brand" icon={<History size={14} aria-hidden="true" />}
    text={t('history.recoveredOnLaunch', 'The app closed during a session. The saved part is available in History.')}
    action={{ label: t('liveNotes.openHistory'), onClick() {
      dismiss();
      open(records.length === 1 ? records[0] : null);
    } }}
    onDismiss={dismiss} dismissLabel={t('common.dismiss')} />;
}
