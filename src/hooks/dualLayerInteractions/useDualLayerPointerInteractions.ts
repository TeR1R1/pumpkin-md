import React, { useEffect, useRef, useCallback } from 'react';
import { playKeySound } from '../../utils/soundEngineLoader';
import { copyTextToClipboard } from '../../utils/clipboardHelpers';
import { cursorMetricsStore } from '../../stores/cursorMetricsStore';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { WorkspaceSyncState } from '../useWorkspaceSync';
import type { DualLayerMetricsState } from '../useDualLayerMetrics';
import type { EditorCommandsState } from '../useEditorCommands';

/** 指针点击、拖拽选区、悬停检测与右键菜单子钩子所需的最小依赖切片 */
export type DualLayerPointerInteractionsDeps = Pick<
  EditorStateAndPrefs,
  | 'liveMarkdown' | 'expKeySound' | 'keySoundProfile' | 'keySoundVolume'
  | 'cursorLine' | 'editorFocused' | 'currentDoc'
  | 'setCursorLine' | 'setCursorCol' | 'setSelectionRange' | 'setSelectionPopupPos'
  | 'setContextMenu' | 'setHoveringCheckbox' | 'setHoveringCodeCopy'
  | 'setCollapsedHeadingsByDoc' | 'setActiveTagFilter'
  | 'textareaRef' | 'editorScrollRef' | 'mouseMoveRafRef' | 'lastMouseMoveEventRef'
  | 'desiredCaretXRef' | 'isMouseSelectingRef' | 'lastMouseDownPosRef'
  | 'mouseDragStateRef' | 'docLineIndexRef' | 'docBlockMetaRef' | 'markCodeBlockCopied'
> &
  Pick<WorkspaceSyncState, 'showToast'> &
  Pick<
    DualLayerMetricsState,
    | 'getSelectionBoundingBox' | 'updateCursorAndSelectionMetrics'
    | 'findHoverTargetsAtClientPoint' | 'getRawOffsetFromVisualPoint'
  > &
  Pick<EditorCommandsState, 'applyEditorEdit'> & {
    handleOpenWikilink: (rawTarget: string) => void;
  };

/** 管理双层编辑器的指针点击、标题折叠触发、双链转发、RAF 节流拖拽选区、悬停检测与右键菜单 */
export function useDualLayerPointerInteractions({
  liveMarkdown, expKeySound, keySoundProfile, keySoundVolume,
  cursorLine, editorFocused, currentDoc,
  setCursorLine, setCursorCol, setSelectionRange, setSelectionPopupPos,
  setContextMenu, setHoveringCheckbox, setHoveringCodeCopy,
  setCollapsedHeadingsByDoc, setActiveTagFilter,
  textareaRef, editorScrollRef, mouseMoveRafRef, lastMouseMoveEventRef,
  desiredCaretXRef, isMouseSelectingRef, lastMouseDownPosRef,
  mouseDragStateRef, docLineIndexRef, docBlockMetaRef, markCodeBlockCopied,
  showToast, getSelectionBoundingBox, updateCursorAndSelectionMetrics,
  findHoverTargetsAtClientPoint, getRawOffsetFromVisualPoint,
  applyEditorEdit, handleOpenWikilink,
}: DualLayerPointerInteractionsDeps) {
  const hoverMoveRafRef = useRef<number | null>(null);
  const lastHoverPointRef = useRef<{ clientX: number; clientY: number } | null>(null);

  useEffect(() => {
    return () => {
      if (hoverMoveRafRef.current !== null) {
        cancelAnimationFrame(hoverMoveRafRef.current);
        hoverMoveRafRef.current = null;
      }
    };
  }, []);

  const handleEditorMouseDown = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      if (hoverMoveRafRef.current !== null) {
        cancelAnimationFrame(hoverMoveRafRef.current);
        hoverMoveRafRef.current = null;
      }
      const ta = textareaRef.current;
      if (!ta) return;
      const containerRect = e.currentTarget.getBoundingClientRect();
      // 允许右侧 10px 边缘拖拽原生滚动条
      if (e.clientX >= containerRect.right - 10) return;

      setContextMenu(null);
      setSelectionPopupPos(null);
      desiredCaretXRef.current = null;
      isMouseSelectingRef.current = true;
      lastMouseDownPosRef.current = { x: e.clientX, y: e.clientY };

      // 0. 检测标题折叠触发器或折叠摘要徽章点击
      const targetEl = e.target as HTMLElement | null;
      const collapseTrigger = targetEl?.closest?.('[data-heading-collapse-line]') as HTMLElement | null;
      if (collapseTrigger && currentDoc) {
        const collapseLineIdx = Number(collapseTrigger.getAttribute('data-heading-collapse-line'));
        if (Number.isFinite(collapseLineIdx)) {
          e.preventDefault();
          e.stopPropagation();
          isMouseSelectingRef.current = false;
          const isExpandingClick =
            collapseTrigger.getAttribute('data-heading-fold-summary') === 'true' ||
            collapseTrigger.getAttribute('aria-expanded') === 'false';
          const sec = docBlockMetaRef.current.headingSections.get(collapseLineIdx);
          if (
            !isExpandingClick &&
            sec &&
            cursorLine - 1 > sec.lineIdx &&
            cursorLine - 1 <= sec.endLineIdx
          ) {
            const headingLineText = docLineIndexRef.current.lines[collapseLineIdx] || '';
            const headingEndOffset =
              (docLineIndexRef.current.lineStartOffsets[collapseLineIdx] ?? 0) +
              headingLineText.length;
            ta.setSelectionRange(headingEndOffset, headingEndOffset);
            setCursorLine(collapseLineIdx + 1);
            setCursorCol(headingLineText.length + 1);
            cursorMetricsStore.setCursorPosition(collapseLineIdx + 1, headingLineText.length + 1);
            setSelectionRange({
              start: headingEndOffset,
              end: headingEndOffset,
              startLine: collapseLineIdx + 1,
              endLine: collapseLineIdx + 1,
              text: '',
            });
          }
          setCollapsedHeadingsByDoc((prev) => {
            const list = prev[currentDoc.path] || [];
            const exists = list.includes(collapseLineIdx);
            const nextList = exists
              ? list.filter((x) => x !== collapseLineIdx)
              : [...list, collapseLineIdx];
            return { ...prev, [currentDoc.path]: nextList };
          });
          return;
        }
      }

      // 0a. 检测 [[双链]] 交互令牌点击（编辑行需 Ctrl/Cmd+点击，非编辑行直接点击）
      const wikilinkTrigger = targetEl?.closest?.('[data-wikilink-target]') as HTMLElement | null;
      if (wikilinkTrigger && currentDoc) {
        const wikilinkTarget = wikilinkTrigger.getAttribute('data-wikilink-target');
        const lineContainer = wikilinkTrigger.closest?.('[data-line-idx]') as HTMLElement | null;
        const clickedLineIdx = lineContainer ? Number(lineContainer.getAttribute('data-line-idx')) : -1;
        const isLineCurrentlyEditing = editorFocused && clickedLineIdx === cursorLine - 1;
        if (wikilinkTarget && (!isLineCurrentlyEditing || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          isMouseSelectingRef.current = false;
          handleOpenWikilink(wikilinkTarget);
          return;
        }
      }

      // 0b. 检测 #标签 交互令牌点击（非编辑行直接点击或 Ctrl/Cmd+点击打开标签聚合）
      const tagTrigger = targetEl?.closest?.('[data-rich-tag]') as HTMLElement | null;
      if (tagTrigger && currentDoc) {
        const tagValue = tagTrigger.getAttribute('data-rich-tag');
        const lineContainer = tagTrigger.closest?.('[data-line-idx]') as HTMLElement | null;
        const clickedLineIdx = lineContainer ? Number(lineContainer.getAttribute('data-line-idx')) : -1;
        const isLineCurrentlyEditing = editorFocused && clickedLineIdx === cursorLine - 1;
        if (tagValue && (!isLineCurrentlyEditing || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          isMouseSelectingRef.current = false;
          setActiveTagFilter(tagValue);
          return;
        }
      }

      // 1. 单次二分命中检测 SVG 任务复选框与代码块右上角「复制」徽章
      const { taskLineIdx: hitLineIdx, codeCopyStartIdx: hitCodeStartIdx } =
        findHoverTargetsAtClientPoint(e.clientX, e.clientY);
      if (hitLineIdx !== null && currentDoc) {
        e.preventDefault();
        isMouseSelectingRef.current = false;
        const lines = [...docLineIndexRef.current.lines];
        const targetLine = lines[hitLineIdx];
        if (/^(\s*[-*+]\s+)\[ \]/.test(targetLine)) {
          lines[hitLineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
        } else {
          lines[hitLineIdx] = targetLine.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
        }
        applyEditorEdit(lines.join('\n'), undefined, undefined, false);
        if (expKeySound) {
          playKeySound('Space', keySoundProfile, keySoundVolume);
        }
        return;
      }

      // 1b. 检测代码块右上角「复制」徽章点击
      if (hitCodeStartIdx !== null && currentDoc) {
        e.preventDefault();
        isMouseSelectingRef.current = false;
        const lines = docLineIndexRef.current.lines;
        const codeLines: string[] = [];
        for (let i = hitCodeStartIdx + 1; i < lines.length; i++) {
          if (/^\s*```/.test(lines[i])) break;
          codeLines.push(lines[i]);
        }
        const textToCopy = codeLines.join('\n');
        const onSuccess = () => {
          markCodeBlockCopied(hitCodeStartIdx);
          showToast('已复制代码块内容');
        };
        void copyTextToClipboard(textToCopy).then((copiedOk) => {
          if (copiedOk) {
            onSuccess();
          } else {
            showToast('复制失败');
          }
        });
        return;
      }

      // 2. 将视觉点击坐标精确映射到虚拟 <textarea> 原始字符偏移
      const hit = getRawOffsetFromVisualPoint(
        e.clientX,
        e.clientY,
        e.detail >= 2
      );
      if (!hit || !currentDoc) return;

      e.preventDefault();
      ta.focus({ preventScroll: true });
      const val = currentDoc.content;
      const clickedOffset = Math.max(0, Math.min(val.length, hit.rawOffset));

      // 三击：选中整行
      if (e.detail >= 3) {
        const lineStart = val.lastIndexOf('\n', Math.max(0, clickedOffset - 1)) + 1;
        const lineEndIdx = val.indexOf('\n', clickedOffset);
        const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
        ta.setSelectionRange(lineStart, lineEnd, 'forward');
        isMouseSelectingRef.current = false;
        mouseDragStateRef.current.active = false;
        updateCursorAndSelectionMetrics(ta, false);
        return;
      }

      // 双击：选中光标处词语
      if (e.detail === 2) {
        const isWordChar = (ch: string) => /[\u4e00-\u9fa5A-Za-z0-9_]/.test(ch);
        let wStart = clickedOffset;
        let wEnd = clickedOffset;
        if (wStart > 0 && !isWordChar(val[wStart] || '') && isWordChar(val[wStart - 1] || '')) {
          wStart--;
        }
        const targetChar = val[wStart] || '';
        if (isWordChar(targetChar)) {
          const isCjk = /[\u4e00-\u9fa5]/.test(targetChar);
          const matcher = isCjk ? /[\u4e00-\u9fa5]/ : /[A-Za-z0-9_]/;
          while (wStart > 0 && matcher.test(val[wStart - 1])) wStart--;
          while (wEnd < val.length && matcher.test(val[wEnd])) wEnd++;
        } else if (targetChar && targetChar !== '\n') {
          wEnd = Math.min(val.length, wStart + 1);
        }
        ta.setSelectionRange(wStart, wEnd, 'forward');
        isMouseSelectingRef.current = false;
        mouseDragStateRef.current.active = false;
        updateCursorAndSelectionMetrics(ta, false);
        return;
      }

      // Shift+点击：从已有锚点扩展选区
      if (e.shiftKey) {
        const existingAnchor =
          ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart;
        const strutHit =
          getRawOffsetFromVisualPoint(e.clientX, e.clientY, true) || hit;
        const targetOffset = Math.max(0, Math.min(val.length, strutHit.rawOffset));
        const selStart = Math.min(existingAnchor, targetOffset);
        const selEnd = Math.max(existingAnchor, targetOffset);
        const dir = targetOffset < existingAnchor ? 'backward' : 'forward';
        ta.setSelectionRange(selStart, selEnd, dir);
        mouseDragStateRef.current = {
          active: true,
          hasDragged: true,
          isShiftSelection: true,
          anchorOffset: existingAnchor,
        };
        updateCursorAndSelectionMetrics(ta, false);
        return;
      }

      // 标准单击或拖拽选区起点
      ta.setSelectionRange(clickedOffset, clickedOffset, 'none');
      mouseDragStateRef.current = {
        active: true,
        hasDragged: false,
        isShiftSelection: false,
        anchorOffset: clickedOffset,
      };
      updateCursorAndSelectionMetrics(ta, false);
    },
    [
      findHoverTargetsAtClientPoint,
      getRawOffsetFromVisualPoint,
      currentDoc,
      applyEditorEdit,
      expKeySound,
      keySoundProfile,
      keySoundVolume,
      updateCursorAndSelectionMetrics,
      showToast,
      editorFocused,
      cursorLine,
      setCollapsedHeadingsByDoc,
      setActiveTagFilter,
      handleOpenWikilink,
    ]
  );

  // 全局 RAF 节流拖拽选区与松开结算监听
  useEffect(() => {
    const processDragMove = (clientX: number, clientY: number) => {
      const drag = mouseDragStateRef.current;
      if (!drag.active || !textareaRef.current) return;

      const dx = clientX - lastMouseDownPosRef.current.x;
      const dy = clientY - lastMouseDownPosRef.current.y;
      if (!drag.hasDragged && Math.hypot(dx, dy) < 3) {
        return;
      }
      if (!drag.hasDragged) {
        drag.hasDragged = true;
        if (!drag.isShiftSelection) {
          const originStrutHit = getRawOffsetFromVisualPoint(
            lastMouseDownPosRef.current.x,
            lastMouseDownPosRef.current.y,
            true
          );
          if (originStrutHit) {
            drag.anchorOffset = originStrutHit.rawOffset;
          }
        }
      }

      const ta = textareaRef.current;
      const scrollEl = editorScrollRef.current;
      if (scrollEl) {
        const scrollRect = scrollEl.getBoundingClientRect();
        // 拖拽靠近视口顶部或底部边缘时自动滚动
        if (clientY < scrollRect.top + 24) {
          scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - 16);
        } else if (clientY > scrollRect.bottom - 24) {
          scrollEl.scrollTop += 16;
        }
      }

      const moveHit = getRawOffsetFromVisualPoint(clientX, clientY, true);
      if (!moveHit) return;

      const start = Math.min(drag.anchorOffset, moveHit.rawOffset);
      const end = Math.max(drag.anchorOffset, moveHit.rawOffset);
      const dir = moveHit.rawOffset < drag.anchorOffset ? 'backward' : 'forward';

      if (
        ta.selectionStart !== start ||
        ta.selectionEnd !== end ||
        ta.selectionDirection !== dir
      ) {
        ta.setSelectionRange(start, end, dir);
        updateCursorAndSelectionMetrics(ta, false);
      }
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (!mouseDragStateRef.current.active) return;
      lastMouseMoveEventRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (mouseMoveRafRef.current === null) {
        mouseMoveRafRef.current = requestAnimationFrame(() => {
          mouseMoveRafRef.current = null;
          const pt = lastMouseMoveEventRef.current;
          if (pt) {
            processDragMove(pt.clientX, pt.clientY);
          }
        });
      }
    };

    const handleWindowMouseUp = (e: MouseEvent) => {
      if (!isMouseSelectingRef.current && !mouseDragStateRef.current.active) return;
      if (mouseMoveRafRef.current !== null) {
        cancelAnimationFrame(mouseMoveRafRef.current);
        mouseMoveRafRef.current = null;
      }
      if (mouseDragStateRef.current.active && mouseDragStateRef.current.hasDragged) {
        processDragMove(e.clientX, e.clientY);
      }
      isMouseSelectingRef.current = false;
      mouseDragStateRef.current.active = false;

      const ta = textareaRef.current;
      if (!ta) return;

      const clientX = e.clientX;
      const clientY = e.clientY;
      const downPos = lastMouseDownPosRef.current;

      updateCursorAndSelectionMetrics(ta, false);
      const start = ta.selectionStart || 0;
      const end = ta.selectionEnd || 0;
      const fullVal = ta.value;
      if (start !== end && fullVal.slice(start, end).trim().length > 0) {
        const selBox = getSelectionBoundingBox(start, end, fullVal);
        if (selBox) {
          setSelectionPopupPos(selBox);
        } else {
          setSelectionPopupPos({
            left: Math.min(downPos.x, clientX),
            top: Math.min(downPos.y, clientY),
            right: Math.max(downPos.x, clientX),
            bottom: Math.max(downPos.y, clientY),
          });
        }
      } else {
        setSelectionPopupPos(null);
      }
    };

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
    };
  }, [getRawOffsetFromVisualPoint, updateCursorAndSelectionMetrics, getSelectionBoundingBox]);

  const handleEditorMouseMove = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const meta = docBlockMetaRef.current;
      if (
        !liveMarkdown ||
        mouseDragStateRef.current.active ||
        (!meta.hasAnyTaskLine && meta.codeBlockMetaMap.size === 0)
      ) {
        if (hoverMoveRafRef.current !== null) {
          cancelAnimationFrame(hoverMoveRafRef.current);
          hoverMoveRafRef.current = null;
        }
        setHoveringCheckbox((prev) => (prev ? false : prev));
        setHoveringCodeCopy((prev) => (prev ? false : prev));
        return;
      }

      lastHoverPointRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (hoverMoveRafRef.current === null) {
        hoverMoveRafRef.current = requestAnimationFrame(() => {
          hoverMoveRafRef.current = null;
          if (mouseDragStateRef.current.active) return;
          const pt = lastHoverPointRef.current;
          if (!pt) return;
          const { taskLineIdx, codeCopyStartIdx } = findHoverTargetsAtClientPoint(
            pt.clientX,
            pt.clientY
          );
          const hitCheckbox = taskLineIdx !== null;
          const hitCopy = codeCopyStartIdx !== null;
          setHoveringCheckbox((prev) => (prev === hitCheckbox ? prev : hitCheckbox));
          setHoveringCodeCopy((prev) => (prev === hitCopy ? prev : hitCopy));
        });
      }
    },
    [liveMarkdown, findHoverTargetsAtClientPoint]
  );

  const handleEditorMouseUp = useCallback(() => {
    // 由全局 handleWindowMouseUp 统一处理，保证拖出边界仍能平滑收尾
  }, []);

  const handleEditorContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus({ preventScroll: true });
      updateCursorAndSelectionMetrics(ta);
      const start = ta.selectionStart || 0;
      const end = ta.selectionEnd || 0;
      const selectedText = start !== end ? ta.value.slice(start, end) : '';
      const menuW = 248;
      const menuH = 388;
      const x = Math.max(12, Math.min(window.innerWidth - menuW - 12, e.clientX));
      const y = Math.max(12, Math.min(window.innerHeight - menuH - 12, e.clientY));
      setSelectionPopupPos(null);
      setContextMenu({
        x,
        y,
        hasSelection: start !== end,
        selectedText,
      });
    },
    [updateCursorAndSelectionMetrics]
  );

  return {
    handleEditorMouseDown,
    handleEditorMouseMove,
    handleEditorMouseUp,
    handleEditorContextMenu,
  };
}
