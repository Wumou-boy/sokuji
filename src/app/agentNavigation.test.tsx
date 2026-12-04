import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SettingsPage } from '../components/SettingsPage/SettingsPage';
import { useLayoutStore } from '../stores/layoutStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useSetupStore } from '../stores/setupStore';
import { useWrittenViewStore } from '../stores/writtenViewStore';
import { useFaceToFaceStore } from '../stores/faceToFaceStore';
import { getAgentNavigationState, openSettings } from './agentNavigation';

vi.mock('../utils/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/environment')>()),
  isExtension: () => false,
}));

beforeEach(() => {
  useSetupStore.setState({ loaded: true, setup: {
    version: 1, scenario: null, providerPath: null, provider: 'test', completedAt: '2026-01-01T00:00:00.000Z',
  } });
  useLayoutStore.setState({ showSettings: false, historyOpen: false, setupWizardOpen: false });
  useSettingsStore.setState({ settingsNavigationTarget: null, settingsActiveCategory: null, settingsRenderedCategory: null });
  useWrittenViewStore.setState({ visible: false });
  useFaceToFaceStore.setState({ mode: 'meeting' });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
});
afterEach(() => cleanup());

describe('renderer agent navigation', () => {
  it('opens a requested category and reads the page selection shared with SettingsPage', async () => {
    render(<SettingsPage onClose={() => useLayoutStore.getState().setShowSettings(false)} />);

    await act(async () => { await openSettings('words'); });

    expect(getAgentNavigationState()).toEqual({ view: 'settings', category: 'words' });
    expect(screen.getByRole('heading', { name: 'Word list' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Audio' }));
    expect(getAgentNavigationState()).toEqual({ view: 'settings', category: 'audio' });
  });

  it('reports the visible in-app view and refuses to claim a Settings page under setup', async () => {
    useWrittenViewStore.getState().setVisible(true);
    expect(getAgentNavigationState()).toEqual({ view: 'text', category: null });

    useLayoutStore.getState().setSetupWizardOpen(true);
    expect(getAgentNavigationState()).toEqual({ view: 'setup', category: null });
    await expect(act(async () => { await openSettings('words'); })).rejects.toThrow(/visible view is 'setup'/);
    expect(getAgentNavigationState()).toEqual({ view: 'setup', category: null });
    expect(useLayoutStore.getState().showSettings).toBe(false);
    expect(useSettingsStore.getState().settingsNavigationTarget).toBeNull();
    expect(useSettingsStore.getState().settingsActiveCategory).toBeNull();
  });

  it('opens Settings from the first-run text view without completing onboarding', async () => {
    useSetupStore.setState({ setup: null });
    useWrittenViewStore.getState().setVisible(true);
    render(<SettingsPage onClose={() => useLayoutStore.getState().setShowSettings(false)} />);
    expect(getAgentNavigationState()).toEqual({ view: 'text', category: null });

    await act(async () => { await openSettings('words'); });

    expect(getAgentNavigationState()).toEqual({ view: 'settings', category: 'words' });
    expect(screen.getByRole('heading', { name: 'Word list' })).toBeInTheDocument();
  });
});
