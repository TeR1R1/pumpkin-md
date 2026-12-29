/**
 * 跨端无 DOM / 无 Node 专有 API 依赖的搜索摘要构造纯函数：
 * 供前端 searchHelpers 与服务端 server/searchExecutor 共同复用。
 */

export interface SearchSnippetResult {
  snippet: string;
  matchStartInSnippet: number;
  matchLengthInSnippet: number;
}

export function buildSnippet(
  lineText: string,
  colIdx: number,
  matchLen: number
): SearchSnippetResult {
  const maxLen = 140;
  const clampedMatchLen = Math.max(1, Math.min(matchLen, lineText.length - colIdx));
  if (lineText.length <= maxLen) {
    return {
      snippet: lineText,
      matchStartInSnippet: colIdx,
      matchLengthInSnippet: clampedMatchLen,
    };
  }
  const contextBefore = 42;
  const sliceStart = Math.max(0, colIdx - contextBefore);
  const sliceEnd = Math.min(lineText.length, sliceStart + maxLen);
  const prefix = sliceStart > 0 ? '…' : '';
  const suffix = sliceEnd < lineText.length ? '…' : '';
  const body = lineText.slice(sliceStart, sliceEnd);
  const startInSnippet = prefix.length + (colIdx - sliceStart);
  const lenInSnippet = Math.min(clampedMatchLen, body.length - (colIdx - sliceStart));
  return {
    snippet: `${prefix}${body}${suffix}`,
    matchStartInSnippet: startInSnippet,
    matchLengthInSnippet: Math.max(1, lenInSnippet),
  };
}
