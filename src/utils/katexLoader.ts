export interface KatexRenderResult {
  html: string | null;
  error: string | null;
}

type KatexModule = typeof import('katex');

let katexPromise: Promise<KatexModule> | null = null;
let loadedKatex: KatexModule | null = null;

const KATEX_CACHE_MAX = 500;
const katexRenderCache = new Map<string, KatexRenderResult>();

/**
 * Dynamically loads KaTeX runtime and CSS ONLY when a document actually renders
 * a math formula ($...$ or $$...$$), ensuring zero initial bundle overhead for plain Markdown.
 */
export async function loadKatex(): Promise<KatexModule> {
  if (loadedKatex) return loadedKatex;
  if (!katexPromise) {
    const imports: Promise<unknown>[] = [import('katex')];
    if (typeof document !== 'undefined') {
      imports.push(import('katex/dist/katex.min.css'));
    }
    katexPromise = Promise.all(imports).then(([mod]) => {
      const resolved = (mod as unknown as { default?: KatexModule }).default || (mod as KatexModule);
      loadedKatex = resolved;
      return resolved;
    });
  }
  return katexPromise;
}

export function getCachedKatexRender(
  expr: string,
  displayMode: boolean
): KatexRenderResult | undefined {
  const key = `${displayMode ? 'D' : 'I'}:${expr}`;
  return katexRenderCache.get(key);
}

export async function renderKatexFormula(
  expr: string,
  displayMode: boolean
): Promise<KatexRenderResult> {
  const trimmed = expr.trim();
  if (!trimmed) {
    return { html: null, error: '空公式' };
  }
  const key = `${displayMode ? 'D' : 'I'}:${trimmed}`;
  const cached = katexRenderCache.get(key);
  if (cached) return cached;

  try {
    const katex = await loadKatex();
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 500,
      maxExpand: 300,
    });
    const res: KatexRenderResult = { html, error: null };
    if (katexRenderCache.size >= KATEX_CACHE_MAX) {
      const oldest = katexRenderCache.keys().next().value;
      if (oldest !== undefined) katexRenderCache.delete(oldest);
    }
    katexRenderCache.set(key, res);
    return res;
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, '') : '公式语法错误';
    const res: KatexRenderResult = { html: null, error: message };
    if (katexRenderCache.size >= KATEX_CACHE_MAX) {
      const oldest = katexRenderCache.keys().next().value;
      if (oldest !== undefined) katexRenderCache.delete(oldest);
    }
    katexRenderCache.set(key, res);
    return res;
  }
}
