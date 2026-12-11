// Vault cryptography: PBKDF2-SHA256 key derivation + AES-256-GCM encryption.
//
// Formats
//   masterPasswordHash (v2): "pbkdf2$<iterations>$<saltB64>$<verifierB64>"
//   masterPasswordHash (legacy): 64-char hex SHA-256 (unsalted) – migrated on unlock
//   encrypted field (v2): "v2:<iterations>:<saltB64>:<ivB64>:<cipherB64>"
//   encrypted field (legacy): base64 of repeating-key XOR – migrated on unlock
//
// The salt is stored with every field so a vault synced to another device
// (which has its own masterPasswordHash) can still be decrypted with the
// same master password.

const ITERATIONS = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;

const toB64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};
const fromB64 = (b64) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

const deriveMaterial = async (password, saltBytes, iterations) => {
  const base = await subtle().importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await subtle().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations },
    base,
    512
  ));
  const aesKey = await subtle().importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { aesKey, verifier: bits.slice(32) };
};

const constantTimeEqual = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

export const isLegacyHash = (stored) => !!stored && !stored.startsWith('pbkdf2$');
export const isV2Field = (value) => typeof value === 'string' && value.startsWith('v2:');

const legacySha256Hex = async (password) => {
  const hash = new Uint8Array(await subtle().digest('SHA-256', enc.encode(password)));
  return Array.from(hash).map(b => b.toString(16).padStart(2, '0')).join('');
};

// Legacy repeating-key XOR decoder (both historical variants).
export const legacyDecrypt = (encoded, key) => {
  if (!encoded) return '';
  const k = key || 'eom_vault';
  try {
    const binary = atob(encoded);
    const keyBytes = enc.encode(k);
    const xorBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      xorBytes[i] = binary.charCodeAt(i) ^ keyBytes[i % keyBytes.length];
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(xorBytes);
  } catch {
    try {
      const decoded = decodeURIComponent(escape(atob(encoded)));
      let result = '';
      for (let i = 0; i < decoded.length; i++) {
        result += String.fromCharCode(decoded.charCodeAt(i) ^ k.charCodeAt(i % k.length));
      }
      return result;
    } catch {
      return null;
    }
  }
};

/**
 * A session holds the derived key for the current master password, plus a
 * cache of keys for foreign salts (synced vaults). Never persisted.
 */
export const createSession = async (password, saltBytes = randomBytes(16), iterations = ITERATIONS) => {
  const { aesKey, verifier } = await deriveMaterial(password, saltBytes, iterations);
  const saltB64 = toB64(saltBytes);
  const keyCache = new Map([[`${iterations}:${saltB64}`, aesKey]]);
  return {
    password,
    saltB64,
    iterations,
    aesKey,
    hashString: `pbkdf2$${iterations}$${saltB64}$${toB64(verifier)}`,
    keyFor: async (iter, salt) => {
      const id = `${iter}:${salt}`;
      if (!keyCache.has(id)) {
        keyCache.set(id, (await deriveMaterial(password, fromB64(salt), iter)).aesKey);
      }
      return keyCache.get(id);
    }
  };
};

/** Create a brand-new master password. Returns { session, hashString }. */
export const setupMaster = async (password) => {
  const session = await createSession(password);
  return { session, hashString: session.hashString };
};

/**
 * Verify a master password against the stored hash.
 * Returns { session, hashString, migrated } or null if wrong.
 * For legacy hashes a fresh salted session is created (migrated = true).
 */
export const unlockMaster = async (password, storedHash) => {
  if (!storedHash) return null;
  if (isLegacyHash(storedHash)) {
    const legacy = await legacySha256Hex(password);
    if (!constantTimeEqual(enc.encode(legacy), enc.encode(storedHash))) return null;
    const session = await createSession(password);
    return { session, hashString: session.hashString, migrated: true };
  }
  const [, iterStr, saltB64, verifierB64] = storedHash.split('$');
  const iterations = Number(iterStr);
  if (!iterations || !saltB64 || !verifierB64) return null;
  const session = await createSession(password, fromB64(saltB64), iterations);
  const ok = constantTimeEqual(fromB64(session.hashString.split('$')[3]), fromB64(verifierB64));
  return ok ? { session, hashString: storedHash, migrated: false } : null;
};

export const encryptField = async (session, plaintext) => {
  if (!plaintext) return '';
  const iv = randomBytes(12);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, session.aesKey, enc.encode(plaintext)));
  return `v2:${session.iterations}:${session.saltB64}:${toB64(iv)}:${toB64(ct)}`;
};

/** Returns plaintext, or null if the field cannot be decrypted. */
export const decryptField = async (session, value) => {
  if (!value) return '';
  if (!isV2Field(value)) return legacyDecrypt(value, session.password);
  try {
    const [, iterStr, saltB64, ivB64, ctB64] = value.split(':');
    const key = await session.keyFor(Number(iterStr), saltB64);
    const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(ivB64) }, key, fromB64(ctB64));
    return dec.decode(pt);
  } catch {
    return null;
  }
};

const FIELDS = ['username', 'password', 'notes'];

/**
 * Decrypt a whole vault. Returns { plain: {id: {username,password,notes}},
 * migratedVault, needsSave } – migratedVault re-encrypts every legacy field
 * with AES-GCM under the current session.
 */
export const openVault = async (session, vault) => {
  const plain = {};
  let needsSave = false;
  const migratedVault = [];
  for (const entry of vault || []) {
    const p = {};
    const next = { ...entry };
    for (const f of FIELDS) {
      const value = entry[f];
      const text = await decryptField(session, value);
      p[f] = text === null ? '⚠️ Decryption Error' : text;
      if (value && !isV2Field(value) && text !== null) {
        next[f] = await encryptField(session, text);
        needsSave = true;
      }
    }
    plain[entry.id] = p;
    migratedVault.push(next);
  }
  return { plain, migratedVault, needsSave };
};

/** Cryptographically secure random password. */
export const generateSecurePassword = (length, charset) => {
  const out = [];
  const max = Math.floor(0x100000000 / charset.length) * charset.length; // avoid modulo bias
  const buf = new Uint32Array(1);
  while (out.length < length) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < max) out.push(charset[buf[0] % charset.length]);
  }
  return out.join('');
};

// New format:    "E2EE2_<iterations>.<saltB64>.<ivB64>.<cipherB64>"  (PBKDF2 + AES-256-GCM)
// Legacy format: "E2EE_<base64>"  (repeating-key XOR, read-only for old sync codes)
const SYNC_PREFIX = 'E2EE2_';
const LEGACY_SYNC_PREFIX = 'E2EE_';
export const MIN_SYNC_PASSPHRASE_LENGTH = 8;

export const isEncryptedSyncPayload = (text) =>
  typeof text === 'string' && (text.startsWith(SYNC_PREFIX) || text.startsWith(LEGACY_SYNC_PREFIX));

export const encryptSyncPayload = async (plaintext, passphrase) => {
  if (!passphrase || passphrase.length < MIN_SYNC_PASSPHRASE_LENGTH) {
    throw new Error(`Sync passphrase must be at least ${MIN_SYNC_PASSPHRASE_LENGTH} characters.`);
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const { aesKey } = await deriveMaterial(passphrase, salt, ITERATIONS);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, aesKey, enc.encode(plaintext)));
  return `${SYNC_PREFIX}${ITERATIONS}.${toB64(salt)}.${toB64(iv)}.${toB64(ct)}`;
};

/** Decrypts new and legacy sync payloads; unencrypted text is returned unchanged. */
export const decryptSyncPayload = async (text, passphrase) => {
  if (!isEncryptedSyncPayload(text)) return text;
  if (!passphrase) throw new Error('This sync file is encrypted. Enter the correct passphrase.');
  if (text.startsWith(SYNC_PREFIX)) {
    try {
      const [iterStr, saltB64, ivB64, ctB64] = text.slice(SYNC_PREFIX.length).split('.');
      const { aesKey } = await deriveMaterial(passphrase, fromB64(saltB64), Number(iterStr));
      const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(ivB64) }, aesKey, fromB64(ctB64));
      return dec.decode(pt);
    } catch {
      throw new Error('Decryption failed. Please check your passphrase.');
    }
  }
  try {
    const decoded = decodeURIComponent(escape(atob(text.slice(LEGACY_SYNC_PREFIX.length))));
    let result = '';
    for (let i = 0; i < decoded.length; i++) {
      result += String.fromCharCode(decoded.charCodeAt(i) ^ passphrase.charCodeAt(i % passphrase.length));
    }
    return result;
  } catch {
    throw new Error('Decryption failed. Please check your passphrase.');
  }
};
