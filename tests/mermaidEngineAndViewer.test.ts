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
  DEFAULT_EDITOR_PREFS,
} from '../src/components/settings/defaultPrefs';
import {
  CARD_PREF_MAPPING,
} from '../src/components/settings/cardPrefMapping';
import { SETTING_ENTRY_DOMAIN_MAP } from '../src/components/settings/settingsDomainIndex';
import {
  MERMAID_VIEWER_MAX_ZOOM,
  MERMAID_VIEWER_MIN_ZOOM,
  MERMAID_VIEWER_OVERLAY_ID,
  MERMAID_VIEWER_PAN_SHIFT_STEP,
  MERMAID_VIEWER_PAN_STEP,
  clampMermaidZoom,
  computePointerAnchoredZoom,
  isEditableKeyboardTarget,
  resolveMermaidViewerKeyAction,
} from '../src/components/optical/MermaidOpticalViewerDialog';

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

describe('Mermaid 动效原语接入与光学看图器光标锚点缩放回归守卫', () => {
  it('computePointerAnchoredZoom 在任意光标偏移下保持世界坐标不动并正确钳位边界', () => {
    const stageCenterX = 500;
    const stageCenterY = 400;
    const pointerX = 740;
    const pointerY = 260;
    const relX = pointerX - stageCenterX;
    const relY = pointerY - stageCenterY;

    // 1. 滚轮放大（deltaY < 0）：缩放前后指针下方世界坐标严格保持不变
    const initialZoom = 1.2;
    const initialOffset = { x: 35, y: -24 };
    const worldBeforeX = (relX - initialOffset.x) / initialZoom;
    const worldBeforeY = (relY - initialOffset.y) / initialZoom;

    const zoomedIn = computePointerAnchoredZoom({
      currentZoom: initialZoom,
      currentOffset: initialOffset,
      deltaY: -120,
      pointerX,
      pointerY,
      stageCenterX,
      stageCenterY,
    });
    assert.ok(zoomedIn.zoom > initialZoom, '向上滚轮应放大缩放比');
    assert.ok(zoomedIn.zoom <= MERMAID_VIEWER_MAX_ZOOM);

    const worldAfterInX = (relX - zoomedIn.offset.x) / zoomedIn.zoom;
    const worldAfterInY = (relY - zoomedIn.offset.y) / zoomedIn.zoom;
    assert.ok(
      Math.abs(worldAfterInX - worldBeforeX) < 0.02,
      `X 轴世界坐标发生漂移: before=${worldBeforeX}, after=${worldAfterInX}`
    );
    assert.ok(
      Math.abs(worldAfterInY - worldBeforeY) < 0.02,
      `Y 轴世界坐标发生漂移: before=${worldBeforeY}, after=${worldAfterInY}`
    );

    // 2. 滚轮缩小（deltaY > 0）：按比例缩放且继续锚定指针
    const zoomedOut = computePointerAnchoredZoom({
      currentZoom: zoomedIn.zoom,
      currentOffset: zoomedIn.offset,
      deltaY: 120,
      pointerX,
      pointerY,
      stageCenterX,
      stageCenterY,
    });
    assert.ok(zoomedOut.zoom < zoomedIn.zoom, '向下滚轮应缩小缩放比');
    const worldAfterOutX = (relX - zoomedOut.offset.x) / zoomedOut.zoom;
    const worldAfterOutY = (relY - zoomedOut.offset.y) / zoomedOut.zoom;
    assert.ok(Math.abs(worldAfterOutX - worldBeforeX) < 0.02);
    assert.ok(Math.abs(worldAfterOutY - worldBeforeY) < 0.02);

    // 3. 比例缩放验证：高倍率下同一次滚轮增幅大于低倍率，而非固定 ±0.12
    const lowZoomStep = computePointerAnchoredZoom({
      currentZoom: 0.5,
      currentOffset: { x: 0, y: 0 },
      deltaY: -100,
      pointerX: stageCenterX,
      pointerY: stageCenterY,
      stageCenterX,
      stageCenterY,
    });
    const highZoomStep = computePointerAnchoredZoom({
      currentZoom: 2.0,
      currentOffset: { x: 0, y: 0 },
      deltaY: -100,
      pointerX: stageCenterX,
      pointerY: stageCenterY,
      stageCenterX,
      stageCenterY,
    });
    assert.ok(
      highZoomStep.zoom - 2.0 > lowZoomStep.zoom - 0.5,
      '滚轮缩放应采用比例缩放而非固定线性阶跃'
    );

    // 4. 边界钳位无位移漂移：已达最大/最小倍率时继续同向缩放不改变位移
    const clampedMax = computePointerAnchoredZoom({
      currentZoom: MERMAID_VIEWER_MAX_ZOOM,
      currentOffset: { x: -120, y: 80 },
      deltaY: -120,
      pointerX,
      pointerY,
      stageCenterX,
      stageCenterY,
    });
    assert.equal(clampedMax.zoom, MERMAID_VIEWER_MAX_ZOOM);
    assert.deepEqual(clampedMax.offset, { x: -120, y: 80 });

    const clampedMin = computePointerAnchoredZoom({
      currentZoom: MERMAID_VIEWER_MIN_ZOOM,
      currentOffset: { x: 42, y: -18 },
      deltaY: 120,
      pointerX,
      pointerY,
      stageCenterX,
      stageCenterY,
    });
    assert.equal(clampedMin.zoom, MERMAID_VIEWER_MIN_ZOOM);
    assert.deepEqual(clampedMin.offset, { x: 42, y: -18 });

    // 5. 指定 targetZoom 且超出区间时严格钳位在 [0.25, 4]
    const explicitTarget = computePointerAnchoredZoom({
      currentZoom: 1,
      currentOffset: { x: 0, y: 0 },
      targetZoom: 10,
      pointerX: stageCenterX + 100,
      pointerY: stageCenterY - 50,
      stageCenterX,
      stageCenterY,
    });
    assert.equal(explicitTarget.zoom, MERMAID_VIEWER_MAX_ZOOM);
    assert.deepEqual(explicitTarget.offset, { x: -300, y: 150 });
  });

  it('MermaidEditFoldOverlay 保留 AnimatePresence 挂载、接入全局动效令牌并使用 TactileButton', () => {
    const overlaySrc = readSrc('src/components/MermaidEditFoldOverlay.tsx');
    assert.doesNotMatch(
      overlaySrc,
      /if\s*\(\s*boxes\.length\s*===\s*0\s*\)\s*return\s+null\s*;/,
      '不得在 AnimatePresence 外提前 return null 截断单图表退场动画'
    );
    assert.doesNotMatch(
      overlaySrc,
      /duration\s*:\s*0\.18\b/,
      '不得硬编码 0.18s 过渡时长'
    );
    assert.doesNotMatch(
      overlaySrc,
      /duration\s*:\s*0\.08\b/,
      '不得硬编码 0.08s 减弱动效时长'
    );
    assert.match(overlaySrc, /uiPopoverTransition/);
    assert.match(overlaySrc, /INSTANT_TRANSITION/);
    assert.match(overlaySrc, /TactileButton/);
    assert.doesNotMatch(overlaySrc, /<button\b/, '卡片操作按钮应统一替换为 TactileButton');
  });

  it('MermaidDiagramBlock 接入 SmoothResizeContainer、SmoothSwap、SmoothPresence 与 TactileButton', () => {
    const blockSrc = readSrc('src/components/MermaidDiagramBlock.tsx');
    assert.match(blockSrc, /SmoothResizeContainer/);
    assert.match(blockSrc, /SmoothSwap/);
    assert.match(blockSrc, /SmoothPresence/);
    assert.match(blockSrc, /SmoothHorizontalCollapse/);
    assert.match(blockSrc, /StableLabelSlot/);
    assert.match(blockSrc, /TactileButton/);
    assert.doesNotMatch(blockSrc, /<button\b/, '顶栏操作按钮应全部替换为 TactileButton');
    assert.match(blockSrc, /if\s*\(\s*isPrintMode\s*\)/, '应保留打印模式纯净直出分支');
  });

  it('MermaidOpticalViewerDialog 接入 --md-anim-scale、TactileButton、SmoothSwap 且拖拽零重渲染', () => {
    const viewerSrc = readSrc('src/components/optical/MermaidOpticalViewerDialog.tsx');
    assert.match(viewerSrc, /var\(--md-anim-scale,\s*1\)/);
    assert.match(viewerSrc, /TactileButton/);
    assert.match(viewerSrc, /SmoothSwap/);
    assert.match(viewerSrc, /StableLabelSlot/);
    assert.match(viewerSrc, /transformRef/);
    assert.match(viewerSrc, /canvasRef/);
    assert.match(viewerSrc, /requestAnimationFrame/);
    assert.doesNotMatch(viewerSrc, /<button\b/, '顶栏 6 个按钮应全部替换为 TactileButton');

    // 提取 handlePointerMove 回调体，确认拖拽期间不再调用 setOffset 触发整树重渲染
    const pointerMoveMatch = viewerSrc.match(
      /const\s+handlePointerMove\s*=\s*useCallback\(([\s\S]*?)\n\s*\);/
    );
    assert.ok(pointerMoveMatch, '应存在 handlePointerMove 回调');
    assert.doesNotMatch(
      pointerMoveMatch[1],
      /\bsetOffset\s*\(/,
      'handlePointerMove 不得直接调用 setOffset 引发拖拽每帧整树重渲染'
    );
    assert.match(pointerMoveMatch[1], /requestAnimationFrame/);
    assert.match(pointerMoveMatch[1], /transformRef/);
  });
});

describe('Mermaid 光学看图器键盘路由守卫、方向键平移与三组件 ARIA 无障碍闭环', () => {
  it('resolveMermaidViewerKeyAction 严格执行栈顶、IME、修饰键与可编辑目标守卫', () => {
    assert.equal(MERMAID_VIEWER_OVERLAY_ID, 'mermaid-optical-viewer-dialog');
    assert.equal(MERMAID_VIEWER_PAN_STEP, 48);
    assert.equal(MERMAID_VIEWER_PAN_SHIFT_STEP, 144);

    // 1. 非浮层栈顶（如命令面板打开在上方）时完全放行
    for (const key of ['+', '=', '-', '0', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      assert.equal(
        resolveMermaidViewerKeyAction({ key }, false),
        null,
        `非栈顶时按键 ${key} 必须放行`
      );
    }

    // 2. IME 组合输入态（isComposing 或 keyCode === 229）必须放行
    assert.equal(resolveMermaidViewerKeyAction({ key: '0', isComposing: true }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: '-', keyCode: 229 }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: 'ArrowRight', isComposing: true }, true), null);

    // 3. Ctrl / Meta / Alt 修饰键组合（如浏览器 Ctrl+0 / Ctrl++ / Ctrl+-）必须放行
    assert.equal(resolveMermaidViewerKeyAction({ key: '0', ctrlKey: true }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: '+', ctrlKey: true }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: '-', metaKey: true }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: '=', altKey: true }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: 'ArrowLeft', metaKey: true }, true), null);

    // 4. 可编辑目标（INPUT / TEXTAREA / SELECT / contentEditable）必须放行
    assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'input' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'TEXTAREA' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        isContentEditable: false,
        getAttribute: (name: string) => (name === 'contenteditable' ? '' : null),
      }),
      true
    );
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null),
      }),
      true
    );
    assert.equal(
      isEditableKeyboardTarget({
        tagName: 'DIV',
        getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
      }),
      false
    );
    assert.equal(isEditableKeyboardTarget({ tagName: 'BUTTON', isContentEditable: false }), false);
    assert.equal(isEditableKeyboardTarget(null), false);

    assert.equal(
      resolveMermaidViewerKeyAction({ key: '0', target: { tagName: 'INPUT' } }, true),
      null
    );
    assert.equal(
      resolveMermaidViewerKeyAction({ key: '-', target: { tagName: 'TEXTAREA' } }, true),
      null
    );
    assert.equal(
      resolveMermaidViewerKeyAction({ key: '+', target: { tagName: 'SELECT' } }, true),
      null
    );
    assert.equal(
      resolveMermaidViewerKeyAction(
        { key: 'ArrowDown', target: { tagName: 'DIV', isContentEditable: true } },
        true
      ),
      null
    );
  });

  it('resolveMermaidViewerKeyAction 在栈顶非输入态下正确解析缩放、复位与方向键/Shift 加速平移', () => {
    const buttonTarget = { tagName: 'BUTTON', isContentEditable: false };

    // 缩放与复位（包含 Shift++ 常见键盘输入）
    assert.deepEqual(
      resolveMermaidViewerKeyAction({ key: '+', shiftKey: true, target: buttonTarget }, true),
      { type: 'zoom-in' }
    );
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: '=' }, true), { type: 'zoom-in' });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: '-' }, true), { type: 'zoom-out' });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: '0' }, true), { type: 'reset' });

    // 四向方向键默认步长 48px
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowUp' }, true), {
      type: 'pan',
      dx: 0,
      dy: 48,
    });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowDown' }, true), {
      type: 'pan',
      dx: 0,
      dy: -48,
    });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowLeft' }, true), {
      type: 'pan',
      dx: 48,
      dy: 0,
    });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowRight' }, true), {
      type: 'pan',
      dx: -48,
      dy: 0,
    });

    // 按住 Shift 加速至 144px
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowUp', shiftKey: true }, true), {
      type: 'pan',
      dx: 0,
      dy: 144,
    });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowDown', shiftKey: true }, true), {
      type: 'pan',
      dx: 0,
      dy: -144,
    });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowLeft', shiftKey: true }, true), {
      type: 'pan',
      dx: 144,
      dy: 0,
    });
    assert.deepEqual(resolveMermaidViewerKeyAction({ key: 'ArrowRight', shiftKey: true }, true), {
      type: 'pan',
      dx: -144,
      dy: 0,
    });

    // 未映射按键返回 null
    assert.equal(resolveMermaidViewerKeyAction({ key: 'a' }, true), null);
    assert.equal(resolveMermaidViewerKeyAction({ key: 'Escape' }, true), null);
  });

  it('MermaidOpticalViewerDialog 具备栈顶守卫、容器 tabIndex={-1}、缩放播报与按钮 ARIA 语义', () => {
    const viewerSrc = readSrc('src/components/optical/MermaidOpticalViewerDialog.tsx');

    assert.match(viewerSrc, /overlayStackManager\.isTopMost\(MERMAID_VIEWER_OVERLAY_ID\)/);
    assert.match(viewerSrc, /resolveMermaidViewerKeyAction\(/);
    assert.match(viewerSrc, /const\s+handlePanBy\s*=\s*useCallback\(/);
    assert.match(viewerSrc, /方向键平移/);

    // dialog 容器具备 tabIndex={-1} 以支持焦点陷阱回退
    assert.match(
      viewerSrc,
      /ref=\{dialogRef\}[\s\S]{0,200}tabIndex=\{-1\}[\s\S]{0,120}data-testid="mermaid-optical-viewer-dialog"/
    );

    // 缩放百分比读数具备 aria-live="polite" 与 aria-atomic="true"
    assert.match(
      viewerSrc,
      /data-testid="mermaid-viewer-zoom-readout"[\s\S]{0,120}aria-live="polite"[\s\S]{0,80}aria-atomic="true"/
    );

    // 复位、复制源码（动态）、导出 SVG 按钮具备 aria-label
    assert.match(
      viewerSrc,
      /data-testid="mermaid-viewer-reset"[\s\S]{0,220}aria-label="复位视口"/
    );
    assert.match(
      viewerSrc,
      /data-testid="mermaid-viewer-copy-source"[\s\S]{0,240}aria-label=\{copied \? '已复制 Mermaid 源码' : '复制 Mermaid 源码'\}/
    );
    assert.match(
      viewerSrc,
      /data-testid="mermaid-viewer-download-svg"[\s\S]{0,260}aria-label="导出独立 SVG 文件"/
    );
  });

  it('MermaidEditFoldOverlay 采用无嵌套同级兄弟控件结构并支持焦点提示与焦点光环', () => {
    const overlaySrc = readSrc('src/components/MermaidEditFoldOverlay.tsx');

    // 外层卡片不再存在 role="button" 或 onKeyDown 嵌套交互
    assert.doesNotMatch(overlaySrc, /role="button"/, '折叠卡片外层不得声明 role="button" 造成嵌套交互');
    assert.doesNotMatch(overlaySrc, /\bonKeyDown=/, '折叠卡片外层不得手动拦截 onKeyDown');

    // 同级兄弟交互控件：编辑源码按钮与放大查看按钮并列挂载，不互相嵌套
    assert.match(overlaySrc, /data-testid="mermaid-edit-fold-edit-btn"/);
    assert.match(overlaySrc, /data-testid="mermaid-edit-fold-open-viewer-btn"/);
    const editBtnEndIdx = overlaySrc.indexOf('</TactileButton>');
    const openViewerBtnIdx = overlaySrc.indexOf('data-testid="mermaid-edit-fold-open-viewer-btn"');
    assert.ok(
      editBtnEndIdx !== -1 && openViewerBtnIdx > editBtnEndIdx,
      '放大查看按钮必须作为编辑源码按钮的同级兄弟节点，严禁嵌套在内部'
    );

    // 焦点态工具提示与全站一致焦点环
    assert.match(overlaySrc, /group-focus-within:opacity-100/);
    assert.match(overlaySrc, /focus-ring-within/);
    assert.match(overlaySrc, /focus-ring-inset/);
  });

  it('MermaidDiagramBlock 补全源码切换 aria-pressed、复制与放大 aria-label 及错误条 role="alert"', () => {
    const blockSrc = readSrc('src/components/MermaidDiagramBlock.tsx');

    assert.match(
      blockSrc,
      /data-testid="mermaid-toggle-source-btn"[\s\S]{0,400}aria-pressed=\{viewMode === 'source'\}/
    );
    assert.match(
      blockSrc,
      /data-testid="mermaid-copy-source-btn"[\s\S]{0,240}aria-label=\{copied \? '已复制 Mermaid 源码' : '复制 Mermaid 源码'\}/
    );
    assert.match(
      blockSrc,
      /data-testid="mermaid-open-viewer-btn"[\s\S]{0,240}aria-label="在光学看图浮层中放大查看"/
    );
    assert.match(
      blockSrc,
      /data-testid="mermaid-error-banner"[\s\S]{0,80}role="alert"/
    );
  });

  it('关闭 showMermaidDiagrams 时自动退场已打开的 mermaidViewer，且设置卡片注册 item:mermaid-diagrams', () => {
    const prefsSrc = readSrc('src/hooks/useEditorStateAndPrefs.ts');
    assert.match(
      prefsSrc,
      /if\s*\(!coreFeaturePrefs\.showMermaidDiagrams\)\s*uiOverlayState\.setMermaidViewer\(null\)/
    );

    const workspaceSrc = readSrc('src/components/settings/domains/workspace.tsx');
    assert.match(
      workspaceSrc,
      /const INTERFACE_DISPLAY_ITEM_IDS\s*=\s*\[[\s\S]*?'item:mermaid-diagrams'[\s\S]*?\];/
    );

    // 确认看图器保留模态栈注册与光学动效令牌
    const viewerSrc = readSrc('src/components/optical/MermaidOpticalViewerDialog.tsx');
    assert.match(viewerSrc, /mode:\s*'modal'/);
    assert.match(viewerSrc, /instrumentSpring/);
    assert.match(viewerSrc, /uiScrimTransition/);
  });
});
