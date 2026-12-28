import fs from 'fs/promises';
import path from 'path';
import type { FileStatInfo } from './fsUtils';
import { ALLOWED_ASSET_EXTS } from './routes/assetRoutes';

// 对未命中已知二进制扩展名且在大小上限内的待入镜文件，探测前 8 KiB 是否包含空字节（0x00）
export const MIRROR_NULL_BYTE_PROBE_BYTES = 8 * 1024;

// 除资产白名单（图片/视频）外，额外拦截的常见音视频、字体、归档、文档与二进制可执行后缀
export const EXTRA_BINARY_FILE_EXTS = new Set([
  // 视频与音频格式
  '.mkv',
  '.avi',
  '.wmv',
  '.flv',
  '.mp3',
  '.wav',
  '.flac',
  '.aac',
  '.m4a',
  '.opus',
  '.wma',
  '.aiff',
  '.mid',
  '.midi',
  // 其他位图与设计稿格式
  '.heic',
  '.heif',
  '.tif',
  '.tiff',
  '.psd',
  // 字体格式
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  // 文档与压缩归档格式
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.zst',
  '.7z',
  '.rar',
  '.dmg',
  '.iso',
  '.jar',
  '.apk',
  '.deb',
  '.rpm',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  // 可执行文件、动态库、字节码与数据库
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
  '.bin',
  '.sqlite',
  '.db',
  '.pyc',
  '.class',
]);

/**
 * 统一二进制扩展名判定（防覆盖镜像与文件路由的唯一真相来源）：
 * - 运行期同步 assetRoutes.ts 中的图片/视频允许集合（含 .avif/.mp4/.webm/.ogg/.ogv/.mov/.m4v 等），
 *   避免模块初始化阶段循环引用产生 TDZ；
 * - 保留 .svg 为可编辑 UTF-8 XML 文本，交由体积上限与空字节探测按内容判定。
 */
export function isKnownBinaryExtension(filePathOrExt: string): boolean {
  const trimmed = filePathOrExt.trim();
  if (!trimmed) return false;
  const ext =
    trimmed.startsWith('.') && !trimmed.includes('/') && !trimmed.includes('\\')
      ? trimmed.toLowerCase()
      : path.extname(trimmed).toLowerCase();
  if (!ext || ext === '.svg') return false;
  return ALLOWED_ASSET_EXTS.has(ext) || EXTRA_BINARY_FILE_EXTS.has(ext);
}

/**
 * 探测缓冲前段字节（默认前 8 KiB）是否包含空字节（0x00）。
 */
export function bufferContainsNullByte(
  buffer: Buffer,
  probeBytes = MIRROR_NULL_BYTE_PROBE_BYTES
): boolean {
  const limit = Math.min(buffer.length, Math.max(0, probeBytes));
  if (limit === 0) return false;
  return buffer.subarray(0, limit).includes(0);
}

/**
 * 检测字符串是否包含空字节（用于清理历史持久化镜像中的二进制污染记录）。
 */
export function stringContainsNullByte(content: string): boolean {
  return content.includes('\0');
}

export type MirrorTextEligibilityResult =
  | {
      eligible: true;
      content: string;
      stat: FileStatInfo;
    }
  | {
      eligible: false;
      reason: 'binary-ext' | 'too-large' | 'null-byte' | 'not-file';
      stat?: FileStatInfo;
    };

export interface ReadEligibleMirrorTextOptions {
  maxBytes: number;
  stat?: FileStatInfo;
  probeBytes?: number;
}

/**
 * 统一文本镜像资格判定与读取守卫（三层防线）：
 * 1. 扩展名层：命中已知二进制扩展名直接跳过，零磁盘内容读取；
 * 2. 体积上限层：文件大小超过 maxBytes 直接跳过，避免大文件占满内存；
 * 3. 空字节探测层：按原始 Buffer 读取并检测前段字节是否含 0x00，含空字节则判定为二进制并跳过。
 */
export async function readEligibleMirrorTextFile(
  absPath: string,
  options: ReadEligibleMirrorTextOptions
): Promise<MirrorTextEligibilityResult> {
  if (isKnownBinaryExtension(absPath)) {
    return { eligible: false, reason: 'binary-ext', stat: options.stat };
  }

  let fileStat: FileStatInfo;
  if (options.stat) {
    fileStat = options.stat;
  } else {
    const st = await fs.stat(absPath);
    if (!st.isFile()) {
      return { eligible: false, reason: 'not-file' };
    }
    fileStat = { mtimeMs: st.mtimeMs, size: st.size };
  }

  if (fileStat.size > options.maxBytes) {
    return { eligible: false, reason: 'too-large', stat: fileStat };
  }

  const rawBuffer = await fs.readFile(absPath);
  if (rawBuffer.length > options.maxBytes) {
    return {
      eligible: false,
      reason: 'too-large',
      stat: { mtimeMs: fileStat.mtimeMs, size: rawBuffer.length },
    };
  }

  if (bufferContainsNullByte(rawBuffer, options.probeBytes)) {
    return { eligible: false, reason: 'null-byte', stat: fileStat };
  }

  return {
    eligible: true,
    content: rawBuffer.toString('utf-8'),
    stat: fileStat,
  };
}
