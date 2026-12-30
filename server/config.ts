import path from 'path';

export interface ServerConfigOptions {
  workspaceRoot?: string;
  activeWorkspaceRoot?: string;
  mirrorStatePath?: string;
  isProd?: boolean;
  port?: number;
  host?: string;
  homeDirName?: string;
  jsonBodyLimit?: string;
  sseHeartbeatIntervalMs?: number;
  sseMaxClients?: number;
  sseMaxBackpressureBytes?: number;
  sseInlineContentMaxBytes?: number;
  reconcilePollIntervalMs?: number;
  reconcileDebounceMs?: number;
  mirrorSaveDebounceMs?: number;
  maxStaleHashes?: number;
  maxMirrorFileBytes?: number;
  searchCacheMaxBytes?: number;
  searchCacheMaxEntries?: number;
  searchDirCacheTtlMs?: number;
  searchMaxConcurrent?: number;
  enableVite?: boolean;
  enableWatchers?: boolean;
}

export interface ServerConfig {
  workspaceRoot: string;
  isProd: boolean;
  activeWorkspaceRoot: string;
  homeDirName: string;
  homeDirPath: string;
  mirrorStatePath: string;
  port: number;
  host: string;
  jsonBodyLimit: string;
  sseHeartbeatIntervalMs: number;
  sseMaxClients: number;
  sseMaxBackpressureBytes: number;
  sseInlineContentMaxBytes: number;
  reconcilePollIntervalMs: number;
  reconcileDebounceMs: number;
  mirrorSaveDebounceMs: number;
  maxStaleHashes: number;
  maxMirrorFileBytes: number;
  searchCacheMaxBytes: number;
  searchCacheMaxEntries: number;
  searchDirCacheTtlMs: number;
  searchMaxConcurrent: number;
  enableVite: boolean;
  enableWatchers: boolean;
  confinementRoot: string;
}

export const WORKSPACE_ROOT = path.resolve(process.cwd());
export const IS_PROD = process.env.NODE_ENV === 'production';
export const ACTIVE_WORKSPACE_ROOT = IS_PROD
  ? path.resolve('/tmp/teriri_prod_workspace')
  : WORKSPACE_ROOT;

export const HOME_DIR_NAME = "TeRiRi's Home";
export const HOME_DIR_PATH = path.join(ACTIVE_WORKSPACE_ROOT, HOME_DIR_NAME);

// Persistent shadow mirror outside /app/applet (dev only) so AI Studio's control-plane snapshot sync
// never wipes out user edits made inside the preview app when sending a chat message.
export const MIRROR_STATE_PATH = '/tmp/teriri_workspace_mirror_v1.json';

export const PORT = Number(process.env.PORT) || 3000;
export const DEFAULT_HOST = '0.0.0.0';
export const JSON_BODY_LIMIT = '10mb';
export const SSE_HEARTBEAT_INTERVAL_MS = 15000;
// SSE 活跃连接数上限，防止僵尸连接或恶意建连无限占用内存与定时器
export const SSE_MAX_CLIENTS = 64;
// SSE 单连接写缓冲背压高水位（默认 256 KiB），超过阈值立即淘汰慢客户端
export const SSE_MAX_BACKPRESSURE_BYTES = 262144;
// SSE 广播内联正文体积上限（默认 64 KiB），超过阈值仅推送元数据由前端按需拉取
export const SSE_INLINE_CONTENT_MAX_BYTES = 65536;
export const RECONCILE_POLL_INTERVAL_MS = 5000;
export const RECONCILE_DEBOUNCE_MS = 20;
export const MIRROR_SAVE_DEBOUNCE_MS = 150;
export const MAX_STALE_HASHES = 32;
// 防覆盖镜像单文件体积上限（默认 2 MiB），超过上限的文件跳过镜像跟踪
export const MAX_MIRROR_FILE_BYTES = 2 * 1024 * 1024;
// 全文搜索文本 LRU 缓存总字节数上限（默认 24 MiB）与条目数上限（默认 512）
export const SEARCH_CACHE_MAX_BYTES = 24 * 1024 * 1024;
export const SEARCH_CACHE_MAX_ENTRIES = 512;
// 生产环境全文搜索目录扫描短时 TTL 缓存（默认 2000ms）
export const SEARCH_DIR_CACHE_TTL_MS = 2000;
// 跨请求全文搜索最大并发数（默认 4）
export const SEARCH_MAX_CONCURRENT = 4;

export function createServerConfig(options: ServerConfigOptions = {}): ServerConfig {
  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  const workspaceRoot = options.workspaceRoot
    ? path.resolve(options.workspaceRoot)
    : path.resolve(process.cwd());

  const activeWorkspaceRoot = options.activeWorkspaceRoot
    ? path.resolve(options.activeWorkspaceRoot)
    : options.workspaceRoot
      ? workspaceRoot
      : isProd
        ? path.resolve('/tmp/teriri_prod_workspace')
        : workspaceRoot;

  const homeDirName = options.homeDirName ?? HOME_DIR_NAME;
  const homeDirPath = path.join(activeWorkspaceRoot, homeDirName);
  const mirrorStatePath = options.mirrorStatePath
    ? path.resolve(options.mirrorStatePath)
    : MIRROR_STATE_PATH;

  return {
    workspaceRoot,
    isProd,
    activeWorkspaceRoot,
    homeDirName,
    homeDirPath,
    mirrorStatePath,
    port: options.port ?? (Number(process.env.PORT) || 3000),
    host: options.host ?? DEFAULT_HOST,
    jsonBodyLimit: options.jsonBodyLimit ?? JSON_BODY_LIMIT,
    sseHeartbeatIntervalMs: options.sseHeartbeatIntervalMs ?? SSE_HEARTBEAT_INTERVAL_MS,
    sseMaxClients: options.sseMaxClients ?? SSE_MAX_CLIENTS,
    sseMaxBackpressureBytes: options.sseMaxBackpressureBytes ?? SSE_MAX_BACKPRESSURE_BYTES,
    sseInlineContentMaxBytes: options.sseInlineContentMaxBytes ?? SSE_INLINE_CONTENT_MAX_BYTES,
    reconcilePollIntervalMs: options.reconcilePollIntervalMs ?? RECONCILE_POLL_INTERVAL_MS,
    reconcileDebounceMs: options.reconcileDebounceMs ?? RECONCILE_DEBOUNCE_MS,
    mirrorSaveDebounceMs: options.mirrorSaveDebounceMs ?? MIRROR_SAVE_DEBOUNCE_MS,
    maxStaleHashes: options.maxStaleHashes ?? MAX_STALE_HASHES,
    maxMirrorFileBytes: options.maxMirrorFileBytes ?? MAX_MIRROR_FILE_BYTES,
    searchCacheMaxBytes: options.searchCacheMaxBytes ?? SEARCH_CACHE_MAX_BYTES,
    searchCacheMaxEntries: options.searchCacheMaxEntries ?? SEARCH_CACHE_MAX_ENTRIES,
    searchDirCacheTtlMs: options.searchDirCacheTtlMs ?? SEARCH_DIR_CACHE_TTL_MS,
    searchMaxConcurrent: options.searchMaxConcurrent ?? SEARCH_MAX_CONCURRENT,
    enableVite: options.enableVite ?? true,
    enableWatchers: options.enableWatchers ?? true,
    confinementRoot: isProd ? homeDirPath : activeWorkspaceRoot,
  };
}

export const SYSTEM_IGNORED = new Set([
  'node_modules',
  'dist',
  '.git',
  '.aistudio',
  'bun.lock',
  'package-lock.json',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'metadata.json',
  'index.html',
  'server.ts',
  'server',
  '.env',
  '.env.example',
  '.gitignore',
  'src',
  'public',
  'favicon.ico',
]);

export const DEFAULT_WELCOME_CONTENT = `# 欢迎来到 TeRiRi's Home

这是一份**可以边读边点**的交互式写作指南。文档中的内嵌控件按交互语义分为**微缩开关**、**轻盈切换器**与**动作触发链接**，直接接入编辑器真实状态——点击即可实时生效，无需离开正文。

> [!TIP]
> **如何触发内嵌控件**：在阅读模式或编辑态的**非当前行**中直接单击即可生效；当光标位于该行进入编辑态时，可用 \`Ctrl / Cmd + 点击\` 或在链接内按 \`Enter\` 触发，编辑源码依然保持 1:1 零偏移对齐。

---

## 一、外观、配色与沉浸模式

编辑器内置 4 套深浅自适应色板与 3 套精选字体，点击下方切换器即可实时预览：

- **明暗切换**：[深浅模式](setting:theme=toggle) · [深色夜幕](setting:theme=dark) · [浅色纸面](setting:theme=light) · [跟随系统](setting:theme=system)
- **四套色板**：[循环切换色板](setting:palette) · [AI Studio 星夜](setting:palette=aistudio) · [极光森林](setting:palette=aurora) · [暖金文学](setting:palette=editorial) · [极简银灰](setting:palette=mono)
- **排版字体**：[文艺衬线](setting:font=serif) · [现代无衬线](setting:font=sans) · [极客等宽](setting:font=mono)

按需组合你的沉浸写作姿态：

- **视口与专注**：[专注模式](setting:focusMode) · [居中禅模式](setting:zenMode) · [打字机居中滚动](setting:typewriterMode) · [实时分屏预览](setting:expSplitView)
- **聚焦与辅助**：[段落专注淡化](setting:focusDimming) · [单句聚焦](setting:sentenceFocus) · [显示行号](setting:showLineNumbers) · [大纲导航轨](setting:showOutlineRail) · [视图模式](action:toggleReadMode)

---

## 二、零偏移编辑、语义分色与手感动效

编辑态采用统一单一滚动容器与双层零偏移渲染：光标所在行自动展开原始 Markdown 语法，其余行即时呈现排版样式，同时保留丝滑的光标推移与字符落键手感。

- **行内排版**：**粗体** · *斜体* · ==暖金高亮== · ~~删除线~~ · \`行内代码\` · [普通外部链接](https://example.com)
- **动效与手感**：[动效 · 弹性](setting:animPreset=spring) · [动效 · 丝滑](setting:animPreset=smooth) · [动效 · 利落](setting:animPreset=snappy) · [动效 · 极简](setting:animPreset=minimal) · [机械按键音](setting:expKeySound) · [实时排版开关](setting:liveMarkdown) · [超长句柔和提示](setting:expLongSentenceHint)

中文语义分色会在输入时自动识别不同语境：

角色：“双引号与「直角引号」会被自动识别为对话。”（括号内的旁白与注释会自动柔化）
摘要：【重点标签】与《书名号》自动着重，百分比 100% 与网址 https://example.com 自动高亮。
// 以双斜杠开头的行级注释会自动降噪弱化

---

## 三、命令流、大纲与文档安全

在任意空行输入 \`/\` 可唤出斜杠指令菜单；按 \`Ctrl + K\`（Mac 为 \`Cmd + K\`）可打开四标签命令面板，一键切换「命令 / 文件 / 全文搜索 / 待办」：

- **快捷入口**：[打开命令面板](action:openCommandPalette) · [快速文件跳转](action:openFileSearch) · [全库全文检索](action:openFullTextSearch) · [快捷键速查表](action:openShortcuts)
- **日记与快照**：[打开今日日记](action:openDailyNote) · [查看本地版本历史](action:openVersionHistory)
- **大纲重排**：开启左侧大纲轨后，可直接拖拽任意章节标题重排文档结构，支持 \`Ctrl + Z\` 一键撤销。

---

## 四、双链知识网络与跨文档待办

输入 \`[[\` 即可唤起全库双链补全，支持 \`[[文档名]]\` 跨文档跳转、\`[[#三、命令流、大纲与文档安全]]\` 同文档章节锚点，以及 \`![[文档名]]\` 嵌入式实时引用卡片。

- **知识联动**：[双链悬浮预览](setting:expWikilinkPreview) · [打开跨文档待办清单](action:openTodoPanel)
- [ ] 点击左侧复选框可直接完成本条待办，并同步更新待办汇总
- [x] 体验任意内嵌开关、切换器或动作链接，观察状态实时同步

---

## 五、结构化排版：引用、代码块与表格

引用块、代码块与 Markdown 表格均支持一键切换视觉风格，并在编辑态提供上下文悬浮工具条：

- **引用样式**：[竖线强调](setting:quoteBlockStyle=accent-bar) · [浮雕卡片](setting:quoteBlockStyle=card) · [书卷斜体](setting:quoteBlockStyle=editorial)
- **代码样式**：[卡片风格](setting:codeBlockStyle=card) · [极简边框](setting:codeBlockStyle=minimal) · [终端窗口](setting:codeBlockStyle=terminal)
- **表格样式**：[极简横线](setting:tableVisualStyle=minimal) · [边框网格](setting:tableVisualStyle=bordered) · [斑马纹](setting:tableVisualStyle=striped)

> 这是一段引用块示例。点击上方「引用样式」切换器即可实时感受竖线、卡片与书卷三种质感。

\`\`\`ts
// 代码块内置语法高亮、行号统计与右上角一键复制
export function greet(studio: string): string {
  return \`Welcome to \${studio} — 零偏移写作体验\`;
}
\`\`\`

将光标移入下方表格任意单元格，即可自动唤出**双排悬浮表格工具栏**，支持列对齐、增删行列、列宽自动对齐、\`Tab / Shift+Tab\` 跳格与 \`Alt + ← / →\` 整列平移：

| 核心模块 | 快捷触发 | 说明与即时体验 |
| :--- | :---: | ---: |
| 命令面板 | \`Ctrl + K\` | [打开命令面板](action:openCommandPalette) |
| 阅读 / 编辑态 | \`Ctrl + E\` | [视图模式](action:toggleReadMode) |
| 实时分屏 | 顶栏分屏按钮 | [分屏视图](action:toggleSplitView) |
| 自动换行 | 设置中心 | [自动换行](setting:wordWrap) |

---

## 六、按需光学微仪器与创作工坊

所有进阶写作仪器与创作工坊均采用按需加载设计，平时保持零负担，点击下方触发链接即可点亮并展开对应面板：

- **听觉与节律**：[声景共鸣器](action:openSoundscape)（白噪音 / 雨声 / 炉火混音） · [专注棱镜](action:openPomodoro)（番茄钟计时器）
- **进度与分析**：[字数目标瓶](action:openWordGoal)（字数目标追踪） · [韵律光谱仪](action:openCadence)（句长分布与节奏分析）
- **回顾与图谱**：[写作热力矩阵](action:openHeatmap)（每日创作活跃度） · [知识星盘](action:openAstrolabe)（全库双链关系星图）
- **演示与分享**：[光学幻灯片放映器](action:openSlideProjector)（全屏演讲 / 激光指示 / 8 色板联动） · [书摘长图卡片工坊](action:openExcerptCardStudio)（1x / 2x / 3x 高清导出）
- **开关与图表**：[幻灯片开关](setting:expOpticalSlideProjector) · [书摘卡片开关](setting:expExcerptCardStudio) · [Mermaid 图表渲染](setting:showMermaidDiagrams) · [双链嵌入式引用](setting:showWikilinkEmbeds)

---

## 七、导出安全与完整设置

当你使用「导出独立 HTML」或「打印 / 导出 PDF」时，文档中的 \`setting:\` 与 \`action:\` 交互控件会自动降级为简洁的静态语义徽标，不会留下任何失效死链。

需要微调更多细节？直接 [打开快捷偏好面板](action:openSettings) 或进入 [全屏设置中心](action:openSettingsCenter) 开始定制你的写作空间。
`;
