import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const source = (path) => readFileSync(join(root, path), 'utf8');

describe('automatic update checks stay disabled', () => {
  const main = source('electron/main.js');
  const channels = source('electron/ipc-channels.js');
  const audio = source('src/stores/audioSystemStore.ts');
  const vite = source('vite.config.ts');
  const macAudio = source('electron/macos-audio-utils.js');
  const nativeModels = source('electron/engine/models/handlers.ts');
  const banners = source('src/components/Banner/useBanners.tsx');
  const general = source('src/components/SettingsPage/GeneralCategory.tsx');

  it('does not construct or schedule the app release updater, or expose a menu check', () => {
    expect(main).not.toMatch(/UpdateManager|checkAfterDelay|checkForUpdatesByUser|Check for Updates/);
    expect(channels).not.toMatch(/update-check|update-download|update-install/);
  });

  it('does not compare installed and bundled driver versions or expose a driver update action', () => {
    expect(main).not.toMatch(/checkMacDriverUpdate|mac-driver-outdated|macos-driver-update|update-virtual-audio-driver/);
    expect(audio).not.toMatch(/driverUpdate|mac-driver-outdated|update-virtual-audio-driver/);
    expect(banners).not.toMatch(/audio-driver-update|macDriverUpdate|useUpdate/);
    expect(channels).not.toMatch(/update-virtual-audio-driver/);
    expect(vite).not.toMatch(/macos-driver-update/);
  });

  it('keeps version and privacy controls without a manual app update check', () => {
    expect(general).toMatch(/useShareUsageData/);
    expect(general).toMatch(/settingsPage\.general\.version/);
    expect(general).not.toMatch(/useUpdateCheck|Check for updates|Check for Updates/);
  });

  it('disables Chromium component updates before app readiness', () => {
    const switchAt = main.indexOf("appendSwitch('disable-component-update')");
    const readyAt = main.indexOf('app.whenReady()');
    expect(switchAt).toBeGreaterThan(-1);
    expect(readyAt).toBeGreaterThan(switchAt);
  });

  it('keeps Chromium from fetching a spell-check dictionary for either window', () => {
    expect(main).toContain("app.on('session-created'");
    expect(main).toContain('setSpellCheckerLanguages([])');
    expect(main).toMatch(/spellcheck: false/);
    expect(source('electron/caption-share.js')).toMatch(/spellcheck: false/);
  });

  it('keeps normal driver setup and engine/model IPC routes', () => {
    expect(main).toMatch(/createVirtualAudioDevices\(\)/);
    expect(channels).toMatch(/'install-vbcable'/);
    expect(channels).toMatch(/'native-host:start'/);
    expect(channels).toMatch(/'sidecar-bundle:install'/);
    expect(macAudio).toMatch(/createVirtualAudioDevices/);
    expect(nativeModels).toMatch(/registerHandler\(state, 'model_download'/);
    expect(nativeModels).toMatch(/registerHandler\(state, 'model_import'/);
  });
});
