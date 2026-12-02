import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BoundedLog, runReceipt } from '../src/runner.js';

test('runReceipt rejects a directory output before executing commands', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-output-directory-'));
  const outputDir = join(dir, 'receipt-dir');
  const marker = join(dir, 'executed.txt');
  mkdirSync(outputDir);
  await assert.rejects(runReceipt([
    { command: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`] }
  ], {
    cwd: dir,
    out: outputDir,
    redact: false,
    failOn: 'never',
    hashPaths: [],
    maxLogBytes: 16_000
  }), /must be a file, not a directory/);
  assert.equal(existsSync(marker), false);
});

test('runReceipt terminates a command after its configured timeout and settles with bounded output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-timeout-'));
  const started = Date.now();
  const receipt = await runReceipt([{ command: process.execPath, args: ['-e', 'process.stdout.write("started"); setInterval(() => {}, 1000)'] }], {
    cwd: dir, out: join(dir, 'receipt.json'), redact: false, failOn: 'never', hashPaths: [], maxLogBytes: 256, commandTimeoutMs: 100
  });
  assert.ok(Date.now() - started < 5000);
  assert.equal(receipt.commands[0].signal, 'SIGTERM');
  assert.match(receipt.commands[0].stderr, /timed out after 100ms/);
  assert.ok(Buffer.byteLength(receipt.commands[0].stdout) <= 256);
});

test('runReceipt escalates to SIGKILL when a timed-out command ignores SIGTERM', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-timeout-ignore-term-'));
  const started = Date.now();
  const receipt = await runReceipt([{ command: process.execPath, args: ['-e', 'process.on("SIGTERM", () => { process.stdout.write("ignored") }); setInterval(() => {}, 1000)'] }], {
    cwd: dir, out: join(dir, 'receipt.json'), redact: false, failOn: 'never', hashPaths: [], maxLogBytes: 1024, commandTimeoutMs: 100
  });
  assert.ok(Date.now() - started < 5000);
  assert.equal(receipt.commands[0].signal, 'SIGKILL');
  assert.match(receipt.commands[0].stderr, /timed out after 100ms/);
  assert.match(receipt.commands[0].stderr, /sending SIGKILL/);
});

test('runReceipt executes a local command and writes JSON', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-'));
  const out = join(dir, 'receipt.json');
  const receipt = await runReceipt([{ command: process.execPath, args: ['-e', 'console.log("token=supersecretvalue")'] }], {
    cwd: dir,
    out,
    redact: true,
    failOn: 'command-failure',
    hashPaths: [],
    maxLogBytes: 16_000
  });
  assert.equal(receipt.summary.passed, true);
  assert.equal(receipt.commands[0].exitCode, 0);
  assert.equal(receipt.commands[0].stdout.includes('supersecretvalue'), false);
  assert.equal(existsSync(out), true);
});

test('runReceipt resolves relative JSON and Markdown outputs from its working directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-relative-'));

  await runReceipt([], {
    cwd: dir,
    out: 'receipts/result.json',
    markdownOut: 'receipts/result.md',
    redact: false,
    failOn: 'never',
    hashPaths: [],
    maxLogBytes: 16_000
  });

  assert.equal(existsSync(join(dir, 'receipts', 'result.json')), true);
  assert.equal(existsSync(join(dir, 'receipts', 'result.md')), true);
  assert.equal(existsSync(join(process.cwd(), 'receipts', 'result.json')), false);
  assert.equal(existsSync(join(process.cwd(), 'receipts', 'result.md')), false);
});

test('runReceipt rejects colliding JSON and Markdown destinations before executing commands', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-colliding-'));
  const output = join(dir, 'receipt.json');
  const marker = join(dir, 'executed.txt');
  const options = {
    cwd: dir,
    out: './receipt.json',
    markdownOut: output,
    redact: false,
    failOn: 'never' as const,
    hashPaths: [],
    maxLogBytes: 16_000
  };

  await assert.rejects(runReceipt([
    { command: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`] }
  ], options), /JSON and Markdown output paths must be different/);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(output), false);
});

for (const aliasType of ['symlink', 'hard link'] as const) {
  test(`runReceipt rejects JSON and Markdown outputs that alias the same file via ${aliasType} before executing commands`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-output-alias-'));
    const target = join(dir, 'receipt.json');
    const alias = join(dir, 'receipt.md');
    const marker = join(dir, 'executed.txt');
    writeFileSync(target, 'preserve me\n');
    if (aliasType === 'symlink') symlinkSync(target, alias);
    else linkSync(target, alias);

    await assert.rejects(runReceipt([
      { command: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`] }
    ], {
      cwd: dir,
      out: target,
      markdownOut: alias,
      redact: false,
      failOn: 'never',
      hashPaths: [],
      maxLogBytes: 16_000
    }), /JSON and Markdown output paths must be different/);
    assert.equal(readFileSync(target, 'utf8'), 'preserve me\n');
    assert.equal(existsSync(marker), false);
  });
}

test('runReceipt records a failing command and still writes requested receipts without retaining command artifacts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-failure-'));
  const out = join(dir, 'receipt.json');
  const markdownOut = join(dir, 'receipt.md');
  const artifact = join(dir, 'command-artifact.txt');
  const script = `require('node:fs').writeFileSync(${JSON.stringify(artifact)}, 'temporary'); process.exit(7)`;

  const receipt = await runReceipt([{ command: process.execPath, args: ['-e', script] }], {
    cwd: dir,
    out,
    markdownOut,
    redact: false,
    failOn: 'command-failure',
    hashPaths: [],
    maxLogBytes: 16_000
  });

  assert.equal(receipt.summary.passed, false);
  assert.equal(receipt.summary.failedCount, 1);
  assert.equal(receipt.commands[0].exitCode, 7);
  assert.equal(existsSync(artifact), true);
  assert.equal(existsSync(out), true);
  assert.equal(existsSync(markdownOut), true);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), receipt);
});

test('runReceipt emits one hash per normalized path across defaults and repeated --hash inputs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-'));
  writeFileSync(join(dir, 'package.json'), '{}\n');
  writeFileSync(join(dir, 'custom.txt'), 'custom\n');

  const receipt = await runReceipt([], {
    cwd: dir,
    out: join(dir, 'receipt.json'),
    redact: false,
    failOn: 'command-failure',
    hashPaths: ['package.json', './package.json', 'custom.txt', 'custom.txt'],
    maxLogBytes: 16_000
  });

  assert.deepEqual(receipt.hashes.map((hash) => hash.path), ['custom.txt', 'package.json']);
});

test('runReceipt rejects an explicit missing hash path without writing a receipt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-'));
  const out = join(dir, 'receipt.json');

  await assert.rejects(runReceipt([], {
    cwd: dir,
    out,
    redact: false,
    failOn: 'never',
    hashPaths: ['missing.txt'],
    maxLogBytes: 16_000
  }), /Cannot hash requested path "missing.txt"/);
  assert.equal(existsSync(out), false);
});

for (const outputType of ['json', 'markdown'] as const) {
  test(`runReceipt rejects ${outputType} output aliases before executing commands`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-'));
    const source = join(dir, 'source.txt');
    writeFileSync(source, 'preserve me\n');
    const marker = join(dir, 'executed.txt');
    const options = {
      cwd: dir,
      out: outputType === 'json' ? './source.txt' : join(dir, 'receipt.json'),
      markdownOut: outputType === 'markdown' ? './source.txt' : undefined,
      redact: false,
      failOn: 'never' as const,
      hashPaths: [outputType === 'json' ? source : './source.txt'],
      maxLogBytes: 16_000
    };

    await assert.rejects(runReceipt([
      { command: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`] }
    ], options), /must not overwrite a requested hash input/);
    assert.equal(readFileSync(source, 'utf8'), 'preserve me\n');
    assert.equal(existsSync(marker), false);
  });
}

test('runReceipt allows distinct hash and output paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-'));
  const source = join(dir, 'source.txt');
  writeFileSync(source, 'preserve me\n');
  await runReceipt([], {
    cwd: dir,
    out: join(dir, 'receipt.json'),
    markdownOut: join(dir, 'receipt.md'),
    redact: false,
    failOn: 'never',
    hashPaths: [source],
    maxLogBytes: 16_000
  });
  assert.equal(readFileSync(source, 'utf8'), 'preserve me\n');
  assert.equal(existsSync(join(dir, 'receipt.json')), true);
  assert.equal(existsSync(join(dir, 'receipt.md')), true);
});

test('bounded logs keep a valid UTF-8 tail independent of chunk boundaries', () => {
  const input = `prefix-${'😀'.repeat(20)}-suffix`;
  const expectedBytes = 48;
  const chunkShapes = [
    [input],
    Array.from(input),
    ['prefix-', '😀'.repeat(7), '😀'.repeat(13), '-suffix']
  ];

  const values = chunkShapes.map((chunks) => {
    const log = new BoundedLog(expectedBytes);
    for (const chunk of chunks) log.append(chunk);
    assert.ok(Buffer.byteLength(log.value, 'utf8') <= expectedBytes);
    assert.equal(log.value.includes('\uFFFD'), false);
    assert.match(log.value, /^\[cistamp: log truncated\]\n/);
    return log.value;
  });

  assert.deepEqual(values, [values[0], values[0], values[0]]);
});

test('runReceipt bounds multibyte stdout and stderr in bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cistamp-runner-'));
  const maxLogBytes = 64;
  const script = [
    `process.stdout.write('${'😀'.repeat(40)}')`,
    `process.stderr.write('${'界'.repeat(40)}')`
  ].join(';');
  const receipt = await runReceipt([{ command: process.execPath, args: ['-e', script] }], {
    cwd: dir,
    out: join(dir, 'receipt.json'),
    redact: false,
    failOn: 'command-failure',
    hashPaths: [],
    maxLogBytes
  });

  for (const output of [receipt.commands[0].stdout, receipt.commands[0].stderr]) {
    assert.ok(Buffer.byteLength(output, 'utf8') <= maxLogBytes);
    assert.equal(output.includes('\uFFFD'), false);
    assert.match(output, /^\[cistamp: log truncated\]\n/);
  }
});

test('bounded logs retain existing ASCII behavior within the limit', () => {
  const log = new BoundedLog(16);
  log.append('plain ASCII\n');
  assert.equal(log.value, 'plain ASCII\n');
});

test('bounded logs omit an oversized marker without splitting a code point', () => {
  const log = new BoundedLog(3);
  log.append('a😀');
  assert.equal(log.value, '');
  assert.equal(Buffer.byteLength(log.value, 'utf8'), 0);
});
