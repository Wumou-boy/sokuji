import { useTranslation } from 'react-i18next';
import { useNavigateToSettings } from '../../stores/settingsStore';
import { useWrittenTranslationStore } from '../../stores/writtenTranslationStore';
import { BAILIAN_MODELS, WRITTEN_PROVIDERS } from '../../lib/writtenTranslation/models';
import { screenshotOcrModelsFor } from '../../lib/writtenTranslation/screenshotModels';
import './WrittenTranslationModels.scss';

interface Props {
  locked?: boolean;
  inFlight?: boolean;
  translationInFlight?: boolean;
}

/** The shared OCR and written-translation model controls used in Settings and the text workspace. */
export function WrittenTranslationModels({ locked = false, inFlight = false, translationInFlight = false }: Props) {
  const { t } = useTranslation();
  const provider = useWrittenTranslationStore(s => s.provider);
  const model = useWrittenTranslationStore(s => s.model);
  const ocrModel = useWrittenTranslationStore(s => s.ocrModel);
  const phase = useWrittenTranslationStore(s => s.phase);
  const apiPhase = useWrittenTranslationStore(s => s.apiPhase);
  const setProvider = useWrittenTranslationStore(s => s.setProvider);
  const setModel = useWrittenTranslationStore(s => s.setModel);
  const setOcrModel = useWrittenTranslationStore(s => s.setOcrModel);
  const navigateToSettings = useNavigateToSettings();
  const selectionsDisabled = locked || inFlight || translationInFlight || phase === 'running' || apiPhase === 'running';
  const ocrModels = screenshotOcrModelsFor(provider);
  const nameOfProvider = (id: typeof provider) => id === 'bailian'
    ? t('writtenTranslation.bailianName', 'Alibaba Bailian')
    : t(`providers.${id}.name`, id === 'openai' ? 'OpenAI' : 'OpenAI compatible');

  return <div className="written-models" aria-label={t('writtenTranslation.models.title', 'Text and screenshot translation')}>
    <p className="written-models__intro">{t('writtenTranslation.models.flow', 'Screenshots are recognized first. The recognized text then uses the selected translation provider and model.')}</p>
    <div className="written-models__fields">
      <label>
        <span>{t('writtenTranslation.models.translationProvider', 'Service provider')}</span>
        <select className="written-models__provider" aria-label={t('writtenTranslation.models.translationProvider', 'Service provider')} value={provider} disabled={selectionsDisabled}
          onChange={e => setProvider(e.target.value as typeof provider)}>
          {WRITTEN_PROVIDERS.map(value => <option key={value} value={value}>{nameOfProvider(value)}</option>)}
        </select>
      </label>
      <label>
        <span>{t('writtenTranslation.models.translationModel', 'Written translation model')}</span>
        {provider === 'bailian'
          ? <select aria-label={t('writtenTranslation.models.translationModel', 'Written translation model')} value={model} disabled={selectionsDisabled}
            onChange={e => setModel(e.target.value)}>
            {Object.entries(BAILIAN_MODELS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          : <input aria-label={t('writtenTranslation.models.translationModel', 'Written translation model')} value={model} disabled={selectionsDisabled}
            placeholder={provider === 'openai_compatible' ? t('writtenTranslation.models.modelIdPlaceholder', 'Enter a model ID') : undefined}
            onChange={e => setModel(e.target.value)} />}
      </label>
      <label>
        <span>{t('writtenTranslation.models.ocr', 'Screenshot OCR model')}</span>
        {provider !== 'openai_compatible' && ocrModels.length
          ? <select aria-label={t('writtenTranslation.models.ocr', 'Screenshot OCR model')} value={ocrModel} disabled={selectionsDisabled}
            onChange={e => setOcrModel(e.target.value)}>
            {ocrModels.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
          : <input aria-label={t('writtenTranslation.models.ocr', 'Screenshot OCR model')} value={ocrModel} disabled={selectionsDisabled}
            placeholder={t('writtenTranslation.models.modelIdPlaceholder', 'Enter a model ID')}
            onChange={e => setOcrModel(e.target.value)} />}
      </label>
    </div>
    <p className="written-models__account">{t('writtenTranslation.sharedCredentials', 'Uses the provider credentials already saved in account settings.')} <button type="button" disabled={locked} onClick={() => navigateToSettings('accounts')}>{t('writtenTranslation.accountSettings', 'Open account settings')}</button></p>
    {locked && <p className="written-models__locked" role="status">{t('writtenTranslation.models.locked', 'These choices are locked while a session is running.')}</p>}
    {inFlight && !locked && <p className="written-models__locked" role="status">{t('writtenTranslation.models.busy', 'Wait for the current translation or recognition to finish before changing models.')}</p>}
  </div>;
}

export default WrittenTranslationModels;
