# bboy-csv-toolkit

Validate CSV and convert between CSV and JSON, from the command line or JavaScript. Everything runs locally and there are no runtime dependencies.

It reads RFC 4180 CSV with quoted fields, line breaks inside quotes, CRLF or LF line endings, an optional byte order mark and any single-character delimiter. Values stay text unless you ask for types, and text that a spreadsheet could run as a formula is made safe when writing CSV.

## Install

Requires Node.js 22 or later.

```bash
npm install --global github:charliejamesdevzx/bboy-csv-toolkit#v1.0.1
```

## Command line

```bash
bboy-csv-toolkit validate people.csv
bboy-csv-toolkit to-json people.csv --infer > people.json
bboy-csv-toolkit to-csv rows.json > rows.csv
bboy-csv-toolkit to-json export.tsv --delimiter tab
```

Every problem is listed with its row, column and line. Rows count records, including the header, so they differ from lines when a field contains a line break:

```text
Invalid CSV: 2 issue(s)
Row 3, column 3 (line 3): Expected 2 fields, found 3
Row 4, column 2 (line 4): Quoted field is never closed
```

The checks are rows of different lengths, misplaced or unclosed quotes, empty or repeated headers, stray carriage returns and empty input. A blank line counts as a row with one empty field; `--skip-blank-lines` ignores it. `to-json` refuses a file with any problem, rather than guess which column a value belongs to.

Exit codes are `0` for success, `1` for invalid CSV or JSON, and `2` for a usage or file error. Run `bboy-csv-toolkit --help` for all options.

### Types

With `--infer`, a column becomes numbers only if every filled cell can be converted and written back as exactly the same text. A column containing `007`, `1.50` or `12345678901234567890` stays text. Columns of only `true` and `false` become booleans, and empty cells in a converted column become `null`.

### Formula protection

Spreadsheets run cells that start with `=`, `+`, `-` or `@` as formulas, which is dangerous if the data came from someone else. By default `to-csv` puts an apostrophe before text that starts with one of these characters, their full-width forms, a tab or a line break, including after leading spaces. Headers are protected too. Plain signed numbers such as `-5` or `+15551234567` are left alone. This input:

```json
[
  { "id": 12345678901234567890, "note": "=SUM(A1:A9)", "change": -5 },
  { "id": 2, "tags": ["a", "b"] }
]
```

becomes:

```text
id,note,change,tags
12345678901234567890,'=SUM(A1:A9),-5,
2,,,"[""a"",""b""]"
```

The apostrophe becomes part of the data, so other programs will see it. If the file is not meant for a spreadsheet, use `--no-formula-protection` to write values unchanged.

## Library

```js
import { jsonToCsv, parse, toCsv, toJson, toRecords, validate } from 'bboy-csv-toolkit';

toRecords('id,n\n007,1', { infer: true }); // [{ id: '007', n: 1 }]
toCsv([{ a: '=1+1', b: -2 }]); // "a,b\r\n'=1+1,-2\r\n"
validate('a,b\n1').issues[0]; // { code: 'ragged-row', message: '…', row: 2, column: 2, line: 2 }
parse('a;b', { delimiter: ';' }).rows; // [['a', 'b']]
```

`toJson` and `jsonToCsv` work on text: the first keeps column order exactly, the second number spelling. `toCsv` also takes `columns` to choose and order the columns.

## Limits and security

- Input is limited to 50 million characters (bytes on the command line) and 10 million cells, and is held in memory. The issue list stops at 100 by default, but all issues are counted.
- Input must be UTF-8. Other encodings are rejected instead of being garbled.
- Nested JSON values are written as JSON text in one cell. Very deep nesting is an error.
- If a JSON object repeats a key, only the last value is used. JavaScript also moves keys that look like whole numbers to the front.
- Formula protection covers the known ways a cell can start a formula. It cannot help if the spreadsheet opens the file with a different delimiter than it was written with.
- Validation messages can include a header name from your file, so take care when logging them.

See [SECURITY.md](SECURITY.md) to report a vulnerability and [CONTRIBUTING.md](CONTRIBUTING.md) to contribute.

## License

[MIT](LICENSE)
