import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MainLayout from './MainLayout';
import { useWrittenViewStore } from '../../stores/writtenViewStore';
import { useFaceToFaceStore } from '../../stores/faceToFaceStore';
import { useWrittenTranslationStore } from '../../stores/writtenTranslationStore';

const setupState = vi.hoisted(() => ({ complete: true }));

vi.mock('../MainPanel/MainPanel', () => ({ default: () => <div data-testid="meeting-owner" /> }));
vi.mock('../FaceToFace/FaceToFaceMode', () => ({ default: () => <div data-testid="face-owner" /> }));
vi.mock('../WrittenTranslation/WrittenTranslation', async () => {
  const React = await import('react');
  const { useNavigateToSettings } = await import('../../stores/settingsStore');
  return { default: ({ onReturn }: { onReturn?: () => void }) => {
    const navigate = useNavigateToSettings();
    return React.createElement('div', { 'data-testid': 'written-page' },
      React.createElement('button', { onClick: onReturn }, 'Return'),
      React.createElement('button', { onClick: () => navigate('accounts') }, 'Open account settings'));
  } };
});
vi.mock('../Tour/TourOverlay', () => ({ default: () => null }));
vi.mock('../VbCable/VbCableIntro', () => ({ default: () => null }));
vi.mock('../Region/RegionRecommendation', () => ({ default: () => null }));
vi.mock('../Subtitle/SubtitleTakeover', () => ({ SubtitleTakeover: () => null }));
vi.mock('../SetupWizard/SetupWizard', () => ({ default: () => null }));
vi.mock('./PanelResizer', () => ({ default: () => null }));
vi.mock('../LogsPanel/LogsPanel', () => ({ default: () => null }));
vi.mock('../SettingsPage/SettingsPage', () => ({ SettingsPage: ({ onClose }: { onClose: () => void }) => <button data-testid="accounts-settings" onClick={onClose}>Close accounts</button> }));
vi.mock('../TitleBar/TitleBar', () => ({ default: () => null }));
vi.mock('../../lib/analytics', () => ({ useAnalytics: () => ({ trackEvent: vi.fn() }) }));
vi.mock('../../stores/setupStore', () => ({ useSetupLoaded: () => true, useSetupComplete: () => setupState.complete }));
vi.mock('../../stores/settingsStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../stores/settingsStore')>()),
  useSubtitleModeActive: () => false, useDiagnosticLogs: () => false,
}));
vi.mock('../../utils/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/environment')>()), isElectron: () => false, isExtension: () => false,
}));

describe('written translation navigation', () => {
  beforeEach(() => {
    useWrittenViewStore.setState({ visible: false });
    useFaceToFaceStore.setState({ mode: 'meeting', phase: 'idle' });
    useWrittenTranslationStore.setState({ text: '', cards: [], result: '', phase: 'idle' });
    setupState.complete = true;
  });

  it('keeps the selected live owner mounted while text is shown and returns to it', () => {
    render(<MainLayout />);
    const meetingOwner = screen.getByTestId('meeting-owner');
    useWrittenTranslationStore.getState().setText('draft survives a view switch');
    useWrittenTranslationStore.setState({ cards: [{
      id: 'saved-in-memory', at: 1, key: 'key', provider: 'bailian', model: 'qwen-mt-flash', text: 'hello',
      source: 'en', sourceDetected: 'en', target: 'zh', result: '你好', inputTokens: null, outputTokens: null,
      saved: false, saveError: null,
    }] });
    fireEvent.click(screen.getByRole('button', { name: 'Text translation' }));
    expect(screen.getByTestId('written-page')).toBeVisible();
    expect(meetingOwner).toBeInTheDocument();
    expect(meetingOwner.parentElement).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Online meeting' }));
    expect(screen.getByTestId('meeting-owner')).toBeVisible();
    expect(screen.queryByTestId('written-page')).not.toBeInTheDocument();
    expect(useWrittenTranslationStore.getState().text).toBe('draft survives a view switch');
    expect(useWrittenTranslationStore.getState().cards.map(card => card.id)).toEqual(['saved-in-memory']);
  });

  it('keeps Face to Face mounted while text is shown and returns to that owner', () => {
    render(<MainLayout />);
    fireEvent.click(screen.getByRole('button', { name: /Face to face/i }));
    const faceOwner = screen.getByTestId('face-owner');
    fireEvent.click(screen.getByRole('button', { name: 'Text translation' }));
    expect(screen.getByTestId('written-page')).toBeVisible();
    expect(faceOwner).toBeInTheDocument();
    expect(faceOwner.parentElement).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Face to face/i }));
    expect(screen.getByTestId('face-owner')).toBeVisible();
  });

  it('returns to the same live Face to Face owner and keeps text open when a mode switch is cancelled', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    useFaceToFaceStore.setState({ mode: 'face-to-face', phase: 'live' });
    render(<MainLayout />);
    fireEvent.click(screen.getByRole('button', { name: 'Text translation' }));
    fireEvent.click(screen.getByRole('button', { name: /Face to face/i }));
    expect(screen.getByTestId('face-owner')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Text translation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Online meeting' }));
    expect(confirm).toHaveBeenCalled();
    expect(screen.getByTestId('written-page')).toBeVisible();
    confirm.mockRestore();
  });

  it('opens text translation directly from first run and can return to setup', () => {
    setupState.complete = false;
    render(<MainLayout />);
    fireEvent.click(screen.getByRole('button', { name: 'Text translation' }));
    expect(screen.getByTestId('written-page')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Return' }));
    expect(screen.getByRole('button', { name: 'Text translation' })).toBeVisible();
  });

  it('opens shared account settings from first-run text-only translation', () => {
    setupState.complete = false;
    render(<MainLayout />);
    fireEvent.click(screen.getByRole('button', { name: 'Text translation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open account settings' }));
    expect(screen.getByTestId('accounts-settings')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close accounts' }));
    expect(screen.getByTestId('written-page')).toBeVisible();
  });
});
