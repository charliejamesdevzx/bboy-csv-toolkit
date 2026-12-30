import { reader } from './reader.js';
import { writeRows } from './writer.js';

export { MAX_CELLS, MAX_INPUT_LENGTH } from './reader.js';
export { protectFormula } from './writer.js';

/** Default ceiling on the length of generated text, in characters. */
export const MAX_OUTPUT_LENGTH = 400_000_000;

/**
 * @typedef {import('./reader.js').Issue} Issue
 * @typedef {import('./reader.js').ReadOptions} ReadOptions
 * @typedef {import('./writer.js').WriteOptions} WriteOptions
 * @typedef {ReadOptions & { infer?: boolean }} RecordOptions
 */

/** Thrown when CSV cannot be converted because it is not well formed. */
export class CsvError extends Error {
  /** @param {Issue[]} issues @param {number} issueCount the total, including issues over the cap */
  constructor(issues, issueCount) {
    const first = issues[0];
    super(first ? describeIssue(first) : 'Invalid CSV');
    this.name = 'CsvError';
    this.issues = issues;
    this.issueCount = issueCount;
  }
}

/** @param {Issue} issue */
export function describeIssue(issue) {
  return `Row ${issue.row}, column ${issue.column} (line ${issue.line}): ${issue.message}`;
}

/**
 * Reads CSV into rows of strings. Problems are returned as issues, never thrown, and the rows hold
 * a best-effort reading. Row 1 is the header unless `header` is false.
 * @param {string} text
 * @param {ReadOptions} [options]
 */
export function parse(text, options) {
  return reader(text, options);
}

/**
 * @param {string} text
 * @param {ReadOptions} [options]
 */
export function validate(text, options) {
  const { rows, issues, issueCount } = reader(text, options);
  return {
    valid: issueCount === 0,
    rows: rows.length,
    columns: rows[0]?.length ?? 0,
    issues,
    issueCount,
  };
}

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * True only when a cell can become a JavaScript number and be written back as the same text.
 * This keeps 007, 1.50, +1, 1e5 and integers beyond the safe range as strings.
 * @param {string} cell
 */
function isLosslessNumber(cell) {
  if (cell.length > 25 || !PLAIN_NUMBER.test(cell)) return false;
  const number = Number(cell);
  return String(number) === cell && (!Number.isInteger(number) || Number.isSafeInteger(number));
}

/**
 * Decides one type for a whole column, so identifiers such as 00123 and 45678 stay alike.
 * @param {string[][]} rows
 * @param {number} column
 * @returns {(cell: string) => string | number | boolean | null}
 */
function converter(rows, column) {
  let filled = false;
  let numbers = true;
  let booleans = true;
  for (const row of rows) {
    const cell = row[column] ?? '';
    if (cell === '') continue;
    filled = true;
    numbers &&= isLosslessNumber(cell);
    booleans &&= cell === 'true' || cell === 'false';
    if (!numbers && !booleans) break;
  }
  if (filled && numbers) return (cell) => (cell === '' ? null : Number(cell));
  if (filled && booleans) return (cell) => (cell === '' ? null : cell === 'true');
  return (cell) => cell;
}

/** @param {string} text @param {RecordOptions} options */
function readTable(text, options) {
  const { header = true, infer = false } = options;
  const { rows, issues, issueCount } = reader(text, options);
  if (issueCount > 0) throw new CsvError(issues, issueCount);
  const names = header ? (rows.shift() ?? []) : undefined;
  const width = names?.length ?? rows[0]?.length ?? 0;
  const convert = infer
    ? Array.from({ length: width }, (_, column) => converter(rows, column))
    : undefined;
  /** @param {string} cell @param {number} column */
  const value = (cell, column) => convert?.[column]?.(cell) ?? (convert ? null : cell);
  return { names, rows, value };
}

/**
 * Converts CSV to objects keyed by header, or to arrays when `header` is false. Throws CsvError if
 * there is any issue, because guessing could silently put data in the wrong column.
 * @param {string} text
 * @param {RecordOptions} [options]
 * @returns {(Record<string, unknown> | unknown[])[]}
 */
export function toRecords(text, options = {}) {
  const { names, rows, value } = readTable(text, options);
  if (!names) return rows.map((row) => row.map(value));
  // Object.fromEntries defines own properties, so a "__proto__" header is plain data.
  return rows.map((row) =>
    Object.fromEntries(row.map((cell, i) => [names[i] ?? '', value(cell, i)])),
  );
}

/**
 * Converts CSV to JSON text. Unlike JSON.stringify(toRecords(text)), columns always keep their
 * order, even when a header looks like an integer.
 * @param {string} text
 * @param {RecordOptions & { indent?: number }} [options]
 */
export function toJson(text, options = {}) {
  const { indent = 2 } = options;
  if (!Number.isInteger(indent) || indent < 0 || indent > 10) {
    throw new RangeError('Indent must be a whole number from 0 to 10');
  }
  const { names, rows, value } = readTable(text, options);
  if (rows.length === 0) return '[]';
  const outer = indent ? `\n${' '.repeat(indent)}` : '';
  const inner = indent ? `\n${' '.repeat(indent * 2)}` : '';
  const end = indent ? '\n' : '';
  const keys = names?.map((name) => `${JSON.stringify(name)}:${indent ? ' ' : ''}`);
  // Headers are repeated for every row, so a small file can describe a huge document.
  const perRow = (keys ?? []).reduce((sum, key) => sum + key.length, 0);
  if (perRow * rows.length > MAX_OUTPUT_LENGTH) {
    throw new RangeError(`Output would exceed ${MAX_OUTPUT_LENGTH} characters`);
  }
  const [open, close] = names ? ['{', '}'] : ['[', ']'];
  const items = rows.map((row) => {
    const cells = row.map((cell, i) => `${keys?.[i] ?? ''}${JSON.stringify(value(cell, i))}`);
    return `${open}${inner}${cells.join(`,${inner}`)}${outer}${close}`;
  });
  return `[${outer}${items.join(`,${outer}`)}${end}]`;
}

/**
 * Converts an array of objects, or an array of arrays, to CSV. The header of objects is every key
 * in order of first appearance, unless `columns` is given.
 * @param {unknown} records
 * @param {WriteOptions} [options]
 */
export function toCsv(records, options) {
  return writeRows(records, options);
}

// `context` and rawJSON (JSON.parse source text access) exist from Node.js 21.
const Json =
  /** @type {{ rawJSON: (text: string) => unknown, parse: (text: string, reviver: (key: string, value: unknown, context: { source?: string }) => unknown) => unknown }} */ (
    /** @type {unknown} */ (JSON)
  );

/**
 * Converts JSON text to CSV. Numbers keep their exact source spelling, so 12345678901234567890
 * and 1.0 are not altered.
 * @param {string} text
 * @param {WriteOptions} [options]
 */
export function jsonToCsv(text, options) {
  /** @type {unknown} */
  let records;
  try {
    records = Json.parse(text, (_key, value, { source }) =>
      typeof value === 'number' && source !== undefined && String(value) !== source
        ? Json.rawJSON(source)
        : value,
    );
  } catch (error) {
    // JSON.parse walks the result recursively when it is given a reviver.
    if (error instanceof RangeError) throw new RangeError('JSON is nested too deeply');
    throw error;
  }
  return writeRows(records, options);
}
