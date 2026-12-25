/**
 * Shallow equality check for React.memo custom comparators.
 */
export function shallowEqualProps<T extends object>(prev: T, next: T): boolean {
  if (Object.is(prev, next)) return true;
  const prevKeys = Object.keys(prev) as (keyof T)[];
  const nextKeys = Object.keys(next) as (keyof T)[];
  if (prevKeys.length !== nextKeys.length) return false;
  for (let i = 0; i < prevKeys.length; i++) {
    const k = prevKeys[i];
    if (!Object.prototype.hasOwnProperty.call(next, k) || !Object.is(prev[k], next[k])) {
      return false;
    }
  }
  return true;
}
