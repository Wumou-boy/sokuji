import { describe, expect, it } from 'vitest';
import { bailianLanguage, bailianRequestBody, bailianTerms, consumeWrittenSse, finishWrittenSse, writtenPrompt, type StreamState } from './wire';

describe('standalone written translation wire', () => {
  it('uses only target-matched glossary translations and carries obvious names without meeting context', () => {
    const prompt = writtenPrompt({
      text: 'OpenAI released it.', source: 'en', target: 'zh', model: 'qwen-mt-flash',
      glossary: [
        { written: 'OpenAI' },
        { written: '部署', translation: 'deployment' },
        { written: 'Cache', translation: '缓存', targetLanguage: 'zh' },
        { written: 'server', translation: 'server', targetLanguage: 'en' },
        { written: 'May', translation: '五月' },
      ],
    });
    expect(prompt.system).toContain('Cache: 缓存');
    expect(prompt.system).not.toContain('server: server');
    expect(prompt.system).not.toContain('部署: deployment');
    expect(prompt.system).not.toContain('May: 五月');
    expect(prompt.system).toContain('OpenAI');
    expect(prompt.system).toContain('Do not infer or use meeting');
    expect(prompt.user).toBe('OpenAI released it.');
    expect(writtenPrompt({ text: 'server', source: 'zh', target: 'en', model: 'gpt-5-mini', glossary: [{ written: 'server', translation: 'server', targetLanguage: 'en' }] }).system).toContain('server: server');
  });

  it('collects deltas and final usage from a choices-empty SSE frame', () => {
    const state: StreamState = { text: '', pending: '', done: false };
    const updates: string[] = [];
    consumeWrittenSse(state, 'data: {"id":"resp_1","choices":[{"delta":{"content":"你好"}}]}\n\n', (text) => updates.push(text));
    consumeWrittenSse(state, 'data: {"id":"resp_1","choices":[],"usage":{"prompt_tokens":12,"completion_tokens":3}}\n\ndata: [DONE]', (text) => updates.push(text));
    finishWrittenSse(state, (text) => updates.push(text));
    expect(updates).toEqual(['你好']);
    expect(state).toMatchObject({ id: 'resp_1', inputTokens: 12, outputTokens: 3, done: true, text: '你好' });
  });

  it('maps Traditional Chinese to Bailian documented spelling and excludes ambiguous glossary rows', () => {
    expect(bailianLanguage('auto')).toBe('auto');
    expect(bailianLanguage('zh_TW')).toBe('Traditional Chinese');
    expect(bailianTerms([
      { written: 'OpenAI' },
      { written: '缓存', translation: 'cache' },
      { written: '服务', translation: 'service', targetLanguage: 'en' },
      { written: 'OpenAI Inc.' },
    ], 'en')).toEqual([
      { source: 'OpenAI', target: 'OpenAI' },
      { source: '服务', target: 'service' },
      { source: 'OpenAI Inc.', target: 'OpenAI Inc.' },
    ]);
    expect(bailianRequestBody({
      text: 'May arrives.', model: 'qwen-mt-flash', source: 'auto', target: 'zh_TW',
      glossary: [{ written: 'May', translation: '五月', targetLanguage: 'zh_TW' }],
    })).toEqual({
      model: 'qwen-mt-flash',
      messages: [{ role: 'user', content: 'May arrives.' }],
      stream: true,
      stream_options: { include_usage: true },
      translation_options: { source_lang: 'auto', target_lang: 'Traditional Chinese', terms: [{ source: 'May', target: '五月' }] },
    });
  });

  it('matches regional glossary codes across spellings without sharing translations with another region', () => {
    const request = {
      text: 'NeonRiver', model: 'qwen-mt-flash', source: 'en', target: 'zh_TW',
      glossary: [
        { written: 'NeonRiver', translation: '霓虹河', targetLanguage: 'zh-TW' },
        { written: 'NeonRiver', translation: '大陆译名', targetLanguage: 'zh-CN' },
      ],
    };
    expect(bailianRequestBody(request).translation_options).toMatchObject({ terms: [{ source: 'NeonRiver', target: '霓虹河' }] });
    expect(writtenPrompt(request).system).toContain('NeonRiver: 霓虹河');
    expect(writtenPrompt(request).system).not.toContain('大陆译名');
  });

  it('rejects an incomplete stream and a completed stream without text', () => {
    const partial: StreamState = { text: 'partial', pending: '', done: false };
    expect(() => finishWrittenSse(partial, () => {})).toThrow(/ended before/);
    const empty: StreamState = { text: '', pending: 'data: [DONE]', done: false };
    expect(() => finishWrittenSse(empty, () => {})).toThrow(/without a translation/);
  });

  it('keeps final usage when the model reports a length stop, while refusing to call the text complete', () => {
    const state: StreamState = { text: 'partial', pending: '', done: false };
    consumeWrittenSse(state, 'data: {"choices":[{"delta":{"content":""},"finish_reason":"length"}],"usage":{"prompt_tokens":8,"completion_tokens":2}}\n\ndata: [DONE]\n', () => {});
    expect(state).toMatchObject({ inputTokens: 8, outputTokens: 2, finishReason: 'length' });
    expect(() => finishWrittenSse(state, () => {})).toThrow(/may be incomplete/);
  });
});
