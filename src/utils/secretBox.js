// @ts-check
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_KEY_PATH = path.join(__dirname, "../../data/.secret.key");
const ENCRYPTED_PREFIX = "enc:v1:";
const KEY_BYTES = 32;
const IV_BYTES = 12;

/** @type {Map<string, Buffer>} */
const keyCache = new Map();

/**
 * Loads or generates a local 256-bit symmetric key stored with mode 0600.
 * @param {string} [keyPath]
 */
function loadOrCreateKey(keyPath = DEFAULT_KEY_PATH) {
  const resolved = path.resolve(keyPath);
  const cached = keyCache.get(resolved);
  if (cached) return cached;

  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  if (fs.existsSync(resolved)) {
    const rawHex = fs.readFileSync(resolved, "utf8").trim();
    const buf = Buffer.from(rawHex, "hex");
    if (buf.length === KEY_BYTES) {
      keyCache.set(resolved, buf);
      return buf;
    }
    throw new Error("File kunci enkripsi lokal rusak (panjang kunci tidak valid).");
  }

  const key = crypto.randomBytes(KEY_BYTES);
  fs.writeFileSync(resolved, key.toString("hex"), { encoding: "utf8", mode: 0o600 });
  keyCache.set(resolved, key);
  return key;
}

/**
 * Encrypts a sensitive string using AES-256-GCM.
 * @param {string | null | undefined} plaintext
 * @param {{ keyPath?: string }} [options]
 */
function encryptSecret(plaintext, options = {}) {
  const raw = String(plaintext ?? "");
  if (!raw) return "";
  if (raw.startsWith(ENCRYPTED_PREFIX)) return raw;

  const key = loadOrCreateKey(options.keyPath);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts an AES-256-GCM string; passes through legacy plaintext values seamlessly.
 * Fails closed if an enc:v1 payload is tampered or corrupted.
 * @param {string | null | undefined} stored
 * @param {{ keyPath?: string }} [options]
 */
function decryptSecret(stored, options = {}) {
  const raw = String(stored ?? "");
  if (!raw) return "";
  if (!raw.startsWith(ENCRYPTED_PREFIX)) return raw;

  const parts = raw.slice(ENCRYPTED_PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("Format token terenkripsi tidak valid.");
  }
  const [ivHex, tagHex, cipherHex] = parts;
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const encrypted = Buffer.from(cipherHex, "hex");
  if (iv.length !== IV_BYTES || tag.length !== 16) {
    throw new Error("Metadata token terenkripsi tidak valid.");
  }

  const key = loadOrCreateKey(options.keyPath);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

function clearKeyCache() {
  keyCache.clear();
}

module.exports = {
  DEFAULT_KEY_PATH,
  ENCRYPTED_PREFIX,
  clearKeyCache,
  decryptSecret,
  encryptSecret,
};
