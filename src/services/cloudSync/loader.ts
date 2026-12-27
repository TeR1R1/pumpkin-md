import type {
  CloudSyncConfig,
  CloudSyncSecrets,
  RemoteStorageProvider,
} from './types';

let syncEnginePromise: Promise<typeof import('./syncEngine')> | null = null;
let credentialStorePromise: Promise<typeof import('./credentialStore')> | null = null;
let webdavProviderPromise: Promise<typeof import('./providers/webdavProvider')> | null = null;
let githubProviderPromise: Promise<typeof import('./providers/githubProvider')> | null = null;

export function loadSyncEngine(): Promise<typeof import('./syncEngine')> {
  if (!syncEnginePromise) {
    syncEnginePromise = import('./syncEngine').catch((err) => {
      syncEnginePromise = null;
      throw err;
    });
  }
  return syncEnginePromise;
}

export function loadCredentialStore(): Promise<typeof import('./credentialStore')> {
  if (!credentialStorePromise) {
    credentialStorePromise = import('./credentialStore').catch((err) => {
      credentialStorePromise = null;
      throw err;
    });
  }
  return credentialStorePromise;
}

/**
 * Dynamically loads ONLY the active remote storage provider chunk (`githubProvider` or
 * `webdavProvider`) with module-level Promise caching so unused providers stay off the wire.
 */
export async function createRemoteStorageProviderAsync(
  config: CloudSyncConfig,
  secrets: CloudSyncSecrets
): Promise<RemoteStorageProvider> {
  if (config.provider === 'github') {
    if (!githubProviderPromise) {
      githubProviderPromise = import('./providers/githubProvider').catch((err) => {
        githubProviderPromise = null;
        throw err;
      });
    }
    const { GitHubStorageProvider } = await githubProviderPromise;
    return new GitHubStorageProvider(config.github, secrets.githubToken);
  }
  if (!webdavProviderPromise) {
    webdavProviderPromise = import('./providers/webdavProvider').catch((err) => {
      webdavProviderPromise = null;
      throw err;
    });
  }
  const { WebDavStorageProvider } = await webdavProviderPromise;
  return new WebDavStorageProvider(config.webdav, secrets.webdavPassword);
}
