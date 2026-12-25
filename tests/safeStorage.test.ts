import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  isQuotaExceededError,
  resetSafeStorageLogThrottleForTests,
  safeGetItem,
  safeGetJSON,
  safeGetStorageKeys,
  safeRemoveItem,
  safeSetItem,
  safeSetJSON,
} from '../src/utils/safeStorage';

class MockStorage implements Storage {
  private map = new Map<string, string>();
  public throwOnSet: Error | null = null;
  public throwOnGet: Error | null = null;
  public throwOnRemove: Error | null = null;

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    if (this.throwOnGet) throw this.throwOnGet;
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    if (this.throwOnRemove) throw this.throwOnRemove;
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw this.throwOnSet;
    this.map.set(key, String(value));
  }
}

describe('safeStorage', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );
  const originalWarn = console.warn;
  let mockStorage: MockStorage;
  let warnCalls: unknown[][];

  beforeEach(() => {
    resetSafeStorageLogThrottleForTests();
    mockStorage = new MockStorage();
    warnCalls = [];
    console.warn = (...args: unknown[]) => {
      warnCalls.push(args);
    };
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: mockStorage,
    });
  });

  afterEach(() => {
    console.warn = originalWarn;
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it('reads, writes, removes strings and JSON values safely', () => {
    assert.equal(safeGetItem('missing'), null);
    assert.equal(safeSetItem('theme', 'dark'), true);
    assert.equal(safeGetItem('theme'), 'dark');
    assert.equal(safeRemoveItem('theme'), true);
    assert.equal(safeGetItem('theme'), null);

    assert.equal(safeSetJSON('prefs', { fontSize: 19, tags: ['a', 'b'] }), true);
    assert.deepEqual(safeGetJSON('prefs', { fontSize: 14, tags: [] }), {
      fontSize: 19,
      tags: ['a', 'b'],
    });
    assert.equal(warnCalls.length, 0);
  });

  it('falls back and logs a throttled warning when JSON is malformed', () => {
    mockStorage.setItem('broken_json', '{invalid');
    const fallback = { ok: false };
    assert.deepEqual(safeGetJSON('broken_json', fallback), fallback);
    assert.equal(warnCalls.length, 1);
    assert.match(String(warnCalls[0][0]), /\[safeStorage\] localStorage\.parseJSON 失败/);

    // Repeated read within cooldown is throttled
    assert.deepEqual(safeGetJSON('broken_json', fallback), fallback);
    assert.equal(warnCalls.length, 1);
  });

  it('isolates QuotaExceededError on setItem and throttles duplicate warnings', () => {
    const quotaErr = new Error('Storage quota exceeded');
    quotaErr.name = 'QuotaExceededError';
    mockStorage.throwOnSet = quotaErr;

    assert.equal(isQuotaExceededError(quotaErr), true);
    assert.equal(safeSetItem('teriri_doc_cache:/big.md', 'x'.repeat(2048)), false);
    assert.equal(warnCalls.length, 1);
    assert.match(String(warnCalls[0][0]), /配额超限 \(QuotaExceededError\)/);

    // Second write to the same key within cooldown does not flood console
    assert.equal(safeSetItem('teriri_doc_cache:/big.md', 'y'.repeat(1024)), false);
    assert.equal(warnCalls.length, 1);

    // Different key still gets logged once
    assert.equal(safeSetItem('teriri_other_key', 'z'), false);
    assert.equal(warnCalls.length, 2);
  });

  it('handles restricted/SecurityError localStorage getter gracefully', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Access denied');
        err.name = 'SecurityError';
        throw err;
      },
    });

    assert.equal(safeGetItem('any_key'), null);
    assert.equal(safeSetItem('any_key', 'val'), false);
    assert.equal(safeRemoveItem('any_key'), false);
    assert.deepEqual(safeGetStorageKeys('teriri_'), []);
    assert.ok(warnCalls.length >= 1);
  });

  it('lists storage keys with optional prefix filtering', () => {
    safeSetItem('teriri_doc_cache:/a.md', '1');
    safeSetItem('teriri_doc_cache:/b.md', '2');
    safeSetItem('other_key', '3');

    assert.deepEqual(safeGetStorageKeys('teriri_doc_cache:').sort(), [
      'teriri_doc_cache:/a.md',
      'teriri_doc_cache:/b.md',
    ]);
    assert.equal(safeGetStorageKeys().length, 3);
  });
});
