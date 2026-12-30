import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { ChevronRight, FileText, Hash, Layers, X } from 'lucide-react';
import type { TagGroupInfo } from '../utils/richBlockHelpers';
import {
  buildWorkspaceTagIndex,
  queryWorkspaceTagMatches,
  type DocumentTagOccurrence,
  type WorkspaceTagIndex,
} from '../utils/tagHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer, SmoothSwap } from './MotionPrimitives';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';

export type TagAggregationScope = 'workspace' | 'current';

export interface TagAggregationPopoverProps {
  activeTag: string | null;
  tagList: TagGroupInfo[];
  workspaceTagIndex?: WorkspaceTagIndex;
  currentDocPath?: string;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  onSelectTag: (tag: string) => void;
  onJumpToLine: (line: number) => void;
  onOpenFileAtLocation?: (
    path: string,
    line: number,
    offset: number,
    length: number,
    options?: { pulseHighlight?: boolean }
  ) => void;
  onClose: () => void;
}

export const TagAggregationPopover = React.memo(function TagAggregationPopover({
  activeTag,
  tagList,
  workspaceTagIndex,
  currentDocPath,
  darkMode,
  uiPopoverTransition,
  onSelectTag,
  onJumpToLine,
  onOpenFileAtLocation,
  onClose,
}: TagAggregationPopoverProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [scope, setScope] = useState<TagAggregationScope>('workspace');

  // 若未传入 workspaceTagIndex（如单文档降级调用），基于当前 tagList 构造等效轻量索引以完整支持父级聚合与面包屑
  const effectiveIndex = useMemo<WorkspaceTagIndex>(() => {
    if (workspaceTagIndex) return workspaceTagIndex;
    const occurrences: DocumentTagOccurrence[] = [];
    for (const group of tagList) {
      for (const occ of group.occurrences) {
        occurrences.push({
          tag: group.tag,
          line: occ.line,
          snippet: occ.snippet,
          source: occ.source ?? 'inline',
        });
      }
    }
    return buildWorkspaceTagIndex([
      {
        path: currentDocPath || '__current__',
        name: '当前文档',
        occurrences,
      },
    ]);
  }, [workspaceTagIndex, tagList, currentDocPath]);

  const effectiveScope: TagAggregationScope = workspaceTagIndex ? scope : 'current';

  const queryResult = useMemo(() => {
    if (!activeTag) return null;
    return queryWorkspaceTagMatches(effectiveIndex, activeTag, {
      scope: effectiveScope,
      currentDocPath: currentDocPath || '__current__',
    });
  }, [activeTag, effectiveIndex, effectiveScope, currentDocPath]);

  const activeGroup = useMemo(() => {
    if (!activeTag) return null;
    if (workspaceTagIndex && queryResult) {
      return { tag: queryResult.normalizedTag, count: queryResult.totalCount };
    }
    const legacy = tagList.find((t) => t.tag.toLowerCase() === activeTag.toLowerCase());
    if (legacy) return legacy;
    return queryResult ? { tag: queryResult.normalizedTag, count: queryResult.totalCount } : null;
  }, [activeTag, workspaceTagIndex, queryResult, tagList]);

  const quickTags = useMemo(() => {
    if (effectiveScope === 'workspace' && workspaceTagIndex) {
      return workspaceTagIndex.flatTags.slice(0, 14).map((entry) => ({
        tag: entry.tag,
        count: entry.totalCount,
      }));
    }
    return tagList.slice(0, 14).map((item) => ({
      tag: item.tag,
      count: item.count,
    }));
  }, [effectiveScope, workspaceTagIndex, tagList]);

  useFocusTrapAndRestore({
    open: Boolean(activeTag),
    containerRef: popoverRef,
    overlayId: 'active-tag-filter',
  });

  const handleItemClick = (path: string, line: number, isCurrentDoc: boolean) => {
    if (isCurrentDoc || !onOpenFileAtLocation) {
      onJumpToLine(line);
      return;
    }
    onOpenFileAtLocation(path, line, 0, 0, { pulseHighlight: true });
  };

  return (
    <AnimatePresence>
      {activeTag && queryResult && (
        <motion.div
          key="tag-aggregation-popover"
          ref={popoverRef}
          role="dialog"
          aria-modal="true"
          aria-label="标签聚合筛选"
          tabIndex={-1}
          data-testid="tag-aggregation-popover"
          data-tag-scope={effectiveScope}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
          transition={uiPopoverTransition}
          className={`fixed top-16 right-6 ${Z_CLASS.topBarPopover} w-[22rem] max-w-[calc(100vw-2rem)] max-h-[72vh] flex flex-col ${EDITOR_RADIUS_CLASSES.overlay} p-3.5 ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* 顶部标题 + 全库/当前文档紧凑分段切换 + 关闭 */}
          <div className="flex items-center justify-between gap-2 pb-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Hash
                className={`w-3.5 h-3.5 shrink-0 ${
                  darkMode ? 'text-[#A8C7FA]' : 'text-[#0B57D0]'
                }`}
              />
              <SmoothSwap
                swapKey={`${activeTag}-${activeGroup?.count ?? 0}`}
                as="div"
                y={2}
                scale={0.98}
                className="flex items-center gap-1.5 min-w-0"
              >
                <span className="text-xs font-semibold truncate">
                  {queryResult.normalizedTag.replace(/^#/, '')}
                </span>
                <span
                  className={`px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                    darkMode
                      ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                      : 'bg-[#D3E3FD] text-[#0B57D0]'
                  }`}
                >
                  {effectiveScope === 'workspace' && queryResult.docCount > 0
                    ? `${activeGroup?.count ?? queryResult.totalCount} 处 · ${queryResult.docCount} 篇`
                    : `${activeGroup?.count ?? queryResult.totalCount} 处`}
                </span>
              </SmoothSwap>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {workspaceTagIndex && (
                <div
                  role="tablist"
                  aria-label="标签聚合范围"
                  data-testid="tag-aggregation-scope-toggle"
                  className={`inline-flex items-center p-0.5 ${EDITOR_RADIUS_CLASSES.control} ${
                    darkMode ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
                  }`}
                >
                  {(
                    [
                      { id: 'workspace', label: '全库' },
                      { id: 'current', label: '当前' },
                    ] as const
                  ).map((tab) => {
                    const active = effectiveScope === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-tag-scope-tab={tab.id}
                        onClick={() => setScope(tab.id)}
                        className={`relative px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-medium transition-colors cursor-pointer ${
                          active
                            ? darkMode
                              ? 'text-[#062E6F]'
                              : 'text-white'
                            : darkMode
                            ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                            : 'text-[#444746] hover:text-[#1F1F1F]'
                        }`}
                      >
                        {active &&
                          (reducedMotion ? (
                            <span
                              data-tag-scope-pill="static"
                              className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                                darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                              }`}
                            />
                          ) : (
                            <motion.span
                              data-tag-scope-pill="animated"
                              layoutId="tagAggregationScopePill"
                              transition={uiSpring}
                              className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                                darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                              }`}
                            />
                          ))}
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                title="关闭标签筛选 (Esc)"
                aria-label="关闭标签筛选"
                className={`p-1 ${EDITOR_RADIUS_CLASSES.control} transition-colors cursor-pointer ${
                  darkMode
                    ? 'text-[var(--text-muted)] hover:text-[#E3E3E3] hover:bg-white/10'
                    : 'text-[var(--text-muted)] hover:text-[#1F1F1F] hover:bg-black/5'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 嵌套层级面包屑（支持一键上钻父级聚合） */}
          {queryResult.breadcrumbs.length > 1 && (
            <nav
              aria-label="标签层级路径"
              data-testid="tag-aggregation-breadcrumbs"
              className="flex items-center gap-0.5 flex-wrap pb-2 text-[11px] text-[var(--text-muted)]"
            >
              {queryResult.breadcrumbs.map((crumb, idx) => {
                const isLast = idx === queryResult.breadcrumbs.length - 1;
                const label = idx === 0 ? crumb : crumb.slice(crumb.lastIndexOf('/') + 1);
                return (
                  <React.Fragment key={crumb}>
                    {idx > 0 && <ChevronRight className="w-3 h-3 opacity-60 shrink-0" />}
                    {isLast ? (
                      <span
                        className={`px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} font-medium ${
                          darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                        }`}
                      >
                        {label}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectTag(crumb)}
                        className={`px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} transition-colors cursor-pointer ${
                          darkMode
                            ? 'hover:bg-white/[0.08] hover:text-[#A8C7FA]'
                            : 'hover:bg-black/[0.06] hover:text-[#0B57D0]'
                        }`}
                      >
                        {label}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
            </nav>
          )}

          {/* 子标签快选条（优先展示直接子标签下钻；若无子标签则展示常用标签快选） */}
          {queryResult.childTags.length > 0 ? (
            <div
              data-testid="tag-aggregation-children-bar"
              className="flex items-center gap-1.5 flex-wrap pb-2.5 mb-1.5"
            >
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] mr-0.5">
                <Layers className="w-3 h-3 shrink-0" />
                <span>子标签</span>
              </span>
              {queryResult.childTags.map((child) => (
                <button
                  key={child.tag}
                  type="button"
                  data-tag-child-pill={child.tag}
                  onClick={() => onSelectTag(child.tag)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] transition-colors cursor-pointer ${
                    darkMode
                      ? 'bg-[#A8C7FA]/12 text-[#A8C7FA] hover:bg-[#A8C7FA]/22'
                      : 'bg-[#D3E3FD]/70 text-[#0B57D0] hover:bg-[#D3E3FD]'
                  }`}
                >
                  <span>/{child.segment}</span>
                  <span className="font-editorial-mono tabular-nums opacity-75">
                    {child.count}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            quickTags.length > 1 && (
              <div className="flex items-center gap-1.5 flex-wrap pb-2.5 mb-1.5">
                {quickTags.map((item) => {
                  const isSelected =
                    item.tag.toLowerCase() === queryResult.normalizedTag.toLowerCase();
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      onClick={() => onSelectTag(item.tag)}
                      className={`relative inline-flex items-center gap-1 px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] transition-colors cursor-pointer ${
                        isSelected
                          ? darkMode
                            ? 'text-[#062E6F] font-medium'
                            : 'text-white font-medium'
                          : darkMode
                          ? 'bg-white/[0.06] text-[#C4C7C5] hover:bg-white/[0.12]'
                          : 'bg-black/[0.05] text-[#444746] hover:bg-black/[0.09]'
                      }`}
                    >
                      {isSelected &&
                        (reducedMotion ? (
                          <span
                            data-tag-pill="static"
                            className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                              darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                            }`}
                          />
                        ) : (
                          <motion.span
                            data-tag-pill="animated"
                            layoutId="tagAggregationActivePill"
                            transition={uiSpring}
                            className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                              darkMode ? 'bg-[#A8C7FA]' : 'bg-[#0B57D0]'
                            }`}
                          />
                        ))}
                      <span className="relative z-10">{item.tag}</span>
                      <span className="relative z-10 font-editorial-mono tabular-nums opacity-70">
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )
          )}

          {/* 聚合命中列表：全库按文档分组，当前文档直接列出 */}
          <SmoothResizeContainer axis="height" maxHeight={380} scrollable className="pr-0.5">
            <SmoothSwap
              swapKey={`${queryResult.normalizedTag}-${effectiveScope}`}
              as="div"
              y={3}
              scale={0.995}
              className="space-y-2"
            >
              {queryResult.groups.length > 0 ? (
                queryResult.groups.map((group) => (
                  <div key={group.path} className="space-y-1">
                    {effectiveScope === 'workspace' && (
                      <div className="px-2 py-0.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1.5 min-w-0 font-medium">
                          <FileText className="w-3 h-3 shrink-0 opacity-80" />
                          <span
                            className={`truncate ${
                              darkMode ? 'text-[#E3E3E3]' : 'text-[#1F1F1F]'
                            }`}
                          >
                            {group.docName}
                          </span>
                          {group.isCurrentDoc && (
                            <span
                              className={`px-1.5 py-0.2 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] shrink-0 ${
                                darkMode
                                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                                  : 'bg-[#D3E3FD] text-[#0B57D0]'
                              }`}
                            >
                              当前
                            </span>
                          )}
                        </span>
                        <span className="font-editorial-mono tabular-nums shrink-0 opacity-75">
                          {group.items.length}
                        </span>
                      </div>
                    )}

                    <div className="space-y-0.5">
                      {group.items.map((occ, idx) => {
                        const isSubTagHit =
                          occ.tag.toLowerCase() !== queryResult.normalizedTag.toLowerCase();
                        return (
                          <button
                            key={`${group.path}-${occ.source}-${occ.line}-${idx}`}
                            type="button"
                            data-tag-occurrence-path={group.path}
                            data-tag-occurrence-source={occ.source}
                            onClick={() =>
                              handleItemClick(group.path, occ.line, group.isCurrentDoc)
                            }
                            className={`w-full text-left px-2.5 py-2 ${EDITOR_RADIUS_CLASSES.control} text-xs transition-colors cursor-pointer flex items-start justify-between gap-2.5 ${
                              darkMode
                                ? 'hover:bg-white/[0.06] text-[#C4C7C5] hover:text-[#E3E3E3]'
                                : 'hover:bg-black/[0.05] text-[#444746] hover:text-[#1F1F1F]'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <span className="line-clamp-2 break-words block leading-relaxed">
                                {occ.snippet}
                              </span>
                              {isSubTagHit && (
                                <span
                                  className={`inline-block text-[11px] font-editorial-mono ${
                                    darkMode ? 'text-[#A8C7FA]/80' : 'text-[#0B57D0]/80'
                                  }`}
                                >
                                  {occ.tag}
                                </span>
                              )}
                            </div>
                            <span
                              className={`shrink-0 font-editorial-mono tabular-nums text-[11px] px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} ${
                                occ.source === 'frontmatter'
                                  ? darkMode
                                    ? 'bg-[#FDD663]/14 text-[#FDD663]'
                                    : 'bg-amber-100 text-amber-800'
                                  : darkMode
                                  ? 'bg-white/[0.06] text-[#A8C7FA]'
                                  : 'bg-black/[0.05] text-[#0B57D0]'
                              }`}
                            >
                              {occ.source === 'frontmatter' ? 'Frontmatter' : `L${occ.line}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  {effectiveScope === 'workspace'
                    ? '当前工作区中未找到该标签'
                    : '当前文档中未找到该标签'}
                </div>
              )}
            </SmoothSwap>
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  if (prev.activeTag === null && next.activeTag === null) {
    return true;
  }
  return (
    prev.activeTag === next.activeTag &&
    prev.tagList === next.tagList &&
    prev.workspaceTagIndex === next.workspaceTagIndex &&
    prev.currentDocPath === next.currentDocPath &&
    prev.darkMode === next.darkMode &&
    prev.uiPopoverTransition === next.uiPopoverTransition &&
    prev.onSelectTag === next.onSelectTag &&
    prev.onJumpToLine === next.onJumpToLine &&
    prev.onOpenFileAtLocation === next.onOpenFileAtLocation &&
    prev.onClose === next.onClose
  );
});
