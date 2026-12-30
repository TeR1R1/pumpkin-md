import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  countExcerptChars,
  extractDocumentExcerpt,
  formatCardDate,
  parseExcerptInlineRuns,
  parseExcerptMarkdown,
  sanitizeCardFilename,
  stripLeadingFrontmatter,
} from '../src/utils/excerptCardMarkdown';
import {
  copyPngBlobToClipboard,
  estimateExcerptCardDimensions,
  getAspectBaseGeometry,
  getExcerptCardSurfacePalette,
  getExcerptTypographyMetrics,
  getPaddingMetrics,
  tokenizeMixedScriptText,
  wrapInlineRuns,
} from '../src/utils/excerptCardRenderer';
import {
  areExcerptCardStudioPropsEqual,
  type ExcerptCardStudioProps,
} from '../src/components/ExcerptCardStudio';
import { DARK_PALETTES, LIGHT_PALETTES } from '../src/theme';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('书摘卡片 Markdown 轻量排版解析与摘录提取', () => {
  it('能正确解析标题、引用块、列表、代码块、分割线与行内样式，剥离裸露原始语法符', () => {
    const md = [
      '## 写作的呼吸感',
      '',
      '> 好的排版像空气一样自然，**加粗**、==高亮==与 `inline()` 各得其所。',
      '',
      '- 无序要点 *斜体* 与 ~~删除线~~',
      '- [x] 已完成任务 [[双链笔记|别名显示]]',
      '1. 有序条目 [外部链接](https://example.com)',
      '',
      '---',
      '',
      '```ts',
      'const scale = 2;',
      '```',
    ].join('\n');

    const blocks = parseExcerptMarkdown(md);
    assert.equal(blocks[0].kind, 'heading');
    if (blocks[0].kind === 'heading') {
      assert.equal(blocks[0].level, 2);
      assert.equal(blocks[0].runs[0].text, '写作的呼吸感');
    }

    assert.equal(blocks[1].kind, 'quote');
    if (blocks[1].kind === 'quote') {
      const kinds = blocks[1].runs.map((r) => r.kind);
      assert.ok(kinds.includes('bold'));
      assert.ok(kinds.includes('highlight'));
      assert.ok(kinds.includes('code'));
      const fullText = blocks[1].runs.map((r) => r.text).join('');
      assert.equal(fullText.includes('**'), false);
      assert.equal(fullText.includes('=='), false);
      assert.equal(fullText.includes('`'), false);
      assert.equal(fullText.startsWith('>'), false);
    }

    assert.equal(blocks[2].kind, 'list');
    if (blocks[2].kind === 'list') {
      assert.equal(blocks[2].marker, '•');
      assert.ok(blocks[2].runs.some((r) => r.kind === 'italic' && r.text === '斜体'));
      assert.ok(blocks[2].runs.some((r) => r.kind === 'strike' && r.text === '删除线'));
    }

    assert.equal(blocks[3].kind, 'list');
    if (blocks[3].kind === 'list') {
      assert.equal(blocks[3].marker, '☑');
      assert.equal(blocks[3].checked, true);
      assert.ok(blocks[3].runs.some((r) => r.kind === 'link' && r.text === '别名显示'));
    }

    assert.equal(blocks[4].kind, 'list');
    if (blocks[4].kind === 'list') {
      assert.equal(blocks[4].marker, '1.');
      assert.ok(blocks[4].runs.some((r) => r.kind === 'link' && r.text === '外部链接'));
    }

    assert.equal(blocks[5].kind, 'divider');
    assert.equal(blocks[6].kind, 'codeblock');
    if (blocks[6].kind === 'codeblock') {
      assert.equal(blocks[6].language, 'ts');
      assert.deepEqual(blocks[6].lines, ['const scale = 2;']);
    }
  });

  it('countExcerptChars 仅统计净文本字数，不计入 Markdown 语法标记与空白', () => {
    const count = countExcerptChars('## **你好** ==世界== `AI`');
    assert.equal(count, 6);
  });

  it('extractDocumentExcerpt 剥离 YAML Frontmatter 并在超长文档时按段落柔和截断', () => {
    const withFm = '---\ntitle: 测试\ntags: [notes]\n---\n\n第一段文字。\n\n第二段文字。';
    assert.equal(stripLeadingFrontmatter(withFm), '第一段文字。\n\n第二段文字。');

    const shortRes = extractDocumentExcerpt(withFm, 100);
    assert.equal(shortRes.truncated, false);
    assert.equal(shortRes.text, '第一段文字。\n\n第二段文字。');
    assert.equal(shortRes.charCount, 12);

    const longDoc = Array.from({ length: 12 }, (_, i) => `第${i + 1}段：${'书摘正文内容'.repeat(18)}`).join('\n\n');
    const longRes = extractDocumentExcerpt(longDoc, 220);
    assert.equal(longRes.truncated, true);
    assert.ok(longRes.charCount <= 220);
    assert.ok(longRes.text.length > 0);
  });

  it('sanitizeCardFilename 清洗非法路径字符并生成规范 2x PNG 文件名', () => {
    assert.equal(sanitizeCardFilename('我的随笔.md'), '我的随笔-书摘卡片-2x.png');
    assert.equal(sanitizeCardFilename('a/b:c*d?e"f<g>h|i.markdown'), 'a-b-c-d-e-f-g-h-i-书摘卡片-2x.png');
    assert.equal(sanitizeCardFilename('   ...   '), '...-书摘卡片-2x.png');
    assert.equal(sanitizeCardFilename('   '), '书摘卡片-书摘卡片-2x.png');
    assert.match(formatCardDate(new Date(2026, 4, 9)), /^2026\.05\.09$/);
  });
});

describe('书摘卡片 2x 原生排版引擎与双通道输出', () => {
  it('支持中英文混排精确折行且英文单词不被随意腰斩', () => {
    const tokens = tokenizeMixedScriptText('中文排版 with TypeScript2026 优雅断行。');
    assert.ok(tokens.includes('TypeScript2026'));
    assert.ok(tokens.includes('中'));

    const runs = parseExcerptInlineRuns('保持 **typography** 与 `canvas2d` 的清晰呼吸感。');
    const lines = wrapInlineRuns(
      runs,
      120,
      () => '400 16px sans-serif',
      (text) => text.length * 10
    );
    assert.ok(lines.length >= 2);
    const joined = lines.map((l) => l.segments.map((s) => s.text).join('')).join('');
    assert.ok(joined.includes('typography'));
    assert.ok(joined.includes('canvas2d'));
  });

  it('三档画幅与外边距尺寸估算严格符合 2x 分辨率与深浅对称表面', () => {
    const autoDim = estimateExcerptCardDimensions({
      markdown: '简短金句测试',
      aspectRatio: 'auto',
      paddingPreset: 'comfortable',
      showTitle: true,
      showDate: true,
      showWordCount: true,
      signature: '',
    });
    assert.equal(autoDim.exportWidth, autoDim.logicalWidth * 2);
    assert.equal(autoDim.exportHeight, autoDim.logicalHeight * 2);

    const ratio34 = getAspectBaseGeometry('3:4');
    assert.equal(ratio34.logicalWidth, 440);
    assert.equal(ratio34.fixedLogicalHeight, 587);

    const ratio169 = getAspectBaseGeometry('16:9');
    assert.equal(ratio169.logicalWidth, 640);
    assert.equal(ratio169.fixedLogicalHeight, 360);

    assert.ok(getPaddingMetrics('compact').framePadding < getPaddingMetrics('comfortable').framePadding);
    assert.ok(getPaddingMetrics('comfortable').framePadding < getPaddingMetrics('spacious').framePadding);

    const darkSurface = getExcerptCardSurfacePalette(true, DARK_PALETTES.aistudio);
    const lightSurface = getExcerptCardSurfacePalette(false, LIGHT_PALETTES.aistudio);
    assert.equal(darkSurface.cardBg, '#1E1F20');
    assert.equal(lightSurface.cardBg, '#FFFFFF');
    assert.equal(darkSurface.outerBg, '#131314');
    assert.equal(lightSurface.outerBg, '#F8FAFD');
  });

  it('copyPngBlobToClipboard 在支持、受限与权限拒绝三种环境下行为精准', async () => {
    const fakeBlob = new Blob(['png-bytes'], { type: 'image/png' });

    // 1. 非安全上下文降级
    const insecure = await copyPngBlobToClipboard(fakeBlob, { isSecureContext: false });
    assert.equal(insecure.ok, false);
    assert.match(insecure.reason ?? '', /下载 PNG/);

    // 2. 浏览器缺少 ClipboardItem 降级
    const unsupported = await copyPngBlobToClipboard(fakeBlob, {
      isSecureContext: true,
      clipboard: null,
      ClipboardItemCtor: null,
    });
    assert.equal(unsupported.ok, false);
    assert.match(unsupported.reason ?? '', /下载 PNG/);

    // 3. 权限被拒降级
    class MockClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {}
    }
    const denied = await copyPngBlobToClipboard(fakeBlob, {
      isSecureContext: true,
      clipboard: {
        write: async () => {
          const err = new Error('denied');
          err.name = 'NotAllowedError';
          throw err;
        },
      },
      ClipboardItemCtor: MockClipboardItem as unknown as typeof ClipboardItem,
    });
    assert.equal(denied.ok, false);
    assert.match(denied.reason ?? '', /权限/);

    // 4. 正常写入成功
    let writtenCount = 0;
    const okRes = await copyPngBlobToClipboard(fakeBlob, {
      isSecureContext: true,
      clipboard: {
        write: async (items) => {
          writtenCount = items.length;
        },
      },
      ClipboardItemCtor: MockClipboardItem as unknown as typeof ClipboardItem,
    });
    assert.equal(okRes.ok, true);
    assert.equal(writtenCount, 1);
  });
});

describe('书摘卡片工坊架构、懒加载拆包与无障碍护栏', () => {
  it('ExcerptCardStudio 闭合态 React.memo 比较器短路零开销', () => {
    const base: ExcerptCardStudioProps = {
      open: false,
      onClose: () => {},
      excerptText: 'a',
      sourceKind: 'selection',
      docTitle: 'doc1.md',
      darkMode: true,
      colorPreset: 'aistudio',
      fontStyle: 'sans',
      showToast: () => {},
    };
    assert.equal(
      areExcerptCardStudioPropsEqual(base, {
        ...base,
        excerptText: 'changed-while-closed',
        docTitle: 'doc2.md',
        darkMode: false,
      }),
      true
    );
    assert.equal(areExcerptCardStudioPropsEqual(base, { ...base, open: true }), false);
  });

  it('按需入口仅挂载在选区工具条与命令面板，顶栏零常驻新增且独立懒加载拆包', () => {
    const shellSrc = readSrc('src/components/ExcerptCardStudio.tsx');
    assert.match(shellSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/excerptCard\/ExcerptCardStudioDialog['"]\)/);

    const dialogSrc = readSrc('src/components/excerptCard/ExcerptCardStudioDialog.tsx');
    assert.match(dialogSrc, /useOverlayLayer\(/);
    assert.match(dialogSrc, /useFocusTrapAndRestore\(/);
    assert.match(dialogSrc, /useMotionConfig\(/);
    assert.match(dialogSrc, /role="dialog"/);
    assert.match(dialogSrc, /aria-modal="true"/);
    assert.match(dialogSrc, /rounded-3xl/);
    assert.match(dialogSrc, /tabular-nums/);
    assert.doesNotMatch(dialogSrc, /#8E918F|#747775/);

    const selToolbarSrc = readSrc('src/components/SelectionToolbar.tsx');
    assert.match(selToolbarSrc, /data-testid="selection-toolbar-excerpt-card-btn"/);

    const registrySrc = readSrc('src/components/commandPalette/commandRegistry.tsx');
    assert.match(registrySrc, /id:\s*'open-excerpt-card-studio'/);
    assert.match(registrySrc, /生成书摘长图卡片/);

    const topBarSrc = readSrc('src/components/EditorTopBar.tsx');
    assert.doesNotMatch(topBarSrc, /ExcerptCard|书摘卡片/);

    const pkgJson = readSrc('package.json');
    assert.doesNotMatch(pkgJson, /html2canvas|dom-to-image|modern-screenshot/);

    // 若本地已构建，验证 ExcerptCardStudioDialog 位于独立异步 chunk 且主包 < 400 kB
    const distAssetsDir = path.join(ROOT, 'dist', 'assets');
    if (fs.existsSync(distAssetsDir)) {
      const files = fs.readdirSync(distAssetsDir);
      const studioChunk = files.find((f) => /^ExcerptCardStudioDialog-.*\.js$/.test(f));
      const indexJs = files.find((f) => /^index-.*\.js$/.test(f));
      assert.ok(studioChunk, '构建产物中 ExcerptCardStudioDialog 必须位于独立懒加载 chunk');
      assert.ok(indexJs, '构建产物应包含主入口 index-*.js');
      const indexSize = fs.statSync(path.join(distAssetsDir, indexJs)).size;
      assert.ok(indexSize < 400_000, `主入口 ${indexJs} 体积 (${(indexSize / 1000).toFixed(2)} kB) 必须小于 400 kB`);
    }
  });

  it('预览卡片采用真实盒模型 uiResizeTransition 补间，页脚/复制按钮平滑过渡且调色盘切色响应全局倍率', () => {
    const dialogSrc = readSrc('src/components/excerptCard/ExcerptCardStudioDialog.tsx');

    // 1. 使用 uiResizeTransition 替代高刚度 uiSpring，并移除双层 layout 缩放避免正文变形
    assert.match(dialogSrc, /\buiResizeTransition\b/);
    assert.match(
      dialogSrc,
      /const cardTransition = reducedMotion \? INSTANT_TRANSITION : uiResizeTransition;/
    );
    assert.doesNotMatch(
      dialogSrc,
      /data-testid="excerpt-card-preview-(?:frame|surface)"[\s\S]{0,120}\blayout=/,
      '预览外框与内卡不得使用会拉伸内部文字的 layout 缩放动画'
    );
    assert.match(
      dialogSrc,
      /data-testid="excerpt-card-preview-frame"[\s\S]{0,260}animate=\{\{[\s\S]*?width:\s*aspectGeometry\.logicalWidth[\s\S]*?minHeight:\s*aspectGeometry\.fixedLogicalHeight \?\? 0[\s\S]*?height:\s*aspectGeometry\.fixedLogicalHeight \?\? 'auto'[\s\S]*?padding:\s*paddingMetrics\.framePadding/
    );
    assert.match(
      dialogSrc,
      /data-testid="excerpt-card-preview-surface"[\s\S]{0,260}animate=\{\{[\s\S]*?paddingLeft:\s*paddingMetrics\.cardPaddingX[\s\S]*?paddingRight:\s*paddingMetrics\.cardPaddingX[\s\S]*?paddingTop:\s*paddingMetrics\.cardPaddingY[\s\S]*?paddingBottom:\s*paddingMetrics\.cardPaddingY/
    );

    // 2. 页脚使用 SmoothCollapse + useRetainedValue 防止退场闪空
    assert.match(dialogSrc, /useRetainedValue\(metaLeftParts,\s*hasFooter\)/);
    assert.match(dialogSrc, /useRetainedValue\(metaRightParts,\s*hasFooter\)/);
    assert.match(
      dialogSrc,
      /<SmoothCollapse\s+open=\{hasFooter\}[\s\S]{0,120}<footer[\s\S]{0,80}data-testid="excerpt-card-preview-footer"/
    );

    // 3. 复制按钮使用 SmoothSwap + StableLabelSlot 零抖动三态切换
    assert.match(
      dialogSrc,
      /data-testid="excerpt-copy-image-btn"[\s\S]{0,420}<SmoothSwap[\s\S]{0,600}<StableLabelSlot[\s\S]{0,220}reserveLabels=\{\['复制图片',\s*'已复制图片'\]\}/
    );

    // 4. 三处调色盘切色移除硬编码 duration-200，改为 --md-anim-scale 与 reducedMotion 门控
    assert.doesNotMatch(dialogSrc, /\bduration-200\b/);
    assert.match(
      dialogSrc,
      /const paletteColorTransitionDuration = reducedMotion\s*\?\s*'0ms'\s*:\s*'calc\(200ms \* var\(--md-anim-scale, 1\)\)';/
    );
    const transitionDurationBindings = dialogSrc.match(
      /transitionDuration:\s*paletteColorTransitionDuration/g
    );
    assert.equal(
      transitionDurationBindings?.length,
      3,
      '外框、内卡与顶部色条三处调色盘切色均须绑定 paletteColorTransitionDuration'
    );
  });

  it('共享排版度量 getExcerptTypographyMetrics 统一预览与导出，并支持 1x/2x/3x 倍率与偏好持久化', () => {
    const autoMetrics = getExcerptTypographyMetrics('auto');
    const portraitMetrics = getExcerptTypographyMetrics('3:4');
    const wideMetrics = getExcerptTypographyMetrics('16:9');

    assert.equal(autoMetrics.baseFontSize, 16);
    assert.equal(portraitMetrics.baseFontSize, 16);
    assert.equal(wideMetrics.baseFontSize, 15);
    assert.equal(autoMetrics.headingSizes[1], Math.round(16 * 1.32));
    assert.equal(wideMetrics.headingSizes[1], Math.round(15 * 1.32));
    assert.ok(autoMetrics.paragraphLineHeight > wideMetrics.paragraphLineHeight);

    // 文件名倍率后缀：默认 2x，显式 1x/2x/3x 精准映射
    assert.match(sanitizeCardFilename('写作笔记.md'), /-2x\.png$/);
    assert.match(sanitizeCardFilename('写作笔记.md', 1), /-1x\.png$/);
    assert.match(sanitizeCardFilename('写作笔记.md', 2), /-2x\.png$/);
    assert.match(sanitizeCardFilename('写作笔记.md', 3), /-3x\.png$/);

    // ExcerptCardStudioDialog 消费共享排版度量并暴露 1x/2x/3x 控件
    const dialogSrc = readSrc('src/components/excerptCard/ExcerptCardStudioDialog.tsx');
    assert.match(dialogSrc, /getExcerptTypographyMetrics\(aspectRatio\)/);
    assert.match(dialogSrc, /value=\{exportScale\}/);
    assert.match(dialogSrc, /sanitizeCardFilename\(cleanDocTitle,\s*exportScale\)/);

    // 闭合态短路比较器在开启态对持久化倍率/比例变更敏感，闭合态保持短路
    const baseProps: ExcerptCardStudioProps = {
      open: true,
      onClose: () => {},
      excerptText: '测试摘录',
      sourceKind: 'selection',
      docTitle: '测试.md',
      darkMode: true,
      colorPreset: 'aistudio',
      fontStyle: 'sans',
      aspectRatio: 'auto',
      paddingPreset: 'comfortable',
      exportScale: 2,
      showTitle: true,
      showDate: true,
      showWordCount: true,
      signature: '',
      showToast: () => {},
    };
    assert.equal(areExcerptCardStudioPropsEqual(baseProps, { ...baseProps }), true);
    assert.equal(areExcerptCardStudioPropsEqual(baseProps, { ...baseProps, exportScale: 3 }), false);
    assert.equal(areExcerptCardStudioPropsEqual(baseProps, { ...baseProps, aspectRatio: '16:9' }), false);
    assert.equal(areExcerptCardStudioPropsEqual(baseProps, { ...baseProps, signature: '署名' }), false);
    assert.equal(
      areExcerptCardStudioPropsEqual(
        { ...baseProps, open: false, exportScale: 1 },
        { ...baseProps, open: false, exportScale: 3 }
      ),
      true
    );
  });
});
