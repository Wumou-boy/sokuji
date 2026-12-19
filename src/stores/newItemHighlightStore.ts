import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { ServiceFactory } from '../services/ServiceFactory';
import { persistSetting } from '../services/persistSetting';

/**
 * "Highlight newly-arrived text": one switch for both display surfaces (the
 * main window's conversation list and caption mode). On, a newly-arrived line
 * is lit and a translation settling into its final text glows once; off, both
 * surfaces stay plain. The text morph and reduced motion are separate.
 *
 * A missing shared setting inherits the previous caption-only preference.
 * Once changed, the shared setting takes precedence.
 */
interface NewItemHighlightState {
  enabled: boolean;
  setEnabled: (b: boolean) => Promise<void>;
  /** Called once at boot (Home, and the extension's caption overlay). */
  hydrate: () => Promise<void>;
}

export const NEW_ITEM_HIGHLIGHT_SETTING_KEY = 'settings.common.newItemHighlightEnabled';

/** Counts user changes, so a load that finishes after one does not put the old stored value back. */
let changes = 0;

export const useNewItemHighlightStore = create<NewItemHighlightState>()(
  subscribeWithSelector((set, get) => ({
    enabled: true,

    setEnabled: async (b) => {
      const previous = get().enabled;
      changes += 1;
      set({ enabled: b });
      if (!await persistSetting(NEW_ITEM_HIGHLIGHT_SETTING_KEY, b)) set({ enabled: previous });
    },

    hydrate: async () => {
      const before = changes;
      const service = ServiceFactory.getSettingsService();
    const shared = await service.getSetting<unknown>(NEW_ITEM_HIGHLIGHT_SETTING_KEY, null);
    const stored = shared ?? await service.getSetting('settings.common.subtitle.newItemHighlightEnabled', true);
      if (changes === before) set({ enabled: stored !== false });
    },
  })),
);

export const useNewItemHighlightEnabled = () => useNewItemHighlightStore((s) => s.enabled);
export const useSetNewItemHighlightEnabled = () => useNewItemHighlightStore((s) => s.setEnabled);
