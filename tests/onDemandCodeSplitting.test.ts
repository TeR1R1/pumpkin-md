import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CLOUD_SYNC_CONFIG } from '../src/services/cloudSync/types';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('workspace barrel decouples heavy ZIP, external import, and local providers', () => {
  const barrel = readSource('src/workspace/index.ts');
  assert.doesNotMatch(barrel, /from\s+['"]\.\/zipExport['"]/);
  assert.doesNotMatch(barrel, /from\s+['"]\.\/externalImport['"]/);
  assert.doesNotMatch(barrel, /from\s+['"]\.\/localFsWorkspaceProvider['"]/);
  assert.doesNotMatch(barrel, /from\s+['"]\.\/localIdbWorkspaceProvider['"]/);

  const providersHook = readSource('src/hooks/useWorkspaceProviders.ts');
  assert.doesNotMatch(providersHook, /import\s+\{[^}]*LocalFsWorkspaceProvider/);
  assert.doesNotMatch(providersHook, /import\s+\{[^}]*LocalIdbWorkspaceProvider/);
  assert.match(providersHook, /import\(['"]\.\.\/workspace\/localFsWorkspaceProvider['"]\)/);
  assert.match(providersHook, /import\(['"]\.\.\/workspace\/localIdbWorkspaceProvider['"]\)/);

  const fileTreeHook = readSource('src/hooks/useFileTreeOperations.ts');
  assert.doesNotMatch(fileTreeHook, /^import\s+(?!type\b).*from\s+['"]\.\.\/workspace\/zipExport['"]/m);
  assert.doesNotMatch(fileTreeHook, /^import\s+(?!type\b).*from\s+['"]\.\.\/workspace\/externalImport['"]/m);
  assert.match(fileTreeHook, /import\(['"]\.\.\/workspace\/externalImport['"]\)/);

  const serverProvider = readSource('src/workspace/serverWorkspaceProvider.ts');
  assert.doesNotMatch(serverProvider, /^import\s+(?!type\b).*from\s+['"]\.\/zipExport['"]/m);
  assert.match(serverProvider, /loadZipExport/);
});

test('cloud sync isolates WebDAV and GitHub providers into separate async loaders', async () => {
  const cloudBarrel = readSource('src/services/cloudSync/index.ts');
  assert.doesNotMatch(cloudBarrel, /from\s+['"]\.\/webdavProvider['"]/);
  assert.doesNotMatch(cloudBarrel, /from\s+['"]\.\/githubProvider['"]/);

  const cloudConsumers = [
    readSource('src/hooks/useCloudSync.ts'),
    readSource('src/components/settings/CloudSyncCard.tsx'),
    readSource('src/components/CloudSyncConflictModal.tsx'),
  ];
  for (const src of cloudConsumers) {
    assert.doesNotMatch(src, /^import\s+(?!type\b).*from\s+['"].*\/cloudSync\/syncEngine['"]/m);
    assert.doesNotMatch(src, /^import\s+(?!type\b).*from\s+['"].*\/cloudSync\/credentialStore['"]/m);
    assert.doesNotMatch(src, /^import\s+(?!type\b).*from\s+['"].*\/cloudSync\/webdavProvider['"]/m);
    assert.doesNotMatch(src, /^import\s+(?!type\b).*from\s+['"].*\/cloudSync\/githubProvider['"]/m);
  }

  const loaderSrc = readSource('src/services/cloudSync/loader.ts');
  assert.match(loaderSrc, /import\(['"]\.\/syncEngine['"]\)/);
  assert.match(loaderSrc, /import\(['"]\.\/credentialStore['"]\)/);
  assert.match(loaderSrc, /import\(['"]\.\/providers\/webdavProvider['"]\)/);
  assert.match(loaderSrc, /import\(['"]\.\/providers\/githubProvider['"]\)/);

  const cloudLoader = await import('../src/services/cloudSync/loader');
  const p1 = cloudLoader.loadSyncEngine();
  const p2 = cloudLoader.loadSyncEngine();
  assert.strictEqual(p1, p2, 'loadSyncEngine must cache its in-flight/resolved Promise');
  const syncMod = await p1;
  assert.equal(typeof syncMod.runIncrementalSync, 'function');
  assert.equal(typeof syncMod.resolveSyncConflictItem, 'function');

  const c1 = cloudLoader.loadCredentialStore();
  const c2 = cloudLoader.loadCredentialStore();
  assert.strictEqual(c1, c2, 'loadCredentialStore must cache its Promise');
  const credMod = await c1;
  assert.equal(typeof credMod.loadCloudSecrets, 'function');
  assert.equal(typeof credMod.saveCloudSecrets, 'function');

  const webdav = await cloudLoader.createRemoteStorageProviderAsync(
    {
      ...DEFAULT_CLOUD_SYNC_CONFIG,
      enabled: true,
      provider: 'webdav',
      webdav: {
        ...DEFAULT_CLOUD_SYNC_CONFIG.webdav,
        serverUrl: 'https://dav.example.com',
        username: 'user',
        rootPath: '/notes',
      },
    },
    { webdavPassword: 'secret', githubToken: '' }
  );
  assert.equal(webdav.id, 'webdav');

  const github = await cloudLoader.createRemoteStorageProviderAsync(
    {
      ...DEFAULT_CLOUD_SYNC_CONFIG,
      enabled: true,
      provider: 'github',
      github: {
        ...DEFAULT_CLOUD_SYNC_CONFIG.github,
        repo: 'octo/notes',
        branch: 'main',
        rootPath: '',
      },
    },
    { webdavPassword: '', githubToken: 'ghp_test' }
  );
  assert.equal(github.id, 'github');
});

test('markdownRenderer decouples readableMarkdownRenderer and DualLayerEditorView/App lazy-load non-initial views', () => {
  const mdBarrel = readSource('src/utils/markdownRenderer.tsx');
  assert.doesNotMatch(mdBarrel, /readableMarkdownRenderer/);

  const appSrc = readSource('src/App.tsx');
  assert.match(appSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/SplitReferenceSidebar['"]\)/);
  assert.match(appSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/components\/TagAggregationPopover['"]\)/);
  assert.match(appSrc, /useHasActivated/);

  const dualLayerSrc = readSource('src/components/DualLayerEditorView.tsx');
  assert.doesNotMatch(dualLayerSrc, /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/readableMarkdownRenderer['"]/m);
  assert.doesNotMatch(dualLayerSrc, /^import\s+(?!type\b).*from\s+['"]\.\/WikilinkPreviewCard['"]/m);
  assert.doesNotMatch(dualLayerSrc, /^import\s+(?!type\b).*from\s+['"]\.\/FootnotePreviewCard['"]/m);
  assert.doesNotMatch(dualLayerSrc, /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/wikilinkPreviewHelpers['"]/m);
  assert.match(dualLayerSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/ReadableMarkdownView['"]\)/);
  assert.match(dualLayerSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/WikilinkPreviewCard['"]\)/);
  assert.match(dualLayerSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/FootnotePreviewCard['"]\)/);
  assert.match(dualLayerSrc, /import\(['"]\.\.\/utils\/wikilinkPreviewHelpers['"]\)/);
});

test('on-demand loaders for ZIP, table helpers, slash commands, and sound engine cache and resolve cleanly', async () => {
  const zipLoader = await import('../src/workspace/zipExportLoader');
  const zp1 = zipLoader.loadZipExport();
  const zp2 = zipLoader.loadZipExport();
  assert.strictEqual(zp1, zp2, 'loadZipExport must cache its Promise');
  const zipMod = await zp1;
  assert.equal(typeof zipMod.buildWorkspaceZipBlob, 'function');

  const tableLoader = await import('../src/utils/tableAdvancedLoader');
  const tableMod = await tableLoader.loadTableAdvancedHelpers();
  assert.equal(typeof tableMod.moveTableRow, 'function');
  assert.equal(typeof tableMod.parseDelimitedToMarkdownTable, 'function');
  assert.strictEqual(tableLoader.getCachedTableAdvancedHelpers(), tableMod);

  const slashLoader = await import('../src/utils/slashCommandsLoader');
  const sp1 = slashLoader.loadSlashCommands();
  const sp2 = slashLoader.loadSlashCommands();
  assert.strictEqual(sp1, sp2, 'loadSlashCommands must cache its Promise');
  const slashMod = await sp1;
  assert.equal(typeof slashMod.createSlashCommandItems, 'function');
  assert.equal(typeof slashMod.filterSlashCommands, 'function');

  const soundLoader = await import('../src/utils/soundEngineLoader');
  const snd1 = soundLoader.loadSoundEngine();
  const snd2 = soundLoader.loadSoundEngine();
  assert.strictEqual(snd1, snd2, 'loadSoundEngine must cache its Promise');
  const soundMod = await snd1;
  assert.equal(typeof soundMod.playKeySound, 'function');
  assert.equal(typeof soundMod.playPrismCompleteChime, 'function');

  const textHelpers = await import('../src/utils/textHelpers');
  assert.equal(typeof textHelpers.isCursorInCodeContext, 'function');
});

test('non-initial optical instrument and print CSS rules are split out of initial src/index.css', () => {
  const indexCss = readSource('src/index.css');
  assert.doesNotMatch(indexCss, /@keyframes\s+(?:vial|prism|astrolabe)/);
  assert.doesNotMatch(indexCss, /\.(?:vial-|prism-|astrolabe-)/);
  assert.doesNotMatch(indexCss, /\.print-document-root/);
  assert.doesNotMatch(indexCss, /@media\s+print/);
  // 核心编辑器脚注定位脉冲仍保留在首屏样式中
  assert.match(indexCss, /\.md-footnote-target-pulse/);

  const opticalCss = readSource('src/styles/optical-instruments.css');
  assert.match(opticalCss, /@keyframes\s+vialMeniscusPulse/);
  assert.match(opticalCss, /@keyframes\s+prismRunningPulse/);
  assert.match(opticalCss, /@keyframes\s+astrolabeCenterBreathe/);
  assert.match(opticalCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const opticalDialogs = [
    'src/components/optical/WordGoalVialDialog.tsx',
    'src/components/optical/FocusPrismDialog.tsx',
    'src/components/optical/WikilinkAstrolabeDialog.tsx',
  ];
  for (const dialogPath of opticalDialogs) {
    const dialogSrc = readSource(dialogPath);
    assert.match(
      dialogSrc,
      /import\s+['"]\.\.\/\.\.\/styles\/optical-instruments\.css['"];/,
      `${dialogPath} 必须按需引入 optical-instruments.css`
    );
  }

  const printViewSrc = readSource('src/components/PrintDocumentView.tsx');
  assert.match(printViewSrc, /import\(?['"]\.\.\/styles\/print\.css['"]\)?/);
});

test('wikilinkBatchUpdater, todoHelpers, and heatmap dialog analytics are kept out of initial entry hooks', () => {
  const fileTreeHook = readSource('src/hooks/useFileTreeOperations.ts');
  assert.doesNotMatch(
    fileTreeHook,
    /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/wikilinkBatchUpdater['"]/m
  );
  assert.match(fileTreeHook, /import\(['"]\.\.\/utils\/wikilinkBatchUpdater['"]\)/);

  const workspaceSyncHook = readSource('src/hooks/useWorkspaceSync.ts');
  assert.doesNotMatch(
    workspaceSyncHook,
    /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/todoHelpers['"]/m
  );
  assert.match(workspaceSyncHook, /import\(['"]\.\.\/utils\/todoHelpers['"]\)/);

  const appSlicesHook = readSource('src/hooks/useAppSlices.ts');
  assert.doesNotMatch(
    appSlicesHook,
    /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/writingHeatmapHelpers['"]/m
  );
  assert.match(appSlicesHook, /from\s+['"]\.\.\/utils\/writingHeatmapCore['"]/);

  const heatmapStore = readSource('src/stores/writingHeatmapStore.ts');
  assert.match(heatmapStore, /from\s+['"]\.\.\/utils\/writingHeatmapCore['"]/);

  const metricsHook = readSource('src/hooks/useDocumentMetricsAndBacklinks.ts');
  assert.doesNotMatch(metricsHook, /import\s+\{[^}]*\bwritingHeatmapStore\b[^}]*\}/);
  assert.match(metricsHook, /\bobserveDocWordCountInHeatmap\b/);
});

test('Vite build plugin strips legacy KaTeX .woff/.ttf font fallbacks while retaining all 20 .woff2 fonts', async () => {
  const { isKatexMinCssId, stripKatexLegacyFontFallbacks } = await import('../vite.config');

  // 兼容 POSIX 与 Windows 路径分隔符及查询参数
  assert.equal(isKatexMinCssId('/app/node_modules/katex/dist/katex.min.css'), true);
  assert.equal(isKatexMinCssId('C:\\project\\node_modules\\katex\\dist\\katex.min.css?direct'), true);
  assert.equal(isKatexMinCssId('/app/src/index.css'), false);

  const katexCss = readSource('node_modules/katex/dist/katex.min.css');
  const stripped = stripKatexLegacyFontFallbacks(katexCss);
  const fontFaceBlocks = stripped.match(/@font-face\{[^}]+\}/g) ?? [];
  assert.equal(fontFaceBlocks.length, 20, '应完整保留全部 20 套 KaTeX 字体声明');
  assert.equal(
    fontFaceBlocks.every((block) => /\.woff2\)/.test(block)),
    true,
    '每套 KaTeX 字体声明必须保留 .woff2 字体源'
  );
  assert.doesNotMatch(stripped, /\.woff\)/);
  assert.doesNotMatch(stripped, /\.ttf\)/);

  // 若本地已执行生产构建，则进一步校验 dist/assets/ 不再产出旧版 KaTeX .woff / .ttf 字体文件
  const distAssetsDir = path.join(ROOT, 'dist', 'assets');
  if (fs.existsSync(distAssetsDir)) {
    const assetFiles = fs.readdirSync(distAssetsDir);
    const woff2Fonts = assetFiles.filter((f) => /^KaTeX_.*\.woff2$/.test(f));
    const legacyFonts = assetFiles.filter((f) => /^KaTeX_.*\.(?:woff|ttf)$/.test(f));
    assert.ok(woff2Fonts.length >= 19, '构建产物中应保留现代 KaTeX .woff2 字体文件');
    assert.deepEqual(legacyFonts, [], '构建产物 dist/assets/ 不应包含冗余的 KaTeX_*.woff 或 KaTeX_*.ttf');
  }
});

test('shared-core narrows out lazy/on-demand modules and entry hooks avoid static heavy imports', async () => {
  const viteConfig = readSource('vite.config.ts');
  const sharedCoreMatch = viteConfig.match(/name:\s*'shared-core'[\s\S]*?test:\s*\/([^\n]+)\//);
  assert.ok(sharedCoreMatch, 'vite.config.ts 必须保留 shared-core 分组配置');
  const sharedCoreRegexSrc = sharedCoreMatch[1];
  for (const excluded of [
    'settingsKeyboardNav',
    'proseCadenceHelpers',
    'idbDocStore',
    'tableMotionHelpers',
    'inlineSettingLinks',
    'useInlineSettingLinks',
    'codeSyntaxTokenizer',
  ]) {
    assert.equal(
      sharedCoreRegexSrc.includes(excluded),
      false,
      `shared-core 分组正则不应再包含非首屏或纯懒加载模块 ${excluded}`
    );
  }

  // writingHeatmapStore 解耦 writingHeatmapHelpers
  const heatmapStore = readSource('src/stores/writingHeatmapStore.ts');
  assert.doesNotMatch(
    heatmapStore,
    /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/writingHeatmapHelpers['"]/m
  );

  // useLiveSemanticHighlight 使用轻量 longSentenceHelpers，proseCadenceHelpers 保留重导出
  const liveHighlight = readSource('src/hooks/useLiveSemanticHighlight.ts');
  assert.doesNotMatch(
    liveHighlight,
    /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/proseCadenceHelpers['"]/m
  );
  assert.match(liveHighlight, /from\s+['"]\.\.\/utils\/longSentenceHelpers['"]/);
  const proseCadence = readSource('src/utils/proseCadenceHelpers.ts');
  assert.match(proseCadence, /computeLongSentenceRangesByLine/);

  // App.tsx 与 DualLayerEditorView.tsx 均不再静态导入 tableMotionHelpers
  const appSrc = readSource('src/App.tsx');
  assert.doesNotMatch(
    appSrc,
    /^import\s+(?!type\b).*from\s+['"]\.\/utils\/tableMotionHelpers['"]/m
  );
  const dualLayerSrc = readSource('src/components/DualLayerEditorView.tsx');
  assert.doesNotMatch(
    dualLayerSrc,
    /^import\s+(?!type\b).*from\s+['"]\.\.\/utils\/tableMotionHelpers['"]/m
  );

  const tableMotionLoader = await import('../src/utils/tableMotionLoader');
  const tm1 = tableMotionLoader.loadTableMotionHelpers();
  const tm2 = tableMotionLoader.loadTableMotionHelpers();
  assert.strictEqual(tm1, tm2, 'loadTableMotionHelpers 必须缓存模块级 Promise');
  const tmMod = await tm1;
  assert.equal(typeof tmMod.buildTableAlignActionSnapshot, 'function');
  assert.equal(typeof tmMod.buildTableColSwapActionSnapshot, 'function');
  assert.equal(typeof tmMod.runTableEditMotion, 'function');
  assert.strictEqual(tableMotionLoader.getCachedTableMotionHelpers(), tmMod);

  // idbDocStore 改为按需动态加载
  for (const relPath of [
    'src/utils/docCache.ts',
    'src/hooks/useVersionHistory.ts',
    'src/hooks/useFileTreeOperations.ts',
    'src/hooks/useCloudSync.ts',
  ]) {
    const src = readSource(relPath);
    assert.doesNotMatch(
      src,
      /^import\s+(?!type\b).*from\s+['"](?:\.|\.\.\/utils)\/idbDocStore['"]/m,
      `${relPath} 不应静态导入 idbDocStore`
    );
  }
  const idbLoader = await import('../src/utils/idbDocStoreLoader');
  const idb1 = idbLoader.loadIdbDocStore();
  const idb2 = idbLoader.loadIdbDocStore();
  assert.strictEqual(idb1, idb2, 'loadIdbDocStore 必须缓存模块级 Promise');
  const idbMod = await idb1;
  assert.equal(typeof idbMod.saveDocSnapshot, 'function');
});

test('src/index.css restricts Tailwind v4 scan to ../src and splits readableInlineControls.css', () => {
  const indexCss = readSource('src/index.css');
  assert.match(indexCss, /^@import\s+"tailwindcss"\s+source\("\.\.\/src"\);/);
  assert.match(
    indexCss,
    /::selection\s*\{[^}]*background-color:\s*color-mix\([^;]*var\(--accent-primary[^)]*\)[^;]*\);/,
    'src/index.css 必须在 @layer base 中声明基于 --accent-primary 的语义化全局 ::selection 规则'
  );
  assert.doesNotMatch(indexCss, /\.md-inline-cmd-pill\b/);
  assert.doesNotMatch(indexCss, /@keyframes\s+mdInlineCyclePop\b/);

  const indexHtml = readSource('index.html');
  assert.equal(
    indexHtml.includes('selection:bg-[#A8C7FA]/25'),
    false,
    'index.html 不应再残留因 source("../src") 失效的 selection:bg-[#A8C7FA]/25 类名'
  );

  const readableInlineCss = readSource('src/styles/readableInlineControls.css');
  assert.match(readableInlineCss, /\.md-inline-cmd-pill\b/);
  assert.match(readableInlineCss, /\.md-inline-cmd-toggle\b/);
  assert.match(readableInlineCss, /\.md-inline-cmd-cycle\b/);
  assert.match(readableInlineCss, /\.md-inline-cmd-action\b/);
  assert.match(readableInlineCss, /@keyframes\s+mdInlineCyclePop\b/);
  assert.match(readableInlineCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const rendererSrc = readSource('src/utils/readableMarkdownRenderer.tsx');
  assert.match(rendererSrc, /import\(['"]\.\.\/styles\/readableInlineControls\.css['"]\)/);

  // 若本地已执行生产构建，校验首屏 CSS 不含测试泄漏类与阅读内联控件类、保留全局 ::selection，且主入口 < 400 kB
  const distAssetsDir = path.join(ROOT, 'dist', 'assets');
  if (fs.existsSync(distAssetsDir)) {
    const assetFiles = fs.readdirSync(distAssetsDir);
    const indexCssFile = assetFiles.find((f) => /^index-.*\.css$/.test(f));
    const readableCssFile = assetFiles.find((f) => /^readableInlineControls-.*\.css$/.test(f));
    const indexJsFile = assetFiles.find((f) => /^index-.*\.js$/.test(f));
    assert.ok(indexCssFile, '构建产物应包含首屏 index-*.css');
    assert.ok(readableCssFile, '构建产物应包含异步 readableInlineControls-*.css');
    assert.ok(indexJsFile, '构建产物应包含主入口 index-*.js');

    const builtIndexCss = fs.readFileSync(path.join(distAssetsDir, indexCssFile), 'utf8');
    assert.equal(builtIndexCss.includes('::selection'), true, '首屏 CSS 必须包含全局 ::selection 规则');
    assert.equal(builtIndexCss.includes('w-\\[86px\\]'), false, '首屏 CSS 不应包含 tests/ 泄漏类 w-[86px]');
    assert.equal(builtIndexCss.includes('min-w-\\[92px\\]'), false, '首屏 CSS 不应包含 tests/ 泄漏类 min-w-[92px]');
    assert.equal(builtIndexCss.includes('.md-inline-cmd-pill'), false, '首屏 CSS 不应包含阅读模式 .md-inline-cmd-pill');

    const indexJsSizeBytes = fs.statSync(path.join(distAssetsDir, indexJsFile)).size;
    assert.ok(
      indexJsSizeBytes < 400_000,
      `主入口 ${indexJsFile} 体积 (${(indexJsSizeBytes / 1000).toFixed(2)} kB) 必须小于 400 kB`
    );
  }
});

test('all fire-and-forget loadIdbDocStore() chains include .catch() and migrateDocCachePath is awaitable', async () => {
  const targetFiles = [
    'src/utils/docCache.ts',
    'src/hooks/useVersionHistory.ts',
    'src/hooks/useFileTreeOperations.ts',
    'src/hooks/useCloudSync.ts',
    'src/services/cloudSync/cloudSyncExecutor.ts',
  ];

  const extractChainedStatement = (src: string, startIndex: number): string => {
    let parenDepth = 0;
    let braceDepth = 0;
    for (let i = startIndex; i < src.length; i++) {
      const ch = src[i];
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth--;
      else if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth--;
      else if (ch === ';' && parenDepth === 0 && braceDepth === 0) {
        return src.slice(startIndex, i + 1);
      }
    }
    return src.slice(startIndex);
  };

  for (const relPath of targetFiles) {
    const src = readSource(relPath);
    const voidCallRegex = /void\s+loadIdbDocStore\(\)/g;
    let match: RegExpExecArray | null;
    while ((match = voidCallRegex.exec(src)) !== null) {
      const stmt = extractChainedStatement(src, match.index);
      assert.match(
        stmt,
        /\.catch\(/,
        `${relPath} 中的异步链缺少 .catch() 兜底处理:\n${stmt}`
      );
    }
  }

  // docCache.ts 中 migrateDocCachePath 必须返回 Promise<void> 且带有 .catch() 兜底
  const docCacheSrc = readSource('src/utils/docCache.ts');
  const migrateFnMatch = docCacheSrc.match(
    /export\s+function\s+migrateDocCachePath\([\s\S]*?\n\}/
  );
  assert.ok(migrateFnMatch, 'src/utils/docCache.ts 必须导出 migrateDocCachePath');
  assert.match(migrateFnMatch[0], /\):\s*Promise<void>/, 'migrateDocCachePath 必须返回 Promise<void>');
  assert.match(migrateFnMatch[0], /return\s+loadIdbDocStore\(\)[\s\S]*?\.catch\(/);

  // useFileTreeOperations.ts 中 handleConfirmRename 与 handleMoveNode 必须 await migrateDocCachePath
  const fileTreeSrc = readSource('src/hooks/useFileTreeOperations.ts');
  const renameBlock = fileTreeSrc.match(/const\s+handleConfirmRename\s*=\s*async[\s\S]*?runWikilinkAutoUpdateAndNotify/);
  assert.ok(renameBlock, 'handleConfirmRename 必须存在');
  assert.match(
    renameBlock[0],
    /await\s+migrateDocCachePath\(/,
    'handleConfirmRename 必须在调用 runWikilinkAutoUpdateAndNotify 前 await migrateDocCachePath'
  );

  const moveBlock = fileTreeSrc.match(/const\s+handleMoveNode\s*=\s*async[\s\S]*?runWikilinkAutoUpdateAndNotify/);
  assert.ok(moveBlock, 'handleMoveNode 必须存在');
  assert.match(
    moveBlock[0],
    /await\s+migrateDocCachePath\(/,
    'handleMoveNode 必须在调用 runWikilinkAutoUpdateAndNotify 前 await migrateDocCachePath'
  );

  // 运行时校验：在无 indexedDB 的 Node 环境下，migrateDocCachePath 返回 Promise 并安全 resolve
  const { migrateDocCachePath } = await import('../src/utils/docCache');
  const result = migrateDocCachePath('/old-note.md', '/new-note.md', 'server:default');
  assert.ok(result instanceof Promise, 'migrateDocCachePath 运行时必须返回 Promise');
  await assert.doesNotReject(() => result);
});

test('five editor popovers split into independent lazy modules without pulling SLASH_ICON_MAP into lightweight popovers', () => {
  const appSrc = readSource('src/App.tsx');
  assert.doesNotMatch(
    appSrc,
    /import\(['"]\.\/components\/SlashAndLineHelperPopovers['"]\)/,
    'src/App.tsx 不应再通过聚合文件 SlashAndLineHelperPopovers 懒加载编辑器浮层'
  );

  const popoverNames = [
    'SlashCommandMenu',
    'WikilinkSuggestMenu',
    'TagSuggestMenu',
    'MissingWikilinkPromptPill',
    'LineHelperChip',
  ];
  for (const name of popoverNames) {
    assert.match(
      appSrc,
      new RegExp(`lazy\\(\\(\\)\\s*=>\\s*import\\(['"]\\.\\/components\\/editorPopovers\\/${name}['"]\\)`),
      `src/App.tsx 必须直接懒加载 ./components/editorPopovers/${name}`
    );
  }

  // 轻量浮层不得引入 lucide-react 冗余图标或 slashCommands
  const lineHelperSrc = readSource('src/components/editorPopovers/LineHelperChip.tsx');
  assert.doesNotMatch(lineHelperSrc, /from\s+['"]lucide-react['"]/, 'LineHelperChip.tsx 不应引入任何 lucide-react 图标');
  for (const lightFile of [
    'src/components/editorPopovers/WikilinkSuggestMenu.tsx',
    'src/components/editorPopovers/TagSuggestMenu.tsx',
    'src/components/editorPopovers/MissingWikilinkPromptPill.tsx',
    'src/components/editorPopovers/LineHelperChip.tsx',
  ]) {
    const src = readSource(lightFile);
    assert.doesNotMatch(src, /SLASH_ICON_MAP/, `${lightFile} 不应包含 SLASH_ICON_MAP`);
    assert.doesNotMatch(src, /slashCommands/, `${lightFile} 不应依赖 slashCommands`);
  }

  // 若本地已执行生产构建，校验 dist/assets/ 中五个浮层已形成独立懒加载分块
  const distAssetsDir = path.join(ROOT, 'dist', 'assets');
  if (fs.existsSync(distAssetsDir)) {
    const assetFiles = fs.readdirSync(distAssetsDir);
    for (const name of popoverNames) {
      const chunkFile = assetFiles.find((f) => new RegExp(`^${name}-.*\\.js$`).test(f));
      assert.ok(chunkFile, `构建产物 dist/assets/ 应包含独立懒加载分块 ${name}-*.js`);
    }
  }
});

test('initial code splitting governs shared-core priority, removes broad vendor-lucide, decouples static re-export leaks, and lazy-loads status/outline sub-overlays', () => {
  const viteConfig = readSource('vite.config.ts');
  assert.doesNotMatch(
    viteConfig,
    /name:\s*'vendor-lucide'/,
    'vite.config.ts 不应再将全部 lucide-react 图标强制归入首屏 vendor-lucide 分组'
  );

  const priorityOf = (groupName: string): number => {
    const m = viteConfig.match(
      new RegExp(`name:\\s*'${groupName}'[\\s\\S]*?priority:\\s*(\\d+)`)
    );
    assert.ok(m, `vite.config.ts 必须包含 ${groupName} 分组与 priority 配置`);
    return Number(m[1]);
  };
  const sharedCorePriority = priorityOf('shared-core');
  for (const editorGroup of ['editor-renderer', 'editor-canvas', 'editor-state']) {
    const groupPriority = priorityOf(editorGroup);
    assert.ok(
      sharedCorePriority > groupPriority,
      `shared-core 优先级 (${sharedCorePriority}) 必须高于 ${editorGroup} (${groupPriority})`
    );
    assert.match(
      viteConfig,
      new RegExp(
        `name:\\s*'${editorGroup}'[\\s\\S]{0,400}includeDependenciesRecursively:\\s*false`
      ),
      `${editorGroup} 必须显式配置 includeDependenciesRecursively: false`
    );
  }

  // 1. 盘古之白排版引擎常量与实现解耦
  const textHelpersSrc = readSource('src/utils/textHelpers.ts');
  assert.doesNotMatch(textHelpersSrc, /from\s+['"]\.\/cjkTypographyFormatter['"]/);
  assert.match(textHelpersSrc, /from\s+['"]\.\/cjkTypographyConstants['"]/);
  const editorCommandsSrc = readSource('src/hooks/useEditorCommands.ts');
  assert.match(editorCommandsSrc, /import\(['"]\.\.\/utils\/cjkTypographyFormatter['"]\)/);

  // 2. Wikilink renameRewriter 不再通过 wikilinkHelpers 桶文件静态重导出
  const wikilinkHelpersSrc = readSource('src/utils/wikilinkHelpers.ts');
  assert.doesNotMatch(wikilinkHelpersSrc, /renameRewriter/);
  const wikilinkBatchSrc = readSource('src/utils/wikilinkBatchUpdater.ts');
  assert.match(wikilinkBatchSrc, /from\s+['"]\.\/wikilink\/renameRewriter['"]/);

  // 3. CARD_PREF_MAPPING 拆离 defaultPrefs 并按需动态导入
  const defaultPrefsSrc = readSource('src/components/settings/defaultPrefs.ts');
  assert.doesNotMatch(defaultPrefsSrc, /\bCARD_PREF_MAPPING\b/);
  const stateAndPrefsSrc = readSource('src/hooks/useEditorStateAndPrefs.ts');
  assert.doesNotMatch(
    stateAndPrefsSrc,
    /^import\s+(?!type\b).*CARD_PREF_MAPPING/m
  );
  assert.match(stateAndPrefsSrc, /import\(['"]\.\.\/components\/settings\/cardPrefMapping['"]\)/);

  // 4. 状态栏统计详情浮层与大纲未链接提及按需懒加载
  const statusBarSrc = readSource('src/components/statusBar/StatusBarMetadata.tsx');
  assert.doesNotMatch(
    statusBarSrc,
    /^import\s+(?!type\b).*from\s+['"]\.\/StatusBarDetailsPopover['"]/m
  );
  assert.match(statusBarSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/StatusBarDetailsPopover['"]\)/);

  const outlineBarrelSrc = readSource('src/components/outline/index.ts');
  assert.doesNotMatch(outlineBarrelSrc, /OutlineUnlinkedMentions/);
  const outlineRailSrc = readSource('src/components/outline/OutlineRailView.tsx');
  assert.doesNotMatch(
    outlineRailSrc,
    /^import\s+(?!type\b).*from\s+['"]\.\/OutlineUnlinkedMentions['"]/m
  );
  assert.match(outlineRailSrc, /lazy\(\(\)\s*=>\s*import\(['"]\.\/OutlineUnlinkedMentions['"]\)/);

  // 若本地已执行生产构建，核验构建产物分包与首屏无泄漏
  const distIndexHtmlPath = path.join(ROOT, 'dist', 'index.html');
  const distAssetsDir = path.join(ROOT, 'dist', 'assets');
  if (fs.existsSync(distIndexHtmlPath) && fs.existsSync(distAssetsDir)) {
    const assetFiles = fs.readdirSync(distAssetsDir);
    const jsAssets = assetFiles.filter((f) => f.endsWith('.js'));

    for (const asyncChunkPrefix of [
      'StatusBarDetailsPopover',
      'OutlineUnlinkedMentions',
      'cjkTypographyFormatter',
      'cardPrefMapping',
    ]) {
      assert.ok(
        jsAssets.some((f) => new RegExp(`^${asyncChunkPrefix}-.*\\.js$`).test(f)),
        `构建产物 dist/assets/ 应包含独立异步分块 ${asyncChunkPrefix}-*.js`
      );
    }

    const sharedCoreFile = jsAssets.find((f) => /^shared-core-.*\.js$/.test(f));
    assert.ok(sharedCoreFile, '构建产物应包含 shared-core-*.js');
    const sharedCoreSize = fs.statSync(path.join(distAssetsDir, sharedCoreFile)).size;
    assert.ok(
      sharedCoreSize >= 50_000,
      `shared-core (${(sharedCoreSize / 1000).toFixed(2)} kB) 应恢复承接共享核心模块，不应空心萎缩`
    );

    const indexHtml = fs.readFileSync(distIndexHtmlPath, 'utf8');
    const initialPreloadJs = new Set(
      [...indexHtml.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((m) => m[1])
    );

    const canvasFile = jsAssets.find((f) => /^editor-canvas-.*\.js$/.test(f));
    assert.ok(canvasFile, '构建产物应包含 editor-canvas-*.js');
    let canvasReverseImporters = 0;
    for (const f of jsAssets) {
      if (initialPreloadJs.has(f)) continue;
      const content = fs.readFileSync(path.join(distAssetsDir, f), 'utf8');
      if (content.includes(canvasFile)) {
        canvasReverseImporters += 1;
      }
    }
    assert.ok(
      canvasReverseImporters <= 10,
      `异步 chunk 对 ${canvasFile} 的反向静态依赖数 (${canvasReverseImporters}) 应显著收敛（<= 10）`
    );

    // 校验 4 个新拆出的异步分块均不在首屏预加载清单中
    for (const asyncChunkPrefix of [
      'StatusBarDetailsPopover',
      'OutlineUnlinkedMentions',
      'cjkTypographyFormatter',
      'cardPrefMapping',
    ]) {
      const chunkFile = jsAssets.find((f) => new RegExp(`^${asyncChunkPrefix}-.*\\.js$`).test(f));
      assert.ok(chunkFile);
      assert.equal(
        initialPreloadJs.has(chunkFile),
        false,
        `异步分块 ${chunkFile} 不应出现在 dist/index.html 首屏预加载清单中`
      );
    }

    const cjkChunk = jsAssets.find((f) => /^cjkTypographyFormatter-.*\.js$/.test(f));
    assert.ok(cjkChunk);
    assert.ok(
      fs.statSync(path.join(distAssetsDir, cjkChunk)).size >= 5_000,
      `异步分块 ${cjkChunk} 应独立承载盘古之白排版引擎实现`
    );

    const cardPrefChunk = jsAssets.find((f) => /^cardPrefMapping-.*\.js$/.test(f));
    assert.ok(cardPrefChunk);
    assert.ok(
      fs.statSync(path.join(distAssetsDir, cardPrefChunk)).size >= 2_500,
      `异步分块 ${cardPrefChunk} 应独立承载 CARD_PREF_MAPPING 重置映射表`
    );

    // 校验首屏预加载分包不含已解耦的 renameRewriter 改写逻辑与 CARD_PREF_MAPPING 重置映射表
    for (const f of initialPreloadJs) {
      const content = fs.readFileSync(path.join(distAssetsDir, f), 'utf8');
      assert.equal(
        content.includes('rewriteWikilinksInContent'),
        false,
        `首屏分包 ${f} 不应包含 renameRewriter 改写逻辑`
      );
      assert.equal(
        content.includes('group:"typography",key:"fontStyle"'),
        false,
        `首屏分包 ${f} 不应包含 CARD_PREF_MAPPING 重置映射表`
      );
    }
  }
});
