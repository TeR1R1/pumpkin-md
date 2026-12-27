import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import {
  GEMINI_HUB_FILENAME,
  SYSTEM_IGNORED,
  type ServerConfig,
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

export interface ResolveSafePathOptions {
  realConfinementRoot?: string;
}

export interface FsUtils {
  toCanonicalVirtualPath(absPath: string): string;
  resolveSafePath(relativePath: string, options?: ResolveSafePathOptions): Promise<string>;
  isProtectedPath(absPath: string): Promise<boolean>;
  assertNotProtectedPaths(absPaths: string[], errorMessage: string): Promise<void>;
  writeFileWithStat(
    absPath: string,
    content: string | Buffer,
    onRecorded?: (stat: FileStatInfo) => void
  ): Promise<FileStatInfo>;
  sortFileNodes(nodes: FileNode[]): FileNode[];
  scanDirectory(
    dirAbsPath: string,
    relPrefix: string,
    filterSystem?: boolean,
    excludeNames?: ReadonlySet<string>
  ): Promise<FileNode[]>;
  collectFileMtimes(
    nodes: FileNode[],
    map?: Record<string, FileStatInfo>
  ): Promise<Record<string, FileStatInfo>>;
}

export function isPathWithin(targetPath: string, rootPath: string): boolean {
  if (targetPath === rootPath) return true;
  const prefix = rootPath.endsWith(path.sep) ? rootPath : rootPath + path.sep;
  return targetPath.startsWith(prefix);
}

function getErrnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function normalizeVirtualPath(relOrAbsPath: string): string {
  const posixInput = relOrAbsPath.replace(/\\/g, '/');
  const normalized = path.posix.normalize(`/${posixInput}`);
  if (normalized.length > 1 && normalized.endsWith('/')) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

export async function writeFileWithStat(
  absPath: string,
  content: string | Buffer,
  onRecorded?: (stat: FileStatInfo) => void
): Promise<FileStatInfo> {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);
  const tempPath = path.join(dir, `.${base}.${process.pid}.${randomUUID()}.tmp`);

  await fs.mkdir(dir, { recursive: true });
  try {
    if (typeof content === 'string') {
      await fs.writeFile(tempPath, content, 'utf-8');
    } else {
      await fs.writeFile(tempPath, content);
    }
    await fs.rename(tempPath, absPath);
    const st = await fs.stat(absPath);
    const fileStat: FileStatInfo = { mtimeMs: st.mtimeMs, size: st.size };
    onRecorded?.(fileStat);
    return fileStat;
  } catch (err) {
    try {
      await fs.unlink(tempPath);
    } catch (unlinkErr) {
      if (getErrnoCode(unlinkErr) !== 'ENOENT') {
        console.warn('[fsUtils] 清理原子写入临时文件失败:', {
          targetPath: absPath,
          tempPath,
          code: getErrnoCode(unlinkErr),
          error: getErrorMessage(unlinkErr),
        });
      }
    }
    throw err;
  }
}

export function sortFileNodes(
  nodes: FileNode[],
  geminiHubFilename = GEMINI_HUB_FILENAME
): FileNode[] {
  nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    if (a.name === geminiHubFilename) return -1;
    if (b.name === geminiHubFilename) return 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
  });
  return nodes;
}

const DEFAULT_SCAN_CONCURRENCY = 12;

class AsyncSemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) {
        next();
      }
    }
  }
}

async function scanDirectoryWithSemaphore(
  dirAbsPath: string,
  relPrefix: string,
  filterSystem: boolean,
  excludeNames: ReadonlySet<string> | undefined,
  geminiHubFilename: string,
  semaphore: AsyncSemaphore
): Promise<FileNode[]> {
  const entries = await semaphore.run(() =>
    fs.readdir(dirAbsPath, { withFileTypes: true })
  );

  const tasks: Array<Promise<FileNode | null>> = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (filterSystem && SYSTEM_IGNORED.has(entry.name)) continue;
    if (excludeNames?.has(entry.name)) continue;

    const isDir = entry.isDirectory();
    const isFile = entry.isFile();
    if (!isDir && !isFile) continue;

    const fullPath = path.join(dirAbsPath, entry.name);
    const virtualPath = `${relPrefix}/${entry.name}`;

    tasks.push(
      (async (): Promise<FileNode | null> => {
        try {
          const stat = await semaphore.run(() => fs.stat(fullPath));
          if (isDir) {
            const children = await scanDirectoryWithSemaphore(
              fullPath,
              virtualPath,
              false,
              undefined,
              geminiHubFilename,
              semaphore
            );
            return {
              name: entry.name,
              path: virtualPath,
              type: 'directory',
              updatedAt: stat.mtimeMs,
              mtimeMs: stat.mtimeMs,
              size: 0,
              children,
            };
          }
          return {
            name: entry.name,
            path: virtualPath,
            type: 'file',
            updatedAt: stat.mtimeMs,
            mtimeMs: stat.mtimeMs,
            size: stat.size,
          };
        } catch (err) {
          if (getErrnoCode(err) !== 'ENOENT') {
            console.warn('[fsUtils] 扫描目录项失败，已跳过:', {
              path: fullPath,
              code: getErrnoCode(err),
              error: getErrorMessage(err),
            });
          }
          return null;
        }
      })()
    );
  }

  const resolvedNodes = await Promise.all(tasks);
  const nodes: FileNode[] = [];
  for (const node of resolvedNodes) {
    if (node) nodes.push(node);
  }

  return sortFileNodes(nodes, geminiHubFilename);
}

export async function scanDirectory(
  dirAbsPath: string,
  relPrefix: string,
  filterSystem = false,
  excludeNames?: ReadonlySet<string>,
  geminiHubFilename = GEMINI_HUB_FILENAME
): Promise<FileNode[]> {
  const semaphore = new AsyncSemaphore(DEFAULT_SCAN_CONCURRENCY);
  return scanDirectoryWithSemaphore(
    dirAbsPath,
    relPrefix,
    filterSystem,
    excludeNames,
    geminiHubFilename,
    semaphore
  );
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

export function createFsUtils(config: ServerConfig): FsUtils {
  const toCanonicalVirtualPath = (absPath: string): string => {
    const resolvedAbs = path.resolve(absPath);
    let baseRoot = config.activeWorkspaceRoot;
    if (!isPathWithin(resolvedAbs, baseRoot)) {
      try {
        const realRoot = fsSync.realpathSync(config.activeWorkspaceRoot);
        if (isPathWithin(resolvedAbs, realRoot)) {
          baseRoot = realRoot;
        }
      } catch (err) {
        if (getErrnoCode(err) !== 'ENOENT') {
          console.warn('[fsUtils] 解析工作区真实路径失败，已回退配置路径:', {
            path: config.activeWorkspaceRoot,
            code: getErrnoCode(err),
            error: getErrorMessage(err),
          });
        }
      }
    }
    const rel = path.relative(baseRoot, resolvedAbs);
    const posixRel = rel.split(path.sep).join('/').replace(/^\/+/, '');
    return posixRel ? `/${posixRel}` : '/';
  };

  const assertSegmentsAllowed = (rootPath: string, targetPath: string): void => {
    if (targetPath === rootPath) return;
    const relFromRoot = path.relative(rootPath, targetPath);
    const segments = relFromRoot.split(path.sep).filter(Boolean);
    for (const segment of segments) {
      if (segment.startsWith('.')) {
        throw new PathSecurityError('Access to hidden file denied', 403);
      }
    }
    if (!config.isProd && segments.length > 0 && SYSTEM_IGNORED.has(segments[0])) {
      throw new PathSecurityError('Access to system file denied', 403);
    }
  };

  const resolveSafePath = async (
    relativePath: string,
    options?: ResolveSafePathOptions
  ): Promise<string> => {
    if (typeof relativePath !== 'string' || relativePath.includes('\0')) {
      throw new PathSecurityError('Invalid file path', 400);
    }
    const cleaned = relativePath.replace(/^\/+/, '');
    const resolved = path.resolve(config.activeWorkspaceRoot, cleaned);
    const confinementRoot = config.confinementRoot;
    if (!isPathWithin(resolved, confinementRoot)) {
      throw new PathSecurityError('Invalid path outside workspace', 403);
    }
    assertSegmentsAllowed(confinementRoot, resolved);

    const realConfinementRoot =
      options?.realConfinementRoot || (await fs.realpath(confinementRoot));

    let current = resolved;
    const trailingSegments: string[] = [];
    while (true) {
      try {
        const lstat = await fs.lstat(current);
        let realCurrent: string;
        try {
          realCurrent = await fs.realpath(current);
        } catch (err: unknown) {
          const code = getErrnoCode(err);
          if (lstat.isSymbolicLink() || code === 'ELOOP' || code === 'ENOENT') {
            throw new PathSecurityError(
              'Symbolic link target is invalid or outside workspace',
              403
            );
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
      } catch (err: unknown) {
        if (err instanceof PathSecurityError) {
          throw err;
        }
        if (getErrnoCode(err) === 'ENOENT') {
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
  };

  const resolveRealPathIfExists = async (
    targetPath: string,
    label: string
  ): Promise<string | null> => {
    try {
      return await fs.realpath(targetPath);
    } catch (err) {
      if (getErrnoCode(err) !== 'ENOENT') {
        console.warn('[fsUtils] 解析受保护路径 realpath 失败:', {
          label,
          path: targetPath,
          code: getErrnoCode(err),
          error: getErrorMessage(err),
        });
      }
      return null;
    }
  };

  const isProtectedPath = async (absPath: string): Promise<boolean> => {
    const normalized = path.resolve(absPath);
    const confinementRoot = config.confinementRoot;
    const protectedPaths = new Set<string>([
      config.activeWorkspaceRoot,
      config.homeDirPath,
      config.geminiHubPath,
      confinementRoot,
    ]);

    const realWorkspace = await resolveRealPathIfExists(
      config.activeWorkspaceRoot,
      'activeWorkspaceRoot'
    );
    if (realWorkspace) {
      const realHomeFromWorkspace = path.join(realWorkspace, config.homeDirName);
      protectedPaths.add(realWorkspace);
      protectedPaths.add(realHomeFromWorkspace);
      protectedPaths.add(path.join(realHomeFromWorkspace, config.geminiHubFilename));
    }

    const realHome = await resolveRealPathIfExists(config.homeDirPath, 'homeDirPath');
    if (realHome) {
      protectedPaths.add(realHome);
      protectedPaths.add(path.join(realHome, config.geminiHubFilename));
    }

    // 生产模式下 geminiHubPath 可能不存在，ENOENT 属于预期分支
    const realHub = await resolveRealPathIfExists(config.geminiHubPath, 'geminiHubPath');
    if (realHub) {
      protectedPaths.add(realHub);
    }

    const realConfinement = await resolveRealPathIfExists(confinementRoot, 'confinementRoot');
    if (realConfinement) {
      protectedPaths.add(realConfinement);
    }

    return protectedPaths.has(normalized);
  };

  const assertNotProtectedPaths = async (
    absPaths: string[],
    errorMessage: string
  ): Promise<void> => {
    for (const absPath of absPaths) {
      if (await isProtectedPath(absPath)) {
        throw new PathSecurityError(errorMessage, 403);
      }
    }
  };

  return {
    toCanonicalVirtualPath,
    resolveSafePath,
    isProtectedPath,
    assertNotProtectedPaths,
    writeFileWithStat,
    sortFileNodes: (nodes) => sortFileNodes(nodes, config.geminiHubFilename),
    scanDirectory: (dirAbsPath, relPrefix, filterSystem = false, excludeNames) =>
      scanDirectory(dirAbsPath, relPrefix, filterSystem, excludeNames, config.geminiHubFilename),
    collectFileMtimes,
  };
}
