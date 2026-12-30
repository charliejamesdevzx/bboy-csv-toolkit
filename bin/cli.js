#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  CsvError,
  describeIssue,
  jsonToCsv,
  MAX_INPUT_LENGTH,
  toJson,
  validate,
} from '../src/index.js';

const HELP = `Usage: bboy-csv-toolkit <validate|to-json|to-csv> [file] [options]

Reads UTF-8 from standard input when no file is given. Writes to standard output.

  --delimiter <char|tab>    Field separator (default ,)

validate and to-json:
  --no-header               Treat the first row as data; to-json writes arrays
  --skip-blank-lines        Ignore empty lines instead of reporting them
  --max-issues <n>          Problems to list, 1 to 10000 (default 100)

to-json:
  --infer                   Convert columns of plain numbers or true/false
  --indent <0-10>           Indentation (default 2)

to-csv:
  --lf                      End lines with LF instead of CRLF
  --no-formula-protection   Do not add ' before cells that start like a formula

  -h, --help                Show this help

Exit codes: 0 success, 1 invalid CSV or JSON, 2 usage or file error`;

/** @param {string} message @param {number} code */
function stop(message, code) {
  console.error(message);
  process.exitCode = code;
}

/**
 * Stops at the limit while reading, so endless input cannot exhaust memory.
 * @param {string | undefined} file
 */
async function read(file) {
  const chunks = [];
  let size = 0;
  for await (const chunk of file === undefined ? process.stdin : createReadStream(file)) {
    size += chunk.length;
    if (size > MAX_INPUT_LENGTH) throw new RangeError(`Input exceeds ${MAX_INPUT_LENGTH} bytes`);
    chunks.push(chunk);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new TypeError('Input is not valid UTF-8');
  }
}

/** @param {string} text @param {number} min @param {number} max @param {string} name */
function wholeNumber(text, min, max, name) {
  const value = /^\d{1,5}$/.test(text) ? Number(text) : -1;
  if (value < min || value > max) {
    throw new RangeError(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

/** @param {import('../src/index.js').Issue[]} issues @param {number} total */
function listIssues(issues, total) {
  const more = total > issues.length ? [`… and ${total - issues.length} more`] : [];
  stop([`Invalid CSV: ${total} issue(s)`, ...issues.map(describeIssue), ...more].join('\n'), 1);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      delimiter: { type: 'string', default: ',' },
      'no-header': { type: 'boolean', default: false },
      'skip-blank-lines': { type: 'boolean', default: false },
      'max-issues': { type: 'string', default: '100' },
      infer: { type: 'boolean', default: false },
      indent: { type: 'string', default: '2' },
      lf: { type: 'boolean', default: false },
      'no-formula-protection': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(HELP);
  const [command, file, ...extra] = positionals;
  if (!command || !['validate', 'to-json', 'to-csv'].includes(command) || extra.length > 0) {
    return stop(HELP, 2);
  }
  const delimiter = values.delimiter === 'tab' ? '\t' : values.delimiter;
  const indent = wholeNumber(values.indent, 0, 10, 'Indent');
  const options = {
    delimiter,
    header: !values['no-header'],
    skipBlankLines: values['skip-blank-lines'],
    maxIssues: wholeNumber(values['max-issues'], 1, 10_000, 'Maximum issues'),
  };
  const text = await read(file);

  if (command === 'validate') {
    const { valid, rows, columns, issues, issueCount } = validate(text, options);
    if (!valid) return listIssues(issues, issueCount);
    return console.log(`Valid CSV: ${rows} row(s), ${columns} column(s)`);
  }
  try {
    process.stdout.write(
      command === 'to-json'
        ? `${toJson(text, { ...options, infer: values.infer, indent })}\n`
        : jsonToCsv(text, {
            delimiter,
            newline: values.lf ? '\n' : '\r\n',
            protectFormulas: !values['no-formula-protection'],
          }),
    );
  } catch (error) {
    if (error instanceof CsvError) return listIssues(error.issues, error.issueCount);
    if (error instanceof SyntaxError) return stop('Invalid JSON input', 1);
    if (error instanceof TypeError) return stop(`Cannot convert: ${error.message}`, 1);
    throw error;
  }
}

// A reader such as head may close the pipe early.
process.stdout.on('error', (error) => {
  if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EPIPE') throw error;
});

main().catch((error) => {
  stop(`Error: ${error instanceof Error ? error.message : String(error)}`, 2);
});
