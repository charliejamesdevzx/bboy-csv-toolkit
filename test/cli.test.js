import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/cli.js', import.meta.url));

/** @param {string[]} args @param {string | Buffer} [input] */
const run = (args, input = '') =>
  spawnSync(process.execPath, [CLI, ...args], { input, encoding: 'utf8', timeout: 10_000 });

test('validates standard input', () => {
  const good = run(['validate'], '\uFEFFa,b\r\n1,2\r\n');
  assert.equal(good.status, 0);
  assert.equal(good.stdout, 'Valid CSV: 2 row(s), 2 column(s)\n');
  const bad = run(['validate', '--max-issues', '1'], 'a,b\n1\n2\n');
  assert.equal(bad.status, 1);
  assert.equal(
    bad.stderr,
    'Invalid CSV: 2 issue(s)\nRow 2, column 2 (line 2): Expected 2 fields, found 1\n… and 1 more\n',
  );
  assert.equal(run(['validate', '--skip-blank-lines'], 'a,b\n\n1,2').status, 0);
});

test('converts to JSON', () => {
  assert.equal(
    run(['to-json', '--infer', '--indent', '0', '--delimiter', 'tab'], 'id\tn\n007\t1').stdout,
    '[{"id":"007","n":1}]\n',
  );
  assert.equal(run(['to-json', '--no-header', '--indent', '0'], 'a,b').stdout, '[["a","b"]]\n');
  const bad = run(['to-json'], 'a,b\n1');
  assert.equal(bad.status, 1);
  assert.equal(bad.stdout, '');
});

test('converts to CSV with formula protection on by default', () => {
  const input = '[{"a":"=1+1","b":-2}]';
  assert.equal(run(['to-csv'], input).stdout, "a,b\r\n'=1+1,-2\r\n");
  assert.equal(run(['to-csv', '--lf', '--no-formula-protection'], input).stdout, 'a,b\n=1+1,-2\n');
  assert.equal(run(['to-csv'], '[').status, 1);
  assert.equal(run(['to-csv'], '{"a":1}').status, 1);
});

test('fails cleanly on deeply nested JSON', () => {
  const deep = `[{"a":${'['.repeat(200_000)}${']'.repeat(200_000)}}]`;
  const result = run(['to-csv'], deep);
  assert.equal(result.status, 2);
  assert.equal(result.stderr, 'Error: JSON is nested too deeply\n');
});

test('usage and file errors exit with 2', () => {
  assert.equal(run(['--help']).status, 0);
  for (const args of [
    [],
    ['explode'],
    ['validate', '/no/such/file'],
    ['validate', 'a', 'b'],
    ['validate', '--delimiter', '||'],
    ['validate', '--max-issues', '0'],
    ['to-json', '--indent', 'x'],
    ['validate', '--unknown'],
  ]) {
    assert.equal(run(args, 'a').status, 2, args.join(' '));
  }
  const latin1 = run(['validate'], Buffer.from([0x61, 0xe9, 0x0a]));
  assert.equal(latin1.status, 2);
  assert.match(latin1.stderr, /not valid UTF-8/);
});
