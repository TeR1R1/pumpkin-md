import type { WorkspaceKind, WorkspaceProvider } from './types';

let activeProvider: WorkspaceProvider | null = null;

export function setActiveAssetProvider(provider: WorkspaceProvider | null): void {
  activeProvider = provider;
}

export function getActiveAssetWorkspaceKind(): WorkspaceKind {
  return activeProvider?.descriptor.kind ?? 'server';
}

export async function resolveWorkspaceAssetUrl(virtualPath: string): Promise<string | null> {
  if (!activeProvider) {
    return `/api/fs/asset?path=${encodeURIComponent(virtualPath)}`;
  }
  if (typeof activeProvider.resolveAssetUrl === 'function') {
    return activeProvider.resolveAssetUrl(virtualPath);
  }
  if (activeProvider.descriptor.kind === 'server') {
    return `/api/fs/asset?path=${encodeURIComponent(virtualPath)}`;
  }
  return null;
}
