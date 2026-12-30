// mdenc: read and write Meld Encrypt whole-note files (.mdenc) outside Obsidian.
//
// All cryptography is Meld Encrypt's own code (FileDataHelper, bundled from the
// release pinned in ../UPSTREAM), so a note written here is the same file the
// plugin would have written. This file adds only the plumbing: a JSON call for
// editors (`rpc`) and three commands for people (`lock`, `unlock`, `show`).
//
// A passphrase is read from the terminal or from stdin. It is never taken from
// the command line or the environment, where other processes could see it.
import { FileDataHelper, JsonFileEncoding } from '@meld/services/FileDataHelper.ts';
import fs from 'node:fs';
import path from 'node:path';
import tty from 'node:tty';

declare const __UPSTREAM_TAG__: string;
const HELPER_VERSION = '1.0.0';

const USAGE = `Usage: mdenc <command> [options] [FILE...]

  lock [--map TSV] [--allow-different] FILE...
        Encrypt each FILE to FILE.mdenc (x.md becomes x.mdenc) and delete the
        original. --map reads "source<TAB>destination.mdenc" lines instead,
        paths relative to the current directory. The passphrase is asked twice.
        If the destination folder already holds locked notes, the passphrase
        must open one of them, unless --allow-different is given.
  unlock FILE.mdenc...
        Decrypt each file to FILE.md and delete the locked file.
  show FILE.mdenc
        Print the decrypted note.
  rpc   One JSON request on stdin, one JSON answer on stdout (for editors).

Options:
  --passphrase-stdin   Read the passphrase from the first line of stdin
                       instead of asking on the terminal.
  --version, --help
`;

class UserError extends Error {
  constructor(message: string, public code = 1) {
    super(message);
  }
}

// ---- the two operations everything else is built on ------------------------

type Decrypted =
  | { ok: true; text: string; hint: string }
  | { ok: false; error: 'wrong-password' | 'invalid-file'; message: string };

async function decryptFile(fileText: string, password: string): Promise<Decrypted> {
  try {
    const data = JsonFileEncoding.decode(fileText);
    const text = await FileDataHelper.decrypt(data, password);
    if (text === null) return { ok: false, error: 'wrong-password', message: 'Wrong passphrase' };
    return { ok: true, text, hint: data.hint };
  } catch (error) {
    return { ok: false, error: 'invalid-file', message: `Not a Meld Encrypt note: ${(error as Error).message}` };
  }
}

async function encryptFile(text: string, password: string, hint: string): Promise<string> {
  return JsonFileEncoding.encode(await FileDataHelper.encrypt(password, hint, text));
}

// ---- rpc --------------------------------------------------------------------

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function handle(request: any): Promise<object> {
  const isString = (value: unknown) => typeof value === 'string';
  if (request?.op === 'version') return { ok: true, helper: HELPER_VERSION, upstream: __UPSTREAM_TAG__ };
  if (request?.op === 'decrypt' && isString(request.password) && isString(request.file)) {
    return decryptFile(request.file, request.password);
  }
  if (request?.op === 'encrypt' && isString(request.password) && isString(request.text)) {
    return { ok: true, file: await encryptFile(request.text, request.password, isString(request.hint) ? request.hint : '') };
  }
  return { ok: false, error: 'bad-request', message: 'Unknown op or missing fields' };
}

async function rpc(): Promise<number> {
  let request: unknown;
  try {
    request = JSON.parse(await readStdin());
  } catch {
    process.stderr.write('mdenc rpc: the request is not JSON\n');
    return 2;
  }
  process.stdout.write(JSON.stringify(await handle(request)));
  return 0;
}

// ---- asking for the passphrase ---------------------------------------------

// Reads lines from the controlling terminal with echo off. One reader serves
// every prompt, so input that arrives early is kept for the next prompt.
class Terminal {
  private fd: number;
  private input: tty.ReadStream;
  private pending = '';
  private ended = false;
  private wake: (() => void) | null = null;

  constructor() {
    try {
      this.fd = fs.openSync('/dev/tty', 'r+');
    } catch {
      throw new UserError('No terminal to ask for the passphrase on. Run this in a terminal.');
    }
    this.input = new tty.ReadStream(this.fd);
    this.input.setRawMode(true);
    this.input.setEncoding('utf8');
    this.input.on('data', (chunk: string) => { this.pending += chunk; this.wake?.(); });
    this.input.on('end', () => { this.ended = true; this.wake?.(); });
  }

  async ask(label: string): Promise<string> {
    fs.writeSync(this.fd, label);
    let line = '';
    for (;;) {
      while (this.pending.length > 0) {
        const char = String.fromCodePoint(this.pending.codePointAt(0)!);
        this.pending = this.pending.slice(char.length);
        if (char === '\r' || char === '\n') {
          // Enter may arrive as CR LF: the LF belongs to this line, not the next.
          if (char === '\r' && this.pending.startsWith('\n')) this.pending = this.pending.slice(1);
          fs.writeSync(this.fd, '\r\n');
          return line;
        }
        if (char === '\u0003') throw new UserError('Cancelled. Nothing was changed.', 130);
        if (char === '\u007f' || char === '\b') line = Array.from(line).slice(0, -1).join('');
        else if (char >= ' ') line += char;
      }
      if (this.ended) return line;
      await new Promise<void>((resolve) => { this.wake = resolve; });
      this.wake = null;
    }
  }

  close(): void {
    this.input.setRawMode(false);
    this.input.destroy();
  }
}

async function readPassphrase(fromStdin: boolean, confirm: boolean): Promise<string> {
  let passphrase: string;
  if (fromStdin) {
    passphrase = (await readStdin()).split(/\r?\n/)[0];
  } else {
    const terminal = new Terminal();
    try {
      passphrase = await terminal.ask('Passphrase: ');
      if (confirm && (await terminal.ask('Repeat passphrase: ')) !== passphrase) {
        throw new UserError('The passphrases do not match. Nothing was changed.');
      }
    } finally {
      terminal.close();
    }
  }
  if (passphrase === '') throw new UserError('Empty passphrase. Nothing was changed.');
  return passphrase;
}

// ---- lock, unlock, show -----------------------------------------------------

function lockedName(file: string): string {
  return file.endsWith('.md') ? `${file}enc` : `${file}.mdenc`;
}

function readMap(mapFile: string): [string, string][] {
  const pairs: [string, string][] = [];
  const seen = new Set<string>();
  fs.readFileSync(mapFile, 'utf8').split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === '' || line.startsWith('#')) return;
    const fields = line.split('\t');
    if (fields.length !== 2 || fields[0] === '' || !fields[1].endsWith('.mdenc')) {
      throw new UserError(`${mapFile} line ${index + 1}: expected "source<TAB>destination.mdenc". Nothing was changed.`);
    }
    if (seen.has(fields[1])) {
      throw new UserError(`${mapFile} line ${index + 1}: ${fields[1]} is listed twice. Nothing was changed.`);
    }
    seen.add(fields[1]);
    pairs.push([fields[0], fields[1]]);
  });
  return pairs;
}

// One passphrase per folder: a typo while locking would otherwise leave notes
// that the passphrase used for their neighbours cannot open.
async function checkFolderPassphrase(folders: string[], passphrase: string): Promise<void> {
  for (const folder of new Set(folders)) {
    if (!fs.existsSync(folder)) continue;
    let tried = 0;
    let opened = false;
    for (const name of fs.readdirSync(folder).filter((entry) => entry.endsWith('.mdenc')).sort()) {
      const fileText = fs.readFileSync(path.join(folder, name), 'utf8');
      if (fileText === '') continue;
      const result = await decryptFile(fileText, passphrase);
      if (result.ok) { opened = true; break; }
      if (result.error === 'wrong-password') tried += 1;
    }
    if (!opened && tried > 0) {
      throw new UserError(
        `This passphrase does not open the ${tried} locked note(s) already in ${folder}/. Nothing was changed.\n`
        + 'Use --allow-different to lock with another passphrase on purpose.');
    }
  }
}

async function lockOne(source: string, destination: string, passphrase: string): Promise<void> {
  const stat = fs.statSync(source);
  if (!stat.isFile()) throw new Error('not a file');
  if (fs.existsSync(destination)) throw new Error(`${destination} already exists`);
  const bytes = fs.readFileSync(source);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('not valid UTF-8 text');
  }
  const fileText = await encryptFile(text, passphrase, '');
  const check = await decryptFile(fileText, passphrase);
  if (!check.ok || !Buffer.from(check.text, 'utf8').equals(bytes)) {
    throw new Error('the encrypted copy does not decrypt back to the same bytes');
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, fileText, { flag: 'wx', mode: stat.mode & 0o777 });
  fs.unlinkSync(source);
}

async function unlockOne(source: string, passphrase: string): Promise<void> {
  if (!source.endsWith('.mdenc')) throw new Error('not a .mdenc file');
  const destination = `${source.slice(0, -'.mdenc'.length)}.md`;
  if (fs.existsSync(destination)) throw new Error(`${destination} already exists`);
  const stat = fs.statSync(source);
  const result = await decryptFile(fs.readFileSync(source, 'utf8'), passphrase);
  if (!result.ok) throw new Error(result.message);
  fs.writeFileSync(destination, result.text, { flag: 'wx', mode: stat.mode & 0o777 });
  fs.unlinkSync(source);
}

async function each(verb: string, items: string[], action: (item: string) => Promise<void>): Promise<number> {
  let done = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await action(item);
      done += 1;
    } catch (error) {
      failed += 1;
      process.stderr.write(`FAILED ${item}: ${(error as Error).message}\n`);
    }
  }
  process.stdout.write(`${verb}: ${done}, failed: ${failed}\n`);
  return failed === 0 ? 0 : 1;
}

interface Options {
  passphraseStdin: boolean;
  allowDifferent: boolean;
  map: string | null;
  files: string[];
}

function parseOptions(args: string[]): Options {
  const options: Options = { passphraseStdin: false, allowDifferent: false, map: null, files: [] };
  let filesOnly = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (filesOnly || !arg.startsWith('--')) options.files.push(arg);
    else if (arg === '--') filesOnly = true;
    else if (arg === '--passphrase-stdin') options.passphraseStdin = true;
    else if (arg === '--allow-different') options.allowDifferent = true;
    else if (arg === '--map' && i + 1 < args.length) options.map = args[i += 1];
    else throw new UserError(`Unknown or incomplete option ${arg}\n\n${USAGE}`, 2);
  }
  return options;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === '--version') {
    process.stdout.write(`mdenc ${HELPER_VERSION} (Meld Encrypt ${__UPSTREAM_TAG__} file format)\n`);
    return 0;
  }
  if (command === '--help' || command === 'help') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (command === 'rpc') return rpc();

  const options = parseOptions(rest);
  if (command === 'lock') {
    const pairs: [string, string][] = [
      ...(options.map ? readMap(options.map) : []),
      ...options.files.map((file): [string, string] => [file, lockedName(file)]),
    ];
    if (pairs.length === 0) throw new UserError(`Nothing to lock.\n\n${USAGE}`, 2);
    const passphrase = await readPassphrase(options.passphraseStdin, true);
    if (!options.allowDifferent) await checkFolderPassphrase(pairs.map(([, destination]) => path.dirname(destination)), passphrase);
    const destinations = new Map(pairs);
    return each('locked', pairs.map(([source]) => source), (source) => lockOne(source, destinations.get(source)!, passphrase));
  }
  if (command === 'unlock') {
    if (options.files.length === 0) throw new UserError(`Nothing to unlock.\n\n${USAGE}`, 2);
    const passphrase = await readPassphrase(options.passphraseStdin, false);
    return each('unlocked', options.files, (file) => unlockOne(file, passphrase));
  }
  if (command === 'show') {
    if (options.files.length !== 1) throw new UserError(`show takes one file.\n\n${USAGE}`, 2);
    const fileText = fs.readFileSync(options.files[0], 'utf8');
    const result = await decryptFile(fileText, await readPassphrase(options.passphraseStdin, false));
    if (!result.ok) throw new UserError(result.message);
    process.stdout.write(result.text);
    return 0;
  }
  throw new UserError(USAGE, 2);
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (error) => {
    process.stderr.write(`${error instanceof UserError ? error.message : `mdenc: ${(error as Error).message}`}\n`);
    process.exitCode = error instanceof UserError ? error.code : 1;
  },
);
