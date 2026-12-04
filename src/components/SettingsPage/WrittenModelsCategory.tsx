import type { CategoryBodyProps } from './SettingsPage';
import { WrittenTranslationModels } from '../WrittenTranslation/WrittenTranslationModels';

export function WrittenModelsCategory(_: CategoryBodyProps) {
  return <section className="config-section written-models-category" id="written-models-section">
    <WrittenTranslationModels />
  </section>;
}

export default WrittenModelsCategory;
