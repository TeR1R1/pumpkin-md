import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import {
  ACTIVE_WORKSPACE_ROOT,
  GEMINI_HUB_FILENAME,
  GEMINI_HUB_PATH,
  HOME_DIR_NAME,
  HOME_DIR_PATH,
  IS_PROD,
  SYSTEM_IGNORED,
  getConfinementRoot,
} from './config';

export class PathSecurityError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'PathSecurityError';
    this.statusCode = statusCode;
  }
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

export interface FileStatInfo {
  mtimeMs: number;
  size: number;
}

export function isPathWithin(targetPath: string, rootPath: string): boolean {
  if (targetPath === rootPath) return true;
  const prefix = rootPath.endsWith(path.sep) ? rootPath : rootPath + path.sep;
  return targetPath.startsWith(prefix);
}

export function normalizeVirtualPath(relOrAbsPath: string): string {
  const posixInput = relOrAbsPath.replace(/\\/g, '/');
  const normalized = path.posix.normalize(`/${posixInput}`);
  if (normalized.length > 1 && normalized.endsWith('/')) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

export function toCanonicalVirtualPath(absPath: string): string {
  const resolvedAbs = path.resolve(absPath);
  let baseRoot = ACTIVE_WORKSPACE_ROOT;
  if (!isPathWithin(resolvedAbs, baseRoot)) {
    try {
      const realRoot = fsSync.realpathSync(ACTIVE_WORKSPACE_ROOT);
      if (isPathWithin(resolvedAbs, realRoot)) {
        baseRoot = realRoot;
      }
    } catch {
      // fallback to ACTIVE_WORKSPACE_ROOT
    }
  }
  const rel = path.relative(baseRoot, resolvedAbs);
  const posixRel = rel.split(path.sep).join('/').replace(/^\/+/, '');
  return posixRel ? `/${posixRel}` : '/';
}

function assertSegmentsAllowed(rootPath: string, targetPath: string): void {
  if (targetPath === rootPath) return;
  const relFromRoot = path.relative(rootPath, targetPath);
  const segments = relFromRoot.split(path.sep).filter(Boolean);
  for (const segment of segments) {
    if (segment.startsWith('.')) {
      throw new PathSecurityError('Access to hidden file denied', 403);
    }
  }
  if (!IS_PROD && segments.length > 0 && SYSTEM_IGNORED.has(segments[0])) {
    throw new PathSecurityError('Access to system file denied', 403);
  }
}

export async function resolveSafePath(relativePath: string): Promise<string> {
  if (typeof relativePath !== 'string' || relativePath.includes('\0')) {
    throw new PathSecurityError('Invalid file path', 400);
  }
  const cleaned = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(ACTIVE_WORKSPACE_ROOT, cleaned);
  const confinementRoot = getConfinementRoot();
  if (!isPathWithin(resolved, confinementRoot)) {
    throw new PathSecurityError('Invalid path outside workspace', 403);
  }
  assertSegmentsAllowed(confinementRoot, resolved);

  const realConfinementRoot = await fs.realpath(confinementRoot);

  let current = resolved;
  const trailingSegments: string[] = [];
  while (true) {
    try {
      const lstat = await fs.lstat(current);
      let realCurrent: string;
      try {
        realCurrent = await fs.realpath(current);
      } catch (err: any) {
        if (lstat.isSymbolicLink() || err?.code === 'ELOOP' || err?.code === 'ENOENT') {
          throw new PathSecurityError('Symbolic link target is invalid or outside workspace', 403);
        }
        throw err;
      }

      if (!isPathWithin(realCurrent, realConfinementRoot)) {
        throw new PathSecurityError('Invalid path outside workspace', 403);
      }
      assertSegmentsAllowed(realConfinementRoot, realCurrent);

      const finalRealPath =
        trailingSegments.length > 0
          ? path.resolve(realCurrent, ...trailingSegments)
          : realCurrent;

      if (!isPathWithin(finalRealPath, realConfinementRoot)) {
        throw new PathSecurityError('Invalid path outside workspace', 403);
      }
      assertSegmentsAllowed(realConfinementRoot, finalRealPath);
      return finalRealPath;
    } catch (err: any) {
      if (err instanceof PathSecurityError) {
        throw err;
      }
      if (err?.code === 'ENOENT') {
        const parent = path.dirname(current);
        if (parent === current) {
          throw new PathSecurityError('Invalid path outside workspace', 403);
        }
        trailingSegments.unshift(path.basename(current));
        current = parent;
        continue;
      }
      throw err;
    }
  }
}

export async function isProtectedPath(absPath: string): Promise<boolean> {
  const normalized = path.resolve(absPath);
  const confinementRoot = getConfinementRoot();
  const protectedPaths = new Set<string>([
    ACTIVE_WORKSPACE_ROOT,
    HOME_DIR_PATH,
    GEMINI_HUB_PATH,
    confinementRoot,
  ]);

  try {
    const realWorkspace = await fs.realpath(ACTIVE_WORKSPACE_ROOT);
    const realHomeFromWorkspace = path.join(realWorkspace, HOME_DIR_NAME);
    protectedPaths.add(realWorkspace);
    protectedPaths.add(realHomeFromWorkspace);
    protectedPaths.add(path.join(realHomeFromWorkspace, GEMINI_HUB_FILENAME));
  } catch {
    // ignore if workspace root cannot be resolved
  }

  try {
    const realHome = await fs.realpath(HOME_DIR_PATH);
    protectedPaths.add(realHome);
    protectedPaths.add(path.join(realHome, GEMINI_HUB_FILENAME));
  } catch {
    // ignore if home directory cannot be resolved
  }

  try {
    const realHub = await fs.realpath(GEMINI_HUB_PATH);
    protectedPaths.add(realHub);
  } catch {
    // ignore if hub file does not exist (e.g. production mode)
  }

  try {
    const realConfinement = await fs.realpath(confinementRoot);
    protectedPaths.add(realConfinement);
  } catch {
    // ignore
  }

  return protectedPaths.has(normalized);
}

export async function assertNotProtectedPaths(
  absPaths: string[],
  errorMessage: string
): Promise<void> {
  for (const absPath of absPaths) {
    if (await isProtectedPath(absPath)) {
      throw new PathSecurityError(errorMessage, 403);
    }
  }
}

export async function writeFileWithStat(
  absPath: string,
  content: string,
  onRecorded?: (stat: FileStatInfo) => void
): Promise<FileStatInfo> {
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  await fs.writeFile(absPath, content, 'utf-8');
  const st = await fs.stat(absPath);
  const fileStat: FileStatInfo = { mtimeMs: st.mtimeMs, size: st.size };
  onRecorded?.(fileStat);
  return fileStat;
}

export function sortFileNodes(nodes: FileNode[]): FileNode[] {
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    if (a.name === GEMINI_HUB_FILENAME) return -1;
    if (b.name === GEMINI_HUB_FILENAME) return 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
  });
  return nodes;
}

export async function scanDirectory(
  dirAbsPath: string,
  relPrefix: string,
  filterSystem = false,
  excludeNames?: ReadonlySet<string>
): Promise<FileNode[]> {
  const entries = await fs.readdir(dirAbsPath, { withFileTypes: true });
  const nodes: FileNode[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (filterSystem && SYSTEM_IGNORED.has(entry.name)) continue;
    if (excludeNames?.has(entry.name)) continue;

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

  return sortFileNodes(nodes);
}

export async function collectFileMtimes(
  nodes: FileNode[],
  map: Record<string, FileStatInfo> = {}
): Promise<Record<string, FileStatInfo>> {
  for (const node of nodes) {
    if (node.type === 'file') {
      map[node.path] = { mtimeMs: node.mtimeMs, size: node.size };
    } else if (node.children) {
      await collectFileMtimes(node.children, map);
    }
  }
  return map;
}
