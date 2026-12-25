import {
  deleteSecureKv,
  getSecureKv,
  setSecureKv,
} from '../../utils/idbDocStore';
import type { CloudSyncSecrets, CredentialStorageMode } from './types';

const CRYPTO_KEY_KV_NAME = 'cloud_sync_aes_gcm_key_v1';
const ENCRYPTED_SECRETS_KV_NAME = 'cloud_sync_encrypted_secrets_v1';

const EMPTY_SECRETS: CloudSyncSecrets = {
  webdavPassword: '',
  githubToken: '',
};

// In-memory session store (default mode: never hits disk/localStorage)
let sessionSecrets: CloudSyncSecrets = { ...EMPTY_SECRETS };

interface EncryptedBlob {
  v: 1;
  iv: number[];
  ciphertext: number[];
}

function isWebCryptoAvailable(): boolean {
  return (
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  );
}

async function getOrCreateEncryptionKey(): Promise<CryptoKey | null> {
  if (!isWebCryptoAvailable()) return null;
  const existing = await getSecureKv<CryptoKey>(CRYPTO_KEY_KV_NAME);
  if (existing) return existing;

  try {
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable key stored in IndexedDB
      ['encrypt', 'decrypt']
    );
    await setSecureKv(CRYPTO_KEY_KV_NAME, key);
    return key;
  } catch (err) {
    console.warn('[credentialStore] 生成或存储本地加密密钥失败:', {
      errName: err instanceof Error ? err.name : 'UnknownError',
    });
    return null;
  }
}

async function encryptSecrets(secrets: CloudSyncSecrets): Promise<EncryptedBlob | null> {
  const key = await getOrCreateEncryptionKey();
  if (!key) return null;
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(secrets));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
    return {
      v: 1,
      iv: Array.from(iv),
      ciphertext: Array.from(new Uint8Array(cipherBuf)),
    };
  } catch (err) {
    console.warn('[credentialStore] 加密云同步凭据失败:', {
      errName: err instanceof Error ? err.name : 'UnknownError',
    });
    return null;
  }
}

async function decryptSecrets(blob: EncryptedBlob): Promise<CloudSyncSecrets | null> {
  if (!isWebCryptoAvailable() || !blob || blob.v !== 1) return null;
  const key = await getSecureKv<CryptoKey>(CRYPTO_KEY_KV_NAME);
  if (!key) return null;
  try {
    const iv = new Uint8Array(blob.iv);
    const cipherBytes = new Uint8Array(blob.ciphertext);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      cipherBytes
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<CloudSyncSecrets>;
    return {
      webdavPassword: typeof parsed.webdavPassword === 'string' ? parsed.webdavPassword : '',
      githubToken: typeof parsed.githubToken === 'string' ? parsed.githubToken : '',
    };
  } catch (err) {
    console.warn('[credentialStore] 解密云同步凭据失败:', {
      errName: err instanceof Error ? err.name : 'UnknownError',
    });
    return null;
  }
}

export async function loadCloudSecrets(
  mode: CredentialStorageMode
): Promise<CloudSyncSecrets> {
  if (mode === 'session') {
    return { ...sessionSecrets };
  }
  const blob = await getSecureKv<EncryptedBlob>(ENCRYPTED_SECRETS_KV_NAME);
  if (!blob) {
    return { ...sessionSecrets };
  }
  const decrypted = await decryptSecrets(blob);
  if (decrypted) {
    sessionSecrets = { ...decrypted };
    return { ...decrypted };
  }
  return { ...sessionSecrets };
}

export async function saveCloudSecrets(
  secrets: CloudSyncSecrets,
  mode: CredentialStorageMode
): Promise<boolean> {
  sessionSecrets = {
    webdavPassword: secrets.webdavPassword || '',
    githubToken: secrets.githubToken || '',
  };

  if (mode === 'session') {
    // Ensure no encrypted blob lingers when switching back to session-only mode
    await deleteSecureKv(ENCRYPTED_SECRETS_KV_NAME);
    return true;
  }

  const blob = await encryptSecrets(sessionSecrets);
  if (!blob) return false;
  return setSecureKv(ENCRYPTED_SECRETS_KV_NAME, blob);
}

export async function clearCloudSecrets(): Promise<void> {
  sessionSecrets = { ...EMPTY_SECRETS };
  await deleteSecureKv(ENCRYPTED_SECRETS_KV_NAME);
  await deleteSecureKv(CRYPTO_KEY_KV_NAME);
}

export function getSessionSecretsSnapshot(): CloudSyncSecrets {
  return { ...sessionSecrets };
}
