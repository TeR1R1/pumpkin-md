import React from 'react';
import { motion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { INSTANT_TRANSITION, useMotionConfig } from '../../contexts/MotionConfigContext';
import { SmoothCollapse } from '../MotionPrimitives';
import type { OutlineSlice } from '../../hooks/useAppSlices';
import {
  focusOutlinePopoverTarget,
  resolvePostRemovalFocusIndex,
} from '../../utils/editorOverlayKeyboardNav';

const OUTLINE_UNLINKED_MENTIONS_LIST_ID = 'outline-unlinked-mentions-list';

interface OutlineUnlinkedMentionsProps {
  unlinkedMentions: OutlineSlice['unlinkedMentions'];
  hasPrecedingContent: boolean;
  canShowOutlineRailRef: React.MutableRefObject<boolean>;
  railContainerRef: React.RefObject<HTMLDivElement | null>;
  focusEditorRef: React.MutableRefObject<OutlineSlice['focusEditor']>;
  linkingMentionsRef: React.MutableRefObject<boolean>;
  openFileAtLocation: OutlineSlice['openFileAtLocation'];
  linkUnlinkedMention: OutlineSlice['linkUnlinkedMention'];
  linkAllUnlinkedMentions: OutlineSlice['linkAllUnlinkedMentions'];
}

export const OutlineUnlinkedMentions = React.memo(function OutlineUnlinkedMentions({
  unlinkedMentions,
  hasPrecedingContent,
  canShowOutlineRailRef,
  railContainerRef,
  focusEditorRef,
  linkingMentionsRef,
  openFileAtLocation,
  linkUnlinkedMention,
  linkAllUnlinkedMentions,
}: OutlineUnlinkedMentionsProps) {
  const { uiSpring, reducedMotion } = useMotionConfig();
  const unlinkedMentionsSectionRef = React.useRef<HTMLDivElement | null>(null);
  const unlinkedMentionsToggleRef = React.useRef<HTMLButtonElement | null>(null);
  const unlinkedMentionsListRef = React.useRef<HTMLDivElement | null>(null);
  const mentionFocusRafRef = React.useRef<number | null>(null);
  const [unlinkedMentionsExpanded, setUnlinkedMentionsExpanded] = React.useState(false);
  const [linkingMentions, setLinkingMentions] = React.useState(false);
  const unlinkedMentionsRef = React.useRef(unlinkedMentions);
  unlinkedMentionsRef.current = unlinkedMentions;

  React.useEffect(() => {
    if (unlinkedMentions.length === 0) {
      setUnlinkedMentionsExpanded(false);
    }
  }, [unlinkedMentions.length]);

  React.useEffect(() => {
    return () => {
      if (mentionFocusRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(mentionFocusRafRef.current);
        mentionFocusRafRef.current = null;
      }
    };
  }, []);

  const schedulePostMentionLinkFocus = React.useCallback(
    (mode: 'single' | 'all', removedIdx: number) => {
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        linkingMentionsRef.current = false;
        return;
      }
      if (mentionFocusRafRef.current !== null) {
        window.cancelAnimationFrame(mentionFocusRafRef.current);
      }
      // 下一帧待 React 提交移除后的未链接提及列表，再执行相邻焦点迁移或安全回退
      mentionFocusRafRef.current = window.requestAnimationFrame(() => {
        mentionFocusRafRef.current = null;
        linkingMentionsRef.current = false;

        if (!canShowOutlineRailRef.current) {
          focusEditorRef.current?.();
          return;
        }

        if (unlinkedMentionsRef.current.length > 0) {
          if (mode === 'single' && unlinkedMentionsListRef.current) {
            const linkButtons = Array.from(
              unlinkedMentionsListRef.current.querySelectorAll<HTMLButtonElement>(
                '[data-testid="outline-link-mention-btn"]'
              )
            ).filter((btn) => btn.isConnected);
            const targetIdx = resolvePostRemovalFocusIndex(removedIdx, linkButtons.length);
            if (targetIdx >= 0 && linkButtons[targetIdx]) {
              linkButtons[targetIdx].focus({ preventScroll: true });
              return;
            }
          }
          if (unlinkedMentionsToggleRef.current?.isConnected) {
            unlinkedMentionsToggleRef.current.focus({ preventScroll: true });
            return;
          }
        }

        if (!focusOutlinePopoverTarget(railContainerRef.current)) {
          focusEditorRef.current?.();
        }
      });
    },
    [canShowOutlineRailRef, focusEditorRef, linkingMentionsRef, railContainerRef]
  );

  const handleLinkSingleMention = React.useCallback(
    async (item: (typeof unlinkedMentions)[number], itemIdx: number) => {
      if (linkingMentionsRef.current || linkingMentions) return;
      const activeEl =
        typeof document !== 'undefined' ? (document.activeElement as Node | null) : null;
      const wasFocusedInMentions = Boolean(
        activeEl && unlinkedMentionsSectionRef.current?.contains(activeEl)
      );
      linkingMentionsRef.current = true;
      setLinkingMentions(true);
      try {
        await linkUnlinkedMention(item);
      } finally {
        setLinkingMentions(false);
        if (wasFocusedInMentions) {
          schedulePostMentionLinkFocus('single', itemIdx);
        } else {
          linkingMentionsRef.current = false;
        }
      }
    },
    [linkingMentions, linkingMentionsRef, linkUnlinkedMention, schedulePostMentionLinkFocus]
  );

  const handleLinkAllMentions = React.useCallback(async () => {
    if (linkingMentionsRef.current || linkingMentions || unlinkedMentions.length === 0) return;
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as Node | null) : null;
    const wasFocusedInMentions = Boolean(
      activeEl && unlinkedMentionsSectionRef.current?.contains(activeEl)
    );
    linkingMentionsRef.current = true;
    setLinkingMentions(true);
    try {
      await linkAllUnlinkedMentions();
    } finally {
      setLinkingMentions(false);
      if (wasFocusedInMentions) {
        schedulePostMentionLinkFocus('all', 0);
      } else {
        linkingMentionsRef.current = false;
      }
    }
  }, [
    linkingMentions,
    linkingMentionsRef,
    unlinkedMentions.length,
    linkAllUnlinkedMentions,
    schedulePostMentionLinkFocus,
  ]);

  return (
    /* 潜在未链接提及区块：默认折叠，按需平滑展开并支持单条/批量一键转双链 */
    <SmoothCollapse open={unlinkedMentions.length > 0}>
      <div
        ref={unlinkedMentionsSectionRef}
        data-testid="outline-unlinked-mentions-section"
        className={hasPrecedingContent ? 'mt-3 pt-2' : ''}
      >
        <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
          <button
            ref={unlinkedMentionsToggleRef}
            type="button"
            data-testid="outline-unlinked-mentions-toggle"
            aria-expanded={unlinkedMentionsExpanded}
            aria-controls={OUTLINE_UNLINKED_MENTIONS_LIST_ID}
            onClick={() => setUnlinkedMentionsExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors duration-150 cursor-pointer rounded-md py-0.5 focus-ring-surface min-w-0"
          >
            <motion.span
              animate={{ rotate: unlinkedMentionsExpanded ? 90 : 0 }}
              transition={reducedMotion ? INSTANT_TRANSITION : uiSpring}
              className="inline-flex shrink-0"
            >
              <ChevronRight className="w-3 h-3" />
            </motion.span>
            <span className="truncate">
              未链接提及 (
              <span className="font-editorial-mono tabular-nums">
                {unlinkedMentions.length}
              </span>
              )
            </span>
          </button>
          <button
            type="button"
            data-testid="outline-link-all-mentions-btn"
            aria-disabled={linkingMentions}
            onClick={() => void handleLinkAllMentions()}
            title={`将全部 ${unlinkedMentions.length} 处未链接提及转为双链`}
            className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-colors duration-150 cursor-pointer aria-disabled:cursor-not-allowed aria-disabled:opacity-50 shrink-0 focus-ring-surface"
          >
            全部链接
          </button>
        </div>

        <SmoothCollapse open={unlinkedMentionsExpanded}>
          <div
            id={OUTLINE_UNLINKED_MENTIONS_LIST_ID}
            ref={unlinkedMentionsListRef}
            data-testid="outline-unlinked-mentions-list"
            className="max-h-44 overflow-y-auto space-y-1 pr-0.5"
          >
            {unlinkedMentions.map((item, idx) => (
              <div
                key={`${item.sourcePath}:${item.line}:${item.offset}:${idx}`}
                data-testid="outline-unlinked-mention-item"
                data-mention-source={item.sourcePath}
                className="group flex items-start gap-1.5 px-2 py-1.5 rounded-xl transition-colors duration-100 hover:bg-[var(--surface-hover)]"
              >
                <button
                  type="button"
                  onClick={() =>
                    openFileAtLocation(
                      item.sourcePath,
                      item.line,
                      item.offset,
                      item.length
                    )
                  }
                  title={
                    item.isAliasMatch
                      ? `打开「${item.sourceTitle}」第 ${item.line} 行（别名「${item.matchedText}」）`
                      : `打开「${item.sourceTitle}」第 ${item.line} 行`
                  }
                  className="flex-1 min-w-0 text-left cursor-pointer rounded-md focus-ring-surface"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] truncate">
                      {item.sourceTitle}
                    </span>
                    <span className="text-[11px] font-editorial-mono tabular-nums text-[var(--text-muted)] shrink-0">
                      L{item.line}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                    {item.snippet}
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="outline-link-mention-btn"
                  aria-disabled={linkingMentions}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleLinkSingleMention(item, idx);
                  }}
                  title={`将「${item.matchedText}」转为双链`}
                  className="px-1.5 py-0.5 mt-0.5 rounded-md text-[11px] font-medium shrink-0 text-[var(--accent-primary)] hover:bg-[var(--accent-primary-soft)] transition-[opacity,background-color,color] duration-150 cursor-pointer aria-disabled:cursor-not-allowed aria-disabled:opacity-50 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-ring-surface"
                >
                  链接
                </button>
              </div>
            ))}
          </div>
        </SmoothCollapse>
      </div>
    </SmoothCollapse>
  );
});
