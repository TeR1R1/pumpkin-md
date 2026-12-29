/**
 * HTTP 协商缓存弱 ETag 生成与 If-None-Match 匹配工具（供静态资源与文本文件读取共享）。
 */

export function buildWeakEtag(size: number, mtimeMs: number): string {
  const sizeHex = Math.max(0, Math.trunc(size)).toString(16);
  const mtimeHex = Math.max(0, Math.trunc(mtimeMs)).toString(16);
  return `W/"${sizeHex}-${mtimeHex}"`;
}

function normalizeWeakEtagToken(token: string): string {
  const trimmed = token.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/')
    ? trimmed.slice(2).trim()
    : trimmed;
}

export function ifNoneMatchMatches(
  header: string | string[] | undefined,
  currentEtag: string
): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  const currentOpaque = normalizeWeakEtagToken(currentEtag);
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === '*') return true;
    if (normalizeWeakEtagToken(token) === currentOpaque) {
      return true;
    }
  }
  return false;
}
