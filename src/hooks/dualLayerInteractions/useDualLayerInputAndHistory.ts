import React, { useEffect, useRef, useCallback } from 'react';
import type { HistoryEntry } from '../../types/editor';
import { PAIR_MAP } from '../../constants/themes';
import { caretVisualStore } from '../../stores/caretVisualStore';
import { cursorMetricsStore } from '../../stores/cursorMetricsStore';
import { writeDocCache } from '../../utils/docCache';
import {
  isAutoPairCharEnabled,
  convertChinesePunctuationToEnglish,
} from '../../utils/textHelpers';
import { computeEditPushAction } from '../../utils/editPushDiffHelpers';
import type { EditorStateAndPrefs } from '../useEditorStateAndPrefs';
import type { DualLayerMetricsState } from '../useDualLayerMetrics';
import type { EditorCommandsState } from '../useEditorCommands';

const NATIVE_TA_VALUE =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
    : undefined;
const NATIVE_TA_SEL_END =
  typeof HTMLTextAreaElement !== 'undefined'
    ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'selectionEnd')
    : undefined;

/** 受控输入、IME 组合会话与历史栈回放子钩子所需的最小依赖切片 */
export type DualLayerInputAndHistoryDeps = Pick<
  EditorStateAndPrefs,
  | 'currentDoc' | 'autoPair' | 'autoPairRules' | 'expPushAnim'
  | 'expCnToEnPunctuation' | 'cnPunctuationRules' | 'readableMdMode'
  | 'reducedMotion' | 'fontSize' | 'exactLineHeightPx' | 'getLineDomElement'
  | 'lastPushActionRef'
  | 'setTabs' | 'setSaveState' | 'setSelectionPopupPos'
  | 'setCursorLine' | 'setCursorCol' | 'setSelectionRange'
  | 'setViewportLineRange' | 'setUndoSpotlight' | 'setIsComposing'
  | 'textareaRef' | 'highlightPreRef' | 'editorScrollRef' | 'readableScrollRef'
  | 'docLayoutHeightsRef' | 'virtualTaRef' | 'lastMetricsTicketRef'
  | 'pendingTypingCaretSyncRef' | 'isComposingRef' | 'preCompositionValueRef'
  | 'compositionSessionRef' | 'imeAnchorRectRef' | 'localStorageDebounceTimerRef'
  | 'activeWorkspaceIdRef' | 'tabsRef'
> &
  Pick<DualLayerMetricsState, 'updateCursorAndSelectionMetrics'> &
  Pick<EditorCommandsState, 'applyEditorEdit'>;

/** 管理受控虚拟 textarea 输入、IME 组合会话锚定及自定义历史栈回放与撤销聚焦脉冲 */
export function useDualLayerInputAndHistory({
  currentDoc, autoPair, autoPairRules, expPushAnim,
  expCnToEnPunctuation, cnPunctuationRules, readableMdMode,
  reducedMotion, fontSize, exactLineHeightPx, getLineDomElement, lastPushActionRef,
  setTabs, setSaveState, setSelectionPopupPos,
  setCursorLine, setCursorCol, setSelectionRange,
  setViewportLineRange, setUndoSpotlight, setIsComposing,
  textareaRef, highlightPreRef, editorScrollRef, readableScrollRef,
  docLayoutHeightsRef, virtualTaRef, lastMetricsTicketRef,
  pendingTypingCaretSyncRef, isComposingRef, preCompositionValueRef,
  compositionSessionRef, imeAnchorRectRef, localStorageDebounceTimerRef,
  activeWorkspaceIdRef, tabsRef,
  updateCursorAndSelectionMetrics, applyEditorEdit,
}: DualLayerInputAndHistoryDeps) {
  const handleEditorChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const ta = e.target;
      const nativeChunk = NATIVE_TA_VALUE?.get ? NATIVE_TA_VALUE.get.call(ta) : '';
      const nativeCaretInChunk = NATIVE_TA_SEL_END?.get
        ? NATIVE_TA_SEL_END.get.call(ta)
        : nativeChunk.length;

      if (isComposingRef.current) {
        const sess = compositionSessionRef.current || {
          baseContent: currentDoc?.content ?? virtualTaRef.current.value,
          replaceStart: virtualTaRef.current.start,
          replaceEnd: virtualTaRef.current.end,
        };
        compositionSessionRef.current = sess;
        const nextFull =
          sess.baseContent.slice(0, sess.replaceStart) +
          nativeChunk +
          sess.baseContent.slice(sess.replaceEnd);
        const nextCursor =
          sess.replaceStart + Math.min(nativeChunk.length, nativeCaretInChunk);
        virtualTaRef.current.value = nextFull;
        virtualTaRef.current.start = nextCursor;
        virtualTaRef.current.end = nextCursor;
        virtualTaRef.current.direction = 'none';
        lastMetricsTicketRef.current = `${nextFull.length}:${nextCursor}:${nextCursor}:none`;
        pendingTypingCaretSyncRef.current = true;
        applyEditorEdit(nextFull, nextCursor, nextCursor, true);
        return;
      }

      if (!nativeChunk) return;
      const baseVal = currentDoc?.content ?? virtualTaRef.current.value;
      const repStart = virtualTaRef.current.start;
      const repEnd = virtualTaRef.current.end;
      const effectiveChunk =
        expCnToEnPunctuation && currentDoc
          ? convertChinesePunctuationToEnglish(nativeChunk, cnPunctuationRules)
          : nativeChunk;
      let nextFull = baseVal.slice(0, repStart) + effectiveChunk + baseVal.slice(repEnd);
      let nextCursor = repStart + effectiveChunk.length;

      // 通过输入法或直接输入单个开括号/引号时自动配对闭合符号
      if (autoPair && repStart === repEnd) {
        const insertedSlice = nextFull.slice(repStart, nextCursor);
        if (
          insertedSlice.length === 1 &&
          PAIR_MAP[insertedSlice] &&
          isAutoPairCharEnabled(insertedSlice, autoPairRules)
        ) {
          const closeChar = PAIR_MAP[insertedSlice];
          if (nextFull[nextCursor] !== closeChar) {
            nextFull =
              nextFull.slice(0, nextCursor) + closeChar + nextFull.slice(nextCursor);
          }
        }
      }

      if (NATIVE_TA_VALUE) {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }
      virtualTaRef.current.value = nextFull;
      virtualTaRef.current.start = nextCursor;
      virtualTaRef.current.end = nextCursor;
      virtualTaRef.current.direction = 'none';
      lastMetricsTicketRef.current = `${nextFull.length}:${nextCursor}:${nextCursor}:none`;
      pendingTypingCaretSyncRef.current = true;
      applyEditorEdit(nextFull, nextCursor, nextCursor, true);
    },
    [
      currentDoc,
      autoPair,
      autoPairRules,
      expPushAnim,
      expCnToEnPunctuation,
      cnPunctuationRules,
      applyEditorEdit,
      updateCursorAndSelectionMetrics,
    ]
  );

  const handleEditorCompositionStart = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      isComposingRef.current = true;
      setIsComposing(true);
      const baseContent = currentDoc?.content ?? virtualTaRef.current.value;
      const repStart = virtualTaRef.current.start;
      const repEnd = virtualTaRef.current.end;
      preCompositionValueRef.current = baseContent;
      compositionSessionRef.current = {
        baseContent,
        replaceStart: repStart,
        replaceEnd: repEnd,
      };
      imeAnchorRectRef.current = caretVisualStore.getSnapshot().visualCaretRect;
      // 确保原生 <textarea> 起始为空，避免 IME 候选框发生跳动
      if (NATIVE_TA_VALUE && NATIVE_TA_VALUE.get?.call(ta) === ' ') {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }
    },
    [currentDoc]
  );

  const handleEditorCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLTextAreaElement>) => {
      const ta = e.currentTarget;
      const finalChunk = NATIVE_TA_VALUE?.get ? NATIVE_TA_VALUE.get.call(ta) : '';
      const sess = compositionSessionRef.current;
      isComposingRef.current = false;
      setIsComposing(false);
      compositionSessionRef.current = null;
      imeAnchorRectRef.current = null;

      if (NATIVE_TA_VALUE) {
        NATIVE_TA_VALUE.set?.call(ta, '');
      }

      if (!sess) return;
      const effectiveChunk =
        expCnToEnPunctuation && currentDoc && finalChunk
          ? convertChinesePunctuationToEnglish(finalChunk, cnPunctuationRules)
          : finalChunk;
      let nextFull =
        sess.baseContent.slice(0, sess.replaceStart) +
        effectiveChunk +
        sess.baseContent.slice(sess.replaceEnd);
      let nextCursor = sess.replaceStart + effectiveChunk.length;

      if (autoPair && sess.replaceStart === sess.replaceEnd) {
        const insertedSlice = nextFull.slice(sess.replaceStart, nextCursor);
        if (
          insertedSlice.length === 1 &&
          PAIR_MAP[insertedSlice] &&
          isAutoPairCharEnabled(insertedSlice, autoPairRules)
        ) {
          const closeChar = PAIR_MAP[insertedSlice];
          if (nextFull[nextCursor] !== closeChar) {
            nextFull =
              nextFull.slice(0, nextCursor) + closeChar + nextFull.slice(nextCursor);
          }
        }
      }

      virtualTaRef.current.value = nextFull;
      virtualTaRef.current.start = nextCursor;
      virtualTaRef.current.end = nextCursor;
      virtualTaRef.current.direction = 'none';
      lastMetricsTicketRef.current = `${nextFull.length}:${nextCursor}:${nextCursor}:none`;
      pendingTypingCaretSyncRef.current = true;
      applyEditorEdit(nextFull, nextCursor, nextCursor, true);
    },
    [
      currentDoc,
      autoPair,
      autoPairRules,
      expCnToEnPunctuation,
      cnPunctuationRules,
      applyEditorEdit,
      updateCursorAndSelectionMetrics,
    ]
  );

  const undoRestoreRafRef = useRef<number | null>(null);
  const undoSpotlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (undoRestoreRafRef.current !== null) {
        cancelAnimationFrame(undoRestoreRafRef.current);
      }
      if (undoSpotlightTimerRef.current !== null) {
        window.clearTimeout(undoSpotlightTimerRef.current);
      }
    };
  }, []);

  const restoreHistoryEntry = useCallback(
    (entry: HistoryEntry, nextIdx: number) => {
      if (!currentDoc) return;

      const content = entry.content;
      const selStart = Math.max(0, Math.min(content.length, entry.selectionStart ?? 0));
      const selEnd = Math.max(selStart, Math.min(content.length, entry.selectionEnd ?? selStart));

      // 计算回放后选区对应的 1-based 行列号
      let startLine = 1;
      let startLastNl = -1;
      for (let i = 0; i < selStart; i++) {
        if (content.charCodeAt(i) === 10) {
          startLine++;
          startLastNl = i;
        }
      }

      let endLine = startLine;
      let endLastNl = startLastNl;
      for (let i = selStart; i < selEnd; i++) {
        if (content.charCodeAt(i) === 10) {
          endLine++;
          endLastNl = i;
        }
      }
      const endCol = selEnd - endLastNl;

      let totalLines = endLine;
      for (let i = selEnd; i < content.length; i++) {
        if (content.charCodeAt(i) === 10) totalLines++;
      }

      const targetLineIdx = Math.max(0, endLine - 1);
      const startLineIdx = Math.max(0, startLine - 1);

      const targetPath = currentDoc.path;
      const targetWsId = activeWorkspaceIdRef.current;
      const fallbackDirty = content !== currentDoc.savedContent;
      if (localStorageDebounceTimerRef.current) {
        window.clearTimeout(localStorageDebounceTimerRef.current);
      }
      localStorageDebounceTimerRef.current = window.setTimeout(() => {
        localStorageDebounceTimerRef.current = null;
        if (activeWorkspaceIdRef.current !== targetWsId) return;
        const latestDoc = tabsRef.current.find((t) => t.path === targetPath);
        if (latestDoc && latestDoc.content !== content) {
          return;
        }
        const isStillDirty = latestDoc
          ? latestDoc.content !== latestDoc.savedContent
          : fallbackDirty;
        writeDocCache(targetPath, content, { dirty: isStillDirty }, targetWsId);
      }, 380);

      // 撤销/重做恢复历史快照前计算位移 Diff 并写入推挤元数据，与既有 undoSpotlight 扫光层自然叠加
      if (
        expPushAnim &&
        !reducedMotion &&
        !readableMdMode &&
        currentDoc.content !== content
      ) {
        const pushAction = computeEditPushAction({
          oldContent: currentDoc.content,
          newContent: content,
          selStart,
          selEnd,
          fontSize,
          timestamp: performance.now(),
        });
        if (pushAction) {
          lastPushActionRef.current = pushAction;
        }
      }

      setTabs((prev) =>
        prev.map((t) =>
          t.path === currentDoc.path
            ? { ...t, content, historyIndex: nextIdx }
            : t
        )
      );
      setSaveState('unsaved');

      // 立即同步虚拟 textarea 与光标选区状态，避免界面闪现旧光标
      virtualTaRef.current.value = content;
      virtualTaRef.current.start = selStart;
      virtualTaRef.current.end = selEnd;
      virtualTaRef.current.direction = 'none';
      lastMetricsTicketRef.current = '';
      pendingTypingCaretSyncRef.current = true;

      setSelectionPopupPos(null);
      setCursorLine(endLine);
      setCursorCol(endCol);
      cursorMetricsStore.setCursorPosition(endLine, endCol);
      setSelectionRange({
        start: selStart,
        end: selEnd,
        startLine,
        endLine,
        text: selStart !== selEnd ? content.slice(selStart, selEnd) : '',
      });

      // 长文档下确保虚拟化窗口覆盖回放目标行区间
      if (totalLines > 260) {
        setViewportLineRange({
          start: Math.max(0, startLineIdx - 55),
          end: Math.min(totalLines - 1, targetLineIdx + 85),
        });
      }

      if (undoRestoreRafRef.current !== null) {
        cancelAnimationFrame(undoRestoreRafRef.current);
      }
      if (undoSpotlightTimerRef.current !== null) {
        window.clearTimeout(undoSpotlightTimerRef.current);
        undoSpotlightTimerRef.current = null;
      }

      // 恢复原生选区、平滑滚动目标行入镜并触发局部高亮脉冲
      undoRestoreRafRef.current = requestAnimationFrame(() => {
        undoRestoreRafRef.current = null;

        const ta = textareaRef.current;
        if (ta && !readableMdMode) {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(selStart, selEnd);
          updateCursorAndSelectionMetrics(ta, false, false);
        }

        const preEl = highlightPreRef.current;
        const startLineEl = preEl ? getLineDomElement(preEl, startLineIdx) : null;
        const endLineEl =
          preEl && targetLineIdx !== startLineIdx
            ? getLineDomElement(preEl, targetLineIdx)
            : startLineEl;

        const fallbackTop =
          (docLayoutHeightsRef.current.lineTopOffsets[startLineIdx] ??
            startLineIdx * exactLineHeightPx) + 24;
        const measuredTop = startLineEl ? startLineEl.offsetTop : fallbackTop;
        const measuredBottom = endLineEl
          ? endLineEl.offsetTop + endLineEl.offsetHeight
          : measuredTop + Math.max(1, endLine - startLine + 1) * exactLineHeightPx;
        const measuredHeight = Math.max(exactLineHeightPx, measuredBottom - measuredTop);

        const scrollEl = readableMdMode
          ? readableScrollRef.current
          : editorScrollRef.current;
        if (scrollEl) {
          const viewportH = scrollEl.clientHeight || window.innerHeight;
          const visibleTop = scrollEl.scrollTop + viewportH * 0.16;
          const visibleBottom = scrollEl.scrollTop + viewportH * 0.84;
          const needsScroll =
            measuredTop < visibleTop || measuredBottom > visibleBottom;

          if (needsScroll) {
            const targetScrollTop = Math.max(0, measuredTop - viewportH * 0.42);
            if (reducedMotion) {
              scrollEl.scrollTop = targetScrollTop;
            } else {
              const dist = Math.abs(scrollEl.scrollTop - targetScrollTop);
              if (dist > 1400) {
                const approachOffset = targetScrollTop > scrollEl.scrollTop ? -110 : 110;
                scrollEl.scrollTop = Math.max(0, targetScrollTop + approachOffset);
                requestAnimationFrame(() => {
                  scrollEl.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
                });
              } else {
                scrollEl.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
              }
            }
          }
        }

        if (reducedMotion || readableMdMode) {
          setUndoSpotlight(null);
        } else {
          const spotId = Date.now() + Math.random();
          setUndoSpotlight({
            id: spotId,
            top: measuredTop,
            height: measuredHeight,
          });
          undoSpotlightTimerRef.current = window.setTimeout(() => {
            setUndoSpotlight((prev) => (prev && prev.id === spotId ? null : prev));
            undoSpotlightTimerRef.current = null;
          }, 780);
        }
      });
    },
    [
      currentDoc,
      expPushAnim,
      fontSize,
      readableMdMode,
      reducedMotion,
      exactLineHeightPx,
      getLineDomElement,
      lastPushActionRef,
      setTabs,
      setSaveState,
      setSelectionPopupPos,
      setCursorLine,
      setCursorCol,
      setSelectionRange,
      setViewportLineRange,
      setUndoSpotlight,
      updateCursorAndSelectionMetrics,
      localStorageDebounceTimerRef,
      activeWorkspaceIdRef,
      tabsRef,
    ]
  );

  const handleUndo = useCallback(() => {
    if (!currentDoc || currentDoc.historyIndex <= 0) return;
    const nextIdx = currentDoc.historyIndex - 1;
    const entry = currentDoc.history[nextIdx];
    restoreHistoryEntry(entry, nextIdx);
  }, [currentDoc, restoreHistoryEntry]);

  const handleRedo = useCallback(() => {
    if (!currentDoc || currentDoc.historyIndex >= currentDoc.history.length - 1) return;
    const nextIdx = currentDoc.historyIndex + 1;
    const entry = currentDoc.history[nextIdx];
    restoreHistoryEntry(entry, nextIdx);
  }, [currentDoc, restoreHistoryEntry]);

  return {
    handleEditorChange,
    handleEditorCompositionStart,
    handleEditorCompositionEnd,
    handleUndo,
    handleRedo,
  };
}
