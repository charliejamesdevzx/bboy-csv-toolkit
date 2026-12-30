import { checkDelimiter, MAX_CELLS } from './reader.js';

/**
 * @typedef {{ delimiter?: string, newline?: '\r\n' | '\n', protectFormulas?: boolean, columns?: string[] }} WriteOptions
 */

// ASCII and full-width forms of the characters that can start a spreadsheet formula. Leading white
// space is included because some importers trim it; that also covers tab, CR and LF themselves.
const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;
const SIGNED_NUMBER = /^[+-]\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * Prefixes text that a spreadsheet could run as a formula with an apostrophe. Plain signed numbers
 * such as -12.5 cannot do anything but be a number, so they are left alone.
 * @param {string} cell
 */
export function protectFormula(cell) {
  return FORMULA.test(cell) && !SIGNED_NUMBER.test(cell) ? `'${cell}` : cell;
}

const { isRawJSON } =
  /** @type {{ isRawJSON: (value: unknown) => value is { rawJSON: string } }} */ (
    /** @type {unknown} */ (JSON)
  );

/**
 * @param {unknown} value
 * @returns {{ text: string, number: boolean }}
 */
function cellText(value) {
  if (value === null || value === undefined) return { text: '', number: false };
  if (typeof value === 'number') {
    // JSON has no NaN or Infinity; treat them as JSON.stringify does, as missing.
    return { text: Number.isFinite(value) ? String(value) : '', number: true };
  }
  if (typeof value === 'bigint') return { text: String(value), number: true };
  if (typeof value === 'string') return { text: value, number: false };
  if (typeof value === 'boolean') return { text: String(value), number: false };
  if (isRawJSON(value)) return { text: value.rawJSON, number: true };
  if (value instanceof Date) return { text: value.toISOString(), number: false };
  if (typeof value === 'object') return { text: JSON.stringify(value) ?? '', number: false };
  throw new TypeError(`Cannot write a ${typeof value} to CSV`);
}

/**
 * @param {unknown} records
 * @param {WriteOptions} [options]
 */
export function writeRows(records, options = {}) {
  const { delimiter = ',', newline = '\r\n', protectFormulas = true, columns } = options;
  checkDelimiter(delimiter);
  if (newline !== '\r\n' && newline !== '\n') throw new RangeError('Newline must be CRLF or LF');
  if (!Array.isArray(records)) throw new TypeError('Expected an array of objects or of arrays');

  /** @param {unknown} value */
  const cell = (value) => {
    const { text, number } = cellText(value);
    const safe = protectFormulas && !number ? protectFormula(text) : text;
    const quoted =
      safe.includes(delimiter) || /["\r\n]/.test(safe) || /^\s/.test(safe) || /\s$/.test(safe);
    return quoted ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  /** @param {unknown[]} values */
  const write = (values) => {
    // A lone empty cell would be a blank line, which many readers skip.
    if (values.length === 1) return (cell(values[0]) || '""') + newline;
    return values.map(cell).join(delimiter) + newline;
  };

  if (records.length > 0 && records.every((record) => Array.isArray(record))) {
    const width = records[0]?.length ?? 0;
    if (width === 0) throw new TypeError('Rows have no cells');
    const uneven = records.findIndex((record) => record.length !== width);
    if (uneven !== -1) {
      throw new TypeError(`Item ${uneven + 1} has ${records[uneven]?.length} cells, not ${width}`);
    }
    if (width * records.length > MAX_CELLS)
      throw new RangeError(`Output exceeds ${MAX_CELLS} cells`);
    return records.map(write).join('');
  }

  const wrong = records.findIndex(
    (record) =>
      typeof record !== 'object' || record === null || Array.isArray(record) || isRawJSON(record),
  );
  if (wrong !== -1) {
    throw new TypeError(`Item ${wrong + 1} is not like the others: use all objects or all arrays`);
  }
  const names = new Set(columns ?? records.flatMap((record) => Object.keys(record)));
  if (names.size === 0) {
    if (records.length === 0) return '';
    throw new TypeError('Objects have no keys');
  }
  // Every row has a cell for every key, so objects with different keys multiply.
  if (names.size * (records.length + 1) > MAX_CELLS) {
    throw new RangeError(`Output exceeds ${MAX_CELLS} cells`);
  }
  const keys = [...names];
  const body = records.map((record) =>
    write(keys.map((key) => (Object.hasOwn(record, key) ? record[key] : undefined))),
  );
  return write(keys) + body.join('');
}
