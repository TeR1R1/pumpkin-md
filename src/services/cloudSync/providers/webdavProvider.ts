import {
  ConnectionTestResult,
  RemoteFileContent,
  RemoteFileEntry,
  RemoteStorageProvider,
  RemoteSyncAuthError,
  RemoteSyncConflictError,
  RemoteSyncNotFoundError,
  RemoteWriteOptions,
  RemoteWriteResult,
  WebDavConfig,
} from '../types';
import { getUtf8ByteLength } from '../utf8Helpers';

export interface WebDavProxyRequest {
  url: string;
  method: 'OPTIONS' | 'PROPFIND' | 'GET' | 'PUT' | 'MKCOL' | 'MOVE' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
}

export interface WebDavProxyResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

export type WebDavTransportFn = (
  req: WebDavProxyRequest
) => Promise<WebDavProxyResponse>;

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getetag/>
    <d:getcontentlength/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>`;

function encodeBasicAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(binary)}`;
}

function normalizeUrlBase(serverUrl: string): string {
  const trimmed = serverUrl.trim();
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

function normalizeRootSegments(rootPath: string): string[] {
  return rootPath
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
}

function encodePathSegments(segments: string[]): string {
  return segments.map((seg) => encodeURIComponent(seg)).join('/');
}

const WEBDAV_STAT_VERSION_PREFIX = 'stat:';
const LEGACY_STAT_VERSION_REGEX = /^\d+:\d+$/;
const WEAK_ETAG_PREFIX_REGEX = /^W\//i;

function cleanEtag(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (WEAK_ETAG_PREFIX_REGEX.test(trimmed)) {
    const opaqueTag = trimmed
      .replace(WEAK_ETAG_PREFIX_REGEX, '')
      .trim()
      .replace(/^"|"$/g, '');
    return opaqueTag ? `W/"${opaqueTag}"` : '';
  }
  return trimmed.replace(/^"|"$/g, '');
}

/** 判断版本标识是否为弱 ETag（兼容 W/ 与 w/ 大小写及前后空白） */
export function isWeakWebDavEtag(version: string | undefined): boolean {
  if (!version) return false;
  return WEAK_ETAG_PREFIX_REGEX.test(version.trim());
}

/** 生成无 ETag 时的显式回退版本指纹，避免与含冒号的合法 ETag 混淆 */
export function formatWebDavStatVersion(mtimeMs: number, byteLength: number): string {
  return `${WEBDAV_STAT_VERSION_PREFIX}${mtimeMs}:${byteLength}`;
}

/** 判断版本标识是否为无 ETag 回退指纹（兼容历史纯数字冒号格式） */
export function isWebDavFallbackVersion(version: string | undefined): boolean {
  const cleaned = cleanEtag(version);
  if (!cleaned) return true;
  return (
    cleaned.startsWith(WEBDAV_STAT_VERSION_PREFIX) ||
    LEGACY_STAT_VERSION_REGEX.test(cleaned)
  );
}

/** 为条件写/删构造 RFC 9110 If-Match 头；弱 ETag 与回退指纹返回 undefined 以省略该头 */
export function buildWebDavIfMatchHeader(
  expectedVersion: string | undefined
): string | undefined {
  if (!expectedVersion) return undefined;
  if (isWeakWebDavEtag(expectedVersion) || isWebDavFallbackVersion(expectedVersion)) {
    return undefined;
  }
  const normalized = cleanEtag(expectedVersion);
  if (!normalized || isWeakWebDavEtag(normalized)) {
    return undefined;
  }
  return `"${normalized}"`;
}

async function defaultWebDavProxyTransport(
  req: WebDavProxyRequest
): Promise<WebDavProxyResponse> {
  const res = await fetch('/api/sync/webdav-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errMsg =
      (data && typeof data.error === 'string' && data.error) ||
      `WebDAV 代理请求失败 (HTTP ${res.status})`;
    throw new Error(errMsg);
  }
  return data as WebDavProxyResponse;
}

export interface ParsedDavEntry {
  hrefPath: string;
  isCollection: boolean;
  etag: string;
  size: number;
  mtimeMs: number;
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const all = root.getElementsByTagName('*');
  const matches: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const name = (el.localName || el.tagName.split(':').pop() || '').toLowerCase();
    if (name === target) {
      matches.push(el);
    }
  }
  return matches;
}

function getFirstChildText(el: Element, localName: string): string {
  const found = getElementsByLocalName(el, localName);
  return found.length > 0 ? (found[0].textContent || '').trim() : '';
}

function decodeHrefPathname(href: string): string {
  let pathname = href.trim();
  try {
    if (/^https?:\/\//i.test(pathname)) {
      pathname = new URL(pathname).pathname;
    }
  } catch {
    // keep raw
  }
  const segments = pathname
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  return `/${segments.join('/')}`;
}

/**
 * Namespace-agnostic WebDAV multistatus XML parser compatible with
 * Jianguoyun, Nextcloud, Alist, InfiniCLOUD, Nginx, and Apache.
 */
export function parseWebDavMultistatusXml(xmlText: string): ParsedDavEntry[] {
  const entries: ParsedDavEntry[] = [];
  if (!xmlText || !xmlText.trim()) return entries;

  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const responses = getElementsByLocalName(doc, 'response');
    for (const resp of responses) {
      const hrefRaw = getFirstChildText(resp, 'href');
      if (!hrefRaw) continue;
      const hrefPath = decodeHrefPathname(hrefRaw);

      const propstats = getElementsByLocalName(resp, 'propstat');
      let chosenProp: Element | null = null;
      for (const ps of propstats) {
        const statusText = getFirstChildText(ps, 'status');
        if (!statusText || statusText.includes('200')) {
          const props = getElementsByLocalName(ps, 'prop');
          if (props.length > 0) {
            chosenProp = props[0];
            break;
          }
        }
      }
      if (!chosenProp) {
        const props = getElementsByLocalName(resp, 'prop');
        chosenProp = props[0] || resp;
      }

      const isCollection = getElementsByLocalName(chosenProp, 'collection').length > 0;
      const etag = cleanEtag(getFirstChildText(chosenProp, 'getetag'));
      const lenStr = getFirstChildText(chosenProp, 'getcontentlength');
      const size = lenStr ? Math.max(0, Number(lenStr) || 0) : 0;
      const modStr = getFirstChildText(chosenProp, 'getlastmodified');
      const parsedTime = modStr ? Date.parse(modStr) : NaN;
      const mtimeMs = Number.isNaN(parsedTime) ? 0 : parsedTime;

      entries.push({
        hrefPath,
        isCollection,
        etag,
        size,
        mtimeMs,
      });
    }
    return entries;
  }

  // Fallback regex parser for non-DOM Node.js test environments
  const responseRegex = /<(?:[a-zA-Z0-9_-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?response>/gi;
  let match: RegExpExecArray | null;
  while ((match = responseRegex.exec(xmlText)) !== null) {
    const block = match[1];
    const hrefMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?href>/i
    );
    if (!hrefMatch) continue;
    const hrefPath = decodeHrefPathname(hrefMatch[1]);
    const isCollection = /<(?:[a-zA-Z0-9_-]+:)?collection\b[^>]*\/?>/i.test(block);
    const etagMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?getetag\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getetag>/i
    );
    const lenMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?getcontentlength\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getcontentlength>/i
    );
    const modMatch = block.match(
      /<(?:[a-zA-Z0-9_-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?getlastmodified>/i
    );
    const parsedTime = modMatch ? Date.parse(modMatch[1].trim()) : NaN;
    entries.push({
      hrefPath,
      isCollection,
      etag: cleanEtag(etagMatch ? etagMatch[1] : ''),
      size: lenMatch ? Math.max(0, Number(lenMatch[1].trim()) || 0) : 0,
      mtimeMs: Number.isNaN(parsedTime) ? 0 : parsedTime,
    });
  }

  return entries;
}

const DEFAULT_WEBDAV_LIST_CONCURRENCY = 4;

export interface WebDavStorageProviderOptions {
  /** 目录列举（PROPFIND）有界并发上限，默认为 4 */
  listConcurrency?: number;
}

export class WebDavStorageProvider implements RemoteStorageProvider {
  readonly id = 'webdav' as const;
  private readonly config: WebDavConfig;
  private readonly password: string;
  private readonly transport: WebDavTransportFn;
  private readonly listConcurrency: number;
  /** 已确认存在的远端目录 URL 缓存，避免重复发送 MKCOL */
  private readonly ensuredDirs = new Set<string>();
  /** 进行中的 MKCOL Promise 去重表，合并同一目录的并发创建请求 */
  private readonly inFlightMkcol = new Map<string, Promise<void>>();

  constructor(
    config: WebDavConfig,
    password: string,
    transport: WebDavTransportFn = defaultWebDavProxyTransport,
    options?: WebDavStorageProviderOptions
  ) {
    this.config = config;
    this.password = password;
    this.transport = transport;
    this.listConcurrency = Math.max(
      1,
      Math.floor(options?.listConcurrency ?? DEFAULT_WEBDAV_LIST_CONCURRENCY)
    );
  }

  private getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      ...(extra || {}),
    };
    if (this.config.username || this.password) {
      headers.Authorization = encodeBasicAuth(this.config.username, this.password);
    }
    return headers;
  }

  private buildUrl(relPath = '', isDir = false): string {
    const base = normalizeUrlBase(this.config.serverUrl);
    const rootSegs = normalizeRootSegments(this.config.rootPath);
    const relSegs = relPath
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean);
    const encoded = encodePathSegments([...rootSegs, ...relSegs]);
    const url = encoded ? `${base}${encoded}` : base;
    if (isDir && !url.endsWith('/')) {
      return `${url}/`;
    }
    return url;
  }

  private getRootDecodedPath(): string {
    const rootUrl = this.buildUrl('', true);
    return decodeHrefPathname(rootUrl);
  }

  private async ensureDirectoryHierarchy(dirRelPath: string): Promise<void> {
    const rootSegs = normalizeRootSegments(this.config.rootPath);
    const relSegs = dirRelPath
      .replace(/^\/+|\/+$/g, '')
      .split('/')
      .filter(Boolean);
    const base = normalizeUrlBase(this.config.serverUrl);

    const accumulated: string[] = [];
    for (const seg of [...rootSegs, ...relSegs]) {
      accumulated.push(seg);
      const dirUrl = `${base}${encodePathSegments(accumulated)}/`;
      if (this.ensuredDirs.has(dirUrl)) {
        continue;
      }

      let pending = this.inFlightMkcol.get(dirUrl);
      if (!pending) {
        pending = (async () => {
          const res = await this.transport({
            url: dirUrl,
            method: 'MKCOL',
            headers: this.getAuthHeaders(),
          });
          // 201 Created、405 Method Not Allowed（目录已存在）、301/409（目录已存在）均视为目录已就绪
          if (res.status === 401 || res.status === 403) {
            throw new RemoteSyncAuthError('WebDAV 鉴权失败或无创建目录权限');
          }
          if (
            res.status === 200 ||
            res.status === 201 ||
            res.status === 204 ||
            res.status === 301 ||
            res.status === 405 ||
            res.status === 409
          ) {
            this.ensuredDirs.add(dirUrl);
          }
        })().finally(() => {
          this.inFlightMkcol.delete(dirUrl);
        });
        this.inFlightMkcol.set(dirUrl, pending);
      }

      await pending;
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const rawUrl = this.config.serverUrl.trim();
    if (!rawUrl) {
      return { ok: false, message: '请填写 WebDAV 服务器地址' };
    }
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return { ok: false, message: '协议不支持：请使用 https:// 开头的 WebDAV 地址' };
      }
    } catch {
      return { ok: false, message: 'WebDAV 服务器地址格式无效' };
    }

    try {
      const rootUrl = this.buildUrl('', true);
      const res = await this.transport({
        url: rootUrl,
        method: 'PROPFIND',
        headers: this.getAuthHeaders({
          Depth: '0',
          'Content-Type': 'application/xml; charset=utf-8',
        }),
        body: PROPFIND_BODY,
      });

      if (res.status === 207 || (res.status >= 200 && res.status < 300)) {
        return {
          ok: true,
          message: 'WebDAV 连接成功，远端工作区目录可访问',
        };
      }
      if (res.status === 401) {
        return {
          ok: false,
          message: '鉴权失败 (401)：请检查用户名与应用专用密码',
        };
      }
      if (res.status === 403) {
        return {
          ok: false,
          message: '访问被拒绝 (403)：账号缺少该目录的 WebDAV 读写权限',
        };
      }
      if (res.status === 404) {
        // Check if base URL itself is reachable so we can tell user root path doesn't exist yet
        const baseRes = await this.transport({
          url: normalizeUrlBase(this.config.serverUrl),
          method: 'PROPFIND',
          headers: this.getAuthHeaders({
            Depth: '0',
            'Content-Type': 'application/xml; charset=utf-8',
          }),
          body: PROPFIND_BODY,
        });
        if (baseRes.status === 207 || (baseRes.status >= 200 && baseRes.status < 300)) {
          return {
            ok: true,
            message: `服务已连通，远端根目录「${this.config.rootPath || '/'}」将在首次同步时自动创建`,
          };
        }
        return {
          ok: false,
          message: `远端路径不存在 (404)：请检查服务器地址与远端根目录路径`,
        };
      }
      return {
        ok: false,
        message: `WebDAV 服务返回异常状态 (${res.status} ${res.statusText})`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '连接失败';
      return { ok: false, message: msg };
    }
  }

  async listFiles(): Promise<RemoteFileEntry[]> {
    const rootDecoded = this.getRootDecodedPath();
    const files: RemoteFileEntry[] = [];
    const queue: string[] = [''];
    const visited = new Set<string>(['']);
    const waiters: Array<() => void> = [];
    let activeWorkers = 0;
    let rootNotFound = false;
    let hasFatalError = false;
    let fatalError: unknown = null;

    const wakeAllWaiters = () => {
      while (waiters.length > 0) {
        waiters.shift()!();
      }
    };

    const runWorker = async () => {
      while (!hasFatalError && !rootNotFound) {
        if (queue.length === 0) {
          if (activeWorkers === 0) {
            return;
          }
          await new Promise<void>((resolve) => {
            waiters.push(resolve);
          });
          continue;
        }

        const currentRelDir = queue.shift()!;
        activeWorkers++;
        try {
          const dirUrl = this.buildUrl(currentRelDir, true);
          const currentDecodedDir = decodeHrefPathname(dirUrl);

          const res = await this.transport({
            url: dirUrl,
            method: 'PROPFIND',
            headers: this.getAuthHeaders({
              Depth: '1',
              'Content-Type': 'application/xml; charset=utf-8',
            }),
            body: PROPFIND_BODY,
          });

          if (res.status === 404 && currentRelDir === '') {
            // 远端根目录尚未创建时返回空文件列表
            rootNotFound = true;
            return;
          }
          if (res.status === 401 || res.status === 403) {
            throw new RemoteSyncAuthError('WebDAV 鉴权失败，请检查用户名与应用密码');
          }
          if (res.status !== 207 && !(res.status >= 200 && res.status < 300)) {
            throw new Error(`列举 WebDAV 目录失败 (HTTP ${res.status})`);
          }

          const entries = parseWebDavMultistatusXml(res.body);
          for (const entry of entries) {
            const entryPath = entry.hrefPath;
            if (entryPath === currentDecodedDir) continue;

            let relPath = '';
            if (rootDecoded === '/') {
              relPath = entryPath.replace(/^\/+/, '');
            } else if (entryPath.startsWith(`${rootDecoded}/`)) {
              relPath = entryPath.slice(rootDecoded.length + 1);
            } else {
              continue;
            }
            relPath = relPath.replace(/^\/+|\/+$/g, '');
            if (!relPath) continue;

            if (entry.isCollection) {
              if (!visited.has(relPath)) {
                visited.add(relPath);
                queue.push(relPath);
              }
            } else {
              files.push({
                relPath,
                version: entry.etag || formatWebDavStatVersion(entry.mtimeMs, entry.size),
                size: entry.size,
                mtimeMs: entry.mtimeMs,
              });
            }
          }
        } catch (err) {
          if (!hasFatalError) {
            hasFatalError = true;
            fatalError = err;
          }
          return;
        } finally {
          activeWorkers--;
          wakeAllWaiters();
        }
      }
    };

    await Promise.all(Array.from({ length: this.listConcurrency }, () => runWorker()));

    if (hasFatalError) {
      throw fatalError;
    }
    if (rootNotFound) {
      return [];
    }
    return files;
  }

  async readFile(relPath: string): Promise<RemoteFileContent> {
    const fileUrl = this.buildUrl(relPath, false);
    const res = await this.transport({
      url: fileUrl,
      method: 'GET',
      headers: this.getAuthHeaders(),
    });
    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('WebDAV 读取鉴权失败');
    }
    if (res.status === 404) {
      throw new RemoteSyncNotFoundError(`WebDAV 远端文件不存在 (${relPath}: HTTP 404)`);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`读取远端文件失败 (${relPath}: HTTP ${res.status})`);
    }
    const etag = cleanEtag(res.headers.etag);
    const lastMod = res.headers['last-modified']
      ? Date.parse(res.headers['last-modified'])
      : Date.now();
    const mtimeMs = Number.isNaN(lastMod) ? Date.now() : lastMod;
    return {
      relPath,
      content: res.body,
      version: etag || formatWebDavStatVersion(mtimeMs, getUtf8ByteLength(res.body)),
      mtimeMs,
    };
  }

  async writeFile(
    relPath: string,
    content: string,
    options?: RemoteWriteOptions
  ): Promise<RemoteWriteResult> {
    const parentDir = relPath.includes('/')
      ? relPath.slice(0, relPath.lastIndexOf('/'))
      : '';
    await this.ensureDirectoryHierarchy(parentDir);

    const fileUrl = this.buildUrl(relPath, false);
    const headers = this.getAuthHeaders({
      'Content-Type': 'text/plain; charset=utf-8',
    });
    const ifMatch = buildWebDavIfMatchHeader(options?.expectedVersion);
    if (ifMatch) {
      headers['If-Match'] = ifMatch;
    }

    const res = await this.transport({
      url: fileUrl,
      method: 'PUT',
      headers,
      body: content,
    });

    if (res.status === 412 || res.status === 409) {
      throw new RemoteSyncConflictError(
        `远端文件 ${relPath} 已被其他设备修改 (HTTP ${res.status})`
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('WebDAV 写入鉴权失败');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`写入远端文件失败 (${relPath}: HTTP ${res.status})`);
    }

    let version = cleanEtag(res.headers.etag);
    const putLastMod = res.headers['last-modified']
      ? Date.parse(res.headers['last-modified'])
      : NaN;
    let mtimeMs = Number.isNaN(putLastMod) ? Date.now() : putLastMod;
    if (!version) {
      // 部分 WebDAV 服务端在 PUT 响应中省略 ETag，补充发起轻量 PROPFIND Depth: 0 获取版本元数据
      try {
        const statRes = await this.transport({
          url: fileUrl,
          method: 'PROPFIND',
          headers: this.getAuthHeaders({
            Depth: '0',
            'Content-Type': 'application/xml; charset=utf-8',
          }),
          body: PROPFIND_BODY,
        });
        if (statRes.status === 207) {
          const parsed = parseWebDavMultistatusXml(statRes.body);
          if (parsed[0]) {
            version =
              parsed[0].etag || formatWebDavStatVersion(parsed[0].mtimeMs, parsed[0].size);
            if (parsed[0].mtimeMs) mtimeMs = parsed[0].mtimeMs;
          }
        }
      } catch (err) {
        console.warn('[WebDavProvider] PUT 后补充 PROPFIND 元数据失败，已回退本地时间戳:', {
          relPath,
          errName: err instanceof Error ? err.name : 'UnknownError',
        });
      }
    }

    return {
      version: version || formatWebDavStatVersion(mtimeMs, getUtf8ByteLength(content)),
      mtimeMs,
    };
  }

  async renameFile(oldRelPath: string, newRelPath: string): Promise<void> {
    const newParent = newRelPath.includes('/')
      ? newRelPath.slice(0, newRelPath.lastIndexOf('/'))
      : '';
    await this.ensureDirectoryHierarchy(newParent);

    const oldUrl = this.buildUrl(oldRelPath, false);
    const newUrl = this.buildUrl(newRelPath, false);
    const res = await this.transport({
      url: oldUrl,
      method: 'MOVE',
      headers: this.getAuthHeaders({
        Destination: newUrl,
        Overwrite: 'T',
      }),
    });
    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('WebDAV 重命名鉴权失败');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`远端重命名失败 (HTTP ${res.status})`);
    }
  }

  async deleteFile(
    relPath: string,
    options?: { expectedVersion?: string }
  ): Promise<void> {
    const fileUrl = this.buildUrl(relPath, false);
    const headers = this.getAuthHeaders();
    const ifMatch = buildWebDavIfMatchHeader(options?.expectedVersion);
    if (ifMatch) {
      headers['If-Match'] = ifMatch;
    }
    const res = await this.transport({
      url: fileUrl,
      method: 'DELETE',
      headers,
    });
    if (res.status === 404) return;
    if (res.status === 412 || res.status === 409) {
      throw new RemoteSyncConflictError(
        `删除远端文件 ${relPath} 时检测到远端已被其他设备修改 (HTTP ${res.status})`
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('WebDAV 删除鉴权失败');
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`删除远端文件失败 (${relPath}: HTTP ${res.status})`);
    }
  }
}
