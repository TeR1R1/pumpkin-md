import type {
  FileNode,
  OpenFileTab,
  SerendipityCompassFilterMode,
  SerendipityCompassStaleDays,
} from '../types/editor';
import { getWorkspaceCorpusSnapshot } from '../hooks/useDocumentMetricsAndBacklinks';
import { collectTreeFileMtimes } from './workspacePerfHelpers';
import { analyzeWordCountAndTags } from './richBlockHelpers';
import { findYamlFrontmatterEndLine } from './frontmatterAndFootnoteHelpers';
import {
  buildWikilinkTargetIndex,
  extractWikilinksFromContent,
  getDocDisplayTitle,
  isWikilinkScannableDoc,
  matchWikilinkTargets,
  type WikilinkOccurrence,
} from './wikilinkHelpers';

export interface SerendipityWikilinkDocEntry {
  path: string;
  links: readonly WikilinkOccurrence[];
}

export interface SerendipityDocRecord {
  path: string;
  relativePath: string;
  title: string;
  mtimeMs: number;
  /** 距今未修改天数；若无有效修改时间则为 null */
  daysSinceModified: number | null;
  wordCount: number;
  tags: readonly string[];
  excerpt: string;
  outgoingLinkCount: number;
  incomingLinkCount: number;
  /** 全库出链与入链均为 0 的孤立文档 */
  isOrphan: boolean;
  /** 基于文档路径计算的稳定罗盘方位角 [0, 360) */
  azimuthDeg: number;
}

export interface SerendipityTagSummary {
  tag: string;
  count: number;
}

export interface SerendipityFilterOptionMeta {
  readonly id: SerendipityCompassFilterMode;
  readonly label: string;
  readonly shortLabel: string;
  readonly desc: string;
}

export const SERENDIPITY_FILTER_OPTIONS: readonly SerendipityFilterOptionMeta[] = [
  { id: 'all', label: '全部文档', shortLabel: '全部', desc: '全库随机漫游重温' },
  { id: 'orphan', label: '孤立文档', shortLabel: '孤立', desc: '全库出链与入链均为 0' },
  { id: 'stale', label: '久未修改', shortLabel: '久未修改', desc: '超过阈值天数未曾编辑' },
  { id: 'tag', label: '按标签', shortLabel: '按标签', desc: '围绕指定 #标签 定向重温' },
] as const;

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

const ZH_CN_COLLATOR = new Intl.Collator('zh-CN');

/**
 * 基于文档路径生成稳定的 0~360° 方位角（FNV-1a 32-bit），
 * 确保每篇笔记在光学罗盘刻度环上拥有固定可识别的星点方位。
 */
export function computeDeterministicAzimuthDeg(filePath: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < filePath.length; i++) {
    hash ^= filePath.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const deg = (hash % 3600) / 10;
  return Number(deg.toFixed(1));
}

/**
 * 将工作区绝对/规范化路径格式化为简洁的相对展示路径。
 */
export function formatRelativeDocPath(filePath: string, rootPath?: string): string {
  const normFile = (filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const normRoot = (rootPath || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (normRoot && normFile.startsWith(`${normRoot}/`)) {
    return normFile.slice(normRoot.length + 1);
  }
  return normFile;
}

/**
 * 格式化距今未修改天数的可读中文标签。
 */
export function formatDaysSinceModified(days: number | null): string {
  if (days === null || !Number.isFinite(days) || days < 0) {
    return '时间未知';
  }
  if (days === 0) {
    return '今天修改';
  }
  if (days === 1) {
    return '1 天前';
  }
  return `${days} 天未改`;
}

/**
 * 基于已切分的行数组去除 YAML Frontmatter、围栏代码块与常见 Markdown 语法标记，
 * 提取前 2~3 行纯净正文摘要，避免与字数/标签分析重复执行 `split(/\r?\n/)`。
 */
function stripMarkdownLinesForExcerpt(
  rawLines: readonly string[],
  maxLines = 3,
  maxChars = 156
): string {
  if (rawLines.length === 0) return '';
  const fmEnd = findYamlFrontmatterEndLine(rawLines);
  const startIdx = fmEnd >= 0 ? fmEnd + 1 : 0;

  const cleanedLines: string[] = [];
  let inCodeFence = false;
  let inMathBlock = false;
  let totalChars = 0;

  for (let i = startIdx; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();

    if (/^(?:```|~~~)/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    if (/^\$\$/.test(trimmed)) {
      if (trimmed === '$$') {
        inMathBlock = !inMathBlock;
      }
      continue;
    }
    if (inMathBlock) continue;

    // Skip empty lines, horizontal rules, table separator lines, link ref definitions
    if (
      !trimmed ||
      /^(?:[-*_]\s*){3,}$/.test(trimmed) ||
      /^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed) ||
      /^\[[^\]]+\]:\s+\S+/.test(trimmed)
    ) {
      continue;
    }

    let text = trimmed;
    // Strip heading markers, blockquote markers, task/list prefixes
    text = text.replace(/^#{1,6}\s+/, '');
    text = text.replace(/^(?:>\s*)+/, '');
    text = text.replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '');
    // Strip table pipes
    if (text.startsWith('|') && text.endsWith('|')) {
      text = text.slice(1, -1).replace(/\s*\|\s*/g, ' · ');
    }
    // Strip images ![alt](url) -> alt or empty
    if (text.includes('![')) {
      text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    }
    // Strip markdown links [label](url) -> label
    if (text.includes('](')) {
      text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    }
    // Strip wikilink embeds & wikilinks ![[target|alias]] or [[target|alias]] -> alias or target
    if (text.includes('[[')) {
      text = text.replace(/!?\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, target, alias) =>
        (alias || target || '').trim()
      );
    }
    // Strip inline math & inline code ticks
    if (text.includes('$')) {
      text = text.replace(/\$([^$\n]+)\$/g, '$1');
    }
    if (text.includes('`')) {
      text = text.replace(/`([^`]+)`/g, '$1');
    }
    // Strip bold/italic/strikethrough/highlight markers
    text = text.replace(/(\*\*|__|~~|==)(.*?)\1/g, '$2');
    text = text.replace(/(?<!\w)([*_])([^*_\n]+)\1(?!\w)/g, '$2');
    // Strip HTML tags
    if (text.includes('<')) {
      text = text.replace(/<\/?[a-zA-Z][^>]*>/g, '');
    }
    text = text.replace(/\s+/g, ' ').trim();

    if (!text) continue;

    if (totalChars + text.length > maxChars) {
      const remaining = Math.max(12, maxChars - totalChars);
      const clipped = text.slice(0, remaining).trimEnd();
      cleanedLines.push(`${clipped}…`);
      break;
    }

    cleanedLines.push(text);
    totalChars += text.length;
    if (cleanedLines.length >= maxLines) {
      break;
    }
  }

  return cleanedLines.join('\n');
}

/**
 * 去除 YAML Frontmatter、围栏代码块与常见 Markdown 语法标记，
 * 提取前 2~3 行纯净正文摘要用于罗盘底部卡片预检。
 */
export function stripMarkdownForExcerpt(
  content: string,
  maxLines = 3,
  maxChars = 156
): string {
  if (!content || !content.trim()) return '';
  return stripMarkdownLinesForExcerpt(content.split(/\r?\n/), maxLines, maxChars);
}

interface SerendipityDocMetricsCacheEntry {
  readonly content: string;
  readonly wordCount: number;
  readonly tags: readonly string[];
  readonly excerpt: string;
}

const serendipityDocMetricsCacheByWorkspace = new Map<
  string,
  Map<string, SerendipityDocMetricsCacheEntry>
>();

/**
 * 清理指定工作区或全部工作区的罗盘文档轻量指标缓存（用于切换工作区或单元测试隔离）。
 */
export function clearSerendipityMetricsCache(workspaceId?: string): void {
  if (workspaceId === undefined) {
    serendipityDocMetricsCacheByWorkspace.clear();
  } else {
    serendipityDocMetricsCacheByWorkspace.delete(workspaceId);
  }
}

/**
 * 返回指定工作区当前缓存的文档轻量指标条目数量（用于诊断与测试校验）。
 */
export function getSerendipityMetricsCacheSize(workspaceId: string): number {
  return serendipityDocMetricsCacheByWorkspace.get(workspaceId)?.size ?? 0;
}

export interface BuildSerendipityCorpusInput {
  workspaceId: string;
  tree: ReadonlyArray<FileNode>;
  regularFilesList: ReadonlyArray<string>;
  indexedWikilinkDocs: readonly SerendipityWikilinkDocEntry[];
  openTabs?: ReadonlyArray<Pick<OpenFileTab, 'path' | 'content'>>;
  rootPath?: string;
  /** 可选覆盖语料快照（用于单元测试或自定义注入），缺省时读取 getWorkspaceCorpusSnapshot(workspaceId) */
  corpusSnapshot?: ReadonlyMap<string, string>;
  nowMs?: number;
}

/**
 * 复用 getWorkspaceCorpusSnapshot、indexedWikilinkDocs、collectTreeFileMtimes 与 analyzeWordCountAndTags
 * 构建全库文档漫游索引：包含出链/入链计数、孤立文档判定、未修改天数、字数、标签与纯净摘要。
 */
export function buildSerendipityCorpus(
  input: BuildSerendipityCorpusInput
): SerendipityDocRecord[] {
  const {
    workspaceId,
    tree,
    regularFilesList,
    indexedWikilinkDocs,
    openTabs = [],
    rootPath,
    corpusSnapshot,
    nowMs = Date.now(),
  } = input;

  const snapshot = corpusSnapshot ?? getWorkspaceCorpusSnapshot(workspaceId);
  const treeMtimes = collectTreeFileMtimes(tree);

  // Merge hydrated snapshot with open tabs (unsaved live edits take precedence)
  const contentByPath = new Map<string, string>();
  snapshot.forEach((content, filePath) => {
    if (isWikilinkScannableDoc(filePath)) {
      contentByPath.set(filePath, content);
    }
  });
  for (const tab of openTabs) {
    if (tab.path && isWikilinkScannableDoc(tab.path)) {
      contentByPath.set(tab.path, tab.content);
    }
  }

  // Collect all scannable note paths from regularFilesList (fallback to treeMtimes/snapshot if empty)
  const pathSet = new Set<string>();
  for (const filePath of regularFilesList) {
    if (isWikilinkScannableDoc(filePath)) {
      pathSet.add(filePath);
    }
  }
  if (pathSet.size === 0) {
    treeMtimes.forEach((_mtime, filePath) => {
      if (isWikilinkScannableDoc(filePath)) {
        pathSet.add(filePath);
      }
    });
    contentByPath.forEach((_content, filePath) => {
      if (isWikilinkScannableDoc(filePath)) {
        pathSet.add(filePath);
      }
    });
  }

  const allPaths = Array.from(pathSet).sort(ZH_CN_COLLATOR.compare);
  if (allPaths.length === 0) {
    serendipityDocMetricsCacheByWorkspace.delete(workspaceId);
    return [];
  }

  // Map pre-extracted wikilinks by path (fallback to extracting from content if not in indexedWikilinkDocs)
  const linksByPath = new Map<string, readonly WikilinkOccurrence[]>();
  for (const entry of indexedWikilinkDocs) {
    if (entry.path) {
      linksByPath.set(entry.path, entry.links);
    }
  }
  for (const filePath of allPaths) {
    if (!linksByPath.has(filePath)) {
      const content = contentByPath.get(filePath);
      linksByPath.set(filePath, content ? extractWikilinksFromContent(content) : []);
    }
  }

  // Compute outgoing (non-self) and incoming link counts via O(N) normalized reverse index
  const outgoingCountByPath = new Map<string, number>();
  const incomingCountByPath = new Map<string, number>();
  for (const filePath of allPaths) {
    outgoingCountByPath.set(filePath, 0);
    incomingCountByPath.set(filePath, 0);
  }

  const targetIndex = buildWikilinkTargetIndex(allPaths);

  for (const sourcePath of allPaths) {
    const links = linksByPath.get(sourcePath) ?? [];
    if (links.length === 0) continue;

    let nonSelfOutgoing = 0;
    for (const occ of links) {
      if (!occ.target) {
        continue;
      }
      const matchedPaths = matchWikilinkTargets(occ.target, targetIndex);
      if (matchedPaths.includes(sourcePath)) {
        continue;
      }
      nonSelfOutgoing++;
      for (const targetPath of matchedPaths) {
        incomingCountByPath.set(targetPath, (incomingCountByPath.get(targetPath) ?? 0) + 1);
      }
    }
    outgoingCountByPath.set(sourcePath, nonSelfOutgoing);
  }

  let workspaceCache = serendipityDocMetricsCacheByWorkspace.get(workspaceId);
  if (!workspaceCache) {
    workspaceCache = new Map<string, SerendipityDocMetricsCacheEntry>();
    serendipityDocMetricsCacheByWorkspace.set(workspaceId, workspaceCache);
  }

  const records: SerendipityDocRecord[] = [];
  for (const filePath of allPaths) {
    const content = contentByPath.get(filePath) ?? '';
    let metrics = workspaceCache.get(filePath);
    if (!metrics || metrics.content !== content) {
      if (content) {
        const lines = content.split(/\r?\n/);
        const stats = analyzeWordCountAndTags(lines);
        const tags = stats.tagList.map((item) => item.tag.replace(/^#/, '')).filter(Boolean);
        metrics = {
          content,
          wordCount: stats.wordCount,
          tags,
          excerpt: stripMarkdownLinesForExcerpt(lines, 3, 156),
        };
      } else {
        metrics = {
          content: '',
          wordCount: 0,
          tags: [],
          excerpt: '',
        };
      }
      workspaceCache.set(filePath, metrics);
    }

    const mtimeMs = treeMtimes.get(filePath) ?? 0;
    const daysSinceModified =
      mtimeMs > 0 ? Math.max(0, Math.floor((nowMs - mtimeMs) / MS_PER_DAY)) : null;

    const outgoingLinkCount = outgoingCountByPath.get(filePath) ?? 0;
    const incomingLinkCount = incomingCountByPath.get(filePath) ?? 0;

    records.push({
      path: filePath,
      relativePath: formatRelativeDocPath(filePath, rootPath),
      title: getDocDisplayTitle(filePath),
      mtimeMs,
      daysSinceModified,
      wordCount: metrics.wordCount,
      tags: metrics.tags,
      excerpt: metrics.excerpt,
      outgoingLinkCount,
      incomingLinkCount,
      isOrphan: outgoingLinkCount === 0 && incomingLinkCount === 0,
      azimuthDeg: computeDeterministicAzimuthDeg(filePath),
    });
  }

  // 清理已从工作区删除或移除的陈旧文档路径，防止缓存内存滞留
  for (const cachedPath of workspaceCache.keys()) {
    if (!pathSet.has(cachedPath)) {
      workspaceCache.delete(cachedPath);
    }
  }

  return records;
}

/**
 * 聚合全库 #标签 列表（按匹配文档数降序，其次按字典序）。
 */
export function extractWorkspaceTagSummary(
  docs: readonly SerendipityDocRecord[],
  excludeDocPath?: string | null
): SerendipityTagSummary[] {
  const counts = new Map<string, { display: string; count: number }>();
  for (const doc of docs) {
    if (excludeDocPath && doc.path === excludeDocPath) continue;
    const seenInDoc = new Set<string>();
    for (const rawTag of doc.tags) {
      const key = rawTag.toLowerCase();
      if (seenInDoc.has(key)) continue;
      seenInDoc.add(key);
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { display: rawTag, count: 1 });
      }
    }
  }
  return Array.from(counts.values())
    .map((entry) => ({ tag: entry.display, count: entry.count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.tag.localeCompare(b.tag, 'zh-CN');
    });
}

export interface FilterSerendipityOptions {
  mode: SerendipityCompassFilterMode;
  currentDocPath: string | null;
  staleDaysThreshold: SerendipityCompassStaleDays | number;
  selectedTag: string | null;
}

/**
 * 四维全库筛选器：自动排除当前正在编辑的文档。
 * - `all`: 全部其他文档
 * - `orphan`: 全库出链与入链均为 0 的孤立文档
 * - `stale`: 距今未修改天数 >= staleDaysThreshold 的久未修改文档（按久远程度降序）
 * - `tag`: 包含所选 `#标签`（不区分大小写）的文档；若未指定标签则筛选全部带标签文档
 */
export function filterSerendipityCandidates(
  docs: readonly SerendipityDocRecord[],
  options: FilterSerendipityOptions
): SerendipityDocRecord[] {
  const { mode, currentDocPath, staleDaysThreshold, selectedTag } = options;
  const base = docs.filter((doc) => !currentDocPath || doc.path !== currentDocPath);

  if (mode === 'all') {
    return base;
  }
  if (mode === 'orphan') {
    return base.filter((doc) => doc.isOrphan);
  }
  if (mode === 'stale') {
    const threshold = Math.max(1, Math.round(staleDaysThreshold));
    return base
      .filter((doc) => doc.daysSinceModified !== null && doc.daysSinceModified >= threshold)
      .sort((a, b) => (b.daysSinceModified ?? 0) - (a.daysSinceModified ?? 0));
  }

  // mode === 'tag'
  const normSelected = selectedTag ? selectedTag.trim().toLowerCase() : '';
  if (!normSelected) {
    return base.filter((doc) => doc.tags.length > 0);
  }
  return base.filter((doc) =>
    doc.tags.some((t) => t.toLowerCase() === normSelected)
  );
}

export interface PickSerendipityResult {
  picked: SerendipityDocRecord | null;
  nextRecentQueue: string[];
  poolReset: boolean;
}

/**
 * 会话内近期去重抽选器：
 * - 优先从「尚未出现在 recentQueue 中的候选文档」中随机抽取；
 * - 若候选池全部已抽过，则重置队列并保留「不连续重复上一篇（candidates.length > 1）」约束。
 */
export function pickNextSerendipityCandidate(
  candidates: readonly SerendipityDocRecord[],
  recentQueue: readonly string[],
  randomFn: () => number = Math.random
): PickSerendipityResult {
  if (candidates.length === 0) {
    return { picked: null, nextRecentQueue: [...recentQueue], poolReset: false };
  }
  if (candidates.length === 1) {
    const sole = candidates[0];
    return { picked: sole, nextRecentQueue: [sole.path], poolReset: false };
  }

  const recentSet = new Set(recentQueue);
  const unseen = candidates.filter((doc) => !recentSet.has(doc.path));

  let pool = unseen;
  let poolReset = false;
  let baseQueue = [...recentQueue];

  if (pool.length === 0) {
    poolReset = true;
    const lastPickedPath = recentQueue[recentQueue.length - 1] ?? null;
    const withoutImmediatePrev = lastPickedPath
      ? candidates.filter((doc) => doc.path !== lastPickedPath)
      : [...candidates];
    pool = withoutImmediatePrev.length > 0 ? withoutImmediatePrev : [...candidates];
    baseQueue = [];
  }

  const rawRand = randomFn();
  const safeRand = Number.isFinite(rawRand) ? Math.max(0, Math.min(0.9999999, rawRand)) : 0;
  const idx = Math.floor(safeRand * pool.length);
  const picked = pool[idx] ?? pool[0];

  return {
    picked,
    nextRecentQueue: [...baseQueue, picked.path],
    poolReset,
  };
}

/**
 * 计算磁针的连续累计目标旋转角：
 * - `forceExtraSpin = true`（重新拨针/新抽选）时确保正向优雅扫过至少半圈并落于目标方位角；
 * - `forceExtraSpin = false`（返回上一结果或切回正北）时沿最短弧平稳转向。
 */
export function computeCompassNeedleTargetAngle(
  currentContinuousDeg: number,
  targetAzimuthDeg: number,
  forceExtraSpin = true
): number {
  const safeCurrent = Number.isFinite(currentContinuousDeg) ? currentContinuousDeg : 0;
  const normTarget = ((targetAzimuthDeg % 360) + 360) % 360;
  const currentMod = ((safeCurrent % 360) + 360) % 360;

  if (!forceExtraSpin) {
    let delta = normTarget - currentMod;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    return Number((safeCurrent + delta).toFixed(2));
  }

  let forwardDelta = normTarget - currentMod;
  if (forwardDelta < 0) forwardDelta += 360;
  // Ensure noticeable optical sweep (at least 210 deg) on every re-spin
  const extraSpin = forwardDelta < 210 ? 360 : 0;
  return Number((safeCurrent + forwardDelta + extraSpin).toFixed(2));
}

export interface CompassNeedlePhysicsState {
  angleDeg: number;
  velocityDegPerSec: number;
}

export interface CompassNeedlePhysicsStepResult extends CompassNeedlePhysicsState {
  settled: boolean;
}

const NEEDLE_SPRING_STIFFNESS = 76;
const NEEDLE_SPRING_DAMPING = 10.6;
const NEEDLE_ANGLE_EPSILON = 0.08;
const NEEDLE_VELOCITY_EPSILON = 0.15;

/**
 * 二阶欠阻尼弹簧阻尼器单步推进纯函数：
 * 驱动光学双色磁针产生轻微过冲与指数阻尼收敛，稳定后自动通知停表零空转。
 */
export function stepCompassNeedlePhysics(
  state: CompassNeedlePhysicsState,
  targetAngleDeg: number,
  dtSec: number,
  animDurationScale = 1
): CompassNeedlePhysicsStepResult {
  const safeDt =
    typeof dtSec === 'number' && Number.isFinite(dtSec)
      ? Math.max(0.001, Math.min(0.033, dtSec))
      : 1 / 60;
  const safeScale =
    typeof animDurationScale === 'number' && Number.isFinite(animDurationScale)
      ? Math.max(0.25, Math.min(3, animDurationScale))
      : 1;
  const scaledDt = Math.min(0.04, safeDt / safeScale);

  const displacement = targetAngleDeg - state.angleDeg;
  const accel =
    NEEDLE_SPRING_STIFFNESS * displacement -
    NEEDLE_SPRING_DAMPING * state.velocityDegPerSec;
  const nextVel = state.velocityDegPerSec + accel * scaledDt;
  const nextAngle = state.angleDeg + nextVel * scaledDt;

  if (
    Math.abs(targetAngleDeg - nextAngle) <= NEEDLE_ANGLE_EPSILON &&
    Math.abs(nextVel) <= NEEDLE_VELOCITY_EPSILON
  ) {
    return {
      angleDeg: targetAngleDeg,
      velocityDegPerSec: 0,
      settled: true,
    };
  }

  return {
    angleDeg: nextAngle,
    velocityDegPerSec: nextVel,
    settled: false,
  };
}

/**
 * 生成各筛选维度下空结果时的友好中文提示文案。
 */
export function getSerendipityEmptyStateMessage(
  mode: SerendipityCompassFilterMode,
  staleDaysThreshold: number,
  selectedTag: string | null,
  totalWorkspaceDocs: number
): { title: string; subtitle: string; showSwitchToAll: boolean } {
  if (totalWorkspaceDocs <= 1) {
    return {
      title: '当前工作区暂无可供漫游的历史笔记',
      subtitle: '再创建几篇文档后，即可拨动光学磁针偶遇沉睡灵感。',
      showSwitchToAll: false,
    };
  }
  if (mode === 'orphan') {
    return {
      title: '当前工作区暂无孤立文档',
      subtitle: '所有其他笔记均已建立 [[双链]] 出链或入链连接，知识网络相当健康。',
      showSwitchToAll: true,
    };
  }
  if (mode === 'stale') {
    return {
      title: `暂无超过 ${staleDaysThreshold} 天未修改的旧笔记`,
      subtitle: '近期笔记更新非常活跃，可调低天数阈值或切回「全部文档」漫游。',
      showSwitchToAll: true,
    };
  }
  if (mode === 'tag') {
    return {
      title: selectedTag ? `标签 #${selectedTag} 下暂无其他笔记` : '当前工作区暂无带 #标签 的其他笔记',
      subtitle: '可切换其他标签，或在笔记正文中使用 #标签 归类主题。',
      showSwitchToAll: true,
    };
  }
  return {
    title: '暂无可抽选的候选文档',
    subtitle: '当前仅打开了工作区中的唯一文档。',
    showSwitchToAll: false,
  };
}

export interface CompassInteractiveElementLike {
  tagName?: string;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

const COMPASS_INTERACTIVE_CONTROL_SELECTOR =
  'button, a[href], [role="button"], [role="tab"], [data-compass-interactive="true"]';

/**
 * 统一识别光学漫游罗盘内的原生可交互控件与显式交互元素，
 * 防止焦点位于按钮、标签或星盘交互节点上按 Enter / Space 时冒泡触发全局打开或重复拨针。
 */
export function isCompassInteractiveControl(
  el: CompassInteractiveElementLike | null | undefined
): boolean {
  if (!el) return false;
  if (el.closest?.(COMPASS_INTERACTIVE_CONTROL_SELECTOR)) {
    return true;
  }
  const tagName = el.tagName?.toUpperCase() ?? '';
  if (tagName === 'BUTTON') return true;
  if (tagName === 'A' && el.getAttribute?.('href') !== null && el.getAttribute?.('href') !== undefined) {
    return true;
  }
  const role = el.getAttribute?.('role')?.toLowerCase();
  if (role === 'button' || role === 'tab') return true;
  if (el.getAttribute?.('data-compass-interactive') === 'true') return true;
  return false;
}

export interface CompassKeyNavInput {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  currentIndex: number;
  total: number;
}

export type CompassStarKeyNavAction =
  | { type: 'none' }
  | { type: 'focus'; nextIndex: number }
  | { type: 'activate' };

/**
 * 光学星盘候选星点 WAI-ARIA Roving 键盘导航分派纯函数：
 * - ArrowRight / ArrowDown：顺时针切换下一颗星点（循环）
 * - ArrowLeft / ArrowUp：逆时针切换上一颗星点（循环）
 * - Home / End：跳转首颗 / 尾颗星点
 * - Enter / Space：激活当前星点
 * - 严格忽略 IME 合成态与组合修饰键
 */
export function resolveCompassStarKeyNav(
  input: CompassKeyNavInput
): CompassStarKeyNavAction {
  if (input.isComposing || input.keyCode === 229) return { type: 'none' };
  if (input.ctrlKey || input.metaKey || input.altKey) return { type: 'none' };
  if (input.total <= 0) return { type: 'none' };

  const safeIdx =
    input.currentIndex >= 0 && input.currentIndex < input.total ? input.currentIndex : 0;

  if (input.key === 'ArrowRight' || input.key === 'ArrowDown') {
    return { type: 'focus', nextIndex: (safeIdx + 1) % input.total };
  }
  if (input.key === 'ArrowLeft' || input.key === 'ArrowUp') {
    return { type: 'focus', nextIndex: (safeIdx - 1 + input.total) % input.total };
  }
  if (input.key === 'Home') {
    return { type: 'focus', nextIndex: 0 };
  }
  if (input.key === 'End') {
    return { type: 'focus', nextIndex: input.total - 1 };
  }
  if (input.key === 'Enter' || input.key === ' ' || input.code === 'Space') {
    return { type: 'activate' };
  }
  return { type: 'none' };
}

export type CompassFilterTabKeyNavAction =
  | { type: 'none' }
  | { type: 'select'; nextIndex: number };

/**
 * 四维筛选 tablist 的 WAI-ARIA Roving 键盘导航分派纯函数：
 * 支持 ArrowLeft / ArrowRight / Home / End 切换并忽略 IME 与修饰键。
 */
export function resolveCompassFilterTabKeyNav(
  input: CompassKeyNavInput
): CompassFilterTabKeyNavAction {
  if (input.isComposing || input.keyCode === 229) return { type: 'none' };
  if (input.ctrlKey || input.metaKey || input.altKey) return { type: 'none' };
  if (input.total <= 0) return { type: 'none' };

  const safeIdx =
    input.currentIndex >= 0 && input.currentIndex < input.total ? input.currentIndex : 0;

  if (input.key === 'ArrowRight') {
    return { type: 'select', nextIndex: (safeIdx + 1) % input.total };
  }
  if (input.key === 'ArrowLeft') {
    return { type: 'select', nextIndex: (safeIdx - 1 + input.total) % input.total };
  }
  if (input.key === 'Home') {
    return { type: 'select', nextIndex: 0 };
  }
  if (input.key === 'End') {
    return { type: 'select', nextIndex: input.total - 1 };
  }
  return { type: 'none' };
}
