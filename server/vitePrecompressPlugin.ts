import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { Plugin, ResolvedConfig } from 'vite';

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

/** 默认触发构建期预压缩的最小文件字节数（与动态压缩阈值保持一致） */
export const DEFAULT_PRECOMPRESS_THRESHOLD_BYTES = 1024;

/** 默认并行处理文件数量上限，避免构建收尾阶段瞬时占用过多 CPU 与内存 */
const DEFAULT_CONCURRENCY = 4;

/** 允许生成预压缩旁路产物的文本类静态资源扩展名 */
export const PRECOMPRESSIBLE_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.css',
  '.svg',
  '.json',
  '.txt',
]);

export interface VitePrecompressOptions {
  /** 触发预压缩的最小原始文件字节数（默认 1024 字节） */
  thresholdBytes?: number;
  /** Brotli 构建期压缩质量等级（默认 11，追求最高压缩比） */
  brotliQuality?: number;
  /** Gzip 构建期压缩等级（默认 9，追求最高压缩比） */
  gzipLevel?: number;
  /** 并行压缩文件的最大并发数（默认 4） */
  concurrency?: number;
}

export interface PrecompressSummary {
  /** 扫描到的文件总数 */
  scannedFiles: number;
  /** 成功落盘的 .br 文件数 */
  brotliWritten: number;
  /** 成功落盘的 .gz 文件数 */
  gzipWritten: number;
  /** 跳过的文件数（扩展名不支持、体积不足阈值或已压缩文件） */
  skippedFiles: number;
}

async function collectFilesRecursively(dirPath: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw err;
  }

  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectFilesRecursively(fullPath);
      files.push(...nested);
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * 扫描指定静态资源目录，对满足条件的可压缩文本资源并行生成 .br 与 .gz 旁路文件。
 * 仅在压缩产物严格小于原始文件时才落盘，并始终保留原始未压缩文件。
 */
export async function precompressAssetsDirectory(
  targetDir: string,
  options: VitePrecompressOptions = {}
): Promise<PrecompressSummary> {
  const thresholdBytes = options.thresholdBytes ?? DEFAULT_PRECOMPRESS_THRESHOLD_BYTES;
  const brotliQuality = options.brotliQuality ?? 11;
  const gzipLevel = options.gzipLevel ?? 9;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);

  const allFiles = await collectFilesRecursively(targetDir);
  const summary: PrecompressSummary = {
    scannedFiles: allFiles.length,
    brotliWritten: 0,
    gzipWritten: 0,
    skippedFiles: 0,
  };

  if (allFiles.length === 0) {
    return summary;
  }

  let cursor = 0;

  const processSingleFile = async (filePath: string): Promise<void> => {
    const ext = path.extname(filePath).toLowerCase();
    if (!PRECOMPRESSIBLE_EXTENSIONS.has(ext)) {
      summary.skippedFiles += 1;
      return;
    }

    const stat = await fs.stat(filePath);
    if (stat.size < thresholdBytes) {
      summary.skippedFiles += 1;
      return;
    }

    const sourceBuffer = await fs.readFile(filePath);
    if (sourceBuffer.byteLength < thresholdBytes) {
      summary.skippedFiles += 1;
      return;
    }

    const [brBuffer, gzBuffer] = await Promise.all([
      brotliCompressAsync(sourceBuffer, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: brotliQuality,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: sourceBuffer.byteLength,
        },
      }),
      gzipAsync(sourceBuffer, {
        level: gzipLevel,
      }),
    ]);

    const writeTasks: Array<Promise<void>> = [];

    if (brBuffer.byteLength < sourceBuffer.byteLength) {
      writeTasks.push(
        fs.writeFile(`${filePath}.br`, brBuffer).then(() => {
          summary.brotliWritten += 1;
        })
      );
    }

    if (gzBuffer.byteLength < sourceBuffer.byteLength) {
      writeTasks.push(
        fs.writeFile(`${filePath}.gz`, gzBuffer).then(() => {
          summary.gzipWritten += 1;
        })
      );
    }

    if (writeTasks.length > 0) {
      await Promise.all(writeTasks);
    }
  };

  const workerCount = Math.min(concurrency, allFiles.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < allFiles.length) {
      const currentIndex = cursor;
      cursor += 1;
      const filePath = allFiles[currentIndex];
      if (filePath) {
        await processSingleFile(filePath);
      }
    }
  });

  await Promise.all(workers);
  return summary;
}

/**
 * 零依赖 Vite 生产构建预压缩插件。
 * 在 closeBundle 阶段为 dist/assets/ 下的可压缩静态文本产物生成高压缩比 .br 与 .gz 旁路文件。
 */
export function createVitePrecompressPlugin(options: VitePrecompressOptions = {}): Plugin {
  let assetsOutputDir = '';

  return {
    name: 'pumpkin-md-precompress-assets',
    apply: 'build',
    configResolved(resolvedConfig: ResolvedConfig) {
      const outDir = path.resolve(resolvedConfig.root, resolvedConfig.build.outDir);
      assetsOutputDir = path.resolve(outDir, resolvedConfig.build.assetsDir);
    },
    async closeBundle() {
      if (!assetsOutputDir) {
        return;
      }
      await precompressAssetsDirectory(assetsOutputDir, options);
    },
  };
}
