/** Narrow renderer navigation surface for the local agent. */
import type { CategoryId } from '../components/SettingsPage/categories';
import { useFaceToFaceStore } from '../stores/faceToFaceStore';
import { useLayoutStore } from '../stores/layoutStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSetupStore } from '../stores/setupStore';
import { useWrittenViewStore } from '../stores/writtenViewStore';
import { isElectron, isExtension } from '../utils/environment';

export type AgentNavigationView = 'settings' | 'history' | 'text' | 'meeting' | 'face-to-face' | 'setup' | 'subtitle';
export interface AgentNavigationState {
  view: AgentNavigationView;
  category: CategoryId | null;
}

/** Read the renderer's current route from the same stores that drive its UI. */
export function getAgentNavigationState(): AgentNavigationState {
  const layout = useLayoutStore.getState();
  const setup = useSetupStore.getState();
  const written = useWrittenViewStore.getState();
  const appMode = useFaceToFaceStore.getState().mode;
  const settings = useSettingsStore.getState();

  // Setup is rendered in place of MainLayout on first run; the rerun wizard is
  // an overlay. In either case a requested Settings page is not the visible UI.
  if (!setup.loaded || layout.setupWizardOpen || (!setup.setup && !written.visible)) return { view: 'setup', category: null };
  // Electron subtitle mode replaces the whole MainLayout tree with its compact
  // takeover, so no underlying Settings page is visible while it is active.
  if (settings.subtitleModeActive && isElectron()) return { view: 'subtitle', category: null };
  if (!setup.setup && written.visible && !layout.showSettings) return { view: 'text', category: null };
  if (layout.showSettings && !isExtension()) {
    return { view: 'settings', category: settings.settingsRenderedCategory };
  }
  if (layout.historyOpen && !isExtension()) return { view: 'history', category: null };
  if (written.visible) return { view: 'text', category: null };
  return { view: appMode, category: null };
}

function waitForRenderedCategory(category: CategoryId): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let unsubscribeSettings = () => {};
    let unsubscribeLayout = () => {};
    const timer = setTimeout(() => {
      finish(new Error(`Settings category '${category}' did not render (active view: ${getAgentNavigationState().view}).`));
    }, 3_000);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribeSettings();
      unsubscribeLayout();
      if (error) reject(error);
      else resolve();
    };
    const inspect = () => {
      const active = getAgentNavigationState();
      const marker = typeof document === 'undefined' ? null
        : document.querySelector(`[data-active-category="${category}"]`);
      if (active.view === 'settings' && active.category === category && marker) finish();
      else if (active.view === 'setup' || active.view === 'subtitle') {
        finish(new Error(`Settings cannot open while the visible view is '${active.view}'.`));
      }
    };
    unsubscribeSettings = useSettingsStore.subscribe(inspect);
    unsubscribeLayout = useLayoutStore.subscribe(inspect);
    queueMicrotask(inspect);
  });
}

/** Open a stable Settings category and resolve after the renderer has committed it. */
export async function openSettings(category: CategoryId): Promise<void> {
  const setup = useSetupStore.getState();
  const layout = useLayoutStore.getState();
  const written = useWrittenViewStore.getState();
  const currentSettings = useSettingsStore.getState();
  const subtitleBlocksSettings = currentSettings.subtitleModeActive && isElectron();
  const firstRunBlocksSettings = !setup.setup && !written.visible;
  if (!setup.loaded || layout.setupWizardOpen || subtitleBlocksSettings || firstRunBlocksSettings) {
    const active = getAgentNavigationState();
    throw new Error(`Settings cannot open while the visible view is '${active.view}'.`);
  }

  const settings = useSettingsStore.getState();
  settings.setSettingsActiveCategory(category);
  settings.navigateToSettings(category);
  layout.setShowSettings(true);

  // A selected store value is only a request. Wait for the page's React effect
  // acknowledgement plus its DOM marker, without relying on foreground frames.
  await waitForRenderedCategory(category);
}
