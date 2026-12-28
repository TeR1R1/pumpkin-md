import {
  ConnectionTestResult,
  GitHubConfig,
  RemoteFileContent,
  RemoteFileEntry,
  RemoteStorageProvider,
  RemoteSyncAuthError,
  RemoteSyncConflictError,
  RemoteSyncNotFoundError,
  RemoteWriteOptions,
  RemoteWriteResult,
} from '../types';

export type GitHubFetchFn = typeof fetch;

const GITHUB_API_BASE = 'https://api.github.com';

/**
 * Chunked UTF-8 to Base64 encoder safe for >120,000-char / multi-MB documents
 * (avoids call-stack overflow from String.fromCharCode(...bytes)).
 */
export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000; // 32KB chunks
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let chunkStr = '';
    for (let j = 0; j < slice.length; j++) {
      chunkStr += String.fromCharCode(slice[j]);
    }
    parts.push(chunkStr);
  }
  return btoa(parts.join(''));
}

export function base64ToUtf8(base64: string): string {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function parseRepoSlug(repo: string): { owner: string; name: string } | null {
  const cleaned = repo
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  return { owner: parts[0], name: parts[1] };
}

function encodeRepoPath(pathStr: string): string {
  return pathStr
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export class GitHubStorageProvider implements RemoteStorageProvider {
  readonly id = 'github' as const;
  private readonly config: GitHubConfig;
  private readonly token: string;
  private readonly fetchFn: GitHubFetchFn;
  private readonly apiBase: string;

  constructor(
    config: GitHubConfig,
    token: string,
    options?: { fetchFn?: GitHubFetchFn; apiBase?: string }
  ) {
    this.config = config;
    this.token = token.trim();
    this.fetchFn = options?.fetchFn ?? ((input, init) => fetch(input, init));
    this.apiBase = (options?.apiBase ?? GITHUB_API_BASE).replace(/\/+$/, '');
  }

  private getRepoInfo(): { owner: string; name: string; branch: string; rootPrefix: string } {
    const parsed = parseRepoSlug(this.config.repo);
    if (!parsed) {
      throw new Error('GitHub 仓库格式无效，请使用「owner/repo」格式');
    }
    const branch = this.config.branch.trim() || 'main';
    const rootPrefix = this.config.rootPath.trim().replace(/^\/+|\/+$/g, '');
    return { ...parsed, branch, rootPrefix };
  }

  private buildFullRepoPath(relPath: string): string {
    const { rootPrefix } = this.getRepoInfo();
    const cleaned = relPath.replace(/^\/+|\/+$/g, '');
    return rootPrefix ? `${rootPrefix}/${cleaned}` : cleaned;
  }

  private getHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(extra || {}),
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    return headers;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const parsed = parseRepoSlug(this.config.repo);
    if (!parsed) {
      return {
        ok: false,
        message: '仓库名称格式无效：请填写如 username/my-notes',
      };
    }
    if (!this.token) {
      return {
        ok: false,
        message: '请填写具有 Contents 读写权限的 GitHub Fine-grained PAT',
      };
    }

    const branch = this.config.branch.trim() || 'main';
    try {
      const repoRes = await this.fetchFn(
        `${this.apiBase}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}`,
        { headers: this.getHeaders() }
      );
      if (repoRes.status === 401) {
        return {
          ok: false,
          message: '鉴权失败 (401)：PAT 无效或已过期，请重新生成令牌',
        };
      }
      if (repoRes.status === 403) {
        return {
          ok: false,
          message: '权限不足 (403)：请确认 PAT 已授予目标仓库的 Contents 读写权限',
        };
      }
      if (repoRes.status === 404) {
        return {
          ok: false,
          message: `未找到仓库 ${parsed.owner}/${parsed.name} (404)，或令牌无权访问该私有仓库`,
        };
      }
      if (!repoRes.ok) {
        return {
          ok: false,
          message: `访问 GitHub 仓库失败 (HTTP ${repoRes.status})`,
        };
      }

      const branchRes = await this.fetchFn(
        `${this.apiBase}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(
          parsed.name
        )}/branches/${encodeURIComponent(branch)}`,
        { headers: this.getHeaders() }
      );
      if (branchRes.status === 404) {
        return {
          ok: false,
          message: `分支「${branch}」不存在 (404)，请检查分支名称或先初始化仓库`,
        };
      }
      if (!branchRes.ok) {
        return {
          ok: false,
          message: `检查分支「${branch}」失败 (HTTP ${branchRes.status})`,
        };
      }

      return {
        ok: true,
        message: `GitHub 仓库 ${parsed.owner}/${parsed.name} (${branch}) 连接成功`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '网络请求失败';
      return { ok: false, message: `连接 GitHub 失败：${msg}` };
    }
  }

  async listFiles(): Promise<RemoteFileEntry[]> {
    const { owner, name, branch, rootPrefix } = this.getRepoInfo();
    const res = await this.fetchFn(
      `${this.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name
      )}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { headers: this.getHeaders() }
    );

    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('GitHub PAT 鉴权失败或权限不足');
    }
    if (res.status === 409) {
      // GitHub 对空仓库返回 HTTP 409，仅此状态视为空文件列表
      return [];
    }
    if (res.status === 404) {
      throw new Error(
        `获取 GitHub 目录树失败 (HTTP 404)：分支「${branch}」不存在、仓库「${owner}/${name}」不可访问或令牌权限不足，已中止本次同步`
      );
    }
    if (!res.ok) {
      throw new Error(`获取 GitHub 目录树失败 (HTTP ${res.status})`);
    }

    const data = (await res.json()) as {
      truncated?: boolean;
      tree?: Array<{ path: string; type: string; sha: string; size?: number }>;
    };
    if (data.truncated === true) {
      throw new Error(
        'GitHub 仓库目录树返回结果已被截断（超出递归列举上限），已中止本次同步以避免误删本地文档，请在配置中缩小同步子目录范围'
      );
    }
    const entries: RemoteFileEntry[] = [];
    const prefixWithSlash = rootPrefix ? `${rootPrefix}/` : '';

    for (const item of data.tree || []) {
      if (item.type !== 'blob' || !item.path || !item.sha) continue;
      let relPath = item.path;
      if (prefixWithSlash) {
        if (!relPath.startsWith(prefixWithSlash)) continue;
        relPath = relPath.slice(prefixWithSlash.length);
      }
      if (!relPath) continue;
      entries.push({
        relPath,
        version: item.sha,
        size: typeof item.size === 'number' ? item.size : 0,
        mtimeMs: 0,
      });
    }

    return entries;
  }

  async readFile(relPath: string): Promise<RemoteFileContent> {
    const { owner, name, branch } = this.getRepoInfo();
    const fullPath = this.buildFullRepoPath(relPath);
    const res = await this.fetchFn(
      `${this.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name
      )}/contents/${encodeRepoPath(fullPath)}?ref=${encodeURIComponent(branch)}`,
      { headers: this.getHeaders() }
    );

    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('GitHub 读取鉴权失败');
    }
    if (res.status === 404) {
      throw new RemoteSyncNotFoundError(`GitHub 远端文件不存在 (${relPath}: HTTP 404)`);
    }
    if (!res.ok) {
      throw new Error(`读取 GitHub 文件失败 (${relPath}: HTTP ${res.status})`);
    }

    const data = (await res.json()) as {
      sha?: string;
      content?: string;
      encoding?: string;
    };
    const sha = data.sha || '';

    if (typeof data.content === 'string' && data.encoding === 'base64') {
      return {
        relPath,
        content: base64ToUtf8(data.content),
        version: sha,
        mtimeMs: Date.now(),
      };
    }

    // Fallback for files > 1MB where GitHub Contents API omits `content`
    if (sha) {
      const blobRes = await this.fetchFn(
        `${this.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
          name
        )}/git/blobs/${encodeURIComponent(sha)}`,
        { headers: this.getHeaders() }
      );
      if (blobRes.status === 401 || blobRes.status === 403) {
        throw new RemoteSyncAuthError('GitHub 读取大文件鉴权失败');
      }
      if (blobRes.status === 404) {
        throw new RemoteSyncNotFoundError(`GitHub 大文件 Blob 不存在 (${relPath}: HTTP 404)`);
      }
      if (!blobRes.ok) {
        throw new Error(`读取 GitHub 大文件 Blob 失败 (${relPath}: HTTP ${blobRes.status})`);
      }
      const blobData = (await blobRes.json()) as { content?: string; encoding?: string };
      const text =
        blobData.encoding === 'base64' && typeof blobData.content === 'string'
          ? base64ToUtf8(blobData.content)
          : blobData.content || '';
      return {
        relPath,
        content: text,
        version: sha,
        mtimeMs: Date.now(),
      };
    }

    return {
      relPath,
      content: '',
      version: sha,
      mtimeMs: Date.now(),
    };
  }

  async writeFile(
    relPath: string,
    content: string,
    options?: RemoteWriteOptions
  ): Promise<RemoteWriteResult> {
    const { owner, name, branch } = this.getRepoInfo();
    const fullPath = this.buildFullRepoPath(relPath);
    const fileName = relPath.split('/').pop() || relPath;
    const message =
      options?.commitMessage ||
      (options?.expectedVersion
        ? `docs(sync): 更新 ${fileName}`
        : `docs(sync): 新增 ${fileName}`);

    const payload: Record<string, string> = {
      message,
      content: utf8ToBase64(content),
      branch,
    };
    if (options?.expectedVersion) {
      payload.sha = options.expectedVersion;
    }

    const res = await this.fetchFn(
      `${this.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name
      )}/contents/${encodeRepoPath(fullPath)}`,
      {
        method: 'PUT',
        headers: this.getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      }
    );

    if (res.status === 409 || res.status === 422) {
      throw new RemoteSyncConflictError(
        `GitHub 文件 ${relPath} 的远端 SHA 已变化，存在并发修改冲突`
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('GitHub 写入鉴权失败，请检查 PAT 权限');
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      const detail = errBody?.message ? `: ${errBody.message}` : '';
      throw new Error(`推送 GitHub 文件失败 (${relPath}: HTTP ${res.status}${detail})`);
    }

    const data = (await res.json()) as { content?: { sha?: string } };
    return {
      version: data.content?.sha || '',
      mtimeMs: Date.now(),
    };
  }

  async renameFile(oldRelPath: string, newRelPath: string): Promise<void> {
    const existing = await this.readFile(oldRelPath);
    const newName = newRelPath.split('/').pop() || newRelPath;
    await this.writeFile(newRelPath, existing.content, {
      commitMessage: `docs(sync): 重命名至 ${newName}`,
    });
    await this.deleteFile(oldRelPath, { expectedVersion: existing.version });
  }

  async deleteFile(
    relPath: string,
    options?: { expectedVersion?: string }
  ): Promise<void> {
    const { owner, name, branch } = this.getRepoInfo();
    const fullPath = this.buildFullRepoPath(relPath);
    let sha = options?.expectedVersion;

    if (!sha) {
      try {
        const meta = await this.readFile(relPath);
        sha = meta.version;
      } catch (err) {
        // 仅在明确确认远端文件不存在（HTTP 404）时跳过删除；其余鉴权、服务端或网络错误必须原样上抛
        if (err instanceof RemoteSyncNotFoundError) {
          return;
        }
        throw err;
      }
    }

    const fileName = relPath.split('/').pop() || relPath;
    const res = await this.fetchFn(
      `${this.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name
      )}/contents/${encodeRepoPath(fullPath)}`,
      {
        method: 'DELETE',
        headers: this.getHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          message: `docs(sync): 删除 ${fileName}`,
          sha,
          branch,
        }),
      }
    );

    if (res.status === 404) return;
    if (res.status === 409 || res.status === 422) {
      throw new RemoteSyncConflictError(
        `删除 ${relPath} 时检测到远端冲突 (HTTP ${res.status})`
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new RemoteSyncAuthError('GitHub 删除鉴权失败');
    }
    if (!res.ok) {
      throw new Error(`删除 GitHub 文件失败 (${relPath}: HTTP ${res.status})`);
    }
  }
}
