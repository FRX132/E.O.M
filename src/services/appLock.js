// App lock password check and retry throttle. The lock gates access to the UI;
// it does not encrypt app data (only the password vault is encrypted).

import { setupMaster, unlockMaster } from './vaultCrypto';

export const MIN_APP_PASSWORD_LENGTH = 6;
export const FREE_ATTEMPTS = 5;
const BASE_DELAY_MS = 30 * 1000;
const MAX_DELAY_MS = 15 * 60 * 1000;
const THROTTLE_KEY = 'eom_lock_throttle';

const now = () => Date.now();

const readThrottle = () => {
  try {
    const t = JSON.parse(localStorage.getItem(THROTTLE_KEY) || '{}');
    return { failures: Number(t.failures) || 0, lockedUntil: Number(t.lockedUntil) || 0 };
  } catch {
    return { failures: 0, lockedUntil: 0 };
  }
};

const writeThrottle = (t) => {
  try { localStorage.setItem(THROTTLE_KEY, JSON.stringify(t)); } catch { /* ignore */ }
};

/** Milliseconds until the next attempt is allowed (0 = allowed now). */
export const getLockoutRemaining = () => Math.max(0, readThrottle().lockedUntil - now());

/** Record a wrong password. After FREE_ATTEMPTS the wait doubles each time (30 s … 15 min). */
export const registerFailedAttempt = () => {
  const t = readThrottle();
  const failures = t.failures + 1;
  let lockedUntil = t.lockedUntil;
  if (failures >= FREE_ATTEMPTS) {
    const delay = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (failures - FREE_ATTEMPTS));
    lockedUntil = now() + delay;
  }
  writeThrottle({ failures, lockedUntil });
  return { failures, remainingAttempts: Math.max(0, FREE_ATTEMPTS - failures), lockedForMs: Math.max(0, lockedUntil - now()) };
};

export const resetFailedAttempts = () => writeThrottle({ failures: 0, lockedUntil: 0 });

/** Create the stored hash for a new app password. */
export const createAppLockHash = async (password) => {
  if (!password || password.length < MIN_APP_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_APP_PASSWORD_LENGTH} characters.`);
  }
  const { hashString } = await setupMaster(password);
  return hashString;
};

const constantTimeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/**
 * Check a password.
 *   appLockHash    – stored PBKDF2 hash (normal case)
 *   legacyPassword – plaintext from old versions (profile.password), only used
 *                    when no hash exists yet; on success a hash is returned so
 *                    the caller can store it and delete the plaintext.
 * Returns { ok, newHash }.
 */
export const verifyAppPassword = async (password, { appLockHash, legacyPassword } = {}) => {
  if (!password) return { ok: false };
  if (appLockHash) {
    const result = await unlockMaster(password, appLockHash);
    return { ok: !!result };
  }
  if (legacyPassword && constantTimeEqual(password, legacyPassword)) {
    const newHash = (await setupMaster(password)).hashString;
    return { ok: true, newHash };
  }
  return { ok: false };
};

export const formatWait = (ms) => {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
};
