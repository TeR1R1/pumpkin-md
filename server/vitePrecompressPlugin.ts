import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { Plugin } from 'vite';

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

export const DEFAULT_PRECOMPRESS_THRESHOLD_BYTES = 1024;
export const DEFAULT_PRECOMPRESS_BROTLI_QUALITY = 11;
export const DEFAULT_PRECOMPRESS_GZIP_LEVEL = 9;
export const DEFAULT_PRECOMPRESS_EXTENSIONS = [
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.json',
  '.txt',
] as const;

export interface PrecompressAssetsOptions {
  /** 触发预压缩的最小文件字节数（默认 1024 字节） */
  thresholdBytes?: number;
  /** Brotli 预压缩质量等级（默认 11，最高压缩比） */
  brotliQuality?: number;
  /** Gzip 预压缩等级（默认 9，最高压缩比） */
  gzipLevel?: number;
  /** 允许预压缩的文本静态资源扩展名列表 */
  extensions?: readonly string[];
  /** 并行压缩的最大并发文件数 */
  concurrency?: number;
}

export interface PrecompressAssetResult {
  filePath: string;
  originalBytes: number;
  brBytes: number | null;
  gzBytes: number | null;
}

export interface PrecompressAssetsReport {
  scannedFiles: number;
  compressedFiles: number;
  brWritten: number;
  gzWritten: number;
  skippedFiles: number;
  results: PrecompressAssetResult[];
}

async function collectRegularFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectRegularFiles(fullPath);
      files.push(...nested);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * 扫描指定静态资源目录，使用 Node.js 内置 node:zlib 并行生成旁路 .br 与 .gz 文件。
 * - 仅处理白名单内的文本静态资源（默认 .js/.mjs/.css/.svg/.json/.txt）
 * - 跳过小于 thresholdBytes 的小文件、二进制文件与已有 .br/.gz 文件
 * - 仅在压缩后体积严格小于原始文件时落盘，并保留原始未压缩文件
 */
export async function precompressStaticAssets(
  assetsDir: string,
  options: PrecompressAssetsOptions = {}
): Promise<PrecompressAssetsReport> {
  const thresholdBytes = options.thresholdBytes ?? DEFAULT_PRECOMPRESS_THRESHOLD_BYTES;
  const brotliQuality = options.brotliQuality ?? DEFAULT_PRECOMPRESS_BROTLI_QUALITY;
  const gzipLevel = options.gzipLevel ?? DEFAULT_PRECOMPRESS_GZIP_LEVEL;
  const allowedExtensions = new Set(
    (options.extensions ?? DEFAULT_PRECOMPRESS_EXTENSIONS).map((ext) => ext.toLowerCase())
  );
  const defaultConcurrency = Math.min(
    8,
    Math.max(2, typeof os.availableParallelism === 'function' ? os.availableParallelism() : 4)
  );
  const concurrency = Math.max(1, options.concurrency ?? defaultConcurrency);

  const allFiles = await collectRegularFiles(assetsDir);
  const report: PrecompressAssetsReport = {
    scannedFiles: allFiles.length,
    compressedFiles: 0,
    brWritten: 0,
    gzWritten: 0,
    skippedFiles: 0,
    results: [],
  };

  if (allFiles.length === 0) {
    return report;
  }

  const eligibleFiles: string[] = [];
  for (const filePath of allFiles) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.br' || ext === '.gz' || !allowedExtensions.has(ext)) {
      report.skippedFiles += 1;
      continue;
    }
    eligibleFiles.push(filePath);
  }

  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < eligibleFiles.length) {
      const index = cursor;
      cursor += 1;
      const filePath = eligibleFiles[index];
      if (!filePath) continue;

      const source = await fs.readFile(filePath);
      if (source.byteLength < thresholdBytes) {
        report.skippedFiles += 1;
        continue;
      }

      const [brBuf, gzBuf] = await Promise.all([
        brotliCompressAsync(source, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: brotliQuality,
            [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.byteLength,
          },
        }),
        gzipAsync(source, { level: gzipLevel }),
      ]);

      const writeTasks: Promise<void>[] = [];
      let brBytes: number | null = null;
      let gzBytes: number | null = null;

      if (brBuf.byteLength < source.byteLength) {
        brBytes = brBuf.byteLength;
        writeTasks.push(fs.writeFile(`${filePath}.br`, brBuf));
      }
      if (gzBuf.byteLength < source.byteLength) {
        gzBytes = gzBuf.byteLength;
        writeTasks.push(fs.writeFile(`${filePath}.gz`, gzBuf));
      }

      if (writeTasks.length > 0) {
        await Promise.all(writeTasks);
        report.compressedFiles += 1;
        if (brBytes !== null) report.brWritten += 1;
        if (gzBytes !== null) report.gzWritten += 1;
        report.results.push({
          filePath,
          originalBytes: source.byteLength,
          brBytes,
          gzBytes,
        });
      } else {
        report.skippedFiles += 1;
      }
    }
  };

  const workerCount = Math.min(concurrency, eligibleFiles.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return report;
}

/**
 * 零依赖 Vite 生产构建预压缩插件。
 * 在 closeBundle 阶段对 dist/assets/ 下的文本静态产物并行生成 .br（质量 11）与 .gz（等级 9）文件。
 */
export function createPrecompressAssetsPlugin(
  options: PrecompressAssetsOptions = {}
): Plugin {
  let assetsDir = '';

  return {
    name: 'pumpkin-md-precompress-assets',
    apply: 'build',
    configResolved(resolvedConfig) {
      const outDir = path.resolve(resolvedConfig.root, resolvedConfig.build.outDir);
      const configuredAssetsDir = resolvedConfig.build.assetsDir || 'assets';
      assetsDir = path.resolve(outDir, configuredAssetsDir);
    },
    async closeBundle() {
      if (!assetsDir) return;
      await precompressStaticAssets(assetsDir, options);
    },
  };
}
