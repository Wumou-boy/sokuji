import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18n from '../../locales';
import WrittenTranslation from './WrittenTranslation';
import type { WrittenTranslationCard } from '../../stores/writtenTranslationStore';
import { useWrittenViewStore } from '../../stores/writtenViewStore';

const { store, clipboard } = vi.hoisted(() => ({
  store: {
    provider: 'bailian', model: 'qwen-mt-flash', ocrModel: 'qwen-vl-ocr', source: 'auto', target: 'zh', sourceDetected: null,
    text: 'Text to translate', result: '', phase: 'idle', apiPhase: 'idle', stale: false, saved: false, error: null,
    inputTokens: null, outputTokens: null, cards: [] as WrittenTranslationCard[],
    setText: vi.fn(), setSource: vi.fn(), setTarget: vi.fn(), setProvider: vi.fn(), setModel: vi.fn(), setOcrModel: vi.fn(),
    translate: vi.fn(async () => {}), retranslate: vi.fn(async () => {}), stop: vi.fn(), clear: vi.fn(),
    swap: vi.fn(), saveCard: vi.fn(async () => {}), reverseCard: vi.fn(() => true), removeCard: vi.fn(),
  },
  clipboard: vi.fn(async () => true),
}));

vi.mock('../../stores/writtenTranslationStore', () => ({
  WRITTEN_INPUT_LIMIT: 16000,
  useWrittenTranslationStore: (selector: (state: typeof store) => unknown) => selector(store),
}));
vi.mock('../../lib/writtenTranslation/service', () => ({ writtenLanguages: () => ['zh', 'en', 'ja', 'ko', 'fr', 'ar', 'arz'] }));
vi.mock('../../utils/conversationExport', () => ({ copyToClipboard: clipboard }));
vi.mock('../../stores/settingsStore', () => ({ useNavigateToSettings: () => vi.fn() }));
vi.mock('../../app/useRun', () => ({ useRunPhase: () => 'idle' }));
vi.mock('../../stores/faceToFaceStore', () => ({ useFaceToFaceStore: (selector: (state: { phase: string; mode: string }) => unknown) => selector({ phase: 'idle', mode: 'meeting' }) }));

function exampleCard(id: string, source: string, target: string, text: string, result: string): WrittenTranslationCard {
  return { id, key: id, source, target, text, result, sourceDetected: null, at: 1, provider: 'bailian',
    model: 'qwen-mt-flash', inputTokens: 5, outputTokens: 7, saved: false, saveError: null };
}

describe('written translation workspace', () => {
  it('opens the shared model controls and keeps provider and model editable while idle', () => {
    render(<WrittenTranslation />);
    fireEvent.click(screen.getByRole('button', { name: /Text and screenshot translation:/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Service provider' }), { target: { value: 'openai' } });
    expect(store.setProvider).toHaveBeenCalledWith('openai');
    fireEvent.change(screen.getByRole('combobox', { name: 'Written translation model' }), { target: { value: 'qwen-mt-plus' } });
    expect(store.setModel).toHaveBeenCalledWith('qwen-mt-plus');
    expect(screen.getByRole('combobox', { name: 'Screenshot OCR model' })).toBeEnabled();
  });

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useWrittenViewStore.setState({ visible: true });
    Object.assign(store, {
      provider: 'bailian', model: 'qwen-mt-flash', ocrModel: 'qwen-vl-ocr', source: 'auto', target: 'zh', sourceDetected: null,
      text: 'Text to translate', result: '', phase: 'idle', apiPhase: 'idle', stale: false, saved: false, error: null,
      inputTokens: null, outputTokens: null, cards: [],
    });
    for (const action of [store.setText, store.setSource, store.setTarget, store.setProvider, store.setModel, store.setOcrModel, store.translate, store.retranslate, store.stop, store.clear, store.swap, store.saveCard, store.reverseCard, store.removeCard]) action.mockClear();
    clipboard.mockReset().mockResolvedValue(true);
  });

  it('focuses the original text for direct paste and ignores Ctrl+Enter during IME composition', () => {
    render(<WrittenTranslation />);
    const input = screen.getByRole('textbox', { name: 'Original text' });
    expect(input).toHaveFocus();
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, isComposing: true });
    expect(store.translate).not.toHaveBeenCalled();
    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(store.translate).toHaveBeenCalledTimes(1);
  });

  it('keeps each completed pair and its actions together and focuses the next blank card', async () => {
    const view = render(<WrittenTranslation />);
    const input = screen.getByRole('textbox', { name: 'Original text' });
    screen.getByRole('button', { name: 'Translate' }).focus();
    const first = exampleCard('one', 'en', 'zh', 'Close the hatch.', '关上舱门。');
    const second = exampleCard('two', 'ja', 'en', '赤い傘です。', 'It is a red umbrella.');
    Object.assign(store, { text: '', cards: [first, second] });
    view.rerender(<WrittenTranslation />);
    const cards = screen.getAllByRole('article');
    expect(cards.map(card => card.getAttribute('aria-label'))).toEqual(['English → Chinese', 'Japanese → English']);
    expect(within(cards[0]).getByText(first.text)).toBeVisible();
    expect(within(cards[1]).getByText(second.result)).toBeVisible();
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(store.translate).not.toHaveBeenCalled();
    fireEvent.click(within(cards[1]).getByRole('button', { name: 'Copy bilingual' }));
    await waitFor(() => expect(clipboard).toHaveBeenCalledWith([second.text, second.result].join('\n\n')));
    expect(within(cards[0]).queryByText('Copied')).toBeNull();
    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Save' }));
    expect(store.saveCard).toHaveBeenCalledWith('one');
    const reverse = within(cards[1]).getByRole('button', { name: 'Use translation as a new reverse draft' });
    reverse.focus();
    fireEvent.click(reverse);
    expect(store.reverseCard).toHaveBeenCalledWith('two');
    expect(input).toHaveFocus();
    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Remove card from this page' }));
    expect(store.removeCard).toHaveBeenCalledWith('one');
  });

  it('provides searchable source and target menus with accessible selected-language names', async () => {
    render(<WrittenTranslation />);
    const source = screen.getByRole('button', { name: 'Source language: Auto detect' });
    const target = screen.getByRole('button', { name: 'Target language: Chinese' });
    expect(source).toHaveAttribute('aria-haspopup', 'dialog');
    expect(target).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(source);
    expect(screen.getByRole('dialog', { name: 'Source language' })).toBeInTheDocument();
    const sourceOptions = within(screen.getByRole('listbox', { name: 'Source language' })).getAllByRole('option');
    expect(sourceOptions.slice(0, 4).map(option => option.textContent)).toEqual([
      expect.stringContaining('Auto detect'), expect.stringContaining('Chinese'),
      expect.stringContaining('English'), expect.stringContaining('Japanese'),
    ]);
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search languages' }), { key: 'Escape' });
    fireEvent.click(target);
    expect(screen.getByRole('dialog', { name: 'Target language' })).toBeInTheDocument();
    expect(within(screen.getByRole('listbox', { name: 'Target language' })).queryByRole('option', { name: /Auto detect/i })).not.toBeInTheDocument();
  });

  it('searches languages by code, supports keyboard selection, and restores focus on Escape', async () => {
    render(<WrittenTranslation />);
    const trigger = screen.getByRole('button', { name: 'Source language: Auto detect' });
    fireEvent.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search languages' });
    fireEvent.change(search, { target: { value: 'arz' } });
    const option = screen.getByRole('option', { name: /arz/ });
    expect(option).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(option).toHaveFocus();
    fireEvent.keyDown(option, { key: 'Enter' });
    expect(store.setSource).toHaveBeenCalledWith('arz');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Source language: Auto detect' })).toHaveFocus());
  });

  it('changes languages without starting a translation request', () => {
    render(<WrittenTranslation />);
    fireEvent.click(screen.getByRole('button', { name: 'Source language: Auto detect' }));
    fireEvent.click(screen.getByRole('option', { name: /English/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Target language: Chinese' }));
    fireEvent.click(screen.getByRole('option', { name: /Japanese/ }));
    expect(store.setSource).toHaveBeenCalledWith('en');
    expect(store.setTarget).toHaveBeenCalledWith('ja');
    expect(store.translate).not.toHaveBeenCalled();
    expect(store.retranslate).not.toHaveBeenCalled();
  });

  it('does not show result actions while the output is empty', () => {
    render(<WrittenTranslation />);
    expect(screen.queryByRole('region', { name: 'Translation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy translation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy bilingual' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  it('keeps partial, stopped and failed attempts in the editor until retry succeeds', () => {
    Object.assign(store, { phase: 'running', result: 'Partial' });
    const view = render(<WrittenTranslation />);
    expect(screen.getByText('Partial')).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(store.stop).toHaveBeenCalledTimes(1);
    for (const phase of ['cancelled', 'error']) {
      Object.assign(store, { phase, error: phase === 'error' ? 'requestFailed' : null });
      view.rerender(<WrittenTranslation />);
      expect(screen.queryByRole('article')).toBeNull();
      expect(screen.getByRole('textbox', { name: 'Original text' })).toHaveValue(store.text);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    }
    expect(store.translate).toHaveBeenCalledTimes(2);
  });

  it('returns focus to the source language control after Escape', async () => {
    render(<WrittenTranslation />);
    const trigger = screen.getByRole('button', { name: 'Source language: Auto detect' });
    fireEvent.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search languages' });
    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('keeps copy errors on the relevant card and protects an unfinished draft from reversal', async () => {
    Object.assign(store, { cards: [
      exampleCard('a', 'en', 'zh', 'One', '一'),
      exampleCard('b', 'de', 'zh', 'Zwei', '二'),
    ] });
    clipboard.mockResolvedValue(false);
    render(<WrittenTranslation />);
    const [first, second] = screen.getAllByRole('article');
    expect(within(first).getByRole('button', { name: 'Use translation as a new reverse draft' })).toBeDisabled();
    fireEvent.click(within(second).getByRole('button', { name: 'Copy translation' }));
    expect(await within(second).findByRole('alert')).toHaveTextContent(/could not copy/i);
    expect(within(first).queryByRole('alert')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Original text' })).toHaveValue('Text to translate');
  });
});
