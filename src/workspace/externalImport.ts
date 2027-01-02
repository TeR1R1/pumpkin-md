import { strFromU8, unzipSync, type UnzipFileInfo } from 'fflate';
import { normalizeDocumentContent } from '../utils/markdownGrammar';
import {
  MAX_ASSET_FILE_BYTES,
  MAX_LOCAL_TEXT_FILE_BYTES,
  type WorkspaceProvider,
  getMimeTypeForImageExtension,
  isIgnoredEntryName,
  isSupportedImageFileName,
  isSupportedTextFileName,
  normalizeVirtualPath,
} from './types';

export const MAX_ZIP_IMPORT_ENTRIES = 500;
export const MAX_ZIP_IMPORT_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB 未压缩总体积安全上限
export const MAX_RAW_ZIP_FILE_BYTES = 50 * 1024 * 1024; // 50 MB 原始 ZIP 压缩包体积安全上限

export interface SafeZipExtractedTextEntry {
  kind: 'text';
  relativePath: string;
  content: string;
  size: number;
}

export interface SafeZipExtractedImageEntry {
  kind: 'image';
  relativePath: string;
  bytes: Uint8Array;
  mimeType: string;
  size: number;
}

export type SafeZipExtractedEntry = SafeZipExtractedTextEntry | SafeZipExtractedImageEntry;

export interface ZipExtractionReport {
  entries: SafeZipExtractedEntry[];
  skippedCount: number;
  blockedUnsafePaths: string[];
  truncatedByLimit: boolean;
}

export interface ImportedTextDocRecord {
  path: string;
  content: string;
  mtimeMs: number;
}

export interface ExternalImportSummary {
  importedTextCount: number;
  importedImageCount: number;
  skippedCount: number;
  blockedUnsafeCount: number;
  failedCount: number;
  firstImportedTextPath: string | null;
  importedTextPaths: string[];
  importedTextDocs: ImportedTextDocRecord[];
}

/**
 * Strictly validates and normalizes a relative path from an external file or ZIP entry.
 * Returns a clean POSIX relative path (no leading `/`, no `..`, no drive letters, no hidden/system dirs),
 * or `null` if the path is unsafe or ignored.
 */
export function sanitizeImportRelativePath(rawPath: string): {
  safePath: string | null;
  unsafe: boolean;
} {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { safePath: null, unsafe: false };
  }
  if (rawPath.includes('\0') || /[\x00-\x1f\x7f]/.test(rawPath)) {
    return { safePath: null, unsafe: true };
  }

  const posix = rawPath.replace(/\\/g, '/').trim();

  // Reject absolute POSIX paths, UNC paths, and Windows drive letters (e.g. C:/...)
  if (posix.startsWith('/') || posix.startsWith('//') || /^[a-zA-Z]:/.test(posix)) {
    return { safePath: null, unsafe: true };
  }

  // Strip trailing slash (directory markers are handled separately)
  const withoutTrailing = posix.replace(/\/+$/, '');
  if (!withoutTrailing) {
    return { safePath: null, unsafe: false };
  }

  const rawSegments = withoutTrailing.split('/');
  const cleanSegments: string[] = [];

  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      return { safePath: null, unsafe: true };
    }
    if (seg === '__MACOSX' || isIgnoredEntryName(seg)) {
      return { safePath: null, unsafe: false };
    }
    cleanSegments.push(seg);
  }

  if (cleanSegments.length === 0) {
    return { safePath: null, unsafe: false };
  }

  return { safePath: cleanSegments.join('/'), unsafe: false };
}

/**
 * 识别 POSIX（`/`）与 Windows（`\`）风格的 ZIP 目录条目（含混合斜杠目录如 `a/b\`）。
 */
export function isZipDirectoryEntry(rawName: string): boolean {
  return rawName.endsWith('/') || rawName.endsWith('\\');
}

/**
 * 使用 `fflate` 安全解包 ZIP 归档：
 * 1. 先校验原始压缩包体积上限，再通过 `unzipSync(..., { filter })` 在解压前按目录、路径安全、扩展名、单文件上限、
 *    条目数上限与累计未压缩体积上限进行前置拦截，防止高压缩比 ZIP 炸弹耗尽内存；
 * 2. 解压后保留基于实际 `data.byteLength` 的二次兜底核验，防范伪造 ZIP 头绕过。
 */
export function extractSafeZipEntries(zipBytes: Uint8Array): ZipExtractionReport {
  if (zipBytes.byteLength > MAX_RAW_ZIP_FILE_BYTES) {
    return {
      entries: [],
      skippedCount: 1,
      blockedUnsafePaths: [],
      truncatedByLimit: true,
    };
  }

  const entries: SafeZipExtractedEntry[] = [];
  const blockedUnsafePaths: string[] = [];
  let skippedCount = 0;
  let plannedEntryCount = 0;
  let plannedUncompressedBytes = 0;
  let truncatedByLimit = false;
  const acceptedMeta = new Map<string, { safePath: string; fileName: string }>();

  const filter = (file: UnzipFileInfo): boolean => {
    const rawName = file.name;
    // 跳过 POSIX 与 Windows 风格目录条目
    if (isZipDirectoryEntry(rawName)) return false;

    const { safePath, unsafe } = sanitizeImportRelativePath(rawName);
    if (!safePath) {
      if (unsafe) {
        blockedUnsafePaths.push(rawName);
      } else {
        skippedCount += 1;
      }
      return false;
    }

    if (plannedEntryCount >= MAX_ZIP_IMPORT_ENTRIES) {
      truncatedByLimit = true;
      skippedCount += 1;
      return false;
    }

    const fileName = safePath.split('/').pop() || safePath;
    const declaredSize =
      Number.isFinite(file.originalSize) && file.originalSize >= 0 ? file.originalSize : 0;

    // 仅允许受支持的图片或文本扩展名；先校验扩展名，避免无关二进制文件误触发截断标记
    const isImageExt = isSupportedImageFileName(fileName);
    const isTextExt = !isImageExt && isSupportedTextFileName(fileName);
    if (!isImageExt && !isTextExt) {
      skippedCount += 1;
      return false;
    }

    if (plannedUncompressedBytes + declaredSize > MAX_ZIP_IMPORT_TOTAL_BYTES) {
      truncatedByLimit = true;
      skippedCount += 1;
      return false;
    }

    if (isImageExt) {
      if (!isSupportedImageFileName(fileName, declaredSize) || declaredSize > MAX_ASSET_FILE_BYTES) {
        skippedCount += 1;
        return false;
      }
    } else if (
      !isSupportedTextFileName(fileName, declaredSize) ||
      declaredSize > MAX_LOCAL_TEXT_FILE_BYTES
    ) {
      skippedCount += 1;
      return false;
    }

    plannedEntryCount += 1;
    plannedUncompressedBytes += declaredSize;
    acceptedMeta.set(rawName, { safePath, fileName });
    return true;
  };

  const unzipped = unzipSync(zipBytes, { filter });
  let totalUncompressedBytes = 0;

  // 解压后基于实际 data.byteLength 执行二次兜底核验，防范伪造 ZIP 头绕过
  for (const [rawName, data] of Object.entries(unzipped)) {
    if (isZipDirectoryEntry(rawName)) continue;

    if (entries.length >= MAX_ZIP_IMPORT_ENTRIES) {
      truncatedByLimit = true;
      skippedCount += 1;
      continue;
    }

    let safePath = acceptedMeta.get(rawName)?.safePath ?? null;
    if (!safePath) {
      const sanitized = sanitizeImportRelativePath(rawName);
      if (!sanitized.safePath) {
        if (sanitized.unsafe) {
          blockedUnsafePaths.push(rawName);
        } else {
          skippedCount += 1;
        }
        continue;
      }
      safePath = sanitized.safePath;
    }

    const fileName = safePath.split('/').pop() || safePath;
    const size = data.byteLength;

    if (totalUncompressedBytes + size > MAX_ZIP_IMPORT_TOTAL_BYTES) {
      truncatedByLimit = true;
      skippedCount += 1;
      continue;
    }

    if (isSupportedImageFileName(fileName, size) && size <= MAX_ASSET_FILE_BYTES) {
      totalUncompressedBytes += size;
      entries.push({
        kind: 'image',
        relativePath: safePath,
        bytes: data,
        mimeType: getMimeTypeForImageExtension(fileName),
        size,
      });
    } else if (isSupportedTextFileName(fileName, size) && size <= MAX_LOCAL_TEXT_FILE_BYTES) {
      totalUncompressedBytes += size;
      entries.push({
        kind: 'text',
        relativePath: safePath,
        content: normalizeDocumentContent(strFromU8(data)),
        size,
      });
    } else {
      skippedCount += 1;
    }
  }

  return {
    entries,
    skippedCount,
    blockedUnsafePaths,
    truncatedByLimit,
  };
}

function isZipFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.zip');
}

export async function importExternalFilesToWorkspace(
  provider: WorkspaceProvider,
  files: FileList | File[],
  targetDirPath: string
): Promise<ExternalImportSummary> {
  const fileList = Array.from(files);
  const normalizedTargetDir = normalizeVirtualPath(targetDirPath);
  const summary: ExternalImportSummary = {
    importedTextCount: 0,
    importedImageCount: 0,
    skippedCount: 0,
    blockedUnsafeCount: 0,
    failedCount: 0,
    firstImportedTextPath: null,
    importedTextPaths: [],
    importedTextDocs: [],
  };

  for (const file of fileList) {
    const rawName = file.name || '';
    if (!rawName) {
      summary.skippedCount += 1;
      continue;
    }

    if (isZipFileName(rawName)) {
      // 在调用 file.arrayBuffer() 读取整包前先校验原始压缩包体积上限
      if (file.size > MAX_RAW_ZIP_FILE_BYTES) {
        summary.skippedCount += 1;
        continue;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const report = extractSafeZipEntries(bytes);
        summary.skippedCount += report.skippedCount;
        summary.blockedUnsafeCount += report.blockedUnsafePaths.length;

        for (const entry of report.entries) {
          const destPath = normalizeVirtualPath(`${normalizedTargetDir}/${entry.relativePath}`);
          try {
            if (entry.kind === 'text') {
              const writeRes = await provider.writeFile(destPath, entry.content);
              summary.importedTextCount += 1;
              if (!summary.importedTextPaths.includes(destPath)) {
                summary.importedTextPaths.push(destPath);
              }
              summary.importedTextDocs.push({
                path: destPath,
                content: entry.content,
                mtimeMs: writeRes.mtimeMs ?? Date.now(),
              });
              if (!summary.firstImportedTextPath) {
                summary.firstImportedTextPath = destPath;
              }
            } else if (typeof provider.writeBinaryAsset === 'function') {
              await provider.writeBinaryAsset(destPath, entry.bytes, {
                mimeType: entry.mimeType,
                avoidCollision: false,
              });
              summary.importedImageCount += 1;
            } else {
              summary.skippedCount += 1;
            }
          } catch {
            summary.failedCount += 1;
          }
        }
      } catch {
        summary.failedCount += 1;
      }
      continue;
    }

    const { safePath, unsafe } = sanitizeImportRelativePath(rawName);
    if (!safePath) {
      if (unsafe) {
        summary.blockedUnsafeCount += 1;
      } else {
        summary.skippedCount += 1;
      }
      continue;
    }

    const destPath = normalizeVirtualPath(`${normalizedTargetDir}/${safePath}`);
    if (isSupportedImageFileName(safePath, file.size)) {
      if (typeof provider.writeBinaryAsset === 'function') {
        try {
          await provider.writeBinaryAsset(destPath, file, {
            mimeType: file.type || getMimeTypeForImageExtension(safePath),
            avoidCollision: false,
          });
          summary.importedImageCount += 1;
        } catch {
          summary.failedCount += 1;
        }
      } else {
        summary.skippedCount += 1;
      }
      continue;
    }

    if (isSupportedTextFileName(safePath, file.size)) {
      try {
        const content = normalizeDocumentContent(await file.text());
        const writeRes = await provider.writeFile(destPath, content);
        summary.importedTextCount += 1;
        if (!summary.importedTextPaths.includes(destPath)) {
          summary.importedTextPaths.push(destPath);
        }
        summary.importedTextDocs.push({
          path: destPath,
          content,
          mtimeMs: writeRes.mtimeMs ?? Date.now(),
        });
        if (!summary.firstImportedTextPath) {
          summary.firstImportedTextPath = destPath;
        }
      } catch {
        summary.failedCount += 1;
      }
      continue;
    }

    summary.skippedCount += 1;
  }

  return summary;
}
