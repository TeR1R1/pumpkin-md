import {
  NOTE_EXTENSION_RE,
  extractWikilinksFromContent,
  formatWikilinkRef,
  getDocDisplayTitle,
  getDocFileName,
  getDocParentDir,
  normalizeWikilinkTarget,
  resolveWikilinkPath,
  stripNoteExtension,
} from './typesAndPath';

export interface WikilinkRenameMapping {
  oldPath: string;
  newPath: string;
}

export interface RewriteWikilinksOptions {
  mappings: readonly WikilinkRenameMapping[];
  preMoveWorkspacePaths?: readonly string[];
  postMoveWorkspacePaths?: readonly string[];
  sourceDocPath?: string;
  workspaceRootPath?: string;
}

export interface WikilinkRewriteResult {
  content: string;
  replacementCount: number;
  changed: boolean;
}

/**
 * 根据单文件或文件夹重命名/移动操作，生成工作区内全部受影响文件的文件级路径映射表。
 */
export function buildWikilinkRenameMappings(
  oldPath: string,
  newPath: string,
  preMoveWorkspacePaths: readonly string[]
): WikilinkRenameMapping[] {
  const normOld = (oldPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const normNew = (newPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normOld || !normNew || normOld === normNew) {
    return [];
  }

  const folderPrefix = `${normOld}/`;
  const mappings: WikilinkRenameMapping[] = [];
  const seen = new Set<string>();

  for (const rawPath of preMoveWorkspacePaths) {
    const p = rawPath.replace(/\\/g, '/');
    if (p === normOld) {
      if (!seen.has(p)) {
        seen.add(p);
        mappings.push({ oldPath: rawPath, newPath: normNew });
      }
    } else if (p.startsWith(folderPrefix)) {
      if (!seen.has(p)) {
        seen.add(p);
        mappings.push({
          oldPath: rawPath,
          newPath: `${normNew}${p.slice(normOld.length)}`,
        });
      }
    }
  }

  return mappings;
}

function stripWorkspaceRootPrefix(filePath: string, workspaceRootPath?: string): string {
  const normalized = (filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!workspaceRootPath) {
    return normalized;
  }
  const cleanRoot = workspaceRootPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleanRoot) {
    return normalized;
  }
  const rootPrefix = `${cleanRoot}/`;
  if (normalized.toLowerCase().startsWith(rootPrefix.toLowerCase())) {
    return normalized.slice(rootPrefix.length);
  }
  return normalized;
}

function inferWorkspaceRootPath(workspacePaths: readonly string[]): string {
  if (workspacePaths.length === 0) return '';
  const firstSegments = workspacePaths
    .map((p) => p.replace(/\\/g, '/').split('/').filter(Boolean)[0] || '')
    .filter(Boolean);
  if (firstSegments.length !== workspacePaths.length) return '';
  const candidate = firstSegments[0];
  if (
    candidate &&
    workspacePaths.every((p) => {
      const segs = p.replace(/\\/g, '/').split('/').filter(Boolean);
      return segs.length > 1 && segs[0] === candidate;
    })
  ) {
    return `/${candidate}`;
  }
  return '';
}

function countMatchingWorkspacePaths(
  candidateTarget: string,
  workspacePaths: readonly string[]
): number {
  const normCandidate = normalizeWikilinkTarget(candidateTarget);
  if (!normCandidate) return 0;

  let count = 0;
  if (normCandidate.includes('/')) {
    for (const p of workspacePaths) {
      const np = normalizeWikilinkTarget(p);
      if (np === normCandidate || np.endsWith(`/${normCandidate}`)) {
        count++;
      }
    }
    return count;
  }

  for (const p of workspacePaths) {
    if (getDocDisplayTitle(p).trim().toLowerCase() === normCandidate) {
      count++;
    }
  }
  return count;
}

/**
 * 为目标文档计算工作区内的「最短无歧义相对路径」：
 * - 若文件名（去扩展名）在全库唯一，仅返回简洁短名（不冗余拉长）；
 * - 若存在同名文件歧义，从右向左逐级补充父目录，直至在工作区内唯一。
 */
export function computeShortestUniqueWikilinkTarget(
  targetPath: string,
  postMoveWorkspacePaths: readonly string[],
  options?: {
    workspaceRootPath?: string;
    preserveExtension?: boolean;
  }
): string {
  const preserveExtension = Boolean(options?.preserveExtension);
  const effectiveRoot =
    options?.workspaceRootPath || inferWorkspaceRootPath(postMoveWorkspacePaths);
  const relPath = stripWorkspaceRootPrefix(targetPath, effectiveRoot);
  const formattedRelPath = preserveExtension ? relPath : stripNoteExtension(relPath);
  const segments = formattedRelPath.split('/').filter(Boolean);

  if (segments.length === 0) {
    return preserveExtension ? getDocFileName(targetPath) : getDocDisplayTitle(targetPath);
  }

  for (let k = 1; k <= segments.length; k++) {
    const candidate = segments.slice(segments.length - k).join('/');
    if (countMatchingWorkspacePaths(candidate, postMoveWorkspacePaths) <= 1) {
      return candidate;
    }
  }

  return segments.join('/');
}

function formatFullWikilink(params: {
  isEmbed?: boolean;
  target: string;
  heading?: string;
  alias?: string;
}): string {
  const prefix = params.isEmbed ? '!' : '';
  const ref = formatWikilinkRef(params.target, params.heading);
  const aliasPart = params.alias !== undefined ? `|${params.alias}` : '';
  return `${prefix}[[${ref}${aliasPart}]]`;
}

function computeRewrittenWikilinkTarget(params: {
  originalTarget: string;
  oldPath: string;
  newPath: string;
  postMoveWorkspacePaths: readonly string[];
  workspaceRootPath?: string;
}): string {
  const { originalTarget, oldPath, newPath, postMoveWorkspacePaths, workspaceRootPath } = params;
  const trimmedOrig = originalTarget.trim();
  const preserveExtension = NOTE_EXTENSION_RE.test(trimmedOrig);
  const effectiveRoot = workspaceRootPath || inferWorkspaceRootPath(postMoveWorkspacePaths);

  // 情况 1：原始双链包含路径分隔符（路径限定引用）
  if (trimmedOrig.includes('/') || trimmedOrig.includes('\\')) {
    const cleanOrig = trimmedOrig.replace(/\\/g, '/');
    if (cleanOrig.startsWith('/')) {
      const normalizedNew = newPath.replace(/\\/g, '/');
      return preserveExtension ? normalizedNew : stripNoteExtension(normalizedNew);
    }

    const oldParent = getDocParentDir(oldPath);
    const newParent = getDocParentDir(newPath);
    const relNew = stripWorkspaceRootPrefix(newPath, effectiveRoot);
    const formattedRelNew = preserveExtension ? relNew : stripNoteExtension(relNew);

    // 同目录内仅改文件名时，优先保持原有的相对路径段数（如 v1/旧名 -> v1/新名）
    if (oldParent === newParent) {
      const origSegCount = cleanOrig.split('/').filter(Boolean).length;
      const newSegs = formattedRelNew.split('/').filter(Boolean);
      if (origSegCount >= 1 && origSegCount <= newSegs.length) {
        const sameDepthCandidate = newSegs.slice(newSegs.length - origSegCount).join('/');
        if (countMatchingWorkspacePaths(sameDepthCandidate, postMoveWorkspacePaths) <= 1) {
          return sameDepthCandidate;
        }
      }
    }

    if (countMatchingWorkspacePaths(formattedRelNew, postMoveWorkspacePaths) <= 1) {
      return formattedRelNew;
    }

    return computeShortestUniqueWikilinkTarget(newPath, postMoveWorkspacePaths, {
      workspaceRootPath: effectiveRoot,
      preserveExtension,
    });
  }

  // 情况 2：原始双链为短链（不含 `/`）
  // 若新路径文件名在全库无重名歧义，保持简洁短链；若存在同名冲突，自动升级为最短无歧义相对路径
  return computeShortestUniqueWikilinkTarget(newPath, postMoveWorkspacePaths, {
    workspaceRootPath: effectiveRoot,
    preserveExtension,
  });
}

/**
 * 纯函数级双链精准重写引擎：
 * - 复用 `extractWikilinksFromContent` 词法偏移量，自动跳过围栏代码块（``` / ~~~）与行内代码（`...`）；
 * - 按倒序替换命中的双链，完整保留 `!` 嵌入前缀、`#章节锚点` 与 `|显示别名`；
 * - 同时支持单文件重命名、单文件移动及文件夹批量路径映射，并处理同名文件歧义。
 */
export function rewriteWikilinksInContent(
  content: string,
  options: RewriteWikilinksOptions
): WikilinkRewriteResult {
  const { mappings, sourceDocPath, workspaceRootPath } = options;
  if (!content || !content.includes('[[') || mappings.length === 0) {
    return { content, replacementCount: 0, changed: false };
  }

  const mappingByOldPath = new Map<string, WikilinkRenameMapping>();
  for (const m of mappings) {
    mappingByOldPath.set(m.oldPath, m);
  }

  const prePathSet = new Set<string>(options.preMoveWorkspacePaths ?? []);
  for (const m of mappings) {
    prePathSet.add(m.oldPath);
  }
  const effectivePrePaths = Array.from(prePathSet);

  let effectivePostPaths: string[];
  if (options.postMoveWorkspacePaths && options.postMoveWorkspacePaths.length > 0) {
    effectivePostPaths = [...options.postMoveWorkspacePaths];
  } else {
    effectivePostPaths = effectivePrePaths.map(
      (p) => mappingByOldPath.get(p)?.newPath ?? p
    );
  }

  const occurrences = extractWikilinksFromContent(content);
  if (occurrences.length === 0) {
    return { content, replacementCount: 0, changed: false };
  }

  const replacements: Array<{ start: number; end: number; nextRaw: string }> = [];

  for (const occ of occurrences) {
    if (!occ.target || !occ.target.trim()) {
      continue;
    }

    const resolvedOldPath = resolveWikilinkPath(
      occ.target,
      effectivePrePaths,
      sourceDocPath
    );
    if (!resolvedOldPath) {
      continue;
    }

    const matchedMapping = mappingByOldPath.get(resolvedOldPath);
    if (!matchedMapping) {
      continue;
    }

    const nextTarget = computeRewrittenWikilinkTarget({
      originalTarget: occ.target,
      oldPath: matchedMapping.oldPath,
      newPath: matchedMapping.newPath,
      postMoveWorkspacePaths: effectivePostPaths,
      workspaceRootPath,
    });

    const nextRaw = formatFullWikilink({
      isEmbed: occ.isEmbed,
      target: nextTarget,
      heading: occ.heading,
      alias: occ.alias,
    });

    if (nextRaw === occ.raw) {
      continue;
    }

    replacements.push({
      start: occ.offset,
      end: occ.offset + occ.length,
      nextRaw,
    });
  }

  if (replacements.length === 0) {
    return { content, replacementCount: 0, changed: false };
  }

  // 按起始偏移量倒序替换，保证前方字符偏移量严格稳定
  replacements.sort((a, b) => b.start - a.start);

  let nextContent = content;
  let lastAppliedStart = Number.POSITIVE_INFINITY;
  let appliedCount = 0;

  for (const rep of replacements) {
    if (rep.end > lastAppliedStart) {
      continue;
    }
    nextContent =
      nextContent.slice(0, rep.start) + rep.nextRaw + nextContent.slice(rep.end);
    lastAppliedStart = rep.start;
    appliedCount++;
  }

  return {
    content: nextContent,
    replacementCount: appliedCount,
    changed: appliedCount > 0 && nextContent !== content,
  };
}

export interface UnlinkedMentionPatchTarget {
  offset: number;
  length: number;
  matchedText: string;
  isAliasMatch: boolean;
}

export interface ApplyUnlinkedMentionLinksResult {
  content: string;
  replacementCount: number;
  skippedMismatchCount: number;
  changed: boolean;
}

/**
 * 为未链接提及生成目标双链文本：
 * - 若命中原文与最短无歧义目标完全一致且非别名命中，生成 `[[目标]]`；
 * - 若为别名命中、大小写不同或目标含子目录消歧路径，生成 `[[目标|原文]]` 以完整保留原文措辞。
 */
export function formatUnlinkedMentionWikilink(
  shortestTarget: string,
  matchedText: string,
  isAliasMatch: boolean
): string {
  const cleanTarget = shortestTarget.trim();
  if (!cleanTarget) return matchedText;
  if (!isAliasMatch && cleanTarget === matchedText) {
    return `[[${cleanTarget}]]`;
  }
  return `[[${cleanTarget}|${matchedText}]]`;
}

/**
 * 按倒序偏移量将指定未链接提及安全替换为 `[[...]]` 双链：
 * - 替换前严格校验 `content.slice(offset, offset + length) === matchedText`，防止并发编辑导致错位破坏；
 * - 自动跳过重叠区间或越界偏移，并统计未命中校验的跳过数量。
 */
export function applyUnlinkedMentionLinksToContent(
  content: string,
  mentions: readonly UnlinkedMentionPatchTarget[],
  shortestTarget: string
): ApplyUnlinkedMentionLinksResult {
  const cleanTarget = shortestTarget.trim();
  if (!content || !cleanTarget || mentions.length === 0) {
    return {
      content,
      replacementCount: 0,
      skippedMismatchCount: 0,
      changed: false,
    };
  }

  const sorted = [...mentions].sort((a, b) => b.offset - a.offset);
  let nextContent = content;
  let lastAppliedStart = Number.POSITIVE_INFINITY;
  let replacementCount = 0;
  let skippedMismatchCount = 0;

  for (const mention of sorted) {
    const start = mention.offset;
    const end = mention.offset + mention.length;
    if (
      start < 0 ||
      mention.length <= 0 ||
      end > nextContent.length ||
      end > lastAppliedStart
    ) {
      skippedMismatchCount++;
      continue;
    }

    const actualSlice = nextContent.slice(start, end);
    if (actualSlice !== mention.matchedText) {
      skippedMismatchCount++;
      continue;
    }

    const replacement = formatUnlinkedMentionWikilink(
      cleanTarget,
      mention.matchedText,
      mention.isAliasMatch
    );
    nextContent = nextContent.slice(0, start) + replacement + nextContent.slice(end);
    lastAppliedStart = start;
    replacementCount++;
  }

  return {
    content: nextContent,
    replacementCount,
    skippedMismatchCount,
    changed: replacementCount > 0 && nextContent !== content,
  };
}
