import {
  SERVER_WORKSPACE_DESCRIPTOR,
  WorkspaceBinaryWriteOptions,
  WorkspaceBinaryWriteResult,
  WorkspaceChangeEvent,
  WorkspaceDescriptor,
  WorkspaceFileReadResult,
  WorkspaceFileWriteResult,
  WorkspaceProvider,
  WorkspaceProviderError,
  WorkspaceTreeResult,
  getMimeTypeForImageExtension,
  normalizeVirtualPath,
} from './types';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import { loadZipExport } from './zipExportLoader';

async function toBase64Payload(data: Blob | Uint8Array): Promise<string> {
  const bytes =
    data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function readApiErrorMessage(res: Response): Promise<string | null> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // ignore non-JSON errors
  }
  return null;
}

function generateClientId(): string {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      typeof globalThis.crypto !== 'undefined' &&
      typeof globalThis.crypto.randomUUID === 'function'
    ) {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // Fallback to timestamp + random identifier when crypto.randomUUID is unavailable
  }
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ServerWorkspaceProvider implements WorkspaceProvider {
  readonly descriptor: WorkspaceDescriptor = { ...SERVER_WORKSPACE_DESCRIPTOR };
  readonly clientId: string = generateClientId();

  async listTree(): Promise<WorkspaceTreeResult> {
    const res = await fetch(`/api/files?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(msg || '读取工作区目录失败', 'IO_ERROR', res.status);
    }
    const data = await res.json();
    return {
      tree: Array.isArray(data.tree) ? data.tree : [],
      mtimes: data.mtimes || {},
      isProduction: Boolean(data.isProduction),
    };
  }

  async readFile(filePath: string): Promise<WorkspaceFileReadResult> {
    const res = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`);
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(
        msg || '读取文件失败',
        res.status === 404 ? 'NOT_FOUND' : 'IO_ERROR',
        res.status
      );
    }
    const data = await res.json();
    const content =
      typeof data.content === 'string' ? normalizeDocumentContent(data.content) : '';
    return {
      path: data.path || filePath,
      content,
      mtimeMs: typeof data.mtimeMs === 'number' ? data.mtimeMs : Date.now(),
      size: typeof data.size === 'number' ? data.size : content.length,
    };
  }

  async writeFile(filePath: string, content: string): Promise<WorkspaceFileWriteResult> {
    const res = await fetch('/api/file', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': this.clientId,
      },
      body: JSON.stringify({ path: filePath, content }),
    });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(msg || '保存失败', 'IO_ERROR', res.status);
    }
    const data = await res.json();
    return {
      path: data.path || filePath,
      mtimeMs: typeof data.mtimeMs === 'number' ? data.mtimeMs : Date.now(),
      size: typeof data.size === 'number' ? data.size : content.length,
    };
  }

  async createFolder(folderPath: string): Promise<void> {
    const res = await fetch('/api/folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folderPath }),
    });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(
        msg || '创建文件夹失败',
        res.status === 409 ? 'CONFLICT' : 'IO_ERROR',
        res.status
      );
    }
  }

  async renameItem(oldPath: string, newPath: string): Promise<void> {
    const res = await fetch('/api/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPath, newPath }),
    });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(
        msg || '重命名失败',
        res.status === 409 ? 'CONFLICT' : 'IO_ERROR',
        res.status
      );
    }
  }

  async deleteItem(targetPath: string): Promise<void> {
    const res = await fetch(`/api/file?path=${encodeURIComponent(targetPath)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(msg || '删除失败', 'IO_ERROR', res.status);
    }
  }

  async writeBinaryAsset(
    assetPath: string,
    data: Blob | Uint8Array,
    options?: WorkspaceBinaryWriteOptions
  ): Promise<WorkspaceBinaryWriteResult> {
    const normalized = normalizeVirtualPath(assetPath);
    const dataBase64 = await toBase64Payload(data);
    const mimeType =
      options?.mimeType ||
      (data instanceof Blob && data.type ? data.type : getMimeTypeForImageExtension(normalized));
    const res = await fetch('/api/fs/asset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: normalized,
        dataBase64,
        mimeType,
        avoidCollision: options?.avoidCollision ?? false,
      }),
    });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(msg || '图片资源上传失败', 'IO_ERROR', res.status);
    }
    const result = (await res.json()) as {
      path?: string;
      mtimeMs?: number;
      size?: number;
    };
    const finalPath = result.path || normalized;
    return {
      path: finalPath,
      mtimeMs: typeof result.mtimeMs === 'number' ? result.mtimeMs : Date.now(),
      size: typeof result.size === 'number' ? result.size : data instanceof Blob ? data.size : data.byteLength,
      previewUrl: `/api/fs/asset?path=${encodeURIComponent(finalPath)}`,
    };
  }

  async readBinaryFile(filePath: string): Promise<Uint8Array> {
    const normalized = normalizeVirtualPath(filePath);
    const res = await fetch(`/api/fs/asset?path=${encodeURIComponent(normalized)}`);
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(
        msg || '读取二进制资源失败',
        res.status === 404 ? 'NOT_FOUND' : 'IO_ERROR',
        res.status
      );
    }
    const buffer = await res.arrayBuffer();
    return new Uint8Array(buffer);
  }

  async resolveAssetUrl(assetPath: string): Promise<string | null> {
    const normalized = normalizeVirtualPath(assetPath);
    return `/api/fs/asset?path=${encodeURIComponent(normalized)}`;
  }

  async appendFile(filePath: string, snippet: string): Promise<void> {
    const res = await fetch('/api/append', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': this.clientId,
      },
      body: JSON.stringify({ path: filePath, snippet }),
    });
    if (!res.ok) {
      const msg = await readApiErrorMessage(res);
      throw new WorkspaceProviderError(msg || '追加失败', 'IO_ERROR', res.status);
    }
  }

  subscribeChanges(handler: (event: WorkspaceChangeEvent) => void): () => void {
    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/hot-reload?clientId=${encodeURIComponent(this.clientId)}`);
      es.onerror = () => {
        handler({ type: 'disconnected' });
      };
      es.onmessage = (event) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch (err) {
          console.warn('[ServerWorkspaceProvider] 解析 SSE 消息 JSON 失败:', err);
          return;
        }
        if (typeof parsed !== 'object' || parsed === null) {
          return;
        }
        const payload = parsed as {
          type?: unknown;
          event?: unknown;
          path?: unknown;
          oldPath?: unknown;
          newPath?: unknown;
          content?: unknown;
          contentOmitted?: unknown;
          size?: unknown;
          mtimeMs?: unknown;
          capabilities?: unknown;
        };

        try {
          if (payload.type === 'connected') {
            let capabilities: WorkspaceChangeEvent['capabilities'];
            if (typeof payload.capabilities === 'object' && payload.capabilities !== null) {
              const rawCaps = payload.capabilities as {
                apiMutations?: unknown;
                externalWatch?: unknown;
              };
              capabilities = {
                ...(typeof rawCaps.apiMutations === 'boolean'
                  ? { apiMutations: rawCaps.apiMutations }
                  : {}),
                ...(typeof rawCaps.externalWatch === 'boolean'
                  ? { externalWatch: rawCaps.externalWatch }
                  : {}),
              };
            }
            handler({
              type: 'connected',
              ...(capabilities ? { capabilities } : {}),
            });
            return;
          }
          if (payload.type === 'tree-changed') {
            handler({
              type: 'tree-changed',
              path: typeof payload.path === 'string' ? payload.path : undefined,
              oldPath: typeof payload.oldPath === 'string' ? payload.oldPath : undefined,
              newPath: typeof payload.newPath === 'string' ? payload.newPath : undefined,
              mtimeMs: typeof payload.mtimeMs === 'number' ? payload.mtimeMs : undefined,
            });
            return;
          }
          if (
            payload.type === 'file-updated' ||
            payload.event === 'file-updated' ||
            payload.type === 'change'
          ) {
            handler({
              type: 'file-updated',
              path: typeof payload.path === 'string' ? payload.path : undefined,
              content: typeof payload.content === 'string' ? payload.content : undefined,
              ...(typeof payload.contentOmitted === 'boolean'
                ? { contentOmitted: payload.contentOmitted }
                : {}),
              ...(typeof payload.size === 'number' ? { size: payload.size } : {}),
              mtimeMs: typeof payload.mtimeMs === 'number' ? payload.mtimeMs : Date.now(),
            });
          }
        } catch (err) {
          console.warn('[ServerWorkspaceProvider] 处理 SSE 热重载事件失败:', {
            type: payload.type,
            path: payload.path,
            error: err,
          });
        }
      };
    } catch (err) {
      console.warn('[ServerWorkspaceProvider] 建立 SSE 热重载连接失败:', err);
      handler({ type: 'disconnected' });
    }
    return () => {
      handler({ type: 'disconnected' });
      es?.close();
    };
  }

  async exportArchive(targetPath?: string): Promise<{ blob: Blob; filename: string }> {
    const { buildWorkspaceZipBlob } = await loadZipExport();
    const { blob, filename } = await buildWorkspaceZipBlob(this, targetPath);
    return { blob, filename };
  }
}
