import { isElectron, isWindows } from '../../utils/environment';

/** AED's restricted provider choices apply only to its Windows desktop product. */
export function usesAedPickerPolicy(): boolean {
  return isElectron() && isWindows();
}
