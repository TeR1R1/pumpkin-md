import { GitHubStorageProvider } from './providers/githubProvider';
import { WebDavStorageProvider } from './providers/webdavProvider';
import type {
  CloudSyncConfig,
  CloudSyncSecrets,
  RemoteStorageProvider,
} from './types';

export * from './types';
export * from './credentialStore';
export * from './syncEngine';
export { WebDavStorageProvider, parseWebDavMultistatusXml } from './providers/webdavProvider';
export { GitHubStorageProvider, utf8ToBase64, base64ToUtf8 } from './providers/githubProvider';

export function createRemoteStorageProvider(
  config: CloudSyncConfig,
  secrets: CloudSyncSecrets
): RemoteStorageProvider {
  if (config.provider === 'github') {
    return new GitHubStorageProvider(config.github, secrets.githubToken);
  }
  return new WebDavStorageProvider(config.webdav, secrets.webdavPassword);
}
