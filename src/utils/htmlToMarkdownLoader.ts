type HtmlToMarkdownModule = typeof import('./htmlToMarkdown');

let htmlToMarkdownPromise: Promise<HtmlToMarkdownModule> | null = null;
let cachedHtmlToMarkdown: HtmlToMarkdownModule | null = null;

/**
 * 按需异步加载 `htmlToMarkdown` 转换引擎，并在模块级缓存 Promise 与已解析模块。
 */
export function loadHtmlToMarkdown(): Promise<HtmlToMarkdownModule> {
  if (cachedHtmlToMarkdown) {
    return Promise.resolve(cachedHtmlToMarkdown);
  }
  if (!htmlToMarkdownPromise) {
    htmlToMarkdownPromise = import('./htmlToMarkdown')
      .then((mod) => {
        cachedHtmlToMarkdown = mod;
        return mod;
      })
      .catch((err) => {
        htmlToMarkdownPromise = null;
        throw err;
      });
  }
  return htmlToMarkdownPromise;
}

export function getCachedHtmlToMarkdown(): HtmlToMarkdownModule | null {
  return cachedHtmlToMarkdown;
}

export function registerHtmlToMarkdown(mod: HtmlToMarkdownModule | null): void {
  cachedHtmlToMarkdown = mod;
  if (!mod) {
    htmlToMarkdownPromise = null;
  }
}
