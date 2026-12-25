import path from 'path';

export interface ServerConfigOptions {
  workspaceRoot?: string;
  activeWorkspaceRoot?: string;
  mirrorStatePath?: string;
  isProd?: boolean;
  port?: number;
  host?: string;
  homeDirName?: string;
  geminiHubFilename?: string;
  jsonBodyLimit?: string;
  sseHeartbeatIntervalMs?: number;
  reconcilePollIntervalMs?: number;
  reconcileDebounceMs?: number;
  mirrorSaveDebounceMs?: number;
  maxStaleHashes?: number;
  enableVite?: boolean;
  enableWatchers?: boolean;
}

export interface ServerConfig {
  workspaceRoot: string;
  isProd: boolean;
  activeWorkspaceRoot: string;
  homeDirName: string;
  homeDirPath: string;
  geminiHubFilename: string;
  geminiHubPath: string;
  mirrorStatePath: string;
  port: number;
  host: string;
  jsonBodyLimit: string;
  sseHeartbeatIntervalMs: number;
  reconcilePollIntervalMs: number;
  reconcileDebounceMs: number;
  mirrorSaveDebounceMs: number;
  maxStaleHashes: number;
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
export const GEMINI_HUB_FILENAME = 'Gemini 联动.txt';
export const GEMINI_HUB_PATH = path.join(HOME_DIR_PATH, GEMINI_HUB_FILENAME);

// Persistent shadow mirror outside /app/applet (dev only) so AI Studio's control-plane snapshot sync
// never wipes out user edits made inside the preview app when sending a chat message.
export const MIRROR_STATE_PATH = '/tmp/teriri_workspace_mirror_v1.json';

export const PORT = Number(process.env.PORT) || 3000;
export const DEFAULT_HOST = '0.0.0.0';
export const JSON_BODY_LIMIT = '10mb';
export const SSE_HEARTBEAT_INTERVAL_MS = 15000;
export const RECONCILE_POLL_INTERVAL_MS = 5000;
export const RECONCILE_DEBOUNCE_MS = 20;
export const MIRROR_SAVE_DEBOUNCE_MS = 150;
export const MAX_STALE_HASHES = 32;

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
  const geminiHubFilename = options.geminiHubFilename ?? GEMINI_HUB_FILENAME;
  const geminiHubPath = path.join(homeDirPath, geminiHubFilename);
  const mirrorStatePath = options.mirrorStatePath
    ? path.resolve(options.mirrorStatePath)
    : MIRROR_STATE_PATH;

  return {
    workspaceRoot,
    isProd,
    activeWorkspaceRoot,
    homeDirName,
    homeDirPath,
    geminiHubFilename,
    geminiHubPath,
    mirrorStatePath,
    port: options.port ?? (Number(process.env.PORT) || 3000),
    host: options.host ?? DEFAULT_HOST,
    jsonBodyLimit: options.jsonBodyLimit ?? JSON_BODY_LIMIT,
    sseHeartbeatIntervalMs: options.sseHeartbeatIntervalMs ?? SSE_HEARTBEAT_INTERVAL_MS,
    reconcilePollIntervalMs: options.reconcilePollIntervalMs ?? RECONCILE_POLL_INTERVAL_MS,
    reconcileDebounceMs: options.reconcileDebounceMs ?? RECONCILE_DEBOUNCE_MS,
    mirrorSaveDebounceMs: options.mirrorSaveDebounceMs ?? MIRROR_SAVE_DEBOUNCE_MS,
    maxStaleHashes: options.maxStaleHashes ?? MAX_STALE_HASHES,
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

export function getConfinementRoot(): string {
  return IS_PROD ? HOME_DIR_PATH : ACTIVE_WORKSPACE_ROOT;
}

export const DEFAULT_GEMINI_HUB_CONTENT = `# Gemini 联动空间
📌 全局约定：回答请保持简洁直接、逻辑清晰。看到文档中有 [待解答]、[待执行] 或 [待推演] 时，请直接在该问题正下方写入回答，并将状态改为 [已解答]、[已完成] 或 [已推演]。

## ❓ [已解答] 这套联动工作流是怎么运作的？
> 💬 Gemini：
直接在这张纯净画布上写下你的问题或指令（或在底部悬浮胶囊输入），然后在左侧聊天框发一句「看联动」，我就会自动读取新增内容，并直接把回答写回每个问题的正下方。
`;

export const DEFAULT_WELCOME_CONTENT = `# 欢迎使用

## 一、标题与行内样式

### 三级标题示例

**粗体** · *斜体* · ==高亮== · ~~删除线~~ · \`行内代码\` · [链接](https://example.com)

## 二、语义分色

角色：“引号与「直角引号」自动识别为对话。”（括号内的说明自动弱化）
标签：【重点】与《书名》自动高亮，数字 100% 与网址 https://example.com 自动着重。
// 以双斜杠开头的注释行会自动弱化

## 三、列表与待办

- 无序列表项
1. 有序列表第一项
2. 有序列表第二项

- [ ] 未完成待办（点击左侧方框可直接勾选）
- [x] 已完成待办

## 四、引用与分隔线

> 这是一段引用块，可在右上角设置中切换「竖线 / 卡片 / 书卷」样式。

---

## 五、代码块

\`\`\`ts
// 代码块支持卡片 / 极简 / 终端样式与缩进
const app = "TeRiRi's Home";
console.log(app, 2026);
\`\`\`

## 六、表格

| 样式 | 语法 | 说明 |
| :--- | :---: | ---: |
| 标题 | \`# 文本\` | 冰川蓝 |
| 待办 | \`- [ ] 任务\` | 可点击勾选 |
| 高亮 | \`==重点==\` | 暖金底色 |
`;
