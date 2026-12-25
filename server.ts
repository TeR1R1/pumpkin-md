import express from 'express';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';

const WORKSPACE_ROOT = path.resolve(process.cwd());
const IS_PROD = process.env.NODE_ENV === 'production';
const ACTIVE_WORKSPACE_ROOT = IS_PROD
  ? path.resolve('/tmp/teriri_prod_workspace')
  : WORKSPACE_ROOT;
const HOME_DIR_NAME = "TeRiRi's Home";
const HOME_DIR_PATH = path.join(ACTIVE_WORKSPACE_ROOT, HOME_DIR_NAME);
const GEMINI_HUB_FILENAME = 'Gemini 联动.txt';
const GEMINI_HUB_PATH = path.join(HOME_DIR_PATH, GEMINI_HUB_FILENAME);

// Persistent shadow mirror outside /app/applet (dev only) so AI Studio's control-plane snapshot sync
// never wipes out user edits made inside the preview app when sending a chat message.
const MIRROR_STATE_PATH = '/tmp/teriri_workspace_mirror_v1.json';

interface MirrorFileRecord {
  currentContent: string;
  baselineContent: string;
  staleSnapshots: string[];
  updatedByUserAt: number;
}

interface MirrorState {
  files: Record<string, MirrorFileRecord>;
}

const mirrorState: MirrorState = {
  files: {},
};

// In-memory stat cache (mtimeMs + size) so reconciliation never re-reads unchanged multi-MB files
const fileStatCache = new Map<string, { mtimeMs: number; size: number }>();

let isWritingDiskInternally = false;
let reconcilePendingTimer: ReturnType<typeof setTimeout> | null = null;

function loadMirrorStateFromTmp() {
  if (IS_PROD) return;
  try {
    if (fsSync.existsSync(MIRROR_STATE_PATH)) {
      const raw = fsSync.readFileSync(MIRROR_STATE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.files === 'object') {
        mirrorState.files = parsed.files;
      }
    }
  } catch {
    // ignore corrupt tmp state
  }
}

function saveMirrorStateToTmp() {
  if (IS_PROD) return;
  try {
    fsSync.writeFileSync(MIRROR_STATE_PATH, JSON.stringify(mirrorState), 'utf-8');
  } catch {
    // ignore
  }
}

function normalizeVirtualPath(relOrAbsPath: string): string {
  const cleaned = relOrAbsPath.replace(/^\/+/, '');
  return `/${cleaned}`;
}

function recordUserWrite(virtualPath: string, newContent: string, stat?: { mtimeMs: number; size: number }) {
  if (IS_PROD) return;
  const vPath = normalizeVirtualPath(virtualPath);
  const existing = mirrorState.files[vPath];
  const staleSet = new Set<string>(existing?.staleSnapshots || ['']);

  if (existing) {
    if (existing.baselineContent !== newContent) {
      staleSet.add(existing.baselineContent);
    }
    if (existing.currentContent !== newContent) {
      staleSet.add(existing.currentContent);
    }
  } else {
    staleSet.add('');
  }
  staleSet.delete(newContent);

  mirrorState.files[vPath] = {
    currentContent: newContent,
    baselineContent: existing ? existing.baselineContent : newContent,
    staleSnapshots: Array.from(staleSet).slice(-12),
    updatedByUserAt: Date.now(),
  };
  if (stat) {
    fileStatCache.set(vPath, { mtimeMs: stat.mtimeMs, size: stat.size });
  }
  saveMirrorStateToTmp();
}

function recordUserDelete(virtualPath: string) {
  if (IS_PROD) return;
  const vPath = normalizeVirtualPath(virtualPath);
  const prefix = `${vPath}/`;
  for (const key of Object.keys(mirrorState.files)) {
    if (key === vPath || key.startsWith(prefix)) {
      delete mirrorState.files[key];
      fileStatCache.delete(key);
    }
  }
  saveMirrorStateToTmp();
}

function recordUserRename(oldVirtualPath: string, newVirtualPath: string) {
  if (IS_PROD) return;
  const oldV = normalizeVirtualPath(oldVirtualPath);
  const newV = normalizeVirtualPath(newVirtualPath);
  const prefix = `${oldV}/`;
  let changed = false;
  for (const key of Object.keys(mirrorState.files)) {
    if (key === oldV || key.startsWith(prefix)) {
      const targetKey = key === oldV ? newV : `${newV}${key.slice(oldV.length)}`;
      mirrorState.files[targetKey] = {
        ...mirrorState.files[key],
        updatedByUserAt: Date.now(),
      };
      delete mirrorState.files[key];
      const cachedStat = fileStatCache.get(key);
      if (cachedStat) {
        fileStatCache.set(targetKey, cachedStat);
        fileStatCache.delete(key);
      }
      changed = true;
    }
  }
  if (changed) {
    saveMirrorStateToTmp();
  }
}

// Connected SSE clients for instant <30ms text hot-reload without page refresh
const sseClients = new Set<express.Response>();

function broadcastHotReload(vPath: string, content: string, mtimeMs: number) {
  const payload = JSON.stringify({
    type: 'change',
    event: 'file-updated',
    path: vPath,
    content,
    updatedAt: mtimeMs,
    mtimeMs,
    timestamp: Date.now(),
  });
  for (const client of sseClients) {
    try {
      client.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

// Reconcile disk files in TeRiRi's Home with our persistent mirror:
// - Uses `fileStatCache` (mtimeMs + size) to skip `fs.readFile` when a file has not changed on disk.
// - If control-plane-api overwrites a user-edited file with an older stale snapshot (or empty string)
//   when the user sends a chat prompt, restore `currentContent` to disk immediately.
// - If the Agent (Gemini) writes a genuinely new version to disk, adopt it as the new baseline & currentContent
//   and immediately push an SSE hot-reload event to the browser!
async function reconcileHomeDirectoryWithMirror() {
  if (IS_PROD || isWritingDiskInternally) return;
  isWritingDiskInternally = true;
  try {
    await fs.mkdir(HOME_DIR_PATH, { recursive: true });

    // 1. Scan all current files on disk inside TeRiRi's Home
    const scanDiskFiles = async (dirAbs: string, vPrefix: string): Promise<string[]> => {
      const entries = await fs.readdir(dirAbs, { withFileTypes: true });
      const found: string[] = [];
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dirAbs, e.name);
        const vPath = `${vPrefix}/${e.name}`;
        if (e.isDirectory()) {
          const sub = await scanDiskFiles(full, vPath);
          found.push(...sub);
        } else if (e.isFile()) {
          found.push(vPath);
        }
      }
      return found;
    };

    const diskFilePaths = await scanDiskFiles(HOME_DIR_PATH, `/${HOME_DIR_NAME}`);
    const diskSet = new Set(diskFilePaths);
    let stateChanged = false;

    // 2. Check files on disk against mirror using fast stat (mtimeMs + size) check first
    for (const vPath of diskFilePaths) {
      const absPath = resolveSafePath(vPath);
      let statMtime = 0;
      let statSize = 0;
      try {
        const st = await fs.stat(absPath);
        statMtime = st.mtimeMs;
        statSize = st.size;
      } catch {
        continue;
      }

      const rec = mirrorState.files[vPath];
      const cachedStat = fileStatCache.get(vPath);

      // Fast path: if we already have this file in mirror AND its mtimeMs & byte size haven't changed, skip reading disk!
      if (
        rec &&
        cachedStat &&
        cachedStat.mtimeMs === statMtime &&
        cachedStat.size === statSize
      ) {
        continue;
      }

      let diskContent = '';
      try {
        diskContent = await fs.readFile(absPath, 'utf-8');
      } catch {
        continue;
      }

      if (!rec) {
        // First time seeing this file on disk
        mirrorState.files[vPath] = {
          currentContent: diskContent,
          baselineContent: diskContent,
          staleSnapshots: diskContent === '' ? [] : [''],
          updatedByUserAt: 0,
        };
        fileStatCache.set(vPath, { mtimeMs: statMtime, size: statSize });
        stateChanged = true;
        broadcastHotReload(vPath, diskContent, statMtime);
        continue;
      }

      if (diskContent === rec.currentContent) {
        fileStatCache.set(vPath, { mtimeMs: statMtime, size: statSize });
        continue;
      }

      // Disk content differs from rec.currentContent!
      // Was it reverted to a known stale snapshot (or empty string when user had non-empty content)?
      const isRevertedToStale =
        rec.staleSnapshots.includes(diskContent) ||
        (diskContent === '' && rec.currentContent.length > 0 && rec.updatedByUserAt > 0);

      if (isRevertedToStale) {
        // AI Studio control-plane overwrote the file with a stale browser snapshot!
        // Immediately restore the user's latest content back to disk.
        await fs.writeFile(absPath, rec.currentContent, 'utf-8');
        try {
          const restoredStat = await fs.stat(absPath);
          fileStatCache.set(vPath, { mtimeMs: restoredStat.mtimeMs, size: restoredStat.size });
        } catch {
          // ignore
        }
      } else {
        // Genuinely new content written by Gemini Agent on the server side!
        const staleSet = new Set<string>(rec.staleSnapshots);
        if (rec.baselineContent !== diskContent) staleSet.add(rec.baselineContent);
        if (rec.currentContent !== diskContent) staleSet.add(rec.currentContent);
        staleSet.delete(diskContent);

        mirrorState.files[vPath] = {
          currentContent: diskContent,
          baselineContent: diskContent,
          staleSnapshots: Array.from(staleSet).slice(-12),
          updatedByUserAt: rec.updatedByUserAt,
        };
        fileStatCache.set(vPath, { mtimeMs: statMtime, size: statSize });
        stateChanged = true;
        broadcastHotReload(vPath, diskContent, statMtime);
      }
    }

    // 3. Check if any user-created file in mirror was removed by control-plane sync
    for (const [vPath, rec] of Object.entries(mirrorState.files)) {
      if (vPath.startsWith(`/${HOME_DIR_NAME}/`) && !diskSet.has(vPath) && rec.updatedByUserAt > 0) {
        const absPath = resolveSafePath(vPath);
        await fs.mkdir(path.dirname(absPath), { recursive: true });
        await fs.writeFile(absPath, rec.currentContent, 'utf-8');
        try {
          const restoredStat = await fs.stat(absPath);
          fileStatCache.set(vPath, { mtimeMs: restoredStat.mtimeMs, size: restoredStat.size });
        } catch {
          // ignore
        }
      }
    }

    if (stateChanged) {
      saveMirrorStateToTmp();
    }
  } catch {
    // ignore transient errors
  } finally {
    isWritingDiskInternally = false;
  }
}

function scheduleReconcile(delayMs = 25) {
  if (reconcilePendingTimer) {
    clearTimeout(reconcilePendingTimer);
  }
  reconcilePendingTimer = setTimeout(() => {
    reconcilePendingTimer = null;
    reconcileHomeDirectoryWithMirror();
  }, delayMs);
}

const SYSTEM_IGNORED = new Set([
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
  '.env',
  '.env.example',
  '.gitignore',
  'src',
  'public',
  'favicon.ico',
]);

const DEFAULT_GEMINI_HUB_CONTENT = `# Gemini 联动空间
📌 全局约定：回答请保持简洁直接、逻辑清晰。看到文档中有 [待解答]、[待执行] 或 [待推演] 时，请直接在该问题正下方写入回答，并将状态改为 [已解答]、[已完成] 或 [已推演]。

## ❓ [已解答] 这套联动工作流是怎么运作的？
> 💬 Gemini：
直接在这张纯净画布上写下你的问题或指令（或在底部悬浮胶囊输入），然后在左侧聊天框发一句「看联动」，我就会自动读取新增内容，并直接把回答写回每个问题的正下方。
`;

const DEFAULT_WELCOME_CONTENT = `# 欢迎使用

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

async function ensureHomeDirectory() {
  try {
    loadMirrorStateFromTmp();
    await fs.mkdir(HOME_DIR_PATH, { recursive: true });
    if (IS_PROD) {
      const entries = await fs.readdir(HOME_DIR_PATH);
      if (entries.length === 0) {
        await fs.writeFile(
          path.join(HOME_DIR_PATH, '欢迎使用.md'),
          DEFAULT_WELCOME_CONTENT,
          'utf-8'
        );
      }
      return;
    }
    if (!fsSync.existsSync(GEMINI_HUB_PATH)) {
      const mirrorHub = mirrorState.files[`/${HOME_DIR_NAME}/${GEMINI_HUB_FILENAME}`];
      await fs.writeFile(
        GEMINI_HUB_PATH,
        mirrorHub ? mirrorHub.currentContent : DEFAULT_GEMINI_HUB_CONTENT,
        'utf-8'
      );
    }
    const entries = await fs.readdir(HOME_DIR_PATH);
    if (entries.length <= 1) {
      await fs.writeFile(
        path.join(HOME_DIR_PATH, 'notes-1.txt'),
        DEFAULT_WELCOME_CONTENT,
        'utf-8'
      );
    }
    await reconcileHomeDirectoryWithMirror();
  } catch (err) {
    console.error('Failed to initialize home directory:', err);
  }
}

function resolveSafePath(relativePath: string): string {
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) {
    throw new Error('Invalid file path');
  }
  const cleaned = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(ACTIVE_WORKSPACE_ROOT, cleaned);
  const confinementRoot = IS_PROD ? HOME_DIR_PATH : ACTIVE_WORKSPACE_ROOT;
  if (
    resolved !== confinementRoot &&
    !resolved.startsWith(confinementRoot + path.sep)
  ) {
    throw new Error('Invalid path outside workspace');
  }
  if (!IS_PROD && resolved !== ACTIVE_WORKSPACE_ROOT) {
    const relFromRoot = path.relative(ACTIVE_WORKSPACE_ROOT, resolved);
    const topSegment = relFromRoot.split(path.sep)[0];
    if (topSegment.startsWith('.') || SYSTEM_IGNORED.has(topSegment)) {
      throw new Error('Access to system file denied');
    }
  }
  return resolved;
}

export interface FileNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  updatedAt: number;
  mtimeMs: number;
  size: number;
  children?: FileNode[];
}

async function scanDirectory(
  dirAbsPath: string,
  relPrefix: string,
  filterSystem = false
): Promise<FileNode[]> {
  const entries = await fs.readdir(dirAbsPath, { withFileTypes: true });
  const nodes: FileNode[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (filterSystem && SYSTEM_IGNORED.has(entry.name)) continue;

    const fullPath = path.join(dirAbsPath, entry.name);
    const virtualPath = `${relPrefix}/${entry.name}`;
    try {
      const stat = await fs.stat(fullPath);
      if (entry.isDirectory()) {
        const children = await scanDirectory(fullPath, virtualPath, false);
        nodes.push({
          name: entry.name,
          path: virtualPath,
          type: 'directory',
          updatedAt: stat.mtimeMs,
          mtimeMs: stat.mtimeMs,
          size: 0,
          children,
        });
      } else if (entry.isFile()) {
        nodes.push({
          name: entry.name,
          path: virtualPath,
          type: 'file',
          updatedAt: stat.mtimeMs,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        });
      }
    } catch {
      // Ignore transient stat errors
    }
  }

  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    if (a.name === GEMINI_HUB_FILENAME) return -1;
    if (b.name === GEMINI_HUB_FILENAME) return 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
  });

  return nodes;
}

async function collectFileMtimes(
  nodes: FileNode[],
  map: Record<string, { mtimeMs: number; size: number }> = {}
) {
  for (const node of nodes) {
    if (node.type === 'file') {
      map[node.path] = { mtimeMs: node.mtimeMs, size: node.size };
    } else if (node.children) {
      await collectFileMtimes(node.children, map);
    }
  }
  return map;
}

async function startServer() {
  await ensureHomeDirectory();

  // Event-driven fs.watch guardian (debounced 20ms) + low-frequency 5000ms stat-only fallback (dev only)
  // so disk I/O stays 0% when idle while still catching external or control-plane file changes immediately.
  if (!IS_PROD) {
    try {
      fsSync.watch(HOME_DIR_PATH, { recursive: true }, () => {
        scheduleReconcile(20);
      });
    } catch {
      // ignore if recursive watch unsupported
    }

    setInterval(() => {
      reconcileHomeDirectoryWithMirror();
    }, 5000);
  }

  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get(['/api/fs/tree', '/api/files'], async (_req, res) => {
    try {
      await reconcileHomeDirectoryWithMirror();
      const homeChildren = await scanDirectory(HOME_DIR_PATH, `/${HOME_DIR_NAME}`, false);
      const homeStat = await fs.stat(HOME_DIR_PATH);

      const rootTree: FileNode[] = [
        {
          name: HOME_DIR_NAME,
          path: `/${HOME_DIR_NAME}`,
          type: 'directory',
          updatedAt: homeStat.mtimeMs,
          mtimeMs: homeStat.mtimeMs,
          size: 0,
          children: homeChildren,
        },
      ];

      if (!IS_PROD) {
        const rootEntries = await scanDirectory(ACTIVE_WORKSPACE_ROOT, '', true);
        for (const node of rootEntries) {
          if (node.name !== HOME_DIR_NAME) {
            rootTree.push(node);
          }
        }
      }

      const mtimes = await collectFileMtimes(rootTree);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json({
        tree: rootTree,
        mtimes,
        hubPath: IS_PROD ? null : `/${HOME_DIR_NAME}/${GEMINI_HUB_FILENAME}`,
        isProduction: IS_PROD,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to list files' });
    }
  });

  app.get(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      await reconcileHomeDirectoryWithMirror();
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = resolveSafePath(targetPath);
      const vPath = normalizeVirtualPath(targetPath);
      const stat = await fs.stat(absPath);
      const mirrorContent = !IS_PROD ? mirrorState.files[vPath]?.currentContent : undefined;
      const finalContent =
        mirrorContent !== undefined ? mirrorContent : await fs.readFile(absPath, 'utf-8');
      res.json({
        path: vPath,
        name: path.basename(vPath),
        content: finalContent,
        updatedAt: stat.mtimeMs,
        mtimeMs: stat.mtimeMs,
        size: Buffer.byteLength(finalContent, 'utf-8'),
      });
    } catch (err: any) {
      res.status(404).json({ error: err.message || 'File not found' });
    }
  });

  app.post(['/api/fs/file', '/api/file'], async (req, res) => {
    try {
      const { path: targetPath, content } = req.body;
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing file path' });
        return;
      }
      const safeContent = typeof content === 'string' ? content : '';
      const absPath = resolveSafePath(targetPath);
      const vPath = normalizeVirtualPath(targetPath);

      let stat: { mtimeMs: number; size: number };
      isWritingDiskInternally = true;
      try {
        await fs.mkdir(path.dirname(absPath), { recursive: true });
        await fs.writeFile(absPath, safeContent, 'utf-8');
        const st = await fs.stat(absPath);
        stat = { mtimeMs: st.mtimeMs, size: st.size };
        recordUserWrite(vPath, safeContent, stat);
      } finally {
        isWritingDiskInternally = false;
      }

      res.json({
        path: vPath,
        name: path.basename(vPath),
        updatedAt: stat.mtimeMs,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to write file' });
    }
  });

  app.post('/api/append', async (req, res) => {
    try {
      const { path: targetPath, snippet } = req.body;
      if (!targetPath || typeof snippet !== 'string') {
        res.status(400).json({ error: 'Missing path or snippet' });
        return;
      }
      const absPath = resolveSafePath(targetPath);
      const vPath = normalizeVirtualPath(targetPath);

      let existing = mirrorState.files[vPath]?.currentContent;
      if (existing === undefined) {
        try {
          existing = await fs.readFile(absPath, 'utf-8');
        } catch {
          existing = '';
        }
      }

      const sep =
        existing && !existing.endsWith('\n\n')
          ? existing.endsWith('\n')
            ? '\n'
            : '\n\n'
          : '';
      const updated = `${existing}${sep}${snippet}\n`;

      let stat: { mtimeMs: number; size: number };
      isWritingDiskInternally = true;
      try {
        await fs.mkdir(path.dirname(absPath), { recursive: true });
        await fs.writeFile(absPath, updated, 'utf-8');
        const st = await fs.stat(absPath);
        stat = { mtimeMs: st.mtimeMs, size: st.size };
        recordUserWrite(vPath, updated, stat);
      } finally {
        isWritingDiskInternally = false;
      }

      res.json({
        path: vPath,
        name: path.basename(vPath),
        updatedAt: stat.mtimeMs,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to append' });
    }
  });

  app.post(['/api/fs/mkdir', '/api/folder'], async (req, res) => {
    try {
      const { path: targetPath } = req.body;
      if (!targetPath || typeof targetPath !== 'string') {
        res.status(400).json({ error: 'Missing folder path' });
        return;
      }
      const absPath = resolveSafePath(targetPath);
      await fs.mkdir(absPath, { recursive: true });
      res.json({ path: normalizeVirtualPath(targetPath) });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to create folder' });
    }
  });

  app.post(['/api/fs/rename', '/api/rename'], async (req, res) => {
    try {
      const { oldPath, newPath } = req.body;
      if (
        !oldPath ||
        !newPath ||
        typeof oldPath !== 'string' ||
        typeof newPath !== 'string'
      ) {
        res.status(400).json({ error: 'Missing oldPath or newPath' });
        return;
      }
      const absOld = resolveSafePath(oldPath);
      const absNew = resolveSafePath(newPath);
      if (absOld === HOME_DIR_PATH || absOld === GEMINI_HUB_PATH) {
        res.status(400).json({ error: 'Cannot rename system hub file' });
        return;
      }
      const newV = normalizeVirtualPath(newPath);
      isWritingDiskInternally = true;
      try {
        await fs.mkdir(path.dirname(absNew), { recursive: true });
        await fs.rename(absOld, absNew);
        recordUserRename(oldPath, newPath);
        try {
          const st = await fs.stat(absNew);
          if (st.isFile() && !mirrorState.files[newV]) {
            const content = await fs.readFile(absNew, 'utf-8');
            recordUserWrite(newV, content, { mtimeMs: st.mtimeMs, size: st.size });
          }
        } catch {
          // ignore
        }
      } finally {
        isWritingDiskInternally = false;
      }
      res.json({
        oldPath: normalizeVirtualPath(oldPath),
        newPath: newV,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to rename' });
    }
  });

  app.delete(['/api/fs/item', '/api/file'], async (req, res) => {
    try {
      const targetPath = String(req.query.path || '');
      if (!targetPath) {
        res.status(400).json({ error: 'Missing path parameter' });
        return;
      }
      const absPath = resolveSafePath(targetPath);
      if (absPath === HOME_DIR_PATH || absPath === GEMINI_HUB_PATH) {
        res.status(400).json({ error: 'Cannot delete system hub file' });
        return;
      }
      isWritingDiskInternally = true;
      try {
        await fs.rm(absPath, { recursive: true, force: true });
        recordUserDelete(targetPath);
      } finally {
        isWritingDiskInternally = false;
      }
      res.json({ deleted: targetPath });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Failed to delete' });
    }
  });

  // Server-Sent Events (SSE) stream for instant text hot-reload (<30ms, zero page refresh)
  app.get(['/api/fs/watch', '/api/hot-reload'], (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'connected', timestamp: Date.now() })}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', () => {
      sseClients.delete(res);
      clearInterval(heartbeat);
    });
  });

  // Prevent unknown /api/* routes from falling through to Vite's SPA HTML fallback
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  const isProdBuild =
    IS_PROD && fsSync.existsSync(path.join(WORKSPACE_ROOT, 'dist'));
  if (!isProdBuild) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        watch: {
          ignored: [
            "**/TeRiRi's Home/**",
            path.join(WORKSPACE_ROOT, HOME_DIR_NAME, '**'),
          ],
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(WORKSPACE_ROOT, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(WORKSPACE_ROOT, 'dist', 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Workspace Text Editor running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
