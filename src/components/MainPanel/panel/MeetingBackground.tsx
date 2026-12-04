import { useTranslation } from 'react-i18next';
import { usePlan } from '../../../lib/plan/fromStores';
import { useWordList } from '../../../lib/words/list';
import { meetingSupportsBackground } from '../../../lib/words/meetingBackgroundSupport';

/** The agenda is optional and belongs to the next online meeting that starts successfully. */
export function MeetingBackground() {
  const { t } = useTranslation();
  const plan = usePlan();
  const draft = useWordList(s => s.background);
  if (!meetingSupportsBackground(plan)) return null;
  const label = t('settingsPage.wordList.background', 'Session background');
  return <details className="meeting-background">
    <summary>{label}</summary>
    <textarea aria-label={label} placeholder={t('settingsPage.wordList.backgroundHint')}
      rows={2} value={draft} onChange={e => useWordList.getState().setBackground(e.target.value)} />
  </details>;
}
