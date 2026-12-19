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
  resolveRoute: vi.fn(),
}));
vi.mock('../../lib/writtenTranslation/screenshotOcr', () => ({
  recognizeScreenshot: fixture.inspect,
  resolveScreenshotOcrRoute: fixture.resolveRoute,
}));
vi.mock('../../lib/writtenTranslation/screenshotInput', () => ({
  canStartScreenSnip: () => true, startScreenSnip: fixture.snip,
  readClipboardScreenshot: fixture.clipboard, screenshotDataUrl: fixture.image,
}));
vi.mock('../../lib/writtenTranslation/service', () => ({
  writtenLanguages: () => ['zh', 'en', 'ja'], defaultWrittenModel: () => 'qwen-mt-flash', translateWritten: fixture.translate,
}));
vi.mock('../../stores/providerStore', () => {
  // ScreenshotPanel resolves the route when the provider entry changes, not on every render.
  const qwen = { settings: { get connection() { return fixture.route; } } };
  const state = { entries: { qwen_livetranslate: qwen } };
  const getState = () => state;
  return { useProviderStore: Object.assign((select: (s: unknown) => unknown) => select(getState()), { getState }) };
});
vi.mock('../../stores/settingsStore', () => ({ useNavigateToSettings: () => vi.fn() }));
vi.mock('../../app/useRun', () => ({ useRunPhase: () => 'idle' }));
vi.mock('../../stores/faceToFaceStore', () => ({ useFaceToFaceStore: (s: (v: unknown) => unknown) => s({ phase: 'idle', mode: 'meeting' }) }));

const image = 'data:image/png;base64,dGVzdA==';
const field = () => screen.getByRole('textbox', { name: 'Original text' });
const btn = (name: string) => screen.getByRole('button', { name });
const readyToRecognize = () => waitFor(() => {
  const button = btn('Recognize text');
  expect(button).toBeEnabled();
  return button;
});
const pasteImage = () => fireEvent.paste(field(), { clipboardData: {
  files: [new File(['test'], 'sample.png', { type: 'image/png' })], items: [],
} });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.resetAllMocks();
  vi.stubGlobal('electron', { invoke: vi.fn() });
  fixture.route = 'bailian-cn';
  fixture.image.mockResolvedValue(image);
  fixture.resolveRoute.mockImplementation(async (provider: string) => {
    if (fixture.route === 'intl') throw new Error('No selected route');
    return { baseUrl: provider === 'openai' ? 'https://api.openai.com/v1'
      : provider === 'openai_compatible' ? 'https://models.example.internal/custom/v1'
      : fixture.route === 'bailian-workspace' ? 'https://dashscope.aliyuncs.com/compatible-mode/v1'
        : 'https://dashscope.aliyuncs.com/compatible-mode/v1', usageProvider: provider };
  });
  draft.setState({ provider: 'bailian', model: 'qwen-mt-flash', ocrModel: 'qwen-vl-ocr', cards: [], text: '', result: '', source: 'en', target: 'zh', phase: 'idle', error: null });
});

afterEach(() => vi.unstubAllGlobals());

describe('screenshot translation in the text workspace', () => {
  it('switches the OCR model beside the loaded screenshot without replacing its image or text draft', async () => {
    fixture.inspect.mockResolvedValue('Recognized words');
    fixture.clipboard.mockResolvedValue(image);
    render(<WrittenTranslation />);
    fireEvent.change(field(), { target: { value: 'Existing text draft' } });
    fireEvent.click(btn('Screenshot translation'));
    fireEvent.click(btn('Paste image'));
    expect(await screen.findByRole('img', { name: 'Screenshot to recognize' })).toHaveAttribute('src', image);
    expect(screen.getByText(/Screenshot OCR model/)).toBeInTheDocument();
    expect(screen.getByText('Qwen VL OCR')).toBeInTheDocument();
    fireEvent.click(btn('Change models'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Screenshot OCR model' }), { target: { value: 'qwen3.5-ocr' } });
    expect(screen.getByText('Qwen3.5 OCR', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Screenshot to recognize' })).toHaveAttribute('src', image);
    expect(field()).toHaveValue('Existing text draft');
    await screen.findByText(/Recognition destination: Alibaba Bailian/);
    fireEvent.click(btn('Recognize text'));
    await waitFor(() => expect(field()).toHaveValue('Existing text draft\n\nRecognized words'));
    expect(fixture.inspect.mock.calls[0][2]).toBe('qwen3.5-ocr');
  });

  it('shows the destination for the selected provider and sends only to that visible route', async () => {
    fixture.inspect.mockResolvedValue('Recognized words');
    fixture.clipboard.mockResolvedValue(image);
    render(<WrittenTranslation />);
    fireEvent.click(btn('Screenshot translation'));
    fireEvent.click(btn('Paste image'));
    expect(await screen.findByText(/Recognition destination: Alibaba Bailian · https:\/\/dashscope\.aliyuncs\.com/)).toBeInTheDocument();
    act(() => draft.setState({ provider: 'openai', ocrModel: 'gpt-4o-mini' }));
    expect(await screen.findByText(/Recognition destination: OpenAI · https:\/\/api\.openai\.com\/v1/)).toBeInTheDocument();
    fireEvent.click(btn('Recognize text'));
    await waitFor(() => expect(fixture.inspect).toHaveBeenCalledTimes(1));
    expect(fixture.inspect.mock.calls[0][3]).toBe('openai');
    expect(fixture.inspect.mock.calls[0][4]).toBe('https://api.openai.com/v1');
  });

  it('requires an explicit compatible vision model and shows the endpoint path before sending', async () => {
    fixture.inspect.mockResolvedValue('Recognized words');
    fixture.clipboard.mockResolvedValue(image);
    render(<WrittenTranslation />);
    act(() => draft.setState({ provider: 'openai_compatible', ocrModel: '' }));
    fireEvent.click(btn('Screenshot translation'));
    fireEvent.click(btn('Paste image'));
    expect(await screen.findByText(/Recognition destination: OpenAI-Compatible Service · https:\/\/models\.example\.internal\/custom\/v1/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recognize text' })).toBeNull();
    fireEvent.click(btn('Change models'));
    const modelInput = screen.getByRole('textbox', { name: 'Screenshot OCR model' });
    expect(modelInput).toHaveValue('');
    fireEvent.change(modelInput, { target: { value: 'vision-mini' } });
    expect(await screen.findByRole('button', { name: 'Recognize text' })).toBeEnabled();
    fireEvent.click(btn('Recognize text'));
    await waitFor(() => expect(fixture.inspect).toHaveBeenCalledTimes(1));
    expect(fixture.inspect.mock.calls[0][2]).toBe('vision-mini');
    expect(fixture.inspect.mock.calls[0][3]).toBe('openai_compatible');
    expect(fixture.inspect.mock.calls[0][4]).toBe('https://models.example.internal/custom/v1');
  });

  it('previews locally, appends to the latest draft, and sends only reviewed text on explicit translate', async () => {
    // Keep route resolution pending until the local preview has been checked.
    let finishRoute!: () => void;
    fixture.resolveRoute.mockReturnValueOnce(new Promise(done => {
      finishRoute = () => done({ baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', usageProvider: 'bailian' });
    }));
    let resolve!: (text: string) => void;
    fixture.inspect.mockImplementation(() => new Promise<string>(done => { resolve = done; }));
    fixture.translate.mockResolvedValue('译文');
    render(<WrittenTranslation />);
    pasteImage();
    expect(await screen.findByRole('img', { name: 'Screenshot to recognize' })).toHaveAttribute('src', image);
    expect(await screen.findByText(/Checking the selected provider route/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recognize text' })).toBeNull();
    expect(fixture.inspect).not.toHaveBeenCalled();
    await act(async () => { finishRoute(); });
    const recognize = await readyToRecognize();
    expect(fixture.resolveRoute).toHaveBeenCalledTimes(1);
    expect(fixture.inspect).not.toHaveBeenCalled();
    fireEvent.click(recognize);
    expect(fixture.inspect).toHaveBeenCalledTimes(1);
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
    fireEvent.click(await readyToRecognize());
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
    await screen.findByText(/Recognition destination: Alibaba Bailian · https:\/\/dashscope\.aliyuncs\.com/);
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
