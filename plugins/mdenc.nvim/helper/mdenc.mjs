#!/usr/bin/env node

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/Base64.ts
function bytesToBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/CryptoHelper.ts
var vectorSize = 16;
var utf8Encoder = new TextEncoder();
var utf8Decoder = new TextDecoder();
var iterations = 1e3;
var salt = utf8Encoder.encode("XHWnDAT6ehMVY2zD");
var CryptoHelper = class {
  // constructor(){
  // 	console.debug('new CryptoHelper');
  // }
  async deriveKey(password) {
    const buffer = utf8Encoder.encode(password);
    const key = await crypto.subtle.importKey("raw", buffer, { name: "PBKDF2" }, false, ["deriveKey"]);
    const privateKey = crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        hash: { name: "SHA-256" },
        iterations,
        salt
      },
      key,
      {
        name: "AES-GCM",
        length: 256
      },
      false,
      ["encrypt", "decrypt"]
    );
    return privateKey;
  }
  async encryptToBytes(text, password) {
    const key = await this.deriveKey(password);
    const textBytesToEncrypt = utf8Encoder.encode(text);
    const vector = crypto.getRandomValues(new Uint8Array(vectorSize));
    const encryptedBytes = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: vector },
        key,
        textBytesToEncrypt
      )
    );
    const finalBytes = new Uint8Array(vector.byteLength + encryptedBytes.byteLength);
    finalBytes.set(vector, 0);
    finalBytes.set(encryptedBytes, vector.byteLength);
    return finalBytes;
  }
  async encryptToBase64(text, password) {
    const finalBytes = await this.encryptToBytes(text, password);
    return bytesToBase64(finalBytes);
  }
  async decryptFromBytes(encryptedBytes, password) {
    try {
      const vector = encryptedBytes.slice(0, vectorSize);
      const encryptedTextBytes = encryptedBytes.slice(vectorSize);
      const key = await this.deriveKey(password);
      const decryptedBytes = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: vector },
        key,
        encryptedTextBytes
      );
      const decryptedText = utf8Decoder.decode(decryptedBytes);
      return decryptedText;
    } catch (e) {
      console.error(e);
      return null;
    }
  }
  async decryptFromBase64(base64Encoded, password) {
    try {
      const bytesToDecode = base64ToBytes(base64Encoded);
      return await this.decryptFromBytes(bytesToDecode, password);
    } catch (e) {
      console.error(e);
      return null;
    }
  }
};

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/CryptoHelper2304.ts
var CryptoHelper2304 = class {
  vectorSize;
  saltSize;
  iterations;
  constructor(vectorSize2, saltSize, iterations2) {
    this.vectorSize = vectorSize2;
    this.saltSize = saltSize;
    this.iterations = iterations2;
  }
  async deriveKey(password, salt2) {
    const utf8Encoder2 = new TextEncoder();
    const buffer = utf8Encoder2.encode(password);
    const key = await crypto.subtle.importKey(
      /*format*/
      "raw",
      /*keyData*/
      buffer,
      /*algorithm*/
      "PBKDF2",
      /*extractable*/
      false,
      /*keyUsages*/
      ["deriveKey"]
    );
    try {
      const privateKey = await crypto.subtle.deriveKey(
        /*algorithm*/
        {
          name: "PBKDF2",
          hash: "SHA-512",
          salt: salt2.buffer,
          iterations: this.iterations
        },
        /*baseKey*/
        key,
        /*derivedKeyAlgorithm*/
        {
          name: "AES-GCM",
          length: 256
        },
        /*extractable*/
        false,
        /*keyUsages*/
        ["encrypt", "decrypt"]
      );
      return privateKey;
    } finally {
    }
  }
  async encryptToBytes(text, password) {
    const salt2 = crypto.getRandomValues(new Uint8Array(this.saltSize));
    const key = await this.deriveKey(password, salt2);
    const utf8Encoder2 = new TextEncoder();
    const textBytesToEncrypt = utf8Encoder2.encode(text);
    const vector = crypto.getRandomValues(new Uint8Array(this.vectorSize));
    const encryptedBytes = new Uint8Array(
      await crypto.subtle.encrypt(
        /*algorithm*/
        {
          name: "AES-GCM",
          iv: vector
        },
        /*key*/
        key,
        /*data*/
        textBytesToEncrypt
      )
    );
    const finalBytes = new Uint8Array(vector.byteLength + salt2.byteLength + encryptedBytes.byteLength);
    finalBytes.set(vector, 0);
    finalBytes.set(salt2, vector.byteLength);
    finalBytes.set(encryptedBytes, vector.byteLength + salt2.byteLength);
    return finalBytes;
  }
  async encryptToBase64(text, password) {
    const finalBytes = await this.encryptToBytes(text, password);
    return bytesToBase64(finalBytes);
  }
  async decryptFromBytes(encryptedBytes, password) {
    try {
      let offset;
      let nextOffset;
      offset = 0;
      nextOffset = offset + this.vectorSize;
      const vector = encryptedBytes.slice(offset, nextOffset);
      offset = nextOffset;
      nextOffset = offset + this.saltSize;
      const salt2 = encryptedBytes.slice(offset, nextOffset);
      offset = nextOffset;
      nextOffset = void 0;
      const encryptedTextBytes = encryptedBytes.slice(offset);
      const key = await this.deriveKey(password, salt2);
      const decryptedBytes = await crypto.subtle.decrypt(
        /*algorithm*/
        {
          name: "AES-GCM",
          iv: vector
        },
        /*key*/
        key,
        /*data*/
        encryptedTextBytes
      );
      const utf8Decoder2 = new TextDecoder();
      const decryptedText = utf8Decoder2.decode(decryptedBytes);
      return decryptedText;
    } catch (e) {
      console.error(e);
      return null;
    }
  }
  async decryptFromBase64(base64Encoded, password) {
    try {
      const bytesToDecode = base64ToBytes(base64Encoded);
      return await this.decryptFromBytes(bytesToDecode, password);
    } catch (e) {
      console.error(e);
      return null;
    }
  }
};

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/CryptoHelperObsolete.ts
var algorithmObsolete = {
  name: "AES-GCM",
  iv: new Uint8Array([196, 190, 240, 190, 188, 78, 41, 132, 15, 220, 84, 211]),
  tagLength: 128
};
var CryptoHelperObsolete = class {
  async buildKey(password) {
    const utf8Encode = new TextEncoder();
    const passwordBytes = utf8Encode.encode(password);
    const passwordDigest = await crypto.subtle.digest({ name: "SHA-256" }, passwordBytes);
    const key = await crypto.subtle.importKey(
      "raw",
      passwordDigest,
      algorithmObsolete,
      false,
      ["encrypt", "decrypt"]
    );
    return key;
  }
  /**
   	* @deprecated
  	*/
  async encryptToBase64(text, password) {
    const key = await this.buildKey(password);
    const utf8Encode = new TextEncoder();
    const bytesToEncrypt = utf8Encode.encode(text);
    const encryptedBytes = new Uint8Array(await crypto.subtle.encrypt(
      algorithmObsolete,
      key,
      bytesToEncrypt
    ));
    return bytesToBase64(encryptedBytes);
  }
  async decryptFromBase64(base64Encoded, password) {
    try {
      const bytesToDecrypt = base64ToBytes(base64Encoded);
      const key = await this.buildKey(password);
      const decryptedBytes = await crypto.subtle.decrypt(algorithmObsolete, key, bytesToDecrypt.buffer);
      const utf8Decode = new TextDecoder();
      const decryptedText = utf8Decode.decode(decryptedBytes);
      return decryptedText;
    } catch (e) {
      console.error(e);
      return null;
    }
  }
};

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/CryptoHelperV3.ts
var V3_DEFAULT_ITERATIONS = 22e4;
var V3_MIN_ITERATIONS = 22e4;
var V3_MAX_ITERATIONS = 2e6;
function decodeBase64(value) {
  if (typeof value !== "string" || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value)) {
    throw new Error("Invalid v3 Base64");
  }
  const bytes = base64ToBytes(value);
  if (bytesToBase64(bytes) !== value) throw new Error("Noncanonical v3 Base64");
  return bytes;
}
function record(value, keys) {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new Error("Invalid v3 metadata");
  }
  return value;
}
function validateIterations(iterations2) {
  if (typeof iterations2 !== "number" || !Number.isInteger(iterations2) || iterations2 < V3_MIN_ITERATIONS || iterations2 > V3_MAX_ITERATIONS) {
    throw new Error("Unsupported v3 iteration count");
  }
}
function header(iterations2, salt2, iv) {
  return {
    version: "3.0",
    kdf: { name: "PBKDF2", hash: "SHA-512", iterations: iterations2, salt: bytesToBase64(salt2) },
    cipher: { name: "AES-GCM", keyLength: 256, iv: bytesToBase64(iv), tagLength: 128 }
  };
}
function validateEnvelopeV3(value) {
  const data = record(value, ["version", "hint", "kdf", "cipher", "encodedData"]);
  const kdf = record(data.kdf, ["name", "hash", "iterations", "salt"]);
  const cipher = record(data.cipher, ["name", "keyLength", "iv", "tagLength"]);
  if (data.version !== "3.0" || kdf.name !== "PBKDF2" || kdf.hash !== "SHA-512" || cipher.name !== "AES-GCM" || cipher.keyLength !== 256 || cipher.tagLength !== 128 || "hint" in data && typeof data.hint !== "string") {
    throw new Error("Unsupported v3 crypto suite");
  }
  validateIterations(kdf.iterations);
  const salt2 = decodeBase64(kdf.salt);
  const iv = decodeBase64(cipher.iv);
  const ciphertext = decodeBase64(data.encodedData);
  if (salt2.length !== 16 || iv.length !== 12 || ciphertext.length < 16) {
    throw new Error("Invalid v3 payload lengths");
  }
  return { ...header(kdf.iterations, salt2, iv), encodedData: bytesToBase64(ciphertext) };
}
function encodeInlineV3(value) {
  const envelope = validateEnvelopeV3(value);
  const ciphertext = decodeBase64(envelope.encodedData);
  const bytes = new Uint8Array(32 + ciphertext.length);
  bytes[0] = 1;
  const iterations2 = envelope.kdf.iterations;
  bytes[1] = iterations2 >>> 16;
  bytes[2] = iterations2 >>> 8;
  bytes[3] = iterations2;
  bytes.set(decodeBase64(envelope.kdf.salt), 4);
  bytes.set(decodeBase64(envelope.cipher.iv), 20);
  bytes.set(ciphertext, 32);
  return bytesToBase64(bytes);
}
function decodeInlineV3(encoded) {
  const bytes = decodeBase64(encoded);
  if (bytes.length < 48 || bytes[0] !== 1) throw new Error("Invalid v3 inline header");
  const iterations2 = bytes[1] * 65536 + bytes[2] * 256 + bytes[3];
  validateIterations(iterations2);
  return {
    ...header(iterations2, bytes.slice(4, 20), bytes.slice(20, 32)),
    encodedData: bytesToBase64(bytes.slice(32))
  };
}
function additionalData(envelope) {
  const { version, kdf, cipher } = envelope;
  return new TextEncoder().encode(JSON.stringify({ version, kdf, cipher }));
}
async function deriveKey(password, envelope) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({
    name: "PBKDF2",
    hash: envelope.kdf.hash,
    salt: decodeBase64(envelope.kdf.salt).buffer,
    iterations: envelope.kdf.iterations
  }, material, { name: "AES-GCM", length: envelope.cipher.keyLength }, false, ["encrypt", "decrypt"]);
}
var CryptoHelperV3 = class {
  async encryptEnvelope(text, password) {
    const metadata = header(V3_DEFAULT_ITERATIONS, crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(12)));
    const envelope = { ...metadata, encodedData: "" };
    const key = await deriveKey(password, envelope);
    const ciphertext = await crypto.subtle.encrypt({
      name: "AES-GCM",
      iv: decodeBase64(metadata.cipher.iv).buffer,
      tagLength: 128,
      additionalData: additionalData(envelope).buffer
    }, key, new TextEncoder().encode(text));
    return { ...metadata, encodedData: bytesToBase64(new Uint8Array(ciphertext)) };
  }
  async decryptEnvelope(value, password) {
    try {
      const envelope = validateEnvelopeV3(value);
      const key = await deriveKey(password, envelope);
      const plaintext = await crypto.subtle.decrypt({
        name: "AES-GCM",
        iv: decodeBase64(envelope.cipher.iv).buffer,
        tagLength: 128,
        additionalData: additionalData(envelope).buffer
      }, key, decodeBase64(envelope.encodedData).buffer);
      return new TextDecoder().decode(plaintext);
    } catch {
      return null;
    }
  }
  async encryptToBase64(text, password) {
    return encodeInlineV3(await this.encryptEnvelope(text, password));
  }
  async decryptFromBase64(encoded, password) {
    try {
      return await this.decryptEnvelope(decodeInlineV3(encoded), password);
    } catch {
      return null;
    }
  }
};

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/CryptoHelperFactory.ts
var CryptoHelperFactory = class _CryptoHelperFactory {
  static cryptoHelper2304_v2 = new CryptoHelper2304(16, 16, 21e4);
  // PBKDF2-HMAC-SHA512 uses a 220,000-iteration work factor (OWASP).
  // V3 stores its parameters in an authenticated envelope.
  static cryptoHelper_v3 = new CryptoHelperV3();
  static BuildDefault() {
    return this.cryptoHelper_v3;
  }
  static BuildFromFileDataOrThrow(data) {
    const result = _CryptoHelperFactory.BuildFromFileDataOrNull(data);
    if (result != null) {
      return result;
    }
    throw new Error(`Unable to determine ICryptoHelper for File ver ${data.version}`);
  }
  static BuildFromFileDataOrNull(data) {
    if (data.version == "1.0") {
      return new CryptoHelper();
    }
    if (data.version == "2.0") {
      return this.cryptoHelper2304_v2;
    }
    if (data.version == "3.0") {
      return this.cryptoHelper_v3;
    }
    return null;
  }
  static BuildFromDecryptableOrThrow(decryptable) {
    const result = _CryptoHelperFactory.BuildFromDecryptableOrNull(decryptable);
    if (result != null) {
      return result;
    }
    throw new Error(`Unable to determine ICryptoHelper for Decryptable ver ${decryptable.version.toString()}`);
  }
  static BuildFromDecryptableOrNull(decryptable) {
    if (decryptable.version == 0) {
      return new CryptoHelperObsolete();
    }
    if (decryptable.version == 1) {
      return new CryptoHelper();
    }
    if (decryptable.version == 2) {
      return this.cryptoHelper2304_v2;
    }
    if (decryptable.version == 3) {
      return this.cryptoHelper_v3;
    }
    return null;
  }
};

// ../../../../../../.cache/mdenc-build/obsidian-encrypt-3.1.1/src/services/FileDataHelper.ts
var blankFile = /* @__PURE__ */ Symbol("blank-file");
var FileData = class {
  version = "1.0";
  hint;
  encodedData;
  kdf;
  cipher;
  [blankFile];
  constructor(version, hint, encodedData) {
    this.version = version;
    this.hint = hint;
    this.encodedData = encodedData;
  }
};
var FileDataHelper = class {
  static DEFAULT_VERSION = "3.0";
  static async encrypt(pass, hint, text) {
    const crypto2 = CryptoHelperFactory.BuildDefault();
    const envelope = await crypto2.encryptEnvelope(text, pass);
    return Object.assign(new FileData(envelope.version, hint, envelope.encodedData), { kdf: envelope.kdf, cipher: envelope.cipher });
  }
  static async decrypt(data, pass) {
    if (data[blankFile]) return "";
    if (data.version === "3.0") {
      return await CryptoHelperFactory.BuildDefault().decryptEnvelope(data, pass);
    }
    if (data.encodedData == "") {
      return "";
    }
    const crypto2 = CryptoHelperFactory.BuildFromFileDataOrThrow(data);
    return await crypto2.decryptFromBase64(data.encodedData, pass);
  }
};
var JsonFileEncoding = class {
  static encode(data) {
    return JSON.stringify(data, null, 2);
  }
  static isEncoded(text) {
    try {
      JSON.parse(text);
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }
  static decode(encodedText) {
    if (encodedText === "") {
      return Object.assign(new FileData(FileDataHelper.DEFAULT_VERSION, "", ""), { [blankFile]: true });
    }
    const parsed = JSON.parse(encodedText);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid FileData JSON");
    }
    const data = parsed;
    if (typeof data.version !== "string" || typeof data.hint !== "string" || typeof data.encodedData !== "string") {
      throw new Error("Invalid FileData JSON");
    }
    if (data.version === "3.0") {
      const envelope = validateEnvelopeV3(data);
      return Object.assign(new FileData(envelope.version, data.hint, envelope.encodedData), { kdf: envelope.kdf, cipher: envelope.cipher });
    }
    return new FileData(data.version, data.hint, data.encodedData);
  }
};

// src/main.ts
import fs from "node:fs";
import path from "node:path";
import tty from "node:tty";
var HELPER_VERSION = "1.1.0";
var USAGE = `Usage: mdenc <command> [options] [FILE...]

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
var UserError = class extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
  code;
};
async function decryptFile(fileText, password) {
  try {
    const data = JsonFileEncoding.decode(fileText);
    const text = await FileDataHelper.decrypt(data, password);
    if (text === null) return { ok: false, error: "wrong-password", message: "Wrong passphrase, or the file is damaged" };
    return { ok: true, text, hint: data.hint };
  } catch (error) {
    return { ok: false, error: "invalid-file", message: `Not a Meld Encrypt note: ${error.message}` };
  }
}
async function encryptFile(text, password, hint) {
  return JsonFileEncoding.encode(await FileDataHelper.encrypt(password, hint, text));
}
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
async function handle(request) {
  const isString = (value) => typeof value === "string";
  if (request?.op === "version") return { ok: true, helper: HELPER_VERSION, upstream: "3.1.1" };
  if (request?.op === "decrypt" && isString(request.password) && isString(request.file)) {
    return decryptFile(request.file, request.password);
  }
  if (request?.op === "encrypt" && isString(request.password) && isString(request.text)) {
    return { ok: true, file: await encryptFile(request.text, request.password, isString(request.hint) ? request.hint : "") };
  }
  if (request?.op === "check-folder" && isString(request.password) && isString(request.folder)) {
    return { ok: true, ...await folderCheck(request.folder, request.password, isString(request.exclude) ? request.exclude : null) };
  }
  return { ok: false, error: "bad-request", message: "Unknown op or missing fields" };
}
async function rpc() {
  let request;
  try {
    request = JSON.parse(await readStdin());
  } catch {
    process.stderr.write("mdenc rpc: the request is not JSON\n");
    return 2;
  }
  process.stdout.write(JSON.stringify(await handle(request)));
  return 0;
}
var Terminal = class {
  fd;
  input;
  pending = "";
  ended = false;
  wake = null;
  constructor() {
    try {
      this.fd = fs.openSync("/dev/tty", "r+");
    } catch {
      throw new UserError("No terminal to ask for the passphrase on. Run this in a terminal.");
    }
    this.input = new tty.ReadStream(this.fd);
    this.input.setRawMode(true);
    this.input.setEncoding("utf8");
    this.input.on("data", (chunk) => {
      this.pending += chunk;
      this.wake?.();
    });
    this.input.on("end", () => {
      this.ended = true;
      this.wake?.();
    });
  }
  async ask(label) {
    fs.writeSync(this.fd, label);
    let line = "";
    for (; ; ) {
      while (this.pending.length > 0) {
        const char = String.fromCodePoint(this.pending.codePointAt(0));
        this.pending = this.pending.slice(char.length);
        if (char === "\r" || char === "\n") {
          if (char === "\r" && this.pending.startsWith("\n")) this.pending = this.pending.slice(1);
          fs.writeSync(this.fd, "\r\n");
          return line;
        }
        if (char === "" || char === "" && line === "") {
          throw new UserError("Cancelled. Nothing was changed.", 130);
        }
        if (char === "\x7F" || char === "\b") line = Array.from(line).slice(0, -1).join("");
        else if (char === "") line = "";
        else if (char === "") line = line.replace(/\S*\s*$/, "");
        else if (char >= " ") line += char;
        else if (char !== "") {
          throw new UserError("That key does not work in the passphrase prompt (only Backspace, Ctrl-U and Ctrl-W do). Nothing was changed.");
        }
      }
      if (this.ended) return line;
      await new Promise((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }
  close() {
    this.input.setRawMode(false);
    this.input.destroy();
  }
};
async function readPassphrase(fromStdin, confirm) {
  let passphrase;
  if (fromStdin) {
    passphrase = (await readStdin()).split(/\r?\n/)[0];
  } else {
    const terminal = new Terminal();
    try {
      passphrase = await terminal.ask("Passphrase: ");
      if (confirm && await terminal.ask("Repeat passphrase: ") !== passphrase) {
        throw new UserError("The passphrases do not match. Nothing was changed.");
      }
    } finally {
      terminal.close();
    }
  }
  if (passphrase === "") throw new UserError("Empty passphrase. Nothing was changed.");
  return passphrase;
}
function lockedName(file) {
  return file.endsWith(".md") ? `${file}enc` : `${file}.mdenc`;
}
function readMap(mapFile) {
  const pairs = [];
  const seen = /* @__PURE__ */ new Set();
  fs.readFileSync(mapFile, "utf8").split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === "" || line.startsWith("#")) return;
    const fields = line.split("	");
    if (fields.length !== 2 || fields[0] === "" || !fields[1].endsWith(".mdenc")) {
      throw new UserError(`${mapFile} line ${index + 1}: expected "source<TAB>destination.mdenc". Nothing was changed.`);
    }
    for (const field of [`from ${fields[0]}`, `to ${fields[1]}`]) {
      if (seen.has(field)) {
        throw new UserError(`${mapFile} line ${index + 1}: ${field.replace(/^(from|to) /, "")} is listed twice. Nothing was changed.`);
      }
      seen.add(field);
    }
    pairs.push([fields[0], fields[1]]);
  });
  return pairs;
}
async function folderCheck(folder, passphrase, exclude) {
  let total = 0;
  if (!fs.existsSync(folder)) return { total, opened: false };
  for (const name of fs.readdirSync(folder).filter((entry) => entry.endsWith(".mdenc") && entry !== exclude).sort()) {
    const fileText = fs.readFileSync(path.join(folder, name), "utf8");
    if (fileText === "") continue;
    const result = await decryptFile(fileText, passphrase);
    if (result.ok) return { total: total + 1, opened: true };
    if (result.error === "wrong-password") total += 1;
  }
  return { total, opened: false };
}
async function checkFolderPassphrase(folders, passphrase) {
  for (const folder of new Set(folders)) {
    const { total, opened } = await folderCheck(folder, passphrase, null);
    if (total > 0 && !opened) {
      throw new UserError(
        `This passphrase does not open the ${total} locked note(s) already in ${folder}/. Nothing was changed.
Use --allow-different to lock with another passphrase on purpose.`
      );
    }
  }
}
async function placeFile(destination, content, mode, verify) {
  if (fs.existsSync(destination)) throw new Error(`${destination} already exists`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temp = `${destination}.tmp-${process.pid}`;
  try {
    const fd = fs.openSync(temp, "wx", mode);
    try {
      fs.writeFileSync(fd, content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (!await verify(fs.readFileSync(temp))) throw new Error("what was written to disk is not what was meant to be written");
    try {
      fs.linkSync(temp, destination);
    } catch (error) {
      const code = error.code;
      if (code === "EEXIST") throw new Error(`${destination} already exists`);
      if (!["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"].includes(code ?? "")) throw error;
      fs.renameSync(temp, destination);
      return;
    }
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  fs.rmSync(temp, { force: true });
}
async function lockOne(source, destination, passphrase) {
  if (source.endsWith(".mdenc")) throw new Error("already a locked note");
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error("a symbolic link; lock the file it points to");
  if (!stat.isFile()) throw new Error("not a file");
  const bytes = fs.readFileSync(source);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error("not valid UTF-8 text");
  }
  const fileText = await encryptFile(text, passphrase, "");
  await placeFile(destination, fileText, stat.mode & 511, async (onDisk) => {
    const check = await decryptFile(onDisk.toString("utf8"), passphrase);
    return check.ok && Buffer.from(check.text, "utf8").equals(bytes);
  });
  try {
    fs.unlinkSync(source);
  } catch (error) {
    fs.rmSync(destination, { force: true });
    throw error;
  }
}
async function unlockOne(source, passphrase) {
  if (!source.endsWith(".mdenc")) throw new Error("not a .mdenc file");
  const destination = `${source.slice(0, -".mdenc".length)}.md`;
  const stat = fs.lstatSync(source);
  if (!stat.isFile()) throw new Error("not a regular file");
  const result = await decryptFile(fs.readFileSync(source, "utf8"), passphrase);
  if (!result.ok) throw new Error(result.message);
  const wanted = Buffer.from(result.text, "utf8");
  await placeFile(destination, result.text, stat.mode & 511, async (onDisk) => onDisk.equals(wanted));
  try {
    fs.unlinkSync(source);
  } catch (error) {
    fs.rmSync(destination, { force: true });
    throw error;
  }
}
async function each(verb, items, label, action) {
  let done = 0;
  let failed = 0;
  for (const item of items) {
    try {
      await action(item);
      done += 1;
    } catch (error) {
      failed += 1;
      process.stderr.write(`FAILED ${label(item)}: ${error.message}
`);
    }
  }
  process.stdout.write(`${verb}: ${done}, failed: ${failed}
`);
  return failed === 0 ? 0 : 1;
}
function parseOptions(args) {
  const options = { passphraseStdin: false, allowDifferent: false, map: null, files: [] };
  let filesOnly = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (filesOnly || !arg.startsWith("--")) options.files.push(arg);
    else if (arg === "--") filesOnly = true;
    else if (arg === "--passphrase-stdin") options.passphraseStdin = true;
    else if (arg === "--allow-different") options.allowDifferent = true;
    else if (arg === "--map" && i + 1 < args.length) options.map = args[i += 1];
    else throw new UserError(`Unknown or incomplete option ${arg}

${USAGE}`, 2);
  }
  return options;
}
async function main(argv) {
  const [command, ...rest] = argv;
  if (command === "--version") {
    process.stdout.write(`mdenc ${HELPER_VERSION} (Meld Encrypt ${"3.1.1"} file format)
`);
    return 0;
  }
  if (command === "--help" || command === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (command === "rpc") return rpc();
  const options = parseOptions(rest);
  if (command === "lock") {
    const pairs = [
      ...options.map ? readMap(options.map) : [],
      ...options.files.map((file) => [file, lockedName(file)])
    ];
    if (pairs.length === 0) throw new UserError(`Nothing to lock.

${USAGE}`, 2);
    const passphrase = await readPassphrase(options.passphraseStdin, true);
    if (!options.allowDifferent) await checkFolderPassphrase(pairs.map(([, destination]) => path.dirname(destination)), passphrase);
    return each("locked", pairs, ([source]) => source, ([source, destination]) => lockOne(source, destination, passphrase));
  }
  if (command === "unlock") {
    if (options.files.length === 0) throw new UserError(`Nothing to unlock.

${USAGE}`, 2);
    const passphrase = await readPassphrase(options.passphraseStdin, false);
    return each("unlocked", options.files, (file) => file, (file) => unlockOne(file, passphrase));
  }
  if (command === "show") {
    if (options.files.length !== 1) throw new UserError(`show takes one file.

${USAGE}`, 2);
    const fileText = fs.readFileSync(options.files[0], "utf8");
    const result = await decryptFile(fileText, await readPassphrase(options.passphraseStdin, false));
    if (!result.ok) throw new UserError(result.message);
    process.stdout.write(result.text);
    return 0;
  }
  throw new UserError(USAGE, 2);
}
main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`${error instanceof UserError ? error.message : `mdenc: ${error.message}`}
`);
    process.exitCode = error instanceof UserError ? error.code : 1;
  }
);
