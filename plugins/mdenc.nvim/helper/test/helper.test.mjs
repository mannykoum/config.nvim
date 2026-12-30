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

// ---- added after review ------------------------------------------------------

test('check_folder_says_whether_the_passphrase_opens_a_neighbour', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'one');
  fs.writeFileSync(path.join(dir, 'b.md'), 'two');
  cli(['lock', 'a.md'], dir, 'first-passphrase');
  cli(['lock', '--allow-different', 'b.md'], dir, 'second-passphrase');
  fs.writeFileSync(path.join(dir, 'blank.mdenc'), '');
  const ask = (password, exclude) => rpc({ op: 'check-folder', password, folder: dir, exclude });
  assert.deepEqual(ask('second-passphrase'), { ok: true, total: 2, opened: true });
  assert.deepEqual(ask('neither'), { ok: true, total: 2, opened: false });
  assert.deepEqual(ask('second-passphrase', 'b.mdenc'), { ok: true, total: 1, opened: false });
  assert.deepEqual(rpc({ op: 'check-folder', password: 'x', folder: path.join(dir, 'missing') }), { ok: true, total: 0, opened: false });
});

test('lock_refuses_a_file_that_is_already_locked', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x');
  cli(['lock', 'a.md'], dir);
  const before = fs.readFileSync(path.join(dir, 'a.mdenc'));
  const r = cli(['lock', 'a.mdenc'], dir);
  assert.equal(r.status, 1);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'a.mdenc')), before);
  assert.equal(fs.existsSync(path.join(dir, 'a.mdenc.mdenc')), false);
});

test('lock_refuses_a_symlink_and_leaves_link_and_target', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'real.md'), 'plain');
  fs.symlinkSync('real.md', path.join(dir, 'link.md'));
  const r = cli(['lock', 'link.md'], dir);
  assert.equal(r.status, 1);
  assert.equal(fs.lstatSync(path.join(dir, 'link.md')).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(path.join(dir, 'real.md'), 'utf8'), 'plain');
  assert.equal(fs.existsSync(path.join(dir, 'link.mdenc')), false);
});

test('lock_keeps_a_file_that_would_not_come_back_identical', () => {
  // A byte-order mark is dropped when the note is decrypted, so the locked copy
  // would not be the same file. The comparison must catch it.
  const dir = tmpdir();
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('with a BOM\n')]);
  fs.writeFileSync(path.join(dir, 'bom.md'), bytes);
  const r = cli(['lock', 'bom.md'], dir);
  assert.equal(r.status, 1);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'bom.md')), bytes);
  assert.deepEqual(fs.readdirSync(dir), ['bom.md']);
});

test('lock_keeps_the_source_when_the_destination_cannot_be_written', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'keep me');
  fs.writeFileSync(path.join(dir, 'blocker'), 'a file where a folder is needed');
  fs.writeFileSync(path.join(dir, 'map.tsv'), 'a.md\tblocker/a.mdenc\n');
  const r = cli(['lock', '--map', 'map.tsv'], dir);
  assert.equal(r.status, 1);
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'keep me');
});

test('lock_leaves_nothing_behind_when_the_disk_write_fails', () => {
  // The shell lets the helper write one kilobyte and then fails, like a full disk.
  const dir = tmpdir();
  const text = 'line of a longer note\n'.repeat(400);
  fs.writeFileSync(path.join(dir, 'big.md'), text);
  const command = `trap '' XFSZ; ulimit -f 1; '${process.execPath}' '${HELPER}' lock big.md --passphrase-stdin`;
  const r = spawnSync('bash', ['-c', command], { cwd: dir, input: PASS + '\n', encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'big.md'), 'utf8'), text);
  assert.deepEqual(fs.readdirSync(dir), ['big.md']);
});

test('lock_map_rejects_a_destination_listed_twice', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'a');
  fs.writeFileSync(path.join(dir, 'b.md'), 'b');
  fs.writeFileSync(path.join(dir, 'map.tsv'), 'a.md\tlocked/x.mdenc\nb.md\tlocked/x.mdenc\n');
  const r = cli(['lock', '--map', 'map.tsv'], dir);
  assert.equal(r.status, 1);
  assert.match(String(r.stderr), /twice/);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), true);
  assert.equal(fs.existsSync(path.join(dir, 'locked')), false);
});

test('lock_map_rejects_a_source_listed_twice', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'a');
  fs.writeFileSync(path.join(dir, 'map.tsv'), 'a.md\tlocked/x.mdenc\na.md\tlocked/y.mdenc\n');
  const r = cli(['lock', '--map', 'map.tsv'], dir);
  assert.equal(r.status, 1);
  assert.match(String(r.stderr), /twice/);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), true);
});

test('unlock_refuses_to_overwrite_an_existing_note', () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'locked text');
  cli(['lock', 'a.md'], dir);
  fs.writeFileSync(path.join(dir, 'a.md'), 'a newer plain note');
  const r = cli(['unlock', 'a.mdenc'], dir);
  assert.equal(r.status, 1);
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'a newer plain note');
  assert.equal(fs.existsSync(path.join(dir, 'a.mdenc')), true);
});

test('wrong_passphrase_message_admits_the_file_may_be_damaged', () => {
  const enc = rpc({ op: 'encrypt', password: PASS, hint: '', text: 'x' });
  assert.match(rpc({ op: 'decrypt', password: 'nope', file: enc.file }).message, /Wrong passphrase, or the file is damaged/);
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

test('terminal_prompt_ctrl_u_starts_the_line_again', needsScript, async () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'retyped');
  const retyped = `oops\x15${PASS}`;
  const r = await withTerminal(['lock', 'a.md'], dir, [retyped, retyped]);
  assert.equal(r.status, 0, r.output);
  assert.equal(String(cli(['show', 'a.mdenc'], dir).stdout), 'retyped');
});

test('terminal_prompt_ctrl_w_erases_a_word', needsScript, async () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'word erased');
  const typed = 'correct horse zebra\x17battery';
  const r = await withTerminal(['lock', 'a.md'], dir, [typed, typed]);
  assert.equal(r.status, 0, r.output);
  assert.equal(String(cli(['show', 'a.mdenc'], dir, 'correct horse battery').stdout), 'word erased');
});

test('terminal_prompt_stops_at_an_arrow_key', needsScript, async () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, 'a.md'), 'x');
  const r = await withTerminal(['lock', 'a.md'], dir, ['abc\x1b[Dd', 'abc\x1b[Dd']);
  assert.notEqual(r.status, 0);
  assert.match(r.output, /Nothing was changed/);
  assert.equal(fs.existsSync(path.join(dir, 'a.md')), true);
  assert.equal(fs.existsSync(path.join(dir, 'a.mdenc')), false);
});
