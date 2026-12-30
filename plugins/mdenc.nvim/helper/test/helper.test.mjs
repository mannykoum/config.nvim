// Tests for the mdenc helper. They run the built helper as a child process,
// the same way nvim and a shell do.
//   node --test plugins/mdenc.nvim/helper/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.join(here, '..', 'mdenc.mjs');
const PASS = 'test-only-123';
const GREEK = 'Μπαρκλευζ\nσορτ κοντ 12-34-56\nτέλος χωρίς αλλαγή γραμμής';

const UPSTREAM_DIR = process.env.MDENC_UPSTREAM_DIR
  || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'mdenc-build', 'obsidian-encrypt-3.1.1');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mdenc-test-'));
}

function rpc(request) {
  const r = spawnSync(process.execPath, [HELPER, 'rpc'], { input: JSON.stringify(request), encoding: 'utf8' });
  assert.equal(r.status, 0, `rpc exited ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

// Runs a CLI command with the passphrase given on stdin.
function cli(args, cwd, passphrase = PASS) {
  return spawnSync(process.execPath, [HELPER, ...args, '--passphrase-stdin'], { cwd, input: passphrase + '\n' });
}

function roundtrip(text) {
  const enc = rpc({ op: 'encrypt', password: PASS, hint: '', text });
  assert.equal(enc.ok, true);
  const dec = rpc({ op: 'decrypt', password: PASS, file: enc.file });
  assert.equal(dec.ok, true);
  assert.equal(dec.text, text);
}

test('roundtrip_ascii', () => roundtrip('hello\nworld\n'));
test('roundtrip_greek_no_trailing_newline', () => roundtrip(GREEK));
test('roundtrip_crlf', () => roundtrip('one\r\ntwo\r\n'));
test('roundtrip_empty', () => roundtrip(''));

test('file_is_v3_envelope', () => {
  const enc = rpc({ op: 'encrypt', password: PASS, hint: 'h1', text: 'x' });
  const file = JSON.parse(enc.file);
  assert.equal(file.version, '3.0');
  assert.equal(file.hint, 'h1');
  assert.equal(file.kdf.iterations, 220000);
  assert.equal(file.cipher.name, 'AES-GCM');
  assert.ok(!enc.file.includes('"x"'));
});

test('decrypt_returns_the_hint', () => {
  const enc = rpc({ op: 'encrypt', password: PASS, hint: 'my hint', text: 'x' });
  assert.equal(rpc({ op: 'decrypt', password: PASS, file: enc.file }).hint, 'my hint');
});

test('wrong_password_reports_wrong_password', () => {
  const enc = rpc({ op: 'encrypt', password: PASS, hint: '', text: 'secret' });
  const dec = rpc({ op: 'decrypt', password: 'not-the-passphrase', file: enc.file });
  assert.equal(dec.ok, false);
  assert.equal(dec.error, 'wrong-password');
  assert.equal(dec.text, undefined);
});

test('tampered_file_is_rejected', () => {
  const enc = rpc({ op: 'encrypt', password: PASS, hint: '', text: 'secret text that is long enough' });
  const file = JSON.parse(enc.file);
  const swapped = file.encodedData[0] === 'A' ? 'B' : 'A';
  file.encodedData = swapped + file.encodedData.slice(1);
  const dec = rpc({ op: 'decrypt', password: PASS, file: JSON.stringify(file) });
  assert.equal(dec.ok, false);
  assert.ok(['wrong-password', 'invalid-file'].includes(dec.error));
});

test('garbage_file_reports_invalid_file', () => {
  const dec = rpc({ op: 'decrypt', password: PASS, file: 'this is not an mdenc file' });
  assert.equal(dec.ok, false);
  assert.equal(dec.error, 'invalid-file');
});

test('empty_file_is_an_empty_note', () => {
  const dec = rpc({ op: 'decrypt', password: PASS, file: '' });
  assert.equal(dec.ok, true);
  assert.equal(dec.text, '');
});

test('unknown_op_reports_bad_request', () => {
  const res = rpc({ op: 'frobnicate' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'bad-request');
});

test('rpc_rejects_non_json_request', () => {
  const r = spawnSync(process.execPath, [HELPER, 'rpc'], { input: 'not json', encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /not JSON/);
});

test('version_names_the_upstream_release', () => {
  const res = rpc({ op: 'version' });
  assert.equal(res.ok, true);
  assert.equal(res.upstream, '3.1.1');
  assert.match(res.helper, /^\d+\.\d+\.\d+$/);
  const r = spawnSync(process.execPath, [HELPER, '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /3\.1\.1/);
});

test('reads_legacy_fixture', () => {
  const file = fs.readFileSync(path.join(here, 'fixtures', 'legacy-whole.mdenc'), 'utf8');
  const dec = rpc({ op: 'decrypt', password: 'legacy-release-password', file });
  assert.equal(dec.ok, true);
  assert.equal(dec.text, 'Legacy release secret café 🥑');
  assert.equal(dec.hint, 'legacy test');
});

test('official_tool_decrypts_our_output', (t) => {
  const official = path.join(UPSTREAM_DIR, 'tools', 'mdenc.mjs');
  if (!fs.existsSync(official)) {
    t.skip(`no upstream checkout at ${UPSTREAM_DIR}; run helper/build.sh once`);
    return;
  }
  const vault = tmpdir();
  const out = tmpdir();
  const enc = rpc({ op: 'encrypt', password: PASS, hint: '', text: GREEK });
  fs.writeFileSync(path.join(vault, 'note.mdenc'), enc.file);
  const r = spawnSync(process.execPath, [official, 'decrypt', '--passwords', PASS, '--outdir', out], { cwd: vault, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const produced = fs.readdirSync(out, { recursive: true }).filter((f) => fs.statSync(path.join(out, f)).isFile());
  assert.equal(produced.length, 1, `expected one recovered file, got ${produced}`);
  assert.equal(fs.readFileSync(path.join(out, produced[0]), 'utf8'), GREEK);
});

test('lock_then_show', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'hello\n');
  const locked = cli(['lock', 'a.md'], dir);
  assert.equal(locked.status, 0, String(locked.stderr));
  assert.match(String(locked.stdout), /locked: 1, failed: 0/);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), false);
  const stored = fs.readFileSync(path.join(dir, 'a.mdenc'), 'utf8');
  assert.ok(!stored.includes('hello'));
  const shown = cli(['show', 'a.mdenc'], dir);
  assert.equal(shown.status, 0);
  assert.equal(String(shown.stdout), 'hello\n');
});

test('show_with_wrong_passphrase_fails_and_prints_nothing', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'hello\n');
  cli(['lock', 'a.md'], dir);
  const shown = cli(['show', 'a.mdenc'], dir, 'wrong');
  assert.equal(shown.status, 1);
  assert.equal(String(shown.stdout), '');
  assert.match(String(shown.stderr), /Wrong passphrase/);
});

test('lock_keeps_the_file_mode', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x', { mode: 0o600 });
  cli(['lock', 'a.md'], dir);
  assert.equal(fs.statSync(path.join(dir, 'a.mdenc')).mode & 0o777, 0o600);
});

test('lock_refuses_existing_dest', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'new text');
  fs.writeFileSync(path.join(dir, 'a.mdenc'), '');
  const r = cli(['lock', 'a.md'], dir);
  assert.equal(r.status, 1);
  assert.match(String(r.stdout), /locked: 0, failed: 1/);
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'new text');
  assert.equal(fs.readFileSync(path.join(dir, 'a.mdenc'), 'utf8'), '');
});

test('lock_refuses_missing_source', () => {
  const dir = tmpdir();
  const r = cli(['lock', 'nope.md'], dir);
  assert.equal(r.status, 1);
  assert.equal(fs.existsSync(path.join(dir, 'nope.mdenc')), false);
});

test('lock_refuses_other_passphrase', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'first');
  fs.writeFileSync(path.join(dir, 'b.md'), 'second');
  assert.equal(cli(['lock', 'a.md'], dir).status, 0);
  const r = cli(['lock', 'b.md'], dir, 'a-typo-passphrase');
  assert.equal(r.status, 1);
  assert.match(String(r.stderr), /does not open/);
  assert.equal(fs.readFileSync(path.join(dir, 'b.md'), 'utf8'), 'second');
  assert.equal(fs.existsSync(path.join(dir, 'b.mdenc')), false);
});

test('lock_allow_different_overrides_the_passphrase_check', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'first');
  fs.writeFileSync(path.join(dir, 'b.md'), 'second');
  cli(['lock', 'a.md'], dir);
  const r = cli(['lock', '--allow-different', 'b.md'], dir, 'another-passphrase');
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(String(cli(['show', 'b.mdenc'], dir, 'another-passphrase').stdout), 'second');
});

test('lock_refuses_invalid_utf8', () => {
  const dir = tmpdir();
  const bytes = Buffer.from([0x41, 0xff, 0xfe, 0x42]);
  fs.writeFileSync(path.join(dir, 'bin.md'), bytes);
  const r = cli(['lock', 'bin.md'], dir);
  assert.equal(r.status, 1);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'bin.md')), bytes);
  assert.equal(fs.existsSync(path.join(dir, 'bin.mdenc')), false);
});

test('lock_continues_past_a_failed_file', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'bad.md'), Buffer.from([0xff]));
  fs.writeFileSync(path.join(dir, 'good.md'), 'fine');
  const r = cli(['lock', 'bad.md', 'good.md'], dir);
  assert.equal(r.status, 1);
  assert.match(String(r.stdout), /locked: 1, failed: 1/);
  assert.equal(fs.existsSync(path.join(dir, 'good.mdenc')), true);
});

test('lock_map_moves_and_renames', () => {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, 'archive'));
  fs.writeFileSync(path.join(dir, 'archive', 'Before you leave .md'), GREEK);
  fs.writeFileSync(path.join(dir, '2025-10-13-17-33-00.md'), 'key\n');
  fs.writeFileSync(path.join(dir, 'map.tsv'), [
    '# src<TAB>dest',
    '',
    'archive/Before you leave .md\tlocked/Πριν φύγεις.mdenc',
    '2025-10-13-17-33-00.md\tlocked/odoo api key.mdenc',
    '',
  ].join('\n'));
  const r = cli(['lock', '--map', 'map.tsv'], dir);
  assert.equal(r.status, 0, String(r.stderr));
  assert.match(String(r.stdout), /locked: 2, failed: 0/);
  assert.equal(fs.existsSync(path.join(dir, 'archive', 'Before you leave .md')), false);
  assert.equal(fs.existsSync(path.join(dir, '2025-10-13-17-33-00.md')), false);
  assert.equal(String(cli(['show', 'locked/Πριν φύγεις.mdenc'], dir).stdout), GREEK);
  assert.equal(String(cli(['show', 'locked/odoo api key.mdenc'], dir).stdout), 'key\n');
});

test('lock_map_rejects_a_line_without_a_tab', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x');
  fs.writeFileSync(path.join(dir, 'map.tsv'), 'a.md locked/a.mdenc\n');
  const r = cli(['lock', '--map', 'map.tsv'], dir);
  assert.equal(r.status, 1);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), true);
});

test('unlock_restores_bytes', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), GREEK);
  cli(['lock', 'a.md'], dir);
  const r = cli(['unlock', 'a.mdenc'], dir);
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), GREEK);
  assert.equal(fs.existsSync(path.join(dir, 'a.mdenc')), false);
});

test('unlock_with_wrong_passphrase_keeps_the_locked_file', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x');
  cli(['lock', 'a.md'], dir);
  const r = cli(['unlock', 'a.mdenc'], dir, 'wrong');
  assert.equal(r.status, 1);
  assert.equal(fs.existsSync(path.join(dir, 'a.mdenc')), true);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), false);
});

test('empty_passphrase_is_refused', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x');
  const r = cli(['lock', 'a.md'], dir, '');
  assert.equal(r.status, 1);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), true);
});

test('unknown_command_exits_2_with_usage', () => {
  const r = spawnSync(process.execPath, [HELPER, 'explode'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Usage/);
});

// The prompt on a real terminal: `lock` asks twice and must not echo what is
// typed. `script` (util-linux) gives the helper a terminal; each answer is sent
// only once its prompt has appeared, as a person would type it.
function withTerminal(args, cwd, answers) {
  const quoted = [process.execPath, HELPER, ...args].map((a) => `'${a}'`).join(' ');
  return new Promise((resolve) => {
    const child = spawn('script', ['-qec', quoted, '/dev/null'], { cwd });
    let output = '';
    let answered = 0;
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const prompts = (output.match(/assphrase: /g) || []).length;
      while (answered < prompts && answered < answers.length) child.stdin.write(answers[answered++] + '\r');
    });
    child.on('close', (status) => resolve({ status, output }));
  });
}
const hasScript = spawnSync('script', ['--version'], { encoding: 'utf8' }).stdout?.includes('util-linux');
const needsScript = { skip: !hasScript && 'needs util-linux script' };

test('terminal_prompt_asks_twice_and_does_not_echo', needsScript, async () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'typed at a terminal');
  const r = await withTerminal(['lock', 'a.md'], dir, [PASS, PASS]);
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /Passphrase: /);
  assert.match(r.output, /Repeat passphrase: /);
  assert.ok(!r.output.includes(PASS), 'the passphrase was echoed');
  assert.equal(String(cli(['show', 'a.mdenc'], dir).stdout), 'typed at a terminal');
});

test('terminal_prompt_mismatch_locks_nothing', needsScript, async () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x');
  const r = await withTerminal(['lock', 'a.md'], dir, [PASS, 'something-else']);
  assert.notEqual(r.status, 0);
  assert.match(r.output, /do not match/);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), true);
  assert.equal(fs.existsSync(path.join(dir, 'a.mdenc')), false);
});

test('terminal_prompt_show_asks_once', needsScript, async () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'shown at a terminal');
  cli(['lock', 'a.md'], dir);
  const r = await withTerminal(['show', 'a.mdenc'], dir, [PASS]);
  assert.equal(r.status, 0, r.output);
  assert.ok(!r.output.includes('Repeat'));
  assert.match(r.output, /shown at a terminal/);
});
