import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  BookOpen,
  Braces,
  Calendar,
  CalendarDays,
  CheckSquare,
  ChevronDownSquare,
  Clock,
  Code,
  Command,
  FileCode,
  FileCog,
  FilePlus2,
  FileText,
  Flame,
  GitBranch,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  History,
  Image,
  Info,
  Layers,
  Lightbulb,
  Link,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  Minus,
  Quote,
  Sigma,
  Sun,
  Table,
  Table2,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { ContextMenuState, OpenFileTab } from '../types/editor';
import { shallowEqualProps } from '../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer } from './MotionPrimitives';
import {
  SLASH_FILTER_TAB_LABELS,
  SLASH_FILTER_TAB_ORDER,
  SLASH_GROUP_LABELS,
  SLASH_GROUP_ORDER,
  resolveSlashCommandHint,
  type SlashCommandFilterTab,
  type SlashCommandGroup,
  type SlashCommandIconName,
  type SlashCommandItem,
} from '../utils/slashCommands';
import type { WikilinkCandidate } from '../utils/wikilinkHelpers';
import type { TagAutocompleteCandidate } from '../utils/tagHelpers';
import {
  isOverlayImeComposingEvent,
  overlayStackManager,
  useOverlayLayer,
} from '../hooks/useOverlayLayer';
import {
  getNavigableToolbarControls,
  getSlashOptionId,
  getTagOptionId,
  getWikilinkOptionId,
  handleToolbarKeyDown,
  syncToolbarRovingTabIndex,
} from '../utils/editorOverlayKeyboardNav';

export type { SlashCommandFilterTab, SlashCommandGroup, SlashCommandItem };

export interface SlashMenuState {
  open: boolean;
  x: number;
  y: number;
  anchorTop?: number;
  triggerIndex: number;
  query: string;
  selectedIndex: number;
  activeGroup?: SlashCommandFilterTab;
}

export interface WikilinkMenuState extends SlashMenuState {
  isEmbed?: boolean;
}

export type LineHelperAction =
  | {
      type: 'math';
      expression: string;
      result: string;
    }
  | {
      type: 'url';
      url: string;
    };

const SLASH_ICON_MAP: Record<SlashCommandIconName, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  'heading-1': Heading1,
  'heading-2': Heading2,
  'heading-3': Heading3,
  'heading-4': Heading4,
  list: List,
  'list-ordered': ListOrdered,
  'check-square': CheckSquare,
  quote: Quote,
  'chevron-down-square': ChevronDownSquare,
  minus: Minus,
  'file-cog': FileCog,
  info: Info,
  lightbulb: Lightbulb,
  'alert-circle': AlertCircle,
  'alert-triangle': AlertTriangle,
  flame: Flame,
  code: Code,
  'file-code': FileCode,
  terminal: Terminal,
  braces: Braces,
  table: Table,
  'table-2': Table2,
  sigma: Sigma,
  'git-branch': GitBranch,
  'arrow-left-right': ArrowLeftRight,
  link: Link,
  image: Image,
  'link-2': Link2,
  layers: Layers,
  bookmark: Bookmark,
  calendar: Calendar,
  clock: Clock,
  'calendar-days': CalendarDays,
  users: Users,
  'file-text': FileText,
  'book-open': BookOpen,
  sun: Sun,
  history: History,
  'maximize-2': Maximize2,
  command: Command,
};

interface SlashCommandMenuProps {
  expSlashCommand: boolean;
  slashMenuState: SlashMenuState | null;
  filteredSlashItems: SlashCommandItem[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeSlashCommand: (item: SlashCommandItem) => void;
  onSelectGroup?: (group: SlashCommandFilterTab) => void;
  recentCount?: number;
}

export const SlashCommandMenu = React.memo(function SlashCommandMenu({
  expSlashCommand,
  slashMenuState,
  filteredSlashItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeSlashCommand,
  onSelectGroup,
  recentCount = 0,
}: SlashCommandMenuProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const activeGroup: SlashCommandFilterTab = slashMenuState?.activeGroup ?? 'all';
  const hasQuery = Boolean(slashMenuState?.query.trim());
  const isVisible = Boolean(expSlashCommand && slashMenuState?.open && currentDoc);
  const clampedSelectedIndex =
    filteredSlashItems.length > 0
      ? Math.max(0, Math.min(slashMenuState?.selectedIndex ?? 0, filteredSlashItems.length - 1))
      : -1;

  const selectedRowRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!isVisible || clampedSelectedIndex < 0) return;
    selectedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isVisible, clampedSelectedIndex, activeGroup, slashMenuState?.query]);

  // 搜索态或「常用」态保留评分/频次顺序；空查询「全部」态按 4 大核心分组聚合
  const displaySections = React.useMemo(() => {
    if (filteredSlashItems.length === 0) return [];
    if (hasQuery || activeGroup === 'recent' || activeGroup !== 'all') {
      return [
        {
          key: hasQuery ? 'search-results' : activeGroup,
          label: hasQuery
            ? null
            : activeGroup === 'recent'
            ? '最近常用'
            : SLASH_FILTER_TAB_LABELS[activeGroup],
          entries: filteredSlashItems.map((item, flatIndex) => ({ item, flatIndex })),
        },
      ];
    }
    const groups: Array<{
      key: string;
      label: string | null;
      entries: Array<{ item: SlashCommandItem; flatIndex: number }>;
    }> = [];
    for (const group of SLASH_GROUP_ORDER) {
      const entries: Array<{ item: SlashCommandItem; flatIndex: number }> = [];
      filteredSlashItems.forEach((item, flatIndex) => {
        if (item.group === group) {
          entries.push({ item, flatIndex });
        }
      });
      if (entries.length > 0) {
        groups.push({
          key: group,
          label: SLASH_GROUP_LABELS[group],
          entries,
        });
      }
    }
    return groups;
  }, [filteredSlashItems, hasQuery, activeGroup]);

  const estimatedHeight =
    filteredSlashItems.length === 0
      ? 124
      : Math.min(372, 92 + filteredSlashItems.length * 46);
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;

  const targetX = slashMenuState
    ? Math.round(Math.max(12, Math.min(slashMenuState.x, viewportW - 332)))
    : 0;

  let placement: 'top' | 'bottom' = 'bottom';
  let targetY = 0;
  if (slashMenuState) {
    const anchorTop = slashMenuState.anchorTop ?? slashMenuState.y - 30;
    const fitsBelow = slashMenuState.y + estimatedHeight <= viewportH - 12;
    const fitsAbove = anchorTop - estimatedHeight - 6 >= 12;
    if (!fitsBelow && fitsAbove) {
      placement = 'top';
      targetY = Math.round(Math.max(12, anchorTop - estimatedHeight - 6));
    } else {
      placement = 'bottom';
      targetY = Math.round(Math.max(12, Math.min(slashMenuState.y, viewportH - estimatedHeight - 12)));
    }
  }

  const menuTransition = reducedMotion
    ? uiPopoverTransition
    : {
        opacity: uiPopoverTransition,
        scale: uiPopoverTransition,
        x: uiSpring,
        y: uiSpring,
      };
  const enterOffsetY = placement === 'top' ? 4 : -4;

  const emptyMessage = hasQuery
    ? '未找到匹配指令 · 按 Esc 退出'
    : activeGroup === 'recent'
    ? '暂无常用指令 · 使用后自动归集'
    : '当前分组暂无可用指令 · 按 Esc 退出';

  return (
    <AnimatePresence>
      {isVisible && slashMenuState && (
        <motion.div
          data-testid="slash-command-menu"
          data-slash-placement={placement}
          data-slash-active-group={activeGroup}
          initial={
            reducedMotion
              ? { opacity: 0, x: targetX, y: targetY }
              : { opacity: 0, x: targetX, y: targetY + enterOffsetY, scale: 0.96 }
          }
          animate={
            reducedMotion
              ? { opacity: 1, x: targetX, y: targetY }
              : { opacity: 1, x: targetX, y: targetY, scale: 1 }
          }
          exit={
            reducedMotion
              ? { opacity: 0, x: targetX, y: targetY }
              : { opacity: 0, x: targetX, y: targetY + enterOffsetY, scale: 0.96 }
          }
          transition={menuTransition}
          style={{
            left: 0,
            top: 0,
            contain: 'layout paint',
          }}
          className={`fixed ${Z_CLASS.contextMenu} w-80 ${EDITOR_RADIUS_CLASSES.overlay} p-2 select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          {/* 顶部查询与极简快捷键提示 */}
          <div className="px-2 pb-1.5 text-[11px] font-medium text-[var(--text-muted)] flex items-center justify-between gap-2">
            <span className="truncate">
              {hasQuery ? '匹配指令 · ↑↓选择 · 回车确认' : '斜杠指令 · ←→切换分组 · ↑↓选择'}
            </span>
            <span className="font-editorial-mono tabular-nums text-[var(--text-secondary)] shrink-0">
              /{slashMenuState.query}
            </span>
          </div>

          {/* 紧凑分组切换栏（复用 layoutId 弹性滑块，深浅双模式对称） */}
          <div
            role="tablist"
            aria-label="斜杠指令分组"
            data-testid="slash-group-tabs"
            className={`mb-1.5 p-0.5 ${EDITOR_RADIUS_CLASSES.control} flex items-center gap-0.5 ${
              darkMode ? 'bg-white/[0.05]' : 'bg-black/[0.04]'
            }`}
          >
            {SLASH_FILTER_TAB_ORDER.map((tab) => {
              const isTabActive = activeGroup === tab;
              const label = SLASH_FILTER_TAB_LABELS[tab];
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={isTabActive}
                  data-slash-group-tab={tab}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onSelectGroup?.(tab)}
                  className={`relative flex-1 h-6 px-1.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer flex items-center justify-center gap-0.5 ${
                    isTabActive
                      ? darkMode
                        ? 'text-[#062E6F]'
                        : 'text-[#0B57D0]'
                      : darkMode
                      ? 'text-[#C4C7C5] hover:text-[#E3E3E3]'
                      : 'text-[#444746] hover:text-[#1F1F1F]'
                  }`}
                >
                  {isTabActive &&
                    (reducedMotion ? (
                      <span
                        data-slash-group-pill="static"
                        className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                          darkMode ? 'bg-[#A8C7FA]' : 'bg-[#D3E3FD]'
                        }`}
                      />
                    ) : (
                      <motion.span
                        data-slash-group-pill="animated"
                        layoutId="slashCommandGroupPill"
                        transition={uiSpring}
                        className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.badge} pointer-events-none ${
                          darkMode ? 'bg-[#A8C7FA]' : 'bg-[#D3E3FD]'
                        }`}
                      />
                    ))}
                  <span className="relative z-10">{label}</span>
                  {tab === 'recent' && recentCount > 0 && (
                    <span className="relative z-10 text-[11px] font-editorial-mono tabular-nums">
                      {recentCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <SmoothResizeContainer
            axis="height"
            maxHeight={284}
            scrollable
            contentClassName="space-y-1.5 pb-0.5"
          >
            {filteredSlashItems.length === 0 ? (
              <div
                data-testid="slash-command-empty"
                className="px-3 py-4 text-center text-xs text-[var(--text-muted)]"
              >
                {emptyMessage}
              </div>
            ) : (
              <div
                id="slash-command-listbox"
                role="listbox"
                aria-label="斜杠指令列表"
                className="space-y-1.5"
              >
              {displaySections.map((section) => (
                <div key={section.key} role="group" aria-label={section.label ?? undefined} className="space-y-0.5">
                  {section.label && (
                    <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                      {section.label}
                    </div>
                  )}
                  {section.entries.map(({ item, flatIndex }) => {
                    const isSelected = flatIndex === clampedSelectedIndex;
                    const hintText = resolveSlashCommandHint(item);
                    const IconComponent =
                      (item.icon ? SLASH_ICON_MAP[item.icon] : null) ?? FileText;
                    return (
                      <button
                        key={item.id}
                        id={getSlashOptionId(item.id)}
                        ref={isSelected ? selectedRowRef : null}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-slash-item={item.id}
                        data-slash-selected={isSelected ? 'true' : 'false'}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => executeSlashCommand(item)}
                        className={`relative w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? darkMode
                              ? 'text-[#A8C7FA]'
                              : 'text-[#0B57D0]'
                            : 'hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        {isSelected &&
                          (reducedMotion ? (
                            <span
                              data-slash-active-pill="static"
                              className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                                darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                              }`}
                            />
                          ) : (
                            <motion.span
                              data-slash-active-pill="animated"
                              layoutId="slashCommandActiveRow"
                              transition={uiSpring}
                              className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                                darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                              }`}
                            />
                          ))}
                        <span className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1">
                          <span
                            className={`w-6 h-6 ${EDITOR_RADIUS_CLASSES.badge} flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? darkMode
                                  ? 'bg-[#A8C7FA]/15 text-[#A8C7FA]'
                                  : 'bg-[#0B57D0]/10 text-[#0B57D0]'
                                : darkMode
                                ? 'bg-white/[0.05] text-[#C4C7C5]'
                                : 'bg-black/[0.04] text-[#444746]'
                            }`}
                          >
                            <IconComponent className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-medium leading-snug truncate">
                              {item.label}
                            </span>
                            {item.description && (
                              <span
                                className={`block text-[11px] leading-tight truncate ${
                                  isSelected
                                    ? darkMode
                                      ? 'text-[#A8C7FA]'
                                      : 'text-[#0B57D0]'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {item.description}
                              </span>
                            )}
                          </span>
                        </span>
                        <code
                          className={`relative z-10 text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                            isSelected
                              ? darkMode
                                ? 'text-[#A8C7FA]'
                                : 'text-[#0B57D0]'
                              : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {hintText}
                        </code>
                      </button>
                    );
                  })}
                </div>
              ))}
              </div>
            )}
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    prev.expSlashCommand && prev.slashMenuState?.open && prev.currentDoc
  );
  const nextVisible = Boolean(
    next.expSlashCommand && next.slashMenuState?.open && next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});

interface WikilinkSuggestMenuProps {
  wikilinkMenuState: WikilinkMenuState | null;
  filteredWikilinkItems: WikilinkCandidate[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeWikilinkCandidate: (candidate: WikilinkCandidate) => void;
}

export const WikilinkSuggestMenu = React.memo(function WikilinkSuggestMenu({
  wikilinkMenuState,
  filteredWikilinkItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeWikilinkCandidate,
}: WikilinkSuggestMenuProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const isEmbedMode = Boolean(wikilinkMenuState?.isEmbed);
  const isHeadingMode = Boolean(
    wikilinkMenuState?.query.includes('#') ||
      filteredWikilinkItems.some((item) => item.kind === 'heading')
  );
  const isVisible = Boolean(
    wikilinkMenuState?.open && filteredWikilinkItems.length > 0 && currentDoc
  );
  const clampedSelectedIndex =
    filteredWikilinkItems.length > 0
      ? Math.max(0, Math.min(wikilinkMenuState?.selectedIndex ?? 0, filteredWikilinkItems.length - 1))
      : -1;
  const selectedRowRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!isVisible || clampedSelectedIndex < 0) return;
    selectedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isVisible, clampedSelectedIndex, wikilinkMenuState?.query]);

  const queryPrefix = isEmbedMode ? '![[' : '[[';
  const targetX = wikilinkMenuState ? Math.round(wikilinkMenuState.x) : 0;
  const targetY = wikilinkMenuState ? Math.round(wikilinkMenuState.y) : 0;
  const menuTransition = reducedMotion
    ? uiPopoverTransition
    : {
        opacity: uiPopoverTransition,
        scale: uiPopoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return (
    <AnimatePresence>
      {wikilinkMenuState?.open &&
        filteredWikilinkItems.length > 0 &&
        currentDoc && (
          <motion.div
            data-testid="wikilink-suggest-menu"
            data-wikilink-mode={isHeadingMode ? 'heading' : isEmbedMode ? 'embed' : 'doc'}
            initial={
              reducedMotion
                ? { opacity: 0, x: targetX, y: targetY }
                : { opacity: 0, x: targetX, y: targetY - 4, scale: 0.95 }
            }
            animate={
              reducedMotion
                ? { opacity: 1, x: targetX, y: targetY }
                : { opacity: 1, x: targetX, y: targetY, scale: 1 }
            }
            exit={
              reducedMotion
                ? { opacity: 0, x: targetX, y: targetY }
                : { opacity: 0, x: targetX, y: targetY - 4, scale: 0.95 }
            }
            transition={menuTransition}
            style={{
              left: 0,
              top: 0,
              contain: 'layout paint',
            }}
            className={`fixed ${Z_CLASS.contextMenu} w-72 ${EDITOR_RADIUS_CLASSES.overlay} p-1.5 select-none ${getSurfaceClass('popover', darkMode)}`}
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 shrink-0">
                {isHeadingMode ? (
                  <Hash className="w-3 h-3 shrink-0" />
                ) : isEmbedMode ? (
                  <Layers className="w-3 h-3 shrink-0" />
                ) : (
                  <Link2 className="w-3 h-3 shrink-0" />
                )}
                <span>
                  {isHeadingMode
                    ? '章节锚点 (↑↓选择)'
                    : isEmbedMode
                    ? '嵌入文档 (↑↓选择)'
                    : '双向链接 (↑↓选择)'}
                </span>
              </span>
              <span className="font-editorial-mono truncate max-w-28">
                {queryPrefix}
                {wikilinkMenuState.query}
              </span>
            </div>
            <SmoothResizeContainer
              axis="height"
              maxHeight={240}
              scrollable
              contentClassName="space-y-0.5"
            >
              <div
                id="wikilink-suggest-listbox"
                role="listbox"
                aria-label={
                  isHeadingMode
                    ? '章节锚点候选列表'
                    : isEmbedMode
                    ? '嵌入文档候选列表'
                    : '双向链接候选列表'
                }
                className="space-y-0.5"
              >
              {filteredWikilinkItems.map((candidate, idx) => {
                const isSelected = idx === clampedSelectedIndex;
                const isHeading = candidate.kind === 'heading';
                return (
                  <button
                    key={
                      isHeading
                        ? `heading:${candidate.path}:${candidate.headingLine ?? idx}:${candidate.headingText ?? candidate.title}`
                        : candidate.path || `create:${candidate.title}`
                    }
                    id={getWikilinkOptionId(idx)}
                    ref={isSelected ? selectedRowRef : null}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-wikilink-candidate={candidate.title}
                    data-wikilink-candidate-kind={isHeading ? 'heading' : 'doc'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeWikilinkCandidate(candidate)}
                    className={`relative w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? darkMode
                          ? 'text-[#A8C7FA]'
                          : 'text-[#0B57D0]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {isSelected &&
                      (reducedMotion ? (
                        <span
                          data-wikilink-active-pill="static"
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ) : (
                        <motion.span
                          data-wikilink-active-pill="animated"
                          layoutId="wikilinkSuggestActiveRow"
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ))}
                    <span className="relative z-10 flex items-center gap-1.5 min-w-0">
                      {isHeading ? (
                        <span
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] leading-none font-editorial-mono font-medium shrink-0 ${
                            isSelected
                              ? darkMode
                                ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                                : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                              : 'bg-[var(--surface-control)] text-[var(--text-muted)]'
                          }`}
                        >
                          H{candidate.headingLevel ?? 1}
                        </span>
                      ) : candidate.isCreateNew ? (
                        <FilePlus2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0 opacity-70" />
                      )}
                      <span className="font-medium truncate">
                        {candidate.isCreateNew
                          ? `${isEmbedMode ? '嵌入' : '链接至'}「${candidate.title}」`
                          : candidate.title}
                      </span>
                    </span>
                    {candidate.folderHint && (
                      <span className="relative z-10 text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] truncate max-w-24 shrink-0">
                        {candidate.folderHint}
                      </span>
                    )}
                  </button>
                );
              })}
              </div>
            </SmoothResizeContainer>
          </motion.div>
        )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    prev.wikilinkMenuState?.open &&
      prev.filteredWikilinkItems.length > 0 &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    next.wikilinkMenuState?.open &&
      next.filteredWikilinkItems.length > 0 &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});

export interface TagSuggestMenuState {
  open: boolean;
  x: number;
  y: number;
  anchorTop?: number;
  triggerIndex: number;
  query: string;
  selectedIndex: number;
}

interface TagSuggestMenuProps {
  expTagAutocomplete?: boolean;
  tagSuggestMenuState: TagSuggestMenuState | null;
  filteredTagSuggestItems: TagAutocompleteCandidate[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeTagSuggestCandidate: (candidate: TagAutocompleteCandidate) => void;
}

export const TagSuggestMenu = React.memo(function TagSuggestMenu({
  expTagAutocomplete = true,
  tagSuggestMenuState,
  filteredTagSuggestItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeTagSuggestCandidate,
}: TagSuggestMenuProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const isVisible = Boolean(
    expTagAutocomplete &&
      tagSuggestMenuState?.open &&
      filteredTagSuggestItems.length > 0 &&
      currentDoc
  );
  const clampedSelectedIndex =
    filteredTagSuggestItems.length > 0
      ? Math.max(
          0,
          Math.min(tagSuggestMenuState?.selectedIndex ?? 0, filteredTagSuggestItems.length - 1)
        )
      : -1;
  const selectedRowRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!isVisible || clampedSelectedIndex < 0) return;
    selectedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isVisible, clampedSelectedIndex, tagSuggestMenuState?.query]);

  // 视口上下翻转：当光标靠近视口底部时自动翻转至光标行上方
  const estimatedHeight = Math.min(268, 42 + filteredTagSuggestItems.length * 32);
  const rawX = tagSuggestMenuState ? Math.round(tagSuggestMenuState.x) : 0;
  const rawY = tagSuggestMenuState ? Math.round(tagSuggestMenuState.y) : 0;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;
  const shouldFlipUp =
    Boolean(tagSuggestMenuState?.anchorTop) && rawY + estimatedHeight > viewportH - 16;
  const targetX = rawX;
  const targetY = shouldFlipUp
    ? Math.max(12, Math.round((tagSuggestMenuState?.anchorTop ?? rawY) - estimatedHeight - 6))
    : Math.min(Math.max(12, viewportH - estimatedHeight - 12), rawY);

  const menuTransition = reducedMotion
    ? uiPopoverTransition
    : {
        opacity: uiPopoverTransition,
        scale: uiPopoverTransition,
        x: uiSpring,
        y: uiSpring,
      };

  return (
    <AnimatePresence>
      {isVisible && tagSuggestMenuState && (
        <motion.div
          data-testid="tag-suggest-menu"
          data-flipped={shouldFlipUp ? 'true' : 'false'}
          initial={
            reducedMotion
              ? { opacity: 0, x: targetX, y: targetY }
              : { opacity: 0, x: targetX, y: targetY + (shouldFlipUp ? 4 : -4), scale: 0.95 }
          }
          animate={
            reducedMotion
              ? { opacity: 1, x: targetX, y: targetY }
              : { opacity: 1, x: targetX, y: targetY, scale: 1 }
          }
          exit={
            reducedMotion
              ? { opacity: 0, x: targetX, y: targetY }
              : { opacity: 0, x: targetX, y: targetY + (shouldFlipUp ? 4 : -4), scale: 0.95 }
          }
          transition={menuTransition}
          style={{
            left: 0,
            top: 0,
            contain: 'layout paint',
          }}
          className={`fixed ${Z_CLASS.contextMenu} w-72 ${EDITOR_RADIUS_CLASSES.overlay} p-1.5 select-none ${getSurfaceClass('popover', darkMode)}`}
        >
          <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 shrink-0">
              <Hash className="w-3 h-3 shrink-0" />
              <span>嵌套标签 (↑↓选择)</span>
            </span>
            <span className="font-editorial-mono truncate max-w-28">
              #{tagSuggestMenuState.query}
            </span>
          </div>

          <SmoothResizeContainer
            axis="height"
            maxHeight={224}
            scrollable
            contentClassName="space-y-0.5"
          >
            <div
              id="tag-suggest-listbox"
              role="listbox"
              aria-label="行内标签候选列表"
              className="space-y-0.5"
            >
              {filteredTagSuggestItems.map((candidate, idx) => {
                const isSelected = idx === clampedSelectedIndex;
                return (
                  <button
                    key={candidate.tag}
                    id={getTagOptionId(idx)}
                    ref={isSelected ? selectedRowRef : null}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    data-tag-candidate={candidate.tag}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeTagSuggestCandidate(candidate)}
                    className={`relative w-full px-2.5 py-1.5 ${EDITOR_RADIUS_CLASSES.control} text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? darkMode
                          ? 'text-[#A8C7FA]'
                          : 'text-[#0B57D0]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {isSelected &&
                      (reducedMotion ? (
                        <span
                          data-tag-active-pill="static"
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ) : (
                        <motion.span
                          data-tag-active-pill="animated"
                          layoutId="tagSuggestActiveRow"
                          transition={uiSpring}
                          className={`absolute inset-0 ${EDITOR_RADIUS_CLASSES.control} pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ))}
                    <span className="relative z-10 flex items-center gap-1.5 min-w-0">
                      <Hash className="w-3 h-3 shrink-0 opacity-75" />
                      <span className="font-medium truncate">
                        {candidate.tag.replace(/^#/, '')}
                      </span>
                    </span>
                    <span
                      className={`relative z-10 px-1.5 py-0.5 ${EDITOR_RADIUS_CLASSES.badge} text-[11px] font-editorial-mono tabular-nums shrink-0 ${
                        isSelected
                          ? darkMode
                            ? 'bg-[#A8C7FA]/20 text-[#A8C7FA]'
                            : 'bg-[#0B57D0]/12 text-[#0B57D0]'
                          : 'bg-[var(--surface-control)] text-[var(--text-muted)]'
                      }`}
                    >
                      {candidate.totalCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </SmoothResizeContainer>
        </motion.div>
      )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    (prev.expTagAutocomplete ?? true) &&
      prev.tagSuggestMenuState?.open &&
      prev.filteredTagSuggestItems.length > 0 &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    (next.expTagAutocomplete ?? true) &&
      next.tagSuggestMenuState?.open &&
      next.filteredTagSuggestItems.length > 0 &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});

interface MissingWikilinkPromptPillProps {
  prompt: { target: string } | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  onCreateAndOpen: (target: string) => void;
  onDismiss: () => void;
}

export const MissingWikilinkPromptPill = React.memo(function MissingWikilinkPromptPill({
  prompt,
  darkMode,
  uiPopoverTransition,
  onCreateAndOpen,
  onDismiss,
}: MissingWikilinkPromptPillProps) {
  const { reducedMotion } = useMotionConfig();

  useOverlayLayer({
    id: 'missing-wikilink-prompt',
    open: Boolean(prompt),
    mode: 'popover',
    onClose: onDismiss,
  });

  React.useEffect(() => {
    if (!prompt || typeof window === 'undefined') return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isOverlayImeComposingEvent(e)) return;
      if (overlayStackManager.hasBlockingModal()) return;
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      onCreateAndOpen(prompt.target);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [prompt, onCreateAndOpen]);

  return (
    <AnimatePresence>
      {prompt && (
        <motion.div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="missing-wikilink-prompt"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
          transition={uiPopoverTransition}
          className={`fixed bottom-12 left-1/2 -translate-x-1/2 ${Z_CLASS.toast} pl-3.5 pr-2 py-1.5 ${EDITOR_RADIUS_CLASSES.overlay} text-xs flex items-center gap-2.5 select-none ${getSurfaceClass('pill', darkMode)}`}
        >
          <span className="text-[var(--text-secondary)] max-w-60 truncate">
            文档「<strong className="font-medium text-[var(--text-primary)]">{prompt.target}</strong>」不存在
          </span>
          <button
            type="button"
            data-testid="create-missing-wikilink-btn"
            aria-keyshortcuts="Alt+Enter"
            title="一键新建并打开 (Alt+Enter)"
            onClick={() => onCreateAndOpen(prompt.target)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 ${EDITOR_RADIUS_CLASSES.control} text-[11px] font-medium cursor-pointer transition-colors bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:opacity-90`}
          >
            <FilePlus2 className="w-3 h-3 shrink-0" />
            <span>一键新建并打开</span>
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={onDismiss}
            className={`p-1 ${EDITOR_RADIUS_CLASSES.control} text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

interface LineHelperChipProps {
  editorFocused: boolean;
  currentLineHelperAction: LineHelperAction | null;
  selectionRangeText: string;
  contextMenu: ContextMenuState | null;
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  applyEditorEdit: (
    nextContent: string,
    nextSelStart: number,
    nextSelEnd?: number,
    keepFocus?: boolean
  ) => void;
  copyToClipboard: (text: string, id: string, msg?: string) => Promise<void>;
  toolbarFocused?: boolean;
  onToolbarFocusChange?: (focused: boolean) => void;
  onEscapeToEditor?: () => void;
}

export const LineHelperChip = React.memo(function LineHelperChip({
  editorFocused,
  currentLineHelperAction,
  selectionRangeText,
  contextMenu,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  textareaRef,
  applyEditorEdit,
  copyToClipboard,
  toolbarFocused = false,
  onToolbarFocusChange,
  onEscapeToEditor,
}: LineHelperChipProps) {
  const { reducedMotion } = useMotionConfig();
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  const isVisible = Boolean(
    (editorFocused || toolbarFocused) &&
      currentLineHelperAction &&
      !selectionRangeText &&
      !contextMenu &&
      currentDoc
  );

  React.useEffect(() => {
    if (!isVisible && toolbarFocused) {
      onToolbarFocusChange?.(false);
    }
  }, [isVisible, toolbarFocused, onToolbarFocusChange]);

  React.useEffect(() => {
    if (!isVisible || !toolbarRef.current) return;
    const controls = getNavigableToolbarControls(toolbarRef.current);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    syncToolbarRovingTabIndex(
      controls,
      activeEl && toolbarRef.current.contains(activeEl) ? activeEl : controls[0]
    );
  }, [isVisible, currentLineHelperAction?.type]);

  useOverlayLayer({
    id: 'line-helper-chip-focus',
    open: Boolean(isVisible && toolbarFocused),
    onClose: () => {
      onToolbarFocusChange?.(false);
      onEscapeToEditor?.();
    },
  });

  const handleContainerFocus = React.useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      onToolbarFocusChange?.(true);
      const container = toolbarRef.current;
      if (!container) return;
      const controls = getNavigableToolbarControls(container);
      const target = e.target as HTMLElement | null;
      if (target && controls.includes(target)) {
        syncToolbarRovingTabIndex(controls, target);
      }
    },
    [onToolbarFocusChange]
  );

  const handleContainerBlur = React.useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const nextTarget = e.relatedTarget as Node | null;
      if (nextTarget && e.currentTarget.contains(nextTarget)) {
        return;
      }
      onToolbarFocusChange?.(false);
    },
    [onToolbarFocusChange]
  );

  const handleContainerKeyDown = React.useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const container = toolbarRef.current;
    if (!container) return;
    const controls = getNavigableToolbarControls(container);
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    handleToolbarKeyDown(
      {
        key: e.key,
        keyCode: e.keyCode,
        isComposing: e.nativeEvent?.isComposing,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => e.stopPropagation(),
      },
      controls,
      activeEl
    );
  }, []);

  return (
    <AnimatePresence>
      {isVisible && currentLineHelperAction && currentDoc && (
          <motion.div
            ref={toolbarRef}
            role="toolbar"
            aria-label="行内快捷辅助工具条"
            data-testid="line-helper-chip"
            data-editor-context-toolbar="line-helper"
            onFocus={handleContainerFocus}
            onBlur={handleContainerBlur}
            onKeyDown={handleContainerKeyDown}
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
            transition={uiPopoverTransition}
            className={`fixed bottom-12 left-6 ${Z_CLASS.editorToolbar} px-3 py-1.5 ${EDITOR_RADIUS_CLASSES.overlay} text-xs select-none ${getSurfaceClass('pill', darkMode)}`}
          >
            <SmoothResizeContainer axis="width" contentClassName="flex items-center gap-2">
            {currentLineHelperAction.type === 'math' ? (
              <>
                <span className="font-editorial-mono text-[var(--accent-success)]">
                  {currentLineHelperAction.expression} = {currentLineHelperAction.result}
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!textareaRef.current) return;
                    const ta = textareaRef.current;
                    const val = currentDoc.content;
                    const s = ta.selectionStart;
                    const lineStart = val.lastIndexOf('\n', s - 1) + 1;
                    const lineEndIdx = val.indexOf('\n', s);
                    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
                    const lineStr = val.slice(lineStart, lineEnd);
                    const hasEq = /=\s*$/.test(lineStr.trimEnd());
                    const appendStr = hasEq
                      ? ` ${currentLineHelperAction.result}`
                      : ` = ${currentLineHelperAction.result}`;
                    const nextVal =
                      val.slice(0, lineEnd) + appendStr + val.slice(lineEnd);
                    const pos = lineEnd + appendStr.length;
                    onToolbarFocusChange?.(false);
                    applyEditorEdit(nextVal, pos, pos, true);
                  }}
                  className={`px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} bg-[var(--accent-success-soft)] text-[var(--accent-success)] text-[11px] font-medium hover:bg-[var(--accent-success-soft-hover)] cursor-pointer`}
                >
                  按 Tab 填入结果
                </button>
              </>
            ) : (
              <>
                <span className="font-editorial-mono text-[var(--accent-primary)] max-w-48 truncate">
                  {currentLineHelperAction.url}
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    copyToClipboard(
                      currentLineHelperAction.url,
                      'url-quick-copy',
                      '已复制该行网址'
                    );
                  }}
                  className={`px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] text-[11px] cursor-pointer`}
                >
                  复制网址
                </button>
                <a
                  href={currentLineHelperAction.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`px-2 py-0.5 ${EDITOR_RADIUS_CLASSES.control} bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft-hover)] text-[11px] font-medium cursor-pointer`}
                >
                  打开链接 ↗
                </a>
              </>
            )}
            </SmoothResizeContainer>
          </motion.div>
        )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    (prev.editorFocused || Boolean(prev.toolbarFocused)) &&
      prev.currentLineHelperAction &&
      !prev.selectionRangeText &&
      !prev.contextMenu &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    (next.editorFocused || Boolean(next.toolbarFocused)) &&
      next.currentLineHelperAction &&
      !next.selectionRangeText &&
      !next.contextMenu &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
