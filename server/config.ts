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
