import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '../../locales';
import WrittenTranslation from './WrittenTranslation';
import { useWrittenTranslationStore as draft } from '../../stores/writtenTranslationStore';

const fixture = vi.hoisted(() => ({
  route: 'bailian-cn',
  inspect: vi.fn(),
  translate: vi.fn(),
  image: vi.fn(),
  clipboard: vi.fn(),
  snip: vi.fn(),
}));
vi.mock('../../lib/writtenTranslation/screenshotOcr', () => ({ recognizeScreenshot: fixture.inspect }));
vi.mock('../../lib/writtenTranslation/screenshotInput', () => ({
  canStartScreenSnip: () => true, startScreenSnip: fixture.snip,
  readClipboardScreenshot: fixture.clipboard, screenshotDataUrl: fixture.image,
}));
vi.mock('../../lib/writtenTranslation/service', () => ({
  writtenLanguages: () => ['zh', 'en', 'ja'], defaultWrittenModel: () => 'qwen-mt-flash', translateWritten: fixture.translate,
}));
vi.mock('../../stores/providerStore', () => ({
  useProviderStore: (selector: (s: unknown) => unknown) =>
    selector({ entries: { qwen_livetranslate: { settings: { connection: fixture.route } } } }),
}));
vi.mock('../../stores/settingsStore', () => ({ useNavigateToSettings: () => vi.fn() }));
vi.mock('../../app/useRun', () => ({ useRunPhase: () => 'idle' }));
vi.mock('../../stores/faceToFaceStore', () => ({ useFaceToFaceStore: (s: (v: unknown) => unknown) => s({ phase: 'idle', mode: 'meeting' }) }));

const image = 'data:image/png;base64,dGVzdA==';
const field = () => screen.getByRole('textbox', { name: 'Original text' });
const btn = (name: string) => screen.getByRole('button', { name });
const pasteImage = () => fireEvent.paste(field(), { clipboardData: {
  files: [new File(['test'], 'sample.png', { type: 'image/png' })], items: [],
} });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.resetAllMocks();
  vi.stubGlobal('electron', { invoke: vi.fn() });
  fixture.route = 'bailian-cn';
  fixture.image.mockResolvedValue(image);
  draft.setState({ cards: [], text: '', result: '', source: 'en', target: 'zh', phase: 'idle', error: null });
});

afterEach(() => vi.unstubAllGlobals());

describe('screenshot translation in the text workspace', () => {
  it('previews locally, appends to the latest draft, and sends only reviewed text on explicit translate', async () => {
    let resolve!: (text: string) => void;
    fixture.inspect.mockImplementation(() => new Promise<string>(done => { resolve = done; }));
    fixture.translate.mockResolvedValue('译文');
    render(<WrittenTranslation />);
    pasteImage();
    expect(await screen.findByRole('img', { name: 'Screenshot to recognize' })).toHaveAttribute('src', image);
    expect(fixture.inspect).not.toHaveBeenCalled();
    fireEvent.click(btn('Recognize text'));
    fireEvent.change(field(), { target: { value: 'Keep this draft' } });
    fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true });
    expect(fixture.translate).not.toHaveBeenCalled();
    await act(async () => { resolve('First reading'); });
    expect(field()).toHaveValue('Keep this draft\n\nFirst reading');
    expect(field()).toHaveFocus();
    expect(screen.queryByRole('img')).toBeNull();
    expect(fixture.translate).not.toHaveBeenCalled();
    fireEvent.change(field(), { target: { value: 'Corrected reading' } });
    fireEvent.click(btn('Translate'));
    await waitFor(() => expect(draft.getState().cards).toHaveLength(1));
    expect(fixture.translate.mock.calls[0][0].text).toBe('Corrected reading');
    expect(JSON.stringify(draft.getState().cards)).not.toContain(image);
  });

  it('aborts a closed recognition request and ignores a late result', async () => {
    let resolve!: (text: string) => void;
    fixture.inspect.mockImplementation(() => new Promise<string>(done => { resolve = done; }));
    render(<WrittenTranslation />);
    fireEvent.change(field(), { target: { value: 'Unfinished draft' } });
    pasteImage();
    fireEvent.click(await screen.findByRole('button', { name: 'Recognize text' }));
    fireEvent.click(btn('Close screenshot'));
    expect(fixture.inspect.mock.calls[0][1].aborted).toBe(true);
    await act(async () => { resolve('late response'); });
    expect(field()).toHaveValue('Unfinished draft');
    expect(fixture.translate).not.toHaveBeenCalled();
  });

  it('offers account settings when the Qwen route is not a selected Bailian endpoint', async () => {
    fixture.route = 'intl';
    render(<WrittenTranslation />);
    pasteImage();
    expect(await screen.findByRole('button', { name: 'Open account settings' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Recognize text' })).toBeNull();
    expect(fixture.inspect).not.toHaveBeenCalled();
  });

  it('retries a failed recognition against the visible workspace and keeps the draft until success', async () => {
    fixture.route = 'bailian-workspace';
    fixture.clipboard.mockResolvedValue(image);
    fixture.inspect.mockRejectedValueOnce(Object.assign(new Error(), { code: 'incomplete' })).mockResolvedValueOnce('retried');
    render(<WrittenTranslation />);
    fireEvent.click(btn('Screenshot translation'));
    fireEvent.click(btn('Paste image'));
    await screen.findByText(/configured Bailian workspace/);
    fireEvent.click(btn('Recognize text'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/incomplete/i);
    expect(field()).toHaveValue('');
    fireEvent.click(btn('Recognize text'));
    await waitFor(() => expect(field()).toHaveValue('retried'));
    expect(fixture.inspect).toHaveBeenCalledTimes(2);
  });

  it('never imports an old clipboard image just because the snipping tool opened', async () => {
    render(<WrittenTranslation />);
    fireEvent.click(btn('Screenshot translation'));
    fireEvent.click(btn('Open snipping tool'));
    expect(await screen.findByText(/choose New and select an area/i)).toBeVisible();
    expect(fixture.clipboard).not.toHaveBeenCalled();
    expect(fixture.inspect).not.toHaveBeenCalled();
  });
});
