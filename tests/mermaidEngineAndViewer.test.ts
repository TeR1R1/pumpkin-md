import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ColorPresetId } from '../src/types/editor';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme/palettes';
import {
  MERMAID_CACHE_MAX,
  allocateMermaidRenderId,
  buildMermaidRuntimeConfig,
  buildMermaidThemeVariables,
  clearMermaidRenderCache,
  getMermaidRenderCacheKey,
  renderMermaidDiagram,
  resolveMermaidPreviewFrame,
  sanitizeMermaidSvg,
} from '../src/utils/mermaidLoader';
import {
  normalizeCodeLanguage,
  tokenizeCodeLine,
} from '../src/utils/codeSyntaxTokenizer';
import {
  extractLineRichPreviewItems,
  extractMermaidFenceBlocks,
} from '../src/utils/richBlockHelpers';
import {
  buildStandaloneHtml,
  extractMermaidBlocks,
} from '../src/workspace/htmlExport';
import {
  CARD_PREF_MAPPING,
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import { clampMermaidZoom } from '../src/components/optical/MermaidOpticalViewerDialog';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Mermaid 引擎加载器、安全清理与 8 套语义色板映射', () => {
  it('动态映射 DARK_PALETTES 与 LIGHT_PALETTES 全部 8 套色板并默认启用 strict 安全模式', () => {
    const presets: ColorPresetId[] = ['aistudio', 'aurora', 'editorial', 'mono'];

    for (const preset of presets) {
      const darkCfg = buildMermaidRuntimeConfig(true, preset);
      const lightCfg = buildMermaidRuntimeConfig(false, preset);

      assert.equal(darkCfg.securityLevel, 'strict');
      assert.equal(darkCfg.startOnLoad, false);
      assert.equal(darkCfg.suppressErrorRendering, true);
      assert.equal(darkCfg.themeVariables.darkMode, true);
      assert.equal(darkCfg.themeVariables.background, '#131314');
      assert.equal(darkCfg.themeVariables.primaryColor, '#1E1F20');
      assert.equal(darkCfg.themeVariables.primaryTextColor, DARK_PALETTES[preset].text);
      assert.equal(darkCfg.themeVariables.primaryBorderColor, DARK_PALETTES[preset].heading);

      assert.equal(lightCfg.securityLevel, 'strict');
      assert.equal(lightCfg.themeVariables.darkMode, false);
      assert.equal(lightCfg.themeVariables.background, '#F8FAFD');
      assert.equal(lightCfg.themeVariables.primaryColor, '#FFFFFF');
      assert.equal(lightCfg.themeVariables.primaryTextColor, LIGHT_PALETTES[preset].text);
      assert.equal(lightCfg.themeVariables.primaryBorderColor, LIGHT_PALETTES[preset].heading);
    }

    // 不同色板的主边框色与文字色随预设变化而非硬编码单一配色
    const darkAi = buildMermaidThemeVariables(true, 'aistudio');
    const darkAurora = buildMermaidThemeVariables(true, 'aurora');
    const lightEditorial = buildMermaidThemeVariables(false, 'editorial');
    assert.notEqual(darkAi.primaryBorderColor, darkAurora.primaryBorderColor);
    assert.notEqual(darkAi.background, lightEditorial.background);
  });

  it('sanitizeMermaidSvg 拦截脚本注入、危险标签、内联事件与危险协议', () => {
    const dirtySvg = `
      <div>prefix</div>
      <svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 100 40">
        <script>alert('xss')</script>
        <iframe src="https://evil.example"></iframe>
        <a xlink:href="javascript:alert(2)" onclick="steal()">
          <rect x="0" y="0" width="100" height="40" onmouseover="bad()" />
          <text x="10" y="20">Safe Node</text>
        </a>
      </svg>
      <script>evilTail()</script>
    `;
    const cleaned = sanitizeMermaidSvg(dirtySvg);

    assert.ok(cleaned.startsWith('<svg'));
    assert.ok(cleaned.endsWith('</svg>'));
    assert.doesNotMatch(cleaned, /<script/i);
    assert.doesNotMatch(cleaned, /<iframe/i);
    assert.doesNotMatch(cleaned, /\bonload\s*=/i);
    assert.doesNotMatch(cleaned, /\bonclick\s*=/i);
    assert.doesNotMatch(cleaned, /\bonmouseover\s*=/i);
    assert.doesNotMatch(cleaned, /javascript:/i);
    assert.match(cleaned, /Safe Node/);

    assert.equal(sanitizeMermaidSvg('not an svg'), '');
    assert.equal(sanitizeMermaidSvg(''), '');
  });

  it('resolveMermaidPreviewFrame 在语法编辑中途失败时保留上一帧有效 SVG 且不闪烁', () => {
    const validSvg = '<svg><text>v1</text></svg>';
    const okFrame = resolveMermaidPreviewFrame(null, { svg: validSvg, error: null });
    assert.deepEqual(okFrame, { svg: validSvg, error: null, isStale: false });

    const staleFrame = resolveMermaidPreviewFrame(validSvg, {
      svg: null,
      error: 'Syntax error in text',
    });
    assert.equal(staleFrame.svg, validSvg);
    assert.equal(staleFrame.isStale, true);
    assert.equal(staleFrame.error, 'Syntax error in text');

    const freshFail = resolveMermaidPreviewFrame(null, {
      svg: null,
      error: 'Parse error',
    });
    assert.equal(freshFail.svg, null);
    assert.equal(freshFail.isStale, false);
    assert.equal(freshFail.error, 'Parse error');
  });

  it('renderMermaidDiagram 支持依赖注入渲染、安全清理、唯一 ID 分配与错误容错', async () => {
    clearMermaidRenderCache();
    assert.equal(MERMAID_CACHE_MAX, 200);

    const id1 = allocateMermaidRenderId();
    const id2 = allocateMermaidRenderId();
    assert.notEqual(id1, id2);
    assert.notEqual(
      getMermaidRenderCacheKey('graph TD\nA-->B', true, 'aistudio'),
      getMermaidRenderCacheKey('graph TD\nA-->B', false, 'aistudio')
    );

    const emptyRes = await renderMermaidDiagram('   ', {
      darkMode: true,
      colorPreset: 'aistudio',
    });
    assert.equal(emptyRes.svg, null);
    assert.ok(emptyRes.error);

    const okRes = await renderMermaidDiagram('graph TD\n  A[开始] --> B[结束]', {
      darkMode: true,
      colorPreset: 'aurora',
      customRenderer: async (_src, cfg) => {
        assert.equal(cfg.securityLevel, 'strict');
        assert.equal(cfg.themeVariables.primaryBorderColor, DARK_PALETTES.aurora.heading);
        return '<svg onclick="evil()"><g><text>开始</text></g></svg>';
      },
    });
    assert.equal(okRes.error, null);
    assert.ok(okRes.svg?.includes('开始'));
    assert.doesNotMatch(okRes.svg ?? '', /onclick=/i);

    const errRes = await renderMermaidDiagram('graph TD\n  A -->', {
      darkMode: false,
      colorPreset: 'mono',
      customRenderer: async () => {
        throw new Error('Lexical error on line 2');
      },
    });
    assert.equal(errRes.svg, null);
    assert.match(errRes.error ?? '', /Lexical error/);
  });
});

describe('Mermaid 语法分词与编辑态围栏提取', () => {
  it('normalizeCodeLanguage 正确识别 mermaid 与 mmd 别名并实现 1:1 字符保留分词', () => {
    assert.equal(normalizeCodeLanguage('mermaid'), 'mermaid');
    assert.equal(normalizeCodeLanguage('MERMAID'), 'mermaid');
    assert.equal(normalizeCodeLanguage('mmd'), 'mermaid');

    const sampleLines = [
      '%%{init: {"theme": "base"}}%%',
      '%% 流程图注释',
      'flowchart TD',
      '  A[用户输入] -->|校验通过| B(渲染矢量 SVG)',
      '  participant Alice as 用户',
      '  Alice->>Bob: 请求图表 200',
    ];

    for (const line of sampleLines) {
      const tokens = tokenizeCodeLine(line, 'mermaid');
      assert.equal(
        tokens.map((t) => t.text).join(''),
        line,
        `分词必须严格保持 1:1 字符拼合: ${line}`
      );
    }

    const headerTokens = tokenizeCodeLine('flowchart TD', 'mermaid');
    assert.ok(headerTokens.some((t) => t.type === 'keyword' && t.text === 'flowchart'));
    assert.ok(headerTokens.some((t) => t.type === 'type' && t.text === 'TD'));

    const edgeTokens = tokenizeCodeLine('A[开始] -->|通过| B(结束)', 'mermaid');
    assert.ok(edgeTokens.some((t) => t.type === 'operator' && t.text === '-->'));
    assert.ok(edgeTokens.some((t) => t.type === 'string' && t.text === '通过'));
    assert.ok(edgeTokens.some((t) => t.type === 'string' && t.text === '开始'));

    const commentTokens = tokenizeCodeLine('%% 这是一行注释', 'mmd');
    assert.equal(commentTokens.length, 1);
    assert.equal(commentTokens[0].type, 'comment');
  });

  it('extractMermaidFenceBlocks 与 extractLineRichPreviewItems 准确识别光标所在 Mermaid 围栏', () => {
    const lines = [
      '# 架构说明',
      '',
      '```mermaid',
      'graph TD',
      '  A[输入] --> B[输出]',
      '```',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '```mmd',
      'sequenceDiagram',
      '  A->>B: Hi',
      '```',
    ];

    const blocks = extractMermaidFenceBlocks(lines);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].startLine, 2);
    assert.equal(blocks[0].endLine, 5);
    assert.equal(blocks[0].lang, 'mermaid');
    assert.match(blocks[0].source, /graph TD/);
    assert.equal(blocks[1].lang, 'mmd');

    // 光标位于第一段 Mermaid 围栏内部任意行均应返回 mermaid 预览项
    const insideItems = extractLineRichPreviewItems(lines, 4);
    assert.equal(insideItems.length, 1);
    assert.equal(insideItems[0].kind, 'mermaid');
    assert.equal(insideItems[0].fenceStartLine, 2);
    assert.equal(insideItems[0].fenceEndLine, 5);
    assert.match(insideItems[0].mermaidCode ?? '', /A\[输入\] --> B\[输出\]/);

    // 光标位于普通 ts 代码块内不应触发 mermaid 预览
    assert.deepEqual(extractLineRichPreviewItems(lines, 8), []);

    // 未闭合的 Mermaid 围栏（输入中途）也应实时提取预览
    const unclosedLines = ['```mermaid', 'graph LR', '  A --> B'];
    const unclosedItems = extractLineRichPreviewItems(unclosedLines, 2);
    assert.equal(unclosedItems.length, 1);
    assert.equal(unclosedItems[0].kind, 'mermaid');
    assert.match(unclosedItems[0].mermaidCode ?? '', /A --> B/);
  });
});

describe('独立 HTML 导出内联 Mermaid SVG、设置配置与拆包红线', () => {
  it('buildStandaloneHtml 支持依赖注入预渲染内联 SVG，并对失败场景优雅回退为高亮代码块', async () => {
    const md = [
      '# 系统流程图',
      '',
      '```mermaid',
      'graph TD',
      '  A[写作] --> B[渲染]',
      '```',
      '',
      '```mmd',
      'invalid mermaid syntax !!!',
      '```',
    ].join('\n');

    assert.equal(extractMermaidBlocks(md).length, 2);

    const res = await buildStandaloneHtml({
      title: '架构文档.md',
      content: md,
      darkMode: true,
      colorPreset: 'aistudio',
      fontStyle: 'sans',
      fontSize: 16,
      lineHeight: 1.75,
      tableVisualStyle: 'minimal',
      codeBlockStyle: 'card',
      quoteBlockStyle: 'accent-bar',
      renderMermaid: async (source) => {
        if (source.includes('invalid')) {
          return { svg: null, error: 'Syntax error on line 1' };
        }
        return {
          svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><text>写作到渲染</text></svg>',
          error: null,
        };
      },
    });

    assert.equal(res.hasMermaid, true);
    assert.match(res.html, /data-mermaid-block="true"/);
    assert.match(res.html, /写作到渲染/);
    assert.doesNotMatch(res.html, /<script>alert\(1\)<\/script>/i);
    assert.match(res.html, /data-mermaid-fallback="true"/);
    assert.match(res.html, /Syntax error on line 1/);
    assert.match(res.html, /data-code-lang="mermaid"/);
    assert.match(res.html, /\.md-mermaid-block/);

    // 关闭 showMermaidDiagrams 时回退为普通高亮代码块，不调用渲染器
    let called = false;
    const disabledRes = await buildStandaloneHtml({
      title: '架构文档.md',
      content: md,
      darkMode: false,
      colorPreset: 'editorial',
      fontStyle: 'serif',
      fontSize: 16,
      lineHeight: 1.75,
      tableVisualStyle: 'minimal',
      codeBlockStyle: 'card',
      quoteBlockStyle: 'accent-bar',
      showMermaidDiagrams: false,
      renderMermaid: async () => {
        called = true;
        return { svg: '<svg></svg>', error: null };
      },
    });
    assert.equal(called, false);
    assert.equal(disabledRes.hasMermaid, false);
    assert.doesNotMatch(disabledRes.html, /data-mermaid-block="true"/);
  });

  it('光学看图器缩放边界、设置中心默认值、重置映射与懒加载拆包红线全部合规', () => {
    assert.equal(clampMermaidZoom(0.1), 0.25);
    assert.equal(clampMermaidZoom(1.5), 1.5);
    assert.equal(clampMermaidZoom(9.9), 4);

    assert.equal(DEFAULT_EDITOR_PREFS.workspace.showMermaidDiagrams, true);
    assert.equal(DEFAULT_EDITOR_PREFS.workspace.mermaidEditFoldPreview, true);
    assert.equal(SETTING_ENTRY_DOMAIN_MAP['item:mermaid-diagrams'], 'workspace');

    const displayKeys = CARD_PREF_MAPPING['card:interface-display'].map((r) => r.key);
    assert.ok(displayKeys.includes('showMermaidDiagrams'));
    assert.ok(displayKeys.includes('mermaidEditFoldPreview'));

    // 按需懒加载守卫：不得在首屏或模块顶层静态引入 mermaid
    const loaderSrc = readSrc('src/utils/mermaidLoader.ts');
    assert.doesNotMatch(loaderSrc, /^import\s+(?!type\b).*from\s+['"]mermaid['"]/m);
    assert.match(loaderSrc, /import\(['"]mermaid['"]\)/);

    const appSrc = readSrc('src/App.tsx');
    assert.match(
      appSrc,
      /lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/optical\/MermaidOpticalViewerDialog['"]\)/
    );

    const dualLayerSrc = readSrc('src/components/DualLayerEditorView.tsx');
    assert.match(
      dualLayerSrc,
      /lazy\(\(\)\s*=>\s*import\(['"]\.\/MermaidEditFoldOverlay['"]\)/
    );

    // 光学看图器圆角与无障碍守卫
    const viewerSrc = readSrc('src/components/optical/MermaidOpticalViewerDialog.tsx');
    assert.match(viewerSrc, /FLOATING_RADIUS_CLASSES\.panel/);
    assert.match(viewerSrc, /UI_RADIUS_CLASSES\.card/);
    assert.match(viewerSrc, /useOverlayLayer/);
    assert.match(viewerSrc, /useFocusTrapAndRestore/);

    // 若已构建 dist/assets/，校验主入口 < 400 kB 且全部分包 < 500 kB
    const distAssetsDir = path.join(ROOT, 'dist', 'assets');
    if (fs.existsSync(distAssetsDir)) {
      const jsFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.js'));
      const indexJs = jsFiles.find((f) => /^index-.*\.js$/.test(f));
      assert.ok(indexJs, '构建产物应包含主入口 index-*.js');
      const indexBytes = fs.statSync(path.join(distAssetsDir, indexJs)).size;
      assert.ok(
        indexBytes < 400_000,
        `主入口 ${indexJs} 体积 (${(indexBytes / 1000).toFixed(2)} kB) 必须小于 400 kB`
      );
      for (const jsFile of jsFiles) {
        const size = fs.statSync(path.join(distAssetsDir, jsFile)).size;
        assert.ok(
          size < 500_000,
          `分包 ${jsFile} 体积 (${(size / 1000).toFixed(2)} kB) 不得超过 500 kB 红线`
        );
      }
    }
  });
});
