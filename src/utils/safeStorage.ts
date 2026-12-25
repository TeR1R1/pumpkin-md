const DEFAULT_WARN_COOLDOWN_MS = 10_000;
const MAX_THROTTLE_ENTRIES = 200;

const lastWarnAtByKey = new Map<string, number>();

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return (
    candidate.name === 'QuotaExceededError' ||
    candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

function getErrorSummary(err: unknown): { name: string; message: string } {
  if (err instanceof Error) {
    return { name: err.name || 'Error', message: err.message || String(err) };
  }
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name?: unknown }).name || 'UnknownError');
    const message =
      'message' in err ? String((err as { message?: unknown }).message || '') : String(err);
    return { name, message };
  }
  return { name: 'UnknownError', message: String(err) };
}

function warnThrottled(
  op: string,
  key: string,
  err: unknown,
  detail?: Record<string, unknown>,
  cooldownMs = DEFAULT_WARN_COOLDOWN_MS
): void {
  const { name, message } = getErrorSummary(err);
  const throttleKey = `${op}:${key}:${name}`;
  const now = Date.now();
  const prev = lastWarnAtByKey.get(throttleKey);
  if (prev !== undefined && now - prev < cooldownMs) {
    return;
  }
  if (lastWarnAtByKey.size >= MAX_THROTTLE_ENTRIES) {
    for (const [k, ts] of lastWarnAtByKey.entries()) {
      if (now - ts >= cooldownMs) {
        lastWarnAtByKey.delete(k);
      }
    }
    if (lastWarnAtByKey.size >= MAX_THROTTLE_ENTRIES) {
      lastWarnAtByKey.clear();
    }
  }
  lastWarnAtByKey.set(throttleKey, now);

  if (isQuotaExceededError(err)) {
    console.warn(`[safeStorage] localStorage.${op} 配额超限 (${name})`, {
      key,
      ...detail,
      message,
    });
    return;
  }

  console.warn(`[safeStorage] localStorage.${op} 失败 (${name})`, {
    key,
    ...detail,
    message,
  });
}

function getLocalStorageSafely(op: string, key: string): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    const storage = globalThis.localStorage;
    return storage ?? null;
  } catch (err) {
    warnThrottled(op, key, err);
    return null;
  }
}

export function safeGetItem(key: string): string | null {
  const storage = getLocalStorageSafely('getItem', key);
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch (err) {
    warnThrottled('getItem', key, err);
    return null;
  }
}

export function safeSetItem(key: string, value: string): boolean {
  const storage = getLocalStorageSafely('setItem', key);
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch (err) {
    warnThrottled('setItem', key, err, { valueLength: value.length });
    return false;
  }
}

export function safeRemoveItem(key: string): boolean {
  const storage = getLocalStorageSafely('removeItem', key);
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch (err) {
    warnThrottled('removeItem', key, err);
    return false;
  }
}

export function safeGetJSON<T>(key: string, fallback: T): T {
  const raw = safeGetItem(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    warnThrottled('parseJSON', key, err);
    return fallback;
  }
}

export function safeSetJSON(key: string, value: unknown): boolean {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch (err) {
    warnThrottled('stringifyJSON', key, err);
    return false;
  }
  return safeSetItem(key, serialized);
}

export function safeGetStorageKeys(prefix?: string): string[] {
  const storage = getLocalStorageSafely('keys', prefix || '*');
  if (!storage) return [];
  const keys: string[] = [];
  try {
    const len = storage.length;
    for (let i = 0; i < len; i++) {
      const k = storage.key(i);
      if (k !== null && (!prefix || k.startsWith(prefix))) {
        keys.push(k);
      }
    }
  } catch (err) {
    warnThrottled('keys', prefix || '*', err);
  }
  return keys;
}

// Backwards-compatible aliases for hooks migrated from PR #25
export const safeGetStorageItem = safeGetItem;
export const safeSetStorageItem = safeSetItem;

export function resetSafeStorageLogThrottleForTests(): void {
  lastWarnAtByKey.clear();
}
