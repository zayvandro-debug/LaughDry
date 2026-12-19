/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface RateLimitRecord {
  attempts: number;
  firstAttemptAt: number;
  lockedUntil: number | null;
  lockoutMultiplier: number;
}

export interface RateLimitStatus {
  allowed: boolean;
  remainingSeconds: number;
  attempts: number;
  lockedUntil: number | null;
}

const STORAGE_PREFIX = 'laughdry_auth_rl_';
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_LOCKOUT_MS = 60_000;
const DEFAULT_WINDOW_MS = 15 * 60_000;
const MAX_LOCKOUT_MS = 15 * 60_000;

const memoryFallbackStore = new Map<string, string>();

function readRaw(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // ignore storage errors
  }
  return memoryFallbackStore.get(key) ?? null;
}

function writeRaw(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      return;
    }
  } catch {
    // ignore storage errors
  }
  memoryFallbackStore.set(key, value);
}

function removeRaw(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
      return;
    }
  } catch {
    // ignore storage errors
  }
  memoryFallbackStore.delete(key);
}

function getStorageKey(scope: string): string {
  const normalized = (scope || 'default').toLowerCase().replace(/[^a-z0-9:._-]/g, '_');
  return `${STORAGE_PREFIX}${normalized}`;
}

function loadRecord(scope: string, now: number): RateLimitRecord {
  const raw = readRaw(getStorageKey(scope));
  if (!raw) {
    return { attempts: 0, firstAttemptAt: now, lockedUntil: null, lockoutMultiplier: 1 };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<RateLimitRecord>;
    return {
      attempts: Number(parsed.attempts) || 0,
      firstAttemptAt: Number(parsed.firstAttemptAt) || now,
      lockedUntil: typeof parsed.lockedUntil === 'number' ? parsed.lockedUntil : null,
      lockoutMultiplier: Math.max(1, Number(parsed.lockoutMultiplier) || 1),
    };
  } catch {
    return { attempts: 0, firstAttemptAt: now, lockedUntil: null, lockoutMultiplier: 1 };
  }
}

export function checkRateLimit(scope: string, now: number = Date.now()): RateLimitStatus {
  const record = loadRecord(scope, now);

  if (record.lockedUntil && now < record.lockedUntil) {
    const remainingSeconds = Math.max(1, Math.ceil((record.lockedUntil - now) / 1000));
    return {
      allowed: false,
      remainingSeconds,
      attempts: record.attempts,
      lockedUntil: record.lockedUntil,
    };
  }

  // If lockout expired or attempt window expired, allow cleanly
  if (record.lockedUntil && now >= record.lockedUntil) {
    const cooled: RateLimitRecord = {
      attempts: 0,
      firstAttemptAt: now,
      lockedUntil: null,
      lockoutMultiplier: record.lockoutMultiplier,
    };
    writeRaw(getStorageKey(scope), JSON.stringify(cooled));
    return { allowed: true, remainingSeconds: 0, attempts: 0, lockedUntil: null };
  }

  if (now - record.firstAttemptAt > DEFAULT_WINDOW_MS) {
    removeRaw(getStorageKey(scope));
    return { allowed: true, remainingSeconds: 0, attempts: 0, lockedUntil: null };
  }

  return {
    allowed: true,
    remainingSeconds: 0,
    attempts: record.attempts,
    lockedUntil: null,
  };
}

export function recordFailedAttempt(
  scope: string,
  now: number = Date.now(),
  maxAttempts: number = DEFAULT_MAX_ATTEMPTS
): RateLimitStatus {
  const currentStatus = checkRateLimit(scope, now);
  if (!currentStatus.allowed) {
    return currentStatus;
  }

  const record = loadRecord(scope, now);
  const nextAttempts = (now - record.firstAttemptAt > DEFAULT_WINDOW_MS ? 0 : record.attempts) + 1;
  const firstAttemptAt = nextAttempts === 1 ? now : record.firstAttemptAt;

  if (nextAttempts >= maxAttempts) {
    const lockoutMs = Math.min(DEFAULT_BASE_LOCKOUT_MS * record.lockoutMultiplier, MAX_LOCKOUT_MS);
    const lockedUntil = now + lockoutMs;
    const nextRecord: RateLimitRecord = {
      attempts: nextAttempts,
      firstAttemptAt,
      lockedUntil,
      lockoutMultiplier: Math.min(record.lockoutMultiplier * 2, 16),
    };
    writeRaw(getStorageKey(scope), JSON.stringify(nextRecord));
    return {
      allowed: false,
      remainingSeconds: Math.max(1, Math.ceil(lockoutMs / 1000)),
      attempts: nextAttempts,
      lockedUntil,
    };
  }

  const nextRecord: RateLimitRecord = {
    attempts: nextAttempts,
    firstAttemptAt,
    lockedUntil: null,
    lockoutMultiplier: record.lockoutMultiplier,
  };
  writeRaw(getStorageKey(scope), JSON.stringify(nextRecord));
  return {
    allowed: true,
    remainingSeconds: 0,
    attempts: nextAttempts,
    lockedUntil: null,
  };
}

export function resetRateLimit(scope: string): void {
  removeRaw(getStorageKey(scope));
}

export function formatLockoutMessage(remainingSeconds: number): string {
  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;
  const timeText = mins > 0 ? `${mins} menit ${secs} detik` : `${secs} detik`;
  return `Terlalu banyak percobaan login gagal. Demi keamanan akun, coba lagi dalam ${timeText}.`;
}
