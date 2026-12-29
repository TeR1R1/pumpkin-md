import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  convertHtmlToMarkdown,
  sanitizeImageUrl,
  sanitizeLinkUrl,
} from '../src/utils/htmlToMarkdown';
import {
  getCachedHtmlToMarkdown,
  loadHtmlToMarkdown,
  registerHtmlToMarkdown,
} from '../src/utils/htmlToMarkdownLoader';

const ROOT = path.resolve(import.meta.dirname, '..');

// --- 轻量 DOMParser 测试适配层（在无浏览器 DOM 的 Node 环境下还原 DOMParser 行为） ---

const VOID_TAGS = new Set([
  'AREA',
  'BASE',
  'BR',
  'COL',
  'EMBED',
  'HR',
  'IMG',
  'INPUT',
  'LINK',
  'META',
  'PARAM',
  'SOURCE',
  'TRACK',
  'WBR',
]);

interface MockNode {
  nodeType: number;
  nodeName: string;
  textContent: string;
  childNodes: MockNode[];
}

interface MockElement extends MockNode {
  attributes: Record<string, string>;
  checked?: boolean;
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, '\u00a0')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function createTextNode(text: string): MockNode {
  return {
    nodeType: 3,
    nodeName: '#text',
    textContent: decodeHtmlEntities(text),
    childNodes: [],
  };
}

function createCommentNode(text: string): MockNode {
  return {
    nodeType: 8,
    nodeName: '#comment',
    textContent: text,
    childNodes: [],
  };
}

function createElementNode(tagName: string, attrs: Record<string, string>): MockElement {
  const normalizedAttrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    normalizedAttrs[k.toLowerCase()] = decodeHtmlEntities(v);
  }
  const el: MockElement = {
    nodeType: 1,
    nodeName: tagName.toUpperCase(),
    attributes: normalizedAttrs,
    childNodes: [],
    checked: Object.prototype.hasOwnProperty.call(normalizedAttrs, 'checked'),
    get textContent(): string {
      return el.childNodes
        .filter((n) => n.nodeType !== 8)
        .map((n) => n.textContent)
        .join('');
    },
    getAttribute(name: string): string | null {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(normalizedAttrs, key)
        ? normalizedAttrs[key]
        : null;
    },
    hasAttribute(name: string): boolean {
      return Object.prototype.hasOwnProperty.call(normalizedAttrs, name.toLowerCase());
    },
  };
  return el;
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const name = match[1];
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = value;
  }
  return attrs;
}

function parseHtmlToMockBody(html: string): MockElement {
  const root = createElementNode('BODY', {});
  const stack: MockElement[] = [root];
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      stack[stack.length - 1].childNodes.push(createTextNode(html.slice(i)));
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].childNodes.push(createTextNode(html.slice(i, lt)));
    }

    if (html.startsWith('<!--', lt)) {
      const endComment = html.indexOf('-->', lt + 4);
      const closeIdx = endComment === -1 ? html.length : endComment + 3;
      const commentBody = endComment === -1 ? html.slice(lt + 4) : html.slice(lt + 4, endComment);
      stack[stack.length - 1].childNodes.push(createCommentNode(commentBody));
      i = closeIdx;
      continue;
    }

    let gt = -1;
    let quoteChar = '';
    for (let k = lt + 1; k < html.length; k++) {
      const ch = html[k];
      if (quoteChar) {
        if (ch === quoteChar) quoteChar = '';
      } else if (ch === '"' || ch === "'") {
        quoteChar = ch;
      } else if (ch === '>') {
        gt = k;
        break;
      }
    }
    if (gt === -1) {
      stack[stack.length - 1].childNodes.push(createTextNode(html.slice(lt)));
      break;
    }

    const token = html.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (!token || token.startsWith('!') || token.startsWith('?')) {
      continue;
    }

    if (token.startsWith('/')) {
      const closeTag = token.slice(1).trim().toUpperCase();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].nodeName === closeTag) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = token.endsWith('/');
    const cleanToken = selfClosing ? token.slice(0, -1).trim() : token;
    const spaceIdx = cleanToken.search(/\s/);
    const tagName = (spaceIdx === -1 ? cleanToken : cleanToken.slice(0, spaceIdx)).toUpperCase();
    const rawAttrs = spaceIdx === -1 ? '' : cleanToken.slice(spaceIdx + 1);
    const el = createElementNode(tagName, parseAttributes(rawAttrs));

    // 对 <script> / <style> 跳过其原始文本内容直至对应闭合标签
    if (tagName === 'SCRIPT' || tagName === 'STYLE') {
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
      const rest = html.slice(i);
      const m = closeRe.exec(rest);
      if (m) {
        el.childNodes.push(createTextNode(rest.slice(0, m.index)));
        i += m.index + m[0].length;
      }
      stack[stack.length - 1].childNodes.push(el);
      continue;
    }

    if (tagName === 'HTML' || tagName === 'BODY') {
      continue;
    }

    stack[stack.length - 1].childNodes.push(el);
    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
  }

  return root;
}

class MockDOMParser {
  parseFromString(html: string): { body: MockElement } {
    return { body: parseHtmlToMockBody(html) };
  }
}

const originalDomParserDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');

function installMockDomParser(): void {
  Object.defineProperty(globalThis, 'DOMParser', {
    value: MockDOMParser,
    configurable: true,
    writable: true,
  });
}

function restoreDomParser(): void {
  if (originalDomParserDescriptor) {
    Object.defineProperty(globalThis, 'DOMParser', originalDomParserDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'DOMParser');
  }
}

describe('htmlToMarkdown 零依赖富文本净化与转换引擎', () => {
  afterEach(() => {
    restoreDomParser();
    registerHtmlToMarkdown(null);
  });

  it('正确转换多级标题、段落、换行、行内样式、超链接与分隔线', () => {
    installMockDomParser();
    const html = `
      <h1><strong>一级标题</strong></h1>
      <h3>三级标题 <code>API</code></h3>
      <p>包含 <strong>粗体</strong>、<em>斜体</em>、<del>删除线</del>、<mark>高亮</mark> 与行内代码 <code>a \`b\` c</code>。</p>
      <p>第一行<br/>第二行与 <a href="https://example.com/docs?q=a(b)">官方文档</a></p>
      <hr />
    `;
    const res = convertHtmlToMarkdown(html, {
      plainText: '一级标题\n三级标题 API\n包含粗体斜体删除线高亮与行内代码',
    });

    assert.equal(res.triggered, true);
    assert.equal(
      res.markdown,
      [
        '# 一级标题',
        '',
        '### 三级标题 `API`',
        '',
        '包含 **粗体**、*斜体*、~~删除线~~、==高亮== 与行内代码 ``a `b` c``。',
        '',
        '第一行',
        '第二行与 [官方文档](https://example.com/docs?q=a%28b%29)',
        '',
        '---',
      ].join('\n')
    );
  });

  it('正确转换无序、有序（含 start）、嵌套列表、任务列表与嵌套引用块', () => {
    installMockDomParser();
    const html = `
      <ul>
        <li>父项一
          <ul>
            <li>子项 1.1</li>
          </ul>
        </li>
        <li><input type="checkbox" checked /> 已完成任务</li>
        <li><input type="checkbox" /> 待办任务</li>
      </ul>
      <ol start="3">
        <li>步骤三</li>
        <li>步骤四</li>
      </ol>
      <blockquote>
        <p>外层引用</p>
        <blockquote><p>内层引用</p></blockquote>
      </blockquote>
    `;
    const res = convertHtmlToMarkdown(html);
    assert.equal(res.triggered, true);
    assert.equal(
      res.markdown,
      [
        '- 父项一',
        '  - 子项 1.1',
        '- [x] 已完成任务',
        '- [ ] 待办任务',
        '',
        '3. 步骤三',
        '4. 步骤四',
        '',
        '> 外层引用',
        '>',
        '> > 内层引用',
      ].join('\n')
    );
  });

  it('正确转换带语言标识的围栏代码块并动态扩展反引号长度', () => {
    installMockDomParser();
    const html = `
      <pre><code class="language-typescript">const msg = "hello";
const fence = "\`\`\`";
console.log(msg, fence);</code></pre>
    `;
    const res = convertHtmlToMarkdown(html);
    assert.equal(res.triggered, true);
    assert.equal(
      res.markdown,
      [
        '````typescript',
        'const msg = "hello";',
        'const fence = "```";',
        'console.log(msg, fence);',
        '````',
      ].join('\n')
    );
  });

  it('正确转换规范化 GFM HTML 表格（含管道符转义、列对齐与列数补齐）', () => {
    installMockDomParser();
    const html = `
      <table>
        <thead>
          <tr>
            <th align="left">名称</th>
            <th style="text-align: center">表达式</th>
            <th align="right">耗时</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>规则 A</strong></td>
            <td>a | b</td>
            <td>12ms</td>
          </tr>
          <tr>
            <td>规则 B</td>
            <td>c</td>
          </tr>
        </tbody>
      </table>
    `;
    const res = convertHtmlToMarkdown(html);
    assert.equal(res.triggered, true);
    assert.equal(
      res.markdown,
      [
        '| 名称 | 表达式 | 耗时 |',
        '| :--- | :---: | ---: |',
        '| **规则 A** | a \\| b | 12ms |',
        '| 规则 B | c |  |',
      ].join('\n')
    );
  });

  it('兼容飞书、Notion 与微信公众号典型富文本片段并剥离冗余内联样式与追踪属性', () => {
    installMockDomParser();
    const html = `
      <!--StartFragment-->
      <div data-lark-html-role="root" data-record-id="rec_123" style="color: rgb(31, 35, 41);">
        <h2 data-block-id="blk_1" style="font-family: PingFang SC;">协作文档摘录</h2>
        <section style="margin: 0; padding: 8px;" data-spm="weixin_track">
          <span style="font-weight: 700; color: #333;">飞书加粗</span> 与
          <span style="font-style: italic;">斜体说明</span>
        </section>
        <div data-checked="true" data-block-id="blk_2">已完成 Notion 待办</div>
        <img src="data:image/svg+xml,<svg/>" data-src="https://mmbiz.qpic.cn/demo.png" alt="配图" />
      </div>
      <!--EndFragment-->
    `;
    const res = convertHtmlToMarkdown(html, {
      plainText: '协作文档摘录\n飞书加粗 与 斜体说明\n已完成 Notion 待办',
    });

    assert.equal(res.triggered, true);
    assert.match(res.markdown, /^## 协作文档摘录/m);
    assert.match(res.markdown, /\*\*飞书加粗\*\* 与 \*斜体说明\*/);
    assert.match(res.markdown, /- \[x\] 已完成 Notion 待办/);
    assert.match(res.markdown, /!\[配图\]\(https:\/\/mmbiz\.qpic\.cn\/demo\.png\)/);
    assert.doesNotMatch(res.markdown, /data-lark|data-block-id|PingFang|weixin_track|StartFragment/);
  });

  it('彻底清洗 XSS 标签、注释节点并拦截危险协议链接与图片', () => {
    installMockDomParser();
    const html = `
      <!-- malicious comment -->
      <script>alert("xss")</script>
      <style>body { display: none; }</style>
      <meta charset="utf-8" />
      <link rel="stylesheet" href="https://evil.test/a.css" />
      <noscript>fallback</noscript>
      <iframe src="https://evil.test/frame"></iframe>
      <p style="display: none">隐藏文本</p>
      <p>
        <a href="javascript:alert(1)">恶意链接一</a>
        <a href="  java\tscript:alert(2)">恶意链接二</a>
        <a href="vbscript:msgbox(1)">恶意链接三</a>
        <a href="data:text/html,<script>alert(3)</script>">恶意链接四</a>
        <a href="https://safe.example.com">安全链接</a>
      </p>
      <img src="javascript:alert(1)" alt="bad" />
      <img src="data:image/png;base64,AAAA" alt="data" />
      <img src="https://cdn.example.com/ok.png" alt="ok" />
    `;
    const res = convertHtmlToMarkdown(html);
    assert.equal(res.triggered, true);
    assert.doesNotMatch(res.markdown, /alert|xss|display|evil\.test|fallback|隐藏文本|javascript:|vbscript:|data:/i);
    assert.match(res.markdown, /恶意链接一/);
    assert.match(res.markdown, /\[安全链接\]\(https:\/\/safe\.example\.com\)/);
    assert.match(res.markdown, /!\[ok\]\(https:\/\/cdn\.example\.com\/ok\.png\)/);

    assert.equal(sanitizeLinkUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeLinkUrl('vbscript:foo'), null);
    assert.equal(sanitizeLinkUrl('data:text/html,<h1>x</h1>'), null);
    assert.equal(sanitizeLinkUrl('https://pumpkin.md/docs'), 'https://pumpkin.md/docs');
    assert.equal(sanitizeImageUrl('data:image/png;base64,abc'), null);
    assert.equal(sanitizeImageUrl('https://img.example.com/a.webp'), 'https://img.example.com/a.webp');
  });

  it('面对超大剪贴板载荷、超深嵌套 DOM 与过多节点时安全降级为未触发且不抛异常', () => {
    installMockDomParser();

    // 1. 超大载荷直接降级
    const oversized = `<p><strong>${'a'.repeat(500)}</strong></p>`;
    assert.deepEqual(convertHtmlToMarkdown(oversized, { maxInputChars: 100 }), {
      triggered: false,
      markdown: '',
    });

    // 2. 超深嵌套 DOM 安全降级
    const deepOpen = '<div>'.repeat(60);
    const deepClose = '</div>'.repeat(60);
    const deepHtml = `${deepOpen}<strong>深层文本</strong>${deepClose}`;
    assert.deepEqual(convertHtmlToMarkdown(deepHtml, { maxDepth: 20 }), {
      triggered: false,
      markdown: '',
    });

    // 3. 节点数超限安全降级
    const manyNodes = `<ul>${'<li>item</li>'.repeat(60)}</ul>`;
    assert.deepEqual(convertHtmlToMarkdown(manyNodes, { maxNodes: 30 }), {
      triggered: false,
      markdown: '',
    });
  });

  it('当转换结果与规范化 text/plain 无实质语义差异或缺少 DOMParser 时静默回退', () => {
    installMockDomParser();
    const styledPlain = '<span style="font-family: Consolas; color: #ccc;">const x = 1;</span>';
    assert.deepEqual(convertHtmlToMarkdown(styledPlain, { plainText: 'const x = 1;' }), {
      triggered: false,
      markdown: '',
    });

    restoreDomParser();
    assert.deepEqual(convertHtmlToMarkdown('<h1>标题</h1>', { plainText: '标题' }), {
      triggered: false,
      markdown: '',
    });
  });

  it('htmlToMarkdownLoader 缓存模块级 Promise 且主包剪贴板钩子不静态导入 htmlToMarkdown', async () => {
    const clipboardSrc = fs.readFileSync(
      path.join(ROOT, 'src/hooks/dualLayerInteractions/useDualLayerClipboard.ts'),
      'utf8'
    );
    assert.doesNotMatch(
      clipboardSrc,
      /^import\s+(?!type\b).*from\s+['"]\.\.\/\.\.\/utils\/htmlToMarkdown['"]/m
    );
    assert.match(clipboardSrc, /from\s+['"]\.\.\/\.\.\/utils\/htmlToMarkdownLoader['"]/);

    const p1 = loadHtmlToMarkdown();
    const p2 = loadHtmlToMarkdown();
    assert.strictEqual(p1, p2, 'loadHtmlToMarkdown 必须缓存模块级 Promise');
    const mod = await p1;
    assert.equal(typeof mod.convertHtmlToMarkdown, 'function');
    assert.strictEqual(getCachedHtmlToMarkdown(), mod);
  });
});
