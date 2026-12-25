/**
 * Safely extract a human-readable error message from an unknown caught value.
 * Handles Error instances, plain objects with a string `message` field, strings,
 * and falls back to `fallback` (or `String(err)`) when no message is available.
 */
export function getErrorMessage(err: unknown, fallback = ''): string {
  if (err instanceof Error) {
    return err.message || fallback;
  }
  if (typeof err === 'string') {
    return err || fallback;
  }
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.length > 0) {
      return msg;
    }
  }
  return fallback;
}

/**
 * Safely extract the `name` property (e.g. `'AbortError'`, `'NotFoundError'`)
 * from an unknown caught error value.
 */
export function getErrorName(err: unknown): string | undefined {
  if (err instanceof Error) {
    return err.name;
  }
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = (err as { name?: unknown }).name;
    if (typeof name === 'string') {
      return name;
    }
  }
  return undefined;
}
