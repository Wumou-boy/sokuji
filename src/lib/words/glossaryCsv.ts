import type { WordEntry } from './list';

const HEADERS = ['Written', 'Translation', 'Target Language', 'Heard As'] as const;
type Field = (typeof HEADERS)[number];

const HEADER_ALIASES: Record<string, Field> = {
  written: 'Written', original: 'Written', spelling: 'Written', '写法': 'Written', '原文': 'Written', '词条': 'Written',
  translation: 'Translation', translated: 'Translation', '翻译': 'Translation', '译文': 'Translation',
  'target language': 'Target Language', 'targetlanguage': 'Target Language', 'translation language': 'Target Language', '目标语言': 'Target Language', '翻译语言': 'Target Language',
  'heard as': 'Heard As', 'heardas': 'Heard As', 'often heard as': 'Heard As', '听作': 'Heard As', '易听错': 'Heard As', '常听作': 'Heard As',
};

export class GlossaryCsvError extends Error {
  readonly code: 'invalid_csv' | 'invalid_header' | 'invalid_row';
  readonly line: number;

  constructor(message: string, code: GlossaryCsvError['code'], line: number) {
    super(message);
    this.name = 'GlossaryCsvError';
    this.code = code;
    this.line = line;
  }
}

// Also escape a literal leading apostrophe before a formula-like spelling so decoding is reversible.
const FORMULA_LIKE = /^'*\s*[=+@-]/u;

function csvCell(value: string): string {
  const safe = FORMULA_LIKE.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function encodeGlossaryCsv(entries: readonly WordEntry[]): string {
  const rows: string[][] = [
    [...HEADERS],
    ...entries.map((entry) => [entry.written, entry.translation ?? '', entry.targetLanguage ?? '', entry.heardAs ?? '']),
  ];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

type CsvRecord = { cells: string[]; line: number };

function readRecords(input: string): CsvRecord[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let afterQuote = false;
  let line = 1;
  let recordLine = 1;
  let recordHasContent = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; }
        else { quoted = false; afterQuote = true; }
      } else {
        cell += ch;
        if (ch === '\n') line += 1;
        else if (ch === '\r' && text[i + 1] !== '\n') line += 1;
      }
      continue;
    }
    if (afterQuote && ch !== ',' && ch !== '\r' && ch !== '\n') {
      throw new GlossaryCsvError('Unexpected character after a quoted field.', 'invalid_csv', line);
    }
    if (ch === '"') {
      if (cell.length !== 0 || afterQuote) throw new GlossaryCsvError('Quote inside an unquoted field.', 'invalid_csv', line);
      quoted = true;
      recordHasContent = true;
    } else if (ch === ',') {
      cells.push(cell); cell = ''; afterQuote = false; recordHasContent = true;
    } else if (ch === '\r' || ch === '\n') {
      cells.push(cell);
      if (recordHasContent || cells.some((v) => v !== '')) records.push({ cells, line: recordLine });
      cells = []; cell = ''; afterQuote = false; recordHasContent = false;
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      line += 1; recordLine = line;
    } else {
      cell += ch; recordHasContent = true;
    }
  }
  if (quoted) throw new GlossaryCsvError('Unclosed quoted field.', 'invalid_csv', recordLine);
  if (cells.length || cell.length || recordHasContent || afterQuote) {
    cells.push(cell);
    if (recordHasContent || cells.some((v) => v !== '')) records.push({ cells, line: recordLine });
  }
  return records;
}

function unprotect(value: string): string {
  return value.startsWith("'") && FORMULA_LIKE.test(value.slice(1)) ? value.slice(1) : value;
}

export function parseGlossaryCsv(input: string): WordEntry[] {
  const records = readRecords(input);
  if (!records.length) throw new GlossaryCsvError('CSV is empty.', 'invalid_header', 1);
  const header = records[0];
  const fields = header.cells.map((cell): Field => {
    const key = cell.trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(HEADER_ALIASES, key)) {
      throw new GlossaryCsvError('Unknown CSV column.', 'invalid_header', header.line);
    }
    return HEADER_ALIASES[key];
  });
  if (!fields.includes('Written') || new Set(fields).size !== fields.length) {
    throw new GlossaryCsvError('CSV needs a Written column and unique column names.', 'invalid_header', header.line);
  }

  const output: WordEntry[] = [];
  for (const record of records.slice(1)) {
    if (record.cells.length !== fields.length) throw new GlossaryCsvError('Row length differs from the header.', 'invalid_row', record.line);
    const row = Object.fromEntries(fields.map((field, index) => [field, unprotect(record.cells[index])])) as Record<Field, string>;
    if (!row.Written.trim()) throw new GlossaryCsvError('Written must not be empty.', 'invalid_row', record.line);
    output.push({
      written: row.Written,
      ...(row.Translation ? { translation: row.Translation } : {}),
      ...(row['Target Language'] ? { targetLanguage: row['Target Language'] } : {}),
      ...(row['Heard As'] ? { heardAs: row['Heard As'] } : {}),
    });
  }
  return output;
}
