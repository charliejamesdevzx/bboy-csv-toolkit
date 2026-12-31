import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CsvError,
  jsonToCsv,
  parse,
  protectFormula,
  toCsv,
  toJson,
  toRecords,
  validate,
} from '../src/index.js';

/** @param {string} text @param {import('../src/index.js').ReadOptions} [options] */
const codes = (text, options) =>
  parse(text, options).issues.map(({ code, row, column, line }) => [code, row, column, line]);

test('follows the RFC 4180 section 2 examples', () => {
  const plain = [
    ['aaa', 'bbb', 'ccc'],
    ['zzz', 'yyy', 'xxx'],
  ];
  assert.deepEqual(parse('aaa,bbb,ccc\r\nzzz,yyy,xxx\r\n').rows, plain);
  assert.deepEqual(parse('aaa,bbb,ccc\r\nzzz,yyy,xxx').rows, plain);
  assert.deepEqual(parse('"aaa","bbb","ccc"\r\nzzz,yyy,xxx').rows, plain);
  assert.deepEqual(parse('"aaa","b\r\nbb","ccc"\r\nzzz,yyy,xxx').rows[0], [
    'aaa',
    'b\r\nbb',
    'ccc',
  ]);
  assert.deepEqual(parse('"aaa","b""bb","ccc"').rows, [['aaa', 'b"bb', 'ccc']]);
});

test('handles line endings, byte order mark, empty fields and delimiters', () => {
  assert.deepEqual(parse('a,b\n1,2\r\n3,4\n').rows, [
    ['a', 'b'],
    ['1', '2'],
    ['3', '4'],
  ]);
  assert.deepEqual(parse('\uFEFF"a",b\n').rows, [['a', 'b']]);
  assert.deepEqual(parse('a,b,c\n,,\n"",x,').rows.slice(1), [
    ['', '', ''],
    ['', 'x', ''],
  ]);
  assert.deepEqual(parse('a;b\n"1;2";3,4', { delimiter: ';' }).rows[1], ['1;2', '3,4']);
  assert.deepEqual(parse('a\tb', { delimiter: '\t' }).rows, [['a', 'b']]);
  assert.deepEqual(parse(' a , b ').rows, [[' a ', ' b ']]);
  for (const delimiter of ['', '"', '\n', '\r', ',,']) {
    assert.throws(() => parse('a', { delimiter }), RangeError);
  }
});

test('reports the row, column and line of each issue', () => {
  assert.deepEqual(codes('a,b\n"x\ny",2\n3\n4,5,6'), [
    ['ragged-row', 3, 2, 4],
    ['ragged-row', 4, 3, 5],
  ]);
  assert.deepEqual(codes('a,b\n1,x"y"z'), [['unexpected-quote', 2, 2, 2]]);
  assert.deepEqual(codes('a,b\n1,"x"y"z'), [['text-after-quote', 2, 2, 2]]);
  assert.deepEqual(codes('a,b\n1,"x\n2,3\n'), [['unterminated-quote', 2, 2, 2]]);
  assert.deepEqual(codes('a,b\r1,2'), [['bare-carriage-return', 1, 2, 1]]);
  assert.deepEqual(codes('a,,a, \n1,2,3,4'), [
    ['empty-header', 1, 2, 1],
    ['duplicate-header', 1, 3, 1],
    ['empty-header', 1, 4, 1],
  ]);
  assert.deepEqual(codes('a,,a', { header: false }), []);
  for (const empty of ['', '\uFEFF']) assert.deepEqual(codes(empty), [['empty-input', 1, 1, 1]]);
});

test('treats a blank line as a record unless told to skip it', () => {
  assert.deepEqual(parse('a\n\n1').rows, [['a'], [''], ['1']]);
  assert.deepEqual(codes('a,b\n\n1,2\n'), [['ragged-row', 2, 2, 2]]);
  assert.deepEqual(parse('a,b\n\n1,2\n\n', { skipBlankLines: true }), {
    rows: [
      ['a', 'b'],
      ['1', '2'],
    ],
    issues: [],
    issueCount: 0,
  });
  assert.deepEqual(parse('a\n""\n', { skipBlankLines: true }).rows, [['a'], ['']]);
});

test('caps the issue list but still counts every issue', () => {
  const result = validate(`a,b\n${'1\n'.repeat(5000)}`, { maxIssues: 7 });
  assert.equal(result.valid, false);
  assert.equal(result.issues.length, 7);
  assert.equal(result.issueCount, 5000);
  assert.equal(validate('a,b\n1', { maxIssues: 0 }).valid, false);
});

test('escapes control characters in header names shown in messages', () => {
  const [issue] = parse('\u001b[31m\u202e\u009b,\u001b[31m\u202e\u009b').issues;
  assert.equal(issue?.code, 'duplicate-header');
  assert.doesNotMatch(issue?.message ?? '', /\p{C}/u);
});

test('keeps every value as text by default', () => {
  const text = 'id,ok,n\n007,true,1\n';
  assert.deepEqual(toRecords(text), [{ id: '007', ok: 'true', n: '1' }]);
  assert.deepEqual(toRecords(text, { header: false })[1], ['007', 'true', '1']);
});

test('inference converts whole columns and never loses information', () => {
  const infer = (/** @type {string[]} */ ...cells) =>
    toRecords(`x,pad\n${cells.map((cell) => `${cell},-`).join('\n')}`, { infer: true }).map(
      (record) => /** @type {Record<string, unknown>} */ (record).x,
    );
  assert.deepEqual(infer('1', '-2.5', '0', ''), [1, -2.5, 0, null]);
  assert.deepEqual(infer('true', 'false', ''), [true, false, null]);
  assert.deepEqual(infer('', ''), ['', '']);
  assert.deepEqual(infer('02134', '10001'), ['02134', '10001']);
  assert.deepEqual(infer('9007199254740991'), [9007199254740991]);
  const kept = [
    '007',
    '-0',
    '1.50',
    '+1',
    '1e5',
    '0x10',
    ' 1',
    '.5',
    'NaN',
    'Infinity',
    'null',
    'TRUE',
    '9007199254740992',
    '12345678901234567890',
    '0.1234567890123456789',
    '0.0000001',
    '1'.repeat(400),
  ];
  for (const cell of kept) assert.deepEqual(infer(cell), [cell]);
});

test('refuses to convert malformed CSV', () => {
  assert.throws(
    () => toRecords('a,b\n1\n'),
    (error) => error instanceof CsvError && error.issueCount === 1 && /Row 2/.test(error.message),
  );
  assert.throws(() => toJson('a,a\n1,2'), CsvError);
});

test('toJson matches JSON.stringify and keeps column order', () => {
  const text = 'name,note\nAna,"say ""hi"""\nBo,"é\n😀"\n';
  for (const indent of [0, 2, 4]) {
    assert.equal(toJson(text, { indent }), JSON.stringify(toRecords(text), null, indent));
    assert.equal(
      toJson(text, { indent, header: false }),
      JSON.stringify(toRecords(text, { header: false }), null, indent),
    );
  }
  assert.equal(toJson('b,2024,1\nx,y,z', { indent: 0 }), '[{"b":"x","2024":"y","1":"z"}]');
  assert.equal(toJson('a,b\n'), '[]');
  assert.throws(() => toJson('a\n1', { indent: 11 }), RangeError);
});

test('__proto__ is ordinary data in both directions', () => {
  const [record] = toRecords('__proto__,a\npolluted,1');
  assert.ok(record && Object.hasOwn(record, '__proto__'));
  assert.equal(Object.getPrototypeOf(record), Object.prototype);
  assert.equal(jsonToCsv('[{"__proto__":{"x":1}}]'), '__proto__\r\n"{""x"":1}"\r\n');
  assert.equal(jsonToCsv('[{"constructor":1},{"a":2}]'), 'constructor,a\r\n1,\r\n,2\r\n');
  assert.equal(/** @type {any} */ ({}).x, undefined);
});

test('writes CSV with minimal quoting', () => {
  assert.equal(
    toCsv([
      { a: 'x,y', b: 'q"q' },
      { b: 'l\nm', c: null },
      { a: ' pad', c: true },
    ]),
    'a,b,c\r\n"x,y","q""q",\r\n,"l\nm",\r\n" pad",,true\r\n',
  );
  assert.equal(toCsv([['a;b', 1, 2n]], { delimiter: ';', newline: '\n' }), '"a;b";1;2\n');
  assert.equal(toCsv([{ a: '' }]), 'a\r\n""\r\n');
  assert.equal(toCsv([{ a: 1, b: 2 }], { columns: ['b', 'toString'] }), 'b,toString\r\n2,\r\n');
  assert.equal(toCsv([]), '');
  assert.equal(toCsv([[new Date(0), Number.NaN]]), '1970-01-01T00:00:00.000Z,\r\n');
});

test('rejects data that is not a table', () => {
  for (const bad of [
    '{}',
    '1',
    '[1]',
    '[null]',
    '[1.0]',
    '[{"a":1},[1]]',
    '[[1],[1,2]]',
    '[{}]',
    '[[]]',
  ]) {
    assert.throws(() => jsonToCsv(bad), TypeError, bad);
  }
  assert.throws(() => jsonToCsv('[1,'), SyntaxError);
  assert.throws(() => toCsv([{ a: () => 1 }]), TypeError);
});

test('JSON numbers keep their exact spelling, also inside nested values', () => {
  assert.equal(
    jsonToCsv('[{"a":12345678901234567890,"b":1.0,"c":-1E5,"d":{"n":[1.0,-0]}}]'),
    'a,b,c,d\r\n12345678901234567890,1.0,-1E5,"{""n"":[1.0,-0]}"\r\n',
  );
});

test('protects cells that a spreadsheet could run as a formula', () => {
  const risky = [
    '=1+1',
    '+1+1',
    '-1+1',
    '-',
    '--1',
    '@SUM(A1)',
    '\t=1',
    '\rx',
    '\nx',
    '  =1',
    '\uFF1D1',
    '-1e',
    '-12,5',
    '=HYPERLINK("http://example.test","x")',
  ];
  for (const cell of risky) {
    assert.equal(protectFormula(cell), `'${cell}`);
    assert.equal(parse(toCsv([[cell, 'z']]), { header: false }).rows[0]?.[0], `'${cell}`);
    assert.equal(parse(toCsv([{ [cell]: 1 }])).rows[0]?.[0], `'${cell}`);
    const raw = toCsv([[cell, 'z']], { protectFormulas: false });
    assert.equal(parse(raw, { header: false }).rows[0]?.[0], cell);
  }
  for (const cell of [
    '-1',
    '-12.50',
    '+15551234567',
    '-1.5e-7',
    'a=b',
    'x@example.test',
    '',
    '1-2',
  ]) {
    assert.equal(protectFormula(cell), cell);
  }
  assert.equal(toCsv([[-5, -5n]]), '-5,-5\r\n');
});

test('random tables survive a round trip', () => {
  const alphabet = [
    'a',
    '"',
    ',',
    ';',
    '\n',
    '\r',
    '\r\n',
    ' ',
    "'",
    '=',
    '-',
    '\uFEFF',
    'é',
    '😀',
  ];
  let state = 12345;
  const next = (/** @type {number} */ limit) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * limit);
  };
  for (let round = 0; round < 1500; round++) {
    const width = 1 + next(4);
    const table = Array.from({ length: 1 + next(4) }, () =>
      Array.from({ length: width }, () =>
        Array.from({ length: next(5) }, () => alphabet[next(alphabet.length)]).join(''),
      ),
    );
    for (const delimiter of [',', ';']) {
      const text = toCsv(table, { delimiter, protectFormulas: false });
      const expected = { rows: table, issues: [], issueCount: 0 };
      assert.deepEqual(parse(text, { delimiter, header: false }), expected);
      const naive = table
        .map((row) => row.map((cell) => `"${cell.split('"').join('""')}"`).join(delimiter))
        .join('\n');
      assert.deepEqual(parse(naive, { delimiter, header: false }), expected);
    }
  }
});

test('stays linear and bounded on hostile input', () => {
  const size = 5_000_000;
  const started = performance.now();
  for (const text of [
    '"'.repeat(size),
    `"${'""'.repeat(size / 2)}"`,
    'a"'.repeat(size / 2),
    '"a",'.repeat(size / 4),
    '\r'.repeat(size),
    `"${'\n'.repeat(size)}`,
    '"a"b\n'.repeat(size / 5),
  ]) {
    assert.ok(parse(text).issues.length <= 100);
  }
  toCsv([[' '.repeat(size)], ['-1'.repeat(size / 2)]]);
  assert.ok(performance.now() - started < 20_000);
  assert.throws(() => parse(','.repeat(10_000_001)), /10000000 cells/);
  assert.throws(() => parse('abcd', { maxLength: 3 }), RangeError);
  assert.throws(() => toJson(`${'h'.repeat(1_000_000)}\n${'1\n'.repeat(1000)}`), /Output/);
  const sparse = Array.from({ length: 5000 }, (_, i) => ({ [`k${i}`]: 1 }));
  assert.throws(() => toCsv(sparse), /Output/);
});

test('protectFormula guards leading tab, CR and LF after spaces', () => {
  for (const control of ['\t', '\r', '\n']) {
    for (const pad of ['', ' ', '   ']) {
      const cell = `${pad + control}text`;
      assert.equal(protectFormula(cell), `'${cell}`, JSON.stringify(cell));
    }
  }
  const untouched = [
    '',
    '   ',
    '  text',
    'a\tb',
    'a\r\nb',
    '  a\nb',
    'text\t',
    "'\ttext",
    '\\ttext',
  ];
  for (const cell of untouched) {
    assert.equal(protectFormula(cell), cell, JSON.stringify(cell));
  }
});
