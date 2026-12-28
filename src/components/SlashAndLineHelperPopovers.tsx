import React from 'react';
import { motion, AnimatePresence, type Transition } from 'motion/react';
import { FilePlus2, FileText, Hash, Layers, Link2, X } from 'lucide-react';
import { ContextMenuState, OpenFileTab } from '../types/editor';
import { shallowEqualProps } from '../utils/memoHelpers';
import { FLOATING_RADIUS_CLASSES, getSurfaceClass } from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer } from './MotionPrimitives';
import {
  SLASH_GROUP_LABELS,
  SLASH_GROUP_ORDER,
  resolveSlashCommandHint,
  type SlashCommandGroup,
  type SlashCommandItem,
} from '../utils/slashCommands';
import type { WikilinkCandidate } from '../utils/wikilinkHelpers';

export type { SlashCommandGroup, SlashCommandItem };

export interface SlashMenuState {
  open: boolean;
  x: number;
  y: number;
  triggerIndex: number;
  query: string;
  selectedIndex: number;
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

interface SlashCommandMenuProps {
  expSlashCommand: boolean;
  slashMenuState: SlashMenuState | null;
  filteredSlashItems: SlashCommandItem[];
  currentDoc: OpenFileTab | null;
  darkMode: boolean;
  uiPopoverTransition: Transition;
  executeSlashCommand: (item: SlashCommandItem) => void;
}

export const SlashCommandMenu = React.memo(function SlashCommandMenu({
  expSlashCommand,
  slashMenuState,
  filteredSlashItems,
  currentDoc,
  darkMode,
  uiPopoverTransition,
  executeSlashCommand,
}: SlashCommandMenuProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const groupedSections = React.useMemo(() => {
    const groups: Array<{
      group: SlashCommandGroup;
      label: string;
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
          group,
          label: SLASH_GROUP_LABELS[group],
          entries,
        });
      }
    }
    return groups;
  }, [filteredSlashItems]);

  const targetX = slashMenuState ? Math.round(slashMenuState.x) : 0;
  const targetY = slashMenuState
    ? Math.round(
        typeof window !== 'undefined'
          ? Math.max(12, Math.min(slashMenuState.y, window.innerHeight - 348))
          : slashMenuState.y
      )
    : 0;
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
      {expSlashCommand &&
        slashMenuState?.open &&
        filteredSlashItems.length > 0 &&
        currentDoc && (
          <motion.div
            data-testid="slash-command-menu"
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
            className={`fixed ${Z_CLASS.contextMenu} w-64 ${FLOATING_RADIUS_CLASSES.popover} p-1.5 select-none ${getSurfaceClass('popover', darkMode)}`}
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)] flex items-center justify-between">
              <span>快捷插入 (↑↓选择 · 回车确认)</span>
              <span className="font-editorial-mono">/{slashMenuState.query}</span>
            </div>
            <SmoothResizeContainer
              axis="height"
              maxHeight={288}
              scrollable
              contentClassName="space-y-1.5 pb-0.5"
            >
              {groupedSections.map((section) => (
                <div key={section.group} className="space-y-0.5">
                  <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-[var(--text-muted)]">
                    {section.label}
                  </div>
                  {section.entries.map(({ item, flatIndex }) => {
                    const isSelected = flatIndex === slashMenuState.selectedIndex;
                    const hintText = resolveSlashCommandHint(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-slash-item={item.id}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => executeSlashCommand(item)}
                        className={`relative w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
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
                              className={`absolute inset-0 rounded-lg pointer-events-none ${
                                darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                              }`}
                            />
                          ) : (
                            <motion.span
                              data-slash-active-pill="animated"
                              layoutId="slashCommandActiveRow"
                              transition={uiSpring}
                              className={`absolute inset-0 rounded-lg pointer-events-none ${
                                darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                              }`}
                            />
                          ))}
                        <span className="relative z-10 font-medium truncate">{item.label}</span>
                        <code className="relative z-10 text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                          {hintText}
                        </code>
                      </button>
                    );
                  })}
                </div>
              ))}
            </SmoothResizeContainer>
          </motion.div>
        )}
    </AnimatePresence>
  );
}, (prev, next) => {
  const prevVisible = Boolean(
    prev.expSlashCommand &&
      prev.slashMenuState?.open &&
      prev.filteredSlashItems.length > 0 &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    next.expSlashCommand &&
      next.slashMenuState?.open &&
      next.filteredSlashItems.length > 0 &&
      next.currentDoc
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
            className={`fixed ${Z_CLASS.contextMenu} w-72 ${FLOATING_RADIUS_CLASSES.popover} p-1.5 select-none ${getSurfaceClass('popover', darkMode)}`}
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
              {filteredWikilinkItems.map((candidate, idx) => {
                const isSelected = idx === wikilinkMenuState.selectedIndex;
                const isHeading = candidate.kind === 'heading';
                return (
                  <button
                    key={
                      isHeading
                        ? `heading:${candidate.path}:${candidate.headingLine ?? idx}:${candidate.headingText ?? candidate.title}`
                        : candidate.path || `create:${candidate.title}`
                    }
                    type="button"
                    data-wikilink-candidate={candidate.title}
                    data-wikilink-candidate-kind={isHeading ? 'heading' : 'doc'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeWikilinkCandidate(candidate)}
                    className={`relative w-full px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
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
                          className={`absolute inset-0 rounded-lg pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ) : (
                        <motion.span
                          data-wikilink-active-pill="animated"
                          layoutId="wikilinkSuggestActiveRow"
                          transition={uiSpring}
                          className={`absolute inset-0 rounded-lg pointer-events-none ${
                            darkMode ? 'bg-[#A8C7FA]/20' : 'bg-[#D3E3FD]'
                          }`}
                        />
                      ))}
                    <span className="relative z-10 flex items-center gap-1.5 min-w-0">
                      {isHeading ? (
                        <span
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[11px] leading-none font-editorial-mono font-medium shrink-0 ${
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

  return (
    <AnimatePresence>
      {prompt && (
        <motion.div
          data-testid="missing-wikilink-prompt"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
          transition={uiPopoverTransition}
          className={`fixed bottom-12 left-1/2 -translate-x-1/2 ${Z_CLASS.toast} pl-3.5 pr-2 py-1.5 ${FLOATING_RADIUS_CLASSES.pill} text-xs flex items-center gap-2.5 select-none ${getSurfaceClass('pill', darkMode)}`}
        >
          <span className="text-[var(--text-secondary)] max-w-60 truncate">
            文档「<strong className="font-medium text-[var(--text-primary)]">{prompt.target}</strong>」不存在
          </span>
          <button
            type="button"
            data-testid="create-missing-wikilink-btn"
            onClick={() => onCreateAndOpen(prompt.target)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors bg-[var(--accent-primary)] text-[var(--accent-on-primary)] hover:opacity-90"
          >
            <FilePlus2 className="w-3 h-3 shrink-0" />
            <span>一键新建并打开</span>
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={onDismiss}
            className="p-1 rounded-full text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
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
}: LineHelperChipProps) {
  const { reducedMotion } = useMotionConfig();

  return (
    <AnimatePresence>
      {editorFocused &&
        currentLineHelperAction &&
        !selectionRangeText &&
        !contextMenu &&
        currentDoc && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.95 }}
            transition={uiPopoverTransition}
            className={`fixed bottom-12 left-6 ${Z_CLASS.editorToolbar} px-3 py-1.5 ${FLOATING_RADIUS_CLASSES.pill} text-xs select-none ${getSurfaceClass('pill', darkMode)}`}
          >
            <SmoothResizeContainer axis="width" contentClassName="flex items-center gap-2">
            {currentLineHelperAction.type === 'math' ? (
              <>
                <span className="font-editorial-mono text-[var(--accent-success)]">
                  {currentLineHelperAction.expression} = {currentLineHelperAction.result}
                </span>
                <button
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
                    applyEditorEdit(nextVal, pos, pos, true);
                  }}
                  className="px-2 py-0.5 rounded-full bg-[var(--accent-success-soft)] text-[var(--accent-success)] text-[11px] font-medium hover:bg-[var(--accent-success-soft-hover)] cursor-pointer"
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
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    copyToClipboard(
                      currentLineHelperAction.url,
                      'url-quick-copy',
                      '已复制该行网址'
                    );
                  }}
                  className="px-2 py-0.5 rounded-full bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] text-[11px] cursor-pointer"
                >
                  复制网址
                </button>
                <a
                  href={currentLineHelperAction.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onMouseDown={(e) => e.stopPropagation()}
                  className="px-2 py-0.5 rounded-full bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft-hover)] text-[11px] font-medium cursor-pointer"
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
    prev.editorFocused &&
      prev.currentLineHelperAction &&
      !prev.selectionRangeText &&
      !prev.contextMenu &&
      prev.currentDoc
  );
  const nextVisible = Boolean(
    next.editorFocused &&
      next.currentLineHelperAction &&
      !next.selectionRangeText &&
      !next.contextMenu &&
      next.currentDoc
  );
  if (!prevVisible && !nextVisible) return true;
  return shallowEqualProps(prev, next);
});
