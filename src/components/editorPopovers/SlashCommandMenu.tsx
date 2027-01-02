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
  FileText,
  Flame,
  GitBranch,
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
} from 'lucide-react';
import type { OpenFileTab } from '../../types/editor';
import { shallowEqualProps } from '../../utils/memoHelpers';
import { EDITOR_RADIUS_CLASSES, getSurfaceClass } from '../../theme';
import { Z_CLASS } from '../../constants/zIndex';
import { useMotionConfig } from '../../contexts/MotionConfigContext';
import { SmoothResizeContainer } from '../MotionPrimitives';
import {
  SLASH_FILTER_TAB_LABELS,
  SLASH_FILTER_TAB_ORDER,
  SLASH_GROUP_LABELS,
  SLASH_GROUP_ORDER,
  resolveSlashCommandHint,
  type SlashCommandFilterTab,
  type SlashCommandIconName,
  type SlashCommandItem,
} from '../../utils/slashCommands';
import { getSlashOptionId } from '../../utils/editorOverlayKeyboardNav';
import type { SlashMenuState } from './types';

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
