/** Default ceiling on input size, in characters. */
export const MAX_INPUT_LENGTH = 50_000_000;
/** Ceiling on cells read or written, which bounds memory use. */
export const MAX_CELLS = 10_000_000;

const QUOTE = 0x22;
const CR = 0x0d;
const LF = 0x0a;

/**
 * @typedef {'empty-input' | 'unexpected-quote' | 'text-after-quote' | 'unterminated-quote' | 'bare-carriage-return' | 'ragged-row' | 'empty-header' | 'duplicate-header'} IssueCode
 * @typedef {{ code: IssueCode, message: string, row: number, column: number, line: number }} Issue
 *   `row` and `column` count records and fields from 1; `line` is the physical line in the file.
 * @typedef {{ delimiter?: string, header?: boolean, skipBlankLines?: boolean, maxIssues?: number, maxLength?: number }} ReadOptions
 */

/** @param {string} delimiter */
export function checkDelimiter(delimiter) {
  if (typeof delimiter !== 'string' || delimiter.length !== 1 || /["\r\n\uFEFF]/.test(delimiter)) {
    throw new RangeError('Delimiter must be one character other than a quote or line break');
  }
}

/**
 * Shortens text for a message and escapes control and invisible characters.
 * @param {string} text
 */
export function preview(text) {
  const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
  return JSON.stringify(short).replace(
    /[\p{C}\u2028\u2029]/gu,
    (char) => `\\u{${char.codePointAt(0)?.toString(16)}}`,
  );
}

/**
 * An RFC 4180 reader. Every character is visited a constant number of times.
 * @param {string} text
 * @param {ReadOptions} [options]
 * @returns {{ rows: string[][], issues: Issue[], issueCount: number }}
 */
export function reader(text, options = {}) {
  const {
    delimiter = ',',
    header = true,
    skipBlankLines = false,
    maxIssues = 100,
    maxLength = MAX_INPUT_LENGTH,
  } = options;
  if (typeof text !== 'string') throw new TypeError('Input must be a string');
  if (text.length > maxLength) throw new RangeError(`Input exceeds ${maxLength} characters`);
  checkDelimiter(delimiter);

  const separator = delimiter.charCodeAt(0);
  /** @type {string[][]} */
  const rows = [];
  /** @type {Issue[]} */
  const issues = [];
  let issueCount = 0;
  let cells = 0;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;
  /** @type {string[]} */
  let row = [];

  /** @param {IssueCode} code @param {string} message @param {number} [column] @param {number} [at] */
  const report = (code, message, column = row.length + 1, at = line) => {
    issueCount++;
    if (issues.length < maxIssues) {
      issues.push({ code, message, row: rows.length + 1, column, line: at });
    }
  };

  const atFieldEnd = () => {
    if (pos >= text.length) return true;
    const code = text.charCodeAt(pos);
    return code === separator || code === LF || (code === CR && text.charCodeAt(pos + 1) === LF);
  };

  /** @param {boolean} quiet */
  const readBare = (quiet) => {
    const start = pos;
    let quoteSeen = quiet;
    let returnSeen = quiet;
    while (!atFieldEnd()) {
      const code = text.charCodeAt(pos);
      if (code === QUOTE && !quoteSeen) {
        quoteSeen = true;
        report('unexpected-quote', 'Quote inside an unquoted field');
      } else if (code === CR && !returnSeen) {
        returnSeen = true;
        report('bare-carriage-return', 'Carriage return without a line feed');
      }
      pos++;
    }
    return text.slice(start, pos);
  };

  const readQuoted = () => {
    const openLine = line;
    const start = ++pos;
    let doubled = false;
    let end = -1;
    while (pos < text.length) {
      const code = text.charCodeAt(pos);
      if (code === LF) line++;
      if (code === QUOTE) {
        if (text.charCodeAt(pos + 1) !== QUOTE) {
          end = pos++;
          break;
        }
        doubled = true;
        pos++;
      }
      pos++;
    }
    if (end === -1) {
      report('unterminated-quote', 'Quoted field is never closed', row.length + 1, openLine);
      end = text.length;
    }
    const raw = text.slice(start, end);
    const value = doubled ? raw.replaceAll('""', '"') : raw;
    if (atFieldEnd()) return value;
    report('text-after-quote', 'Text after the closing quote');
    return value + readBare(true);
  };

  if (pos >= text.length) report('empty-input', 'Input is empty');
  while (pos < text.length) {
    const start = pos;
    const startLine = line;
    row = [];
    for (;;) {
      row.push(text.charCodeAt(pos) === QUOTE ? readQuoted() : readBare(false));
      if (++cells > MAX_CELLS) throw new RangeError(`Input exceeds ${MAX_CELLS} cells`);
      if (pos >= text.length || text.charCodeAt(pos) !== separator) break;
      pos++;
    }
    const blank = pos === start;
    if (pos < text.length) {
      pos += text.charCodeAt(pos) === CR ? 2 : 1;
      line++;
    }
    if (blank && skipBlankLines) continue;
    const width = rows[0]?.length ?? row.length;
    if (row.length !== width) {
      const message = blank ? 'Blank line' : `Expected ${width} fields, found ${row.length}`;
      report('ragged-row', message, Math.min(row.length, width) + 1, startLine);
    }
    if (rows.length === 0 && header) checkHeader(row, startLine, report);
    rows.push(row);
  }
  return { rows, issues, issueCount };
}

/**
 * @param {string[]} names
 * @param {number} line
 * @param {(code: IssueCode, message: string, column: number, line: number) => void} report
 */
function checkHeader(names, line, report) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  names.forEach((name, i) => {
    const first = seen.get(name);
    if (name.trim() === '') report('empty-header', 'Header is empty', i + 1, line);
    else if (first === undefined) seen.set(name, i + 1);
    else {
      const message = `Header ${preview(name)} repeats column ${first}`;
      report('duplicate-header', message, i + 1, line);
    }
  });
}
