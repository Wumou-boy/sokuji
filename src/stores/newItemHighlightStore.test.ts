import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, unknown>();
const setSettingSpy = vi.fn(async (_key: string, _value: unknown) => ({ success: true }));

vi.mock('../services/ServiceFactory', () => ({
  ServiceFactory: {
    getSettingsService: () => ({
      getSetting: vi.fn(async (key: string, def: unknown) => (stored.has(key) ? stored.get(key) : def)),
      setSetting: (key: string, value: unknown) => setSettingSpy(key, value),
    }),
  },
}));

const { useNewItemHighlightStore, NEW_ITEM_HIGHLIGHT_SETTING_KEY } = await import('./newItemHighlightStore');

describe('newItemHighlightStore', () => {
  beforeEach(() => {
    stored.clear();
    setSettingSpy.mockClear();
    setSettingSpy.mockImplementation(async () => ({ success: true }));
    useNewItemHighlightStore.setState({ enabled: true });
  });

  it('defaults to on and saves under the shared common key', async () => {
    expect(useNewItemHighlightStore.getState().enabled).toBe(true);
    await useNewItemHighlightStore.getState().setEnabled(false);
    expect(useNewItemHighlightStore.getState().enabled).toBe(false);
    expect(setSettingSpy).toHaveBeenCalledWith(NEW_ITEM_HIGHLIGHT_SETTING_KEY, false);
  });

  it('prefers the shared key and preserves an existing subtitle-only preference', async () => {
    stored.set(NEW_ITEM_HIGHLIGHT_SETTING_KEY, false);
    stored.set('settings.common.subtitle.newItemHighlightEnabled', true);
    await useNewItemHighlightStore.getState().hydrate();
    expect(useNewItemHighlightStore.getState().enabled).toBe(false);

    stored.clear();
    stored.set('settings.common.subtitle.newItemHighlightEnabled', false);
    useNewItemHighlightStore.setState({ enabled: true });
    await useNewItemHighlightStore.getState().hydrate();
    expect(useNewItemHighlightStore.getState().enabled).toBe(false);

    stored.clear();
    await useNewItemHighlightStore.getState().hydrate();
    expect(useNewItemHighlightStore.getState().enabled).toBe(true);
  });

  it('keeps a change made while the load is still running', async () => {
    stored.set(NEW_ITEM_HIGHLIGHT_SETTING_KEY, true);
    const loading = useNewItemHighlightStore.getState().hydrate();
    await useNewItemHighlightStore.getState().setEnabled(false);
    await loading;
    expect(useNewItemHighlightStore.getState().enabled).toBe(false);
  });

  it('rolls back when the write fails', async () => {
    setSettingSpy.mockImplementationOnce(async () => ({ success: false, error: 'quota' }));
    await useNewItemHighlightStore.getState().setEnabled(false);
    expect(useNewItemHighlightStore.getState().enabled).toBe(true);
  });
});
