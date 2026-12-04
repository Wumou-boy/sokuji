import { describe, expect, it } from 'vitest';
import { encodeGlossaryCsv, GlossaryCsvError, parseGlossaryCsv } from './glossaryCsv';
import type { WordEntry } from './list';

describe('glossary CSV', () => {
  it('round trips all columns, multilingual text, quotes, commas, and embedded newlines', () => {
    const entries: WordEntry[] = [
      { written: '东京, "東京"\r\nTokyo', translation: '東京, tokyo', targetLanguage: '日本語 / Japanese', heardAs: 'とうきょう, 东京都' },
      { written: '你好', targetLanguage: '中文', heardAs: 'nǐ hǎo' },
      { written: 'こんにちは', translation: '你好', heardAs: 'konnichiwa' },
    ];
    const csv = encodeGlossaryCsv(entries);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('\r\n');
    expect(parseGlossaryCsv(csv)).toEqual(entries);
  });

  it('accepts BOM, CRLF, reordered columns, and Chinese header aliases', () => {
    expect(parseGlossaryCsv('\uFEFF听作,原文,目标语言,翻译\r\n"so, kuji",Sokuji,日本語,即時')).toEqual([
      { written: 'Sokuji', translation: '即時', targetLanguage: '日本語', heardAs: 'so, kuji' },
    ]);
  });

  it('accepts a header-only blank template as an empty glossary', () => {
    expect(parseGlossaryCsv('Written,Translation,Target Language,Heard As\r\n')).toEqual([]);
  });

  it('imports a sheet that only contains the columns the user maintains', () => {
    expect(parseGlossaryCsv('原文,译文,目标语言\nLED,发光二极管,zh')).toEqual([
      { written: 'LED', translation: '发光二极管', targetLanguage: 'zh' },
    ]);
    expect(parseGlossaryCsv('Written\nOIS')).toEqual([{ written: 'OIS' }]);
  });

  it('protects spreadsheet formulas while retaining exact source text on import', () => {
    const entries: WordEntry[] = [
      { written: '=1+1', translation: '+cmd', targetLanguage: '@SUM(A1)', heardAs: '-2' },
      { written: "'=literal", heardAs: "'normal" },
      { written: "'  =literal", heardAs: "''\t+1" },
    ];
    const csv = encodeGlossaryCsv(entries);
    expect(csv).toContain("'=1+1");
    expect(parseGlossaryCsv(csv)).toEqual(entries);
  });

  it('rejects invalid headers and malformed rows with a line number, without partial output', () => {
    expect(() => parseGlossaryCsv('a,b,c,d\nword,x,y,z')).toThrowError(GlossaryCsvError);
    expect(() => parseGlossaryCsv('constructor,Translation,Target Language,Heard As')).toThrowError(GlossaryCsvError);
    try {
      parseGlossaryCsv('Written,Translation,Target Language,Heard As\r\nok,x,y,z\r\nshort,row');
      throw new Error('expected parse failure');
    } catch (error) {
      expect(error).toBeInstanceOf(GlossaryCsvError);
      expect(error).toMatchObject({ code: 'invalid_row', line: 3 });
    }
  });

  it('rejects broken quoting and blank written cells', () => {
    expect(() => parseGlossaryCsv('Written,Translation,Target Language,Heard As\n"open,x,y,z')).toThrowError(/Unclosed/);
    expect(() => parseGlossaryCsv('Written,Translation,Target Language,Heard As\n,translation,,')).toThrowError(/Written/);
  });
});
