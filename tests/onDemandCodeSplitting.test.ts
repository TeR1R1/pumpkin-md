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
