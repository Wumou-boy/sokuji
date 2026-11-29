// The notes prompts an own key uses: the newest of the built-in copy and the last good answer of the backend.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  activePrompts, BUILT_IN_PROMPTS, loadStoredPrompts, PROMPTS_SETTING, readPromptSets, resetPromptSource,
} from './promptSource';
import { finishPrompt, livePrompt, namesPrompt, partPrompt } from './prompts';

const notesAt = (version: number, mark = 'v') => ({
  version,
  prompts: {
    'whole-meeting': `${mark}${version} whole in __LANGUAGE__`,
    'meeting-part': `${mark}${version} part in __LANGUAGE__`,
    'combine-parts': `${mark}${version} combine in __LANGUAGE__`,
    'check-names': `${mark}${version} names`,
  },
});
const liveAt = (version: number) => ({ version, prompts: { 'live-update': `v${version} live in __LANGUAGE__` } });

beforeEach(() => resetPromptSource());

describe('the notes prompts', () => {
  it('are the built-in copy, at the built-in versions, in a new profile', () => {
    expect(activePrompts()).toEqual(BUILT_IN_PROMPTS);
    expect(BUILT_IN_PROMPTS.notes.version).toBe(2);
    expect(BUILT_IN_PROMPTS.live.version).toBe(2);
    // The built-in copy is itself a valid answer: the same checks hold for it.
    expect(readPromptSets(BUILT_IN_PROMPTS)).toEqual(BUILT_IN_PROMPTS);
  });

  it('keep the built-in copy over an older stored answer', async () => {
    await loadStoredPrompts({ read: async () => ({ notes: notesAt(1), live: liveAt(1) }) });
    expect(activePrompts()).toEqual(BUILT_IN_PROMPTS);
  });

  it('loads a previously saved prompt family without a network request', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network request'));
    try {
      const read = vi.fn(async () => ({ notes: notesAt(3), live: { version: 4, prompts: {} } }));
      await loadStoredPrompts({ read });
      expect(read).toHaveBeenCalledWith(PROMPTS_SETTING);
      expect(activePrompts()).toEqual({ notes: notesAt(3), live: BUILT_IN_PROMPTS.live });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it('are what the prompt builders write, in the language asked for', async () => {
    await loadStoredPrompts({ read: async () => ({ notes: notesAt(3), live: liveAt(3) }) });
    expect(partPrompt('Japanese', false)).toBe('v3 whole in Japanese');
    expect(partPrompt('Japanese', true)).toBe('v3 part in Japanese');
    expect(finishPrompt('Japanese')).toBe('v3 combine in Japanese');
    expect(namesPrompt()).toBe('v3 names');
    expect(livePrompt('Japanese')).toBe('v3 live in Japanese');
  });
});
