import type {
  PushActionSnapshot,
  TableColumnAlign,
  TableEditPushType,
} from '../types/editor';

export type TableMotionMode = 'full' | 'reduced';

export interface TableAlignFlipInput {
  prevAlign: TableColumnAlign;
  nextAlign: TableColumnAlign;
  cellInnerWidth: number;
  contentWidth: number;
}

export interface HorizontalRectLike {
  left: number;
  right: number;
  width: number;
}

export interface TableColSwapFlipInput {
  fromCol: number;
  toCol: number;
  /** Swapped DOM rect now sitting at `fromCol` (the displaced neighbor column). */
  fromColRect: HorizontalRectLike;
  /** Swapped DOM rect now sitting at `toCol` (the moved column). */
  toColRect: HorizontalRectLike;
}

export interface TableColSwapFlipResult {
  movedDeltaX: number;
  neighborDeltaX: number;
}

export interface TableColShiftPlanInput {
  kind: 'insert' | 'delete';
  targetColIdx: number;
  colCount: number;
  insertedWidthPx?: number;
  deletedWidthPx?: number;
  fallbackWidthPx: number;
}

export interface TableColShiftEntry {
  colIdx: number;
  deltaX: number;
  isNewCell: boolean;
}

export const TABLE_MOTION_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

const ALIGN_FACTOR: Record<TableColumnAlign, number> = {
  left: 0,
  center: 0.5,
  right: 1,
};

const TABLE_PUSH_TYPES: ReadonlySet<string> = new Set<TableEditPushType>([
  'table-align',
  'table-col-swap',
  'table-col-insert',
  'table-col-delete',
  'table-row-insert',
  'table-row-delete',
  'table-format',
]);

export function isTableEditPushAction(
  action: PushActionSnapshot | null | undefined
): action is PushActionSnapshot & { type: TableEditPushType } {
  return Boolean(action && TABLE_PUSH_TYPES.has(action.type));
}

export function resolveTableMotionMode(reducedMotion: boolean): TableMotionMode {
  return reducedMotion ? 'reduced' : 'full';
}

export function computeTableMotionDuration(
  baseMs: number,
  animDurationScale: number,
  reducedMotion: boolean
): number {
  const safeScale =
    Number.isFinite(animDurationScale) && animDurationScale > 0
      ? animDurationScale
      : 1;
  if (reducedMotion) {
    return Math.max(60, Math.min(160, Math.round(100 * safeScale)));
  }
  return Math.max(110, Math.min(320, Math.round(baseMs * safeScale)));
}

/**
 * 计算列对齐切换（居左 ↔ 居中 ↔ 居右）时，单元格文字内容的精确水平 FLIP 起始偏移（单位 px）。
 * 偏移量严格限幅在单元格内可用水平余量 `[0, cellInnerWidth - contentWidth]` 内，确保绝不穿透竖线。
 */
export function computeTableAlignFlipDelta({
  prevAlign,
  nextAlign,
  cellInnerWidth,
  contentWidth,
}: TableAlignFlipInput): number {
  if (prevAlign === nextAlign) return 0;
  if (!Number.isFinite(cellInnerWidth) || !Number.isFinite(contentWidth)) return 0;
  const slack = Math.max(0, cellInnerWidth - contentWidth);
  if (slack < 0.5) return 0;
  const delta = (ALIGN_FACTOR[prevAlign] - ALIGN_FACTOR[nextAlign]) * slack;
  return Math.round(delta * 10) / 10;
}

/**
 * 基于列交换完成后的两列 DOM 矩形，反推移动列（现位于 `toCol`）与被置换邻列（现位于 `fromCol`）
 * 的精确水平 FLIP 起始偏移（支持任意不等宽相邻列）。
 */
export function computeTableColSwapFlipDeltas({
  fromCol,
  toCol,
  fromColRect,
  toColRect,
}: TableColSwapFlipInput): TableColSwapFlipResult {
  if (fromCol === toCol) {
    return { movedDeltaX: 0, neighborDeltaX: 0 };
  }
  const movingRight = toCol > fromCol;
  if (movingRight) {
    // 交换后：fromColRect 在左（原 toCol 邻列），toColRect 在右（原 fromCol 移动列）
    const gap = Math.max(0, toColRect.left - fromColRect.right);
    const movedDeltaX = Math.round((fromColRect.left - toColRect.left) * 10) / 10;
    const neighborDeltaX = Math.round((toColRect.width + gap) * 10) / 10;
    return { movedDeltaX, neighborDeltaX };
  }
  // movingLeft: 交换后：toColRect 在左（原 fromCol 移动列），fromColRect 在右（原 toCol 邻列）
  const gap = Math.max(0, fromColRect.left - toColRect.right);
  const movedDeltaX = Math.round((fromColRect.width + gap) * 10) / 10;
  const neighborDeltaX = Math.round((toColRect.left - fromColRect.left) * 10) / 10;
  return { movedDeltaX, neighborDeltaX };
}

/**
 * 计算新增列或删除列时，各受影响列的水平位移动效计划。
 */
export function computeTableColShiftPlan({
  kind,
  targetColIdx,
  colCount,
  insertedWidthPx,
  deletedWidthPx,
  fallbackWidthPx,
}: TableColShiftPlanInput): TableColShiftEntry[] {
  if (colCount <= 0 || targetColIdx < 0) return [];
  const measuredWidthPx =
    kind === 'delete'
      ? deletedWidthPx && deletedWidthPx > 0
        ? deletedWidthPx
        : insertedWidthPx
      : insertedWidthPx;
  const shiftMag = Math.max(
    16,
    Math.min(480, Math.round(measuredWidthPx && measuredWidthPx > 0 ? measuredWidthPx : fallbackWidthPx))
  );
  const entries: TableColShiftEntry[] = [];

  if (kind === 'insert') {
    if (targetColIdx < colCount) {
      entries.push({ colIdx: targetColIdx, deltaX: -10, isNewCell: true });
    }
    for (let c = targetColIdx + 1; c < colCount; c++) {
      entries.push({ colIdx: c, deltaX: -shiftMag, isNewCell: false });
    }
    return entries;
  }

  // delete: targetColIdx 及右侧列向左收拢补位
  for (let c = targetColIdx; c < colCount; c++) {
    entries.push({ colIdx: c, deltaX: shiftMag, isNewCell: false });
  }
  return entries;
}

export function buildTableAlignActionSnapshot(params: {
  startLineIdx: number;
  endLineIdx: number;
  separatorLineIdx: number;
  colIdx: number;
  prevAlign: TableColumnAlign;
  nextAlign: TableColumnAlign;
  timestamp: number;
}): PushActionSnapshot | null {
  if (params.prevAlign === params.nextAlign) return null;
  const nextEndLineIdx =
    params.separatorLineIdx === -1 ? params.endLineIdx + 1 : params.endLineIdx;
  return {
    type: 'table-align',
    lineIdx: params.startLineIdx,
    endLineIdx: nextEndLineIdx,
    colIdx: params.colIdx,
    tableAlignFrom: params.prevAlign,
    tableAlignTo: params.nextAlign,
    timestamp: params.timestamp,
  };
}

export function buildTableColSwapActionSnapshot(params: {
  startLineIdx: number;
  endLineIdx: number;
  fromCol: number;
  direction: 'left' | 'right';
  colCount: number;
  timestamp: number;
}): PushActionSnapshot | null {
  const toCol = params.direction === 'left' ? params.fromCol - 1 : params.fromCol + 1;
  if (toCol < 0 || toCol >= params.colCount) return null;
  return {
    type: 'table-col-swap',
    lineIdx: params.startLineIdx,
    endLineIdx: params.endLineIdx,
    colIdx: params.fromCol,
    targetColIdx: toCol,
    direction: params.direction,
    timestamp: params.timestamp,
  };
}

export interface RunTableEditMotionParams<TPre extends HTMLElement = HTMLElement> {
  action: PushActionSnapshot;
  preEl: TPre;
  getLineDomElement: (preEl: TPre, lineIdx: number) => HTMLElement | null;
  curLineCount: number;
  exactLineHeightPx: number;
  fontSize: number;
  animDurationScale: number;
  reducedMotion: boolean;
  viewportEndIdx: number;
}

function resolvePulseAccentColor(preEl: HTMLElement): string {
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const raw = window.getComputedStyle(preEl).getPropertyValue('--accent-primary-soft').trim();
    if (raw) return raw;
  }
  return 'rgba(168, 199, 250, 0.16)';
}

function trackAnim(
  anims: Animation[],
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions
) {
  if (typeof el.animate !== 'function') return;
  try {
    const anim = el.animate(keyframes, options);
    anims.push(anim);
  } catch {
    // 忽略非标准 DOM 环境或未挂载节点的动画异常
  }
}

/**
 * 为已落位的表格行或单元格播放克制的轻脉冲高亮（不改变几何尺寸，结束后自动还原）。
 */
export function playTableLandingPulse(params: {
  elements: HTMLElement[];
  accentColor: string;
  durationMs: number;
  reducedMotion: boolean;
  delayMs?: number;
  anims: Animation[];
}): void {
  const { elements, accentColor, durationMs, reducedMotion, delayMs = 0, anims } = params;
  if (elements.length === 0) return;

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (reducedMotion) {
      trackAnim(
        anims,
        el,
        [{ opacity: 0.84 }, { opacity: 1 }],
        { duration: durationMs, easing: 'ease-out', delay: delayMs }
      );
    } else {
      trackAnim(
        anims,
        el,
        [
          { backgroundColor: accentColor },
          { backgroundColor: accentColor, offset: 0.25 },
          { backgroundColor: 'transparent' },
        ],
        { duration: durationMs, easing: TABLE_MOTION_EASING, delay: delayMs }
      );
    }
  }
}

/**
 * 执行表格编辑模式下的 FLIP 与过渡动效：
 * - 严格先批量读取几何矩形、再批量发起纯合成层 WAAPI 动画；
 * - 不使用 `fill: 'forwards'`，确保动画结束或被取消时零内联 `transform` 残留；
 * - 返回全部活跃 `Animation` 句柄供下次光标测量前即时取消。
 */
export function runTableEditMotion<TPre extends HTMLElement = HTMLElement>(
  params: RunTableEditMotionParams<TPre>
): Animation[] {
  const {
    action,
    preEl,
    getLineDomElement,
    curLineCount,
    exactLineHeightPx,
    fontSize,
    animDurationScale,
    reducedMotion,
    viewportEndIdx,
  } = params;

  if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') {
    return [];
  }

  const anims: Animation[] = [];
  const accentColor = resolvePulseAccentColor(preEl);
  const startLine = Math.max(0, action.lineIdx);
  const endLine = Math.min(curLineCount - 1, action.endLineIdx ?? action.lineIdx);

  if (action.type === 'table-align') {
    const colIdx = action.colIdx ?? 0;
    const prevAlign = action.tableAlignFrom ?? 'left';
    const nextAlign = action.tableAlignTo ?? 'left';
    const dur = computeTableMotionDuration(210, animDurationScale, reducedMotion);
    const pulseDur = computeTableMotionDuration(340, animDurationScale, reducedMotion);

    // 批量读取阶段
    const tasks: { cellEl: HTMLElement; contentEl: HTMLElement | null; deltaX: number }[] = [];
    for (let r = startLine; r <= endLine; r++) {
      const lineDiv = getLineDomElement(preEl, r);
      if (!lineDiv) continue;
      const cellEl = lineDiv.querySelector<HTMLElement>(
        `.md-table-cell-align[data-table-col="${colIdx}"]:not([data-table-cell-role="sep"])`
      );
      if (!cellEl) continue;
      const contentEl = cellEl.querySelector<HTMLElement>('[data-table-cell-content="true"]');
      let deltaX = 0;
      if (!reducedMotion && contentEl) {
        const cs = typeof window !== 'undefined' ? window.getComputedStyle(cellEl) : null;
        const padLeft = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
        const padRight = cs ? parseFloat(cs.paddingRight) || 0 : 0;
        const cellInnerWidth = Math.max(0, cellEl.clientWidth - padLeft - padRight);
        const contentWidth = contentEl.getBoundingClientRect().width;
        deltaX = computeTableAlignFlipDelta({
          prevAlign,
          nextAlign,
          cellInnerWidth,
          contentWidth,
        });
      }
      tasks.push({ cellEl, contentEl, deltaX });
    }

    // 批量写入阶段
    const pulseCells: HTMLElement[] = [];
    for (let i = 0; i < tasks.length; i++) {
      const { cellEl, contentEl, deltaX } = tasks[i];
      pulseCells.push(cellEl);
      if (!reducedMotion && contentEl && Math.abs(deltaX) >= 0.5) {
        trackAnim(
          anims,
          contentEl,
          [
            { transform: `translate3d(${deltaX}px, 0, 0)` },
            { transform: 'translate3d(0px, 0, 0)' },
          ],
          { duration: dur, easing: TABLE_MOTION_EASING }
        );
      }
    }
    playTableLandingPulse({
      elements: pulseCells,
      accentColor,
      durationMs: pulseDur,
      reducedMotion,
      anims,
    });
    return anims;
  }

  if (action.type === 'table-col-swap') {
    const fromCol = action.colIdx ?? 0;
    const toCol = action.targetColIdx ?? fromCol;
    const dur = computeTableMotionDuration(220, animDurationScale, reducedMotion);
    const pulseDur = computeTableMotionDuration(360, animDurationScale, reducedMotion);

    const rowTasks: {
      movedCell: HTMLElement;
      neighborCell: HTMLElement;
      movedDeltaX: number;
      neighborDeltaX: number;
    }[] = [];

    for (let r = startLine; r <= endLine; r++) {
      const lineDiv = getLineDomElement(preEl, r);
      if (!lineDiv) continue;
      const movedCell = lineDiv.querySelector<HTMLElement>(
        `.md-table-cell-align[data-table-col="${toCol}"]`
      );
      const neighborCell = lineDiv.querySelector<HTMLElement>(
        `.md-table-cell-align[data-table-col="${fromCol}"]`
      );
      if (!movedCell || !neighborCell) continue;
      const movedRect = movedCell.getBoundingClientRect();
      const neighborRect = neighborCell.getBoundingClientRect();
      const { movedDeltaX, neighborDeltaX } = computeTableColSwapFlipDeltas({
        fromCol,
        toCol,
        fromColRect: neighborRect,
        toColRect: movedRect,
      });
      rowTasks.push({ movedCell, neighborCell, movedDeltaX, neighborDeltaX });
    }

    const pulseCells: HTMLElement[] = [];
    for (let i = 0; i < rowTasks.length; i++) {
      const { movedCell, neighborCell, movedDeltaX, neighborDeltaX } = rowTasks[i];
      if (movedCell.getAttribute('data-table-cell-role') !== 'sep') {
        pulseCells.push(movedCell);
      }
      if (!reducedMotion) {
        if (Math.abs(movedDeltaX) >= 0.5) {
          trackAnim(
            anims,
            movedCell,
            [
              { transform: `translate3d(${movedDeltaX}px, 0, 0)` },
              { transform: 'translate3d(0px, 0, 0)' },
            ],
            { duration: dur, easing: TABLE_MOTION_EASING }
          );
        }
        if (Math.abs(neighborDeltaX) >= 0.5) {
          trackAnim(
            anims,
            neighborCell,
            [
              { transform: `translate3d(${neighborDeltaX}px, 0, 0)`, opacity: 0.82 },
              { transform: 'translate3d(0px, 0, 0)', opacity: 1 },
            ],
            { duration: dur, easing: TABLE_MOTION_EASING }
          );
        }
      }
    }
    playTableLandingPulse({
      elements: pulseCells,
      accentColor,
      durationMs: pulseDur,
      reducedMotion,
      anims,
    });
    return anims;
  }

  if (action.type === 'table-row-insert') {
    const dur = computeTableMotionDuration(195, animDurationScale, reducedMotion);
    const pulseDur = computeTableMotionDuration(360, animDurationScale, reducedMotion);
    const newRowDiv = getLineDomElement(preEl, startLine);
    const newRowMotion =
      newRowDiv?.querySelector<HTMLElement>('[data-line-motion="true"]') ||
      newRowDiv?.querySelector<HTMLElement>('[data-line-visual="true"]');
    const newRowCells = newRowDiv
      ? Array.from(newRowDiv.querySelectorAll<HTMLElement>('.md-table-cell-align'))
      : [];

    const measuredNewRowHeight = newRowDiv
      ? newRowDiv.offsetHeight || Math.round(newRowDiv.getBoundingClientRect().height)
      : 0;
    const rowShiftPx =
      measuredNewRowHeight > 0 ? Math.round(measuredNewRowHeight) : Math.round(exactLineHeightPx);

    const belowMotions: HTMLElement[] = [];
    if (!reducedMotion) {
      const maxIdx = Math.min(curLineCount - 1, Math.max(viewportEndIdx + 8, startLine + 40));
      for (let r = startLine + 1; r <= maxIdx; r++) {
        const div = getLineDomElement(preEl, r);
        const ml =
          div?.querySelector<HTMLElement>('[data-line-motion="true"]') ||
          div?.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (ml) belowMotions.push(ml);
      }
    }

    if (newRowMotion) {
      if (reducedMotion) {
        trackAnim(anims, newRowMotion, [{ opacity: 0.6 }, { opacity: 1 }], {
          duration: dur,
          easing: 'ease-out',
        });
      } else {
        trackAnim(
          anims,
          newRowMotion,
          [
            { opacity: 0, transform: 'translate3d(0, -6px, 0) scaleY(0.96)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0) scaleY(1)' },
          ],
          { duration: dur, easing: TABLE_MOTION_EASING }
        );
      }
    }
    for (let i = 0; i < belowMotions.length; i++) {
      trackAnim(
        anims,
        belowMotions[i],
        [
          { transform: `translate3d(0, ${-rowShiftPx}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: dur, easing: TABLE_MOTION_EASING }
      );
    }
    playTableLandingPulse({
      elements: newRowCells,
      accentColor,
      durationMs: pulseDur,
      reducedMotion,
      anims,
    });
    return anims;
  }

  if (action.type === 'table-row-delete') {
    const dur = computeTableMotionDuration(185, animDurationScale, reducedMotion);
    const wasRemoved = (action.linesAdded ?? -1) < 0;
    const focusDiv = getLineDomElement(preEl, startLine);
    const focusCells = focusDiv
      ? Array.from(
          focusDiv.querySelectorAll<HTMLElement>(
            '.md-table-cell-align:not([data-table-cell-role="sep"])'
          )
        )
      : [];

    if (!reducedMotion && wasRemoved) {
      const rowShiftPx =
        action.deletedRowHeightPx && action.deletedRowHeightPx > 0
          ? Math.round(action.deletedRowHeightPx)
          : Math.round(exactLineHeightPx);
      const maxIdx = Math.min(curLineCount - 1, Math.max(viewportEndIdx + 8, startLine + 40));
      const shiftedMotions: HTMLElement[] = [];
      for (let r = startLine; r <= maxIdx; r++) {
        const div = getLineDomElement(preEl, r);
        const ml =
          div?.querySelector<HTMLElement>('[data-line-motion="true"]') ||
          div?.querySelector<HTMLElement>('[data-line-visual="true"]');
        if (ml) shiftedMotions.push(ml);
      }
      for (let i = 0; i < shiftedMotions.length; i++) {
        trackAnim(
          anims,
          shiftedMotions[i],
          [
            { transform: `translate3d(0, ${rowShiftPx}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: dur, easing: TABLE_MOTION_EASING }
        );
      }
    }
    playTableLandingPulse({
      elements: focusCells,
      accentColor,
      durationMs: computeTableMotionDuration(280, animDurationScale, reducedMotion),
      reducedMotion,
      anims,
    });
    return anims;
  }

  if (action.type === 'table-col-insert' || action.type === 'table-col-delete') {
    const kind = action.type === 'table-col-insert' ? 'insert' : 'delete';
    const targetColIdx = action.colIdx ?? 0;
    const dur = computeTableMotionDuration(200, animDurationScale, reducedMotion);
    const pulseDur = computeTableMotionDuration(340, animDurationScale, reducedMotion);
    const fallbackWidthPx = Math.round(fontSize * 3.2);

    const cellTasks: { el: HTMLElement; deltaX: number; isNewCell: boolean }[] = [];
    const pulseCells: HTMLElement[] = [];

    for (let r = startLine; r <= endLine; r++) {
      const lineDiv = getLineDomElement(preEl, r);
      if (!lineDiv) continue;
      const cells = Array.from(lineDiv.querySelectorAll<HTMLElement>('.md-table-cell-align'));
      if (cells.length === 0) continue;
      const targetCell = cells[targetColIdx];
      const insertedWidthPx =
        kind === 'insert' && targetCell ? targetCell.getBoundingClientRect().width : undefined;
      const deletedWidthPx =
        kind === 'delete' && action.deletedColWidthPx && action.deletedColWidthPx > 0
          ? action.deletedColWidthPx
          : undefined;
      const plan = computeTableColShiftPlan({
        kind,
        targetColIdx,
        colCount: cells.length,
        insertedWidthPx,
        deletedWidthPx,
        fallbackWidthPx,
      });
      for (let j = 0; j < plan.length; j++) {
        const entry = plan[j];
        const cellEl = cells[entry.colIdx];
        if (!cellEl) continue;
        cellTasks.push({ el: cellEl, deltaX: entry.deltaX, isNewCell: entry.isNewCell });
        if (
          (entry.isNewCell || (kind === 'delete' && entry.colIdx === targetColIdx)) &&
          cellEl.getAttribute('data-table-cell-role') !== 'sep'
        ) {
          pulseCells.push(cellEl);
        }
      }
    }

    for (let i = 0; i < cellTasks.length; i++) {
      const { el, deltaX, isNewCell } = cellTasks[i];
      if (reducedMotion) {
        if (isNewCell) {
          trackAnim(anims, el, [{ opacity: 0.65 }, { opacity: 1 }], {
            duration: dur,
            easing: 'ease-out',
          });
        }
      } else if (isNewCell) {
        trackAnim(
          anims,
          el,
          [
            { opacity: 0, transform: `translate3d(${deltaX}px, 0, 0) scaleX(0.92)` },
            { opacity: 1, transform: 'translate3d(0px, 0, 0) scaleX(1)' },
          ],
          { duration: dur, easing: TABLE_MOTION_EASING }
        );
      } else {
        trackAnim(
          anims,
          el,
          [
            { transform: `translate3d(${deltaX}px, 0, 0)` },
            { transform: 'translate3d(0px, 0, 0)' },
          ],
          { duration: dur, easing: TABLE_MOTION_EASING }
        );
      }
    }
    playTableLandingPulse({
      elements: pulseCells,
      accentColor,
      durationMs: pulseDur,
      reducedMotion,
      anims,
    });
    return anims;
  }

  if (action.type === 'table-format') {
    const pulseDur = computeTableMotionDuration(320, animDurationScale, reducedMotion);
    for (let r = startLine; r <= endLine; r++) {
      const lineDiv = getLineDomElement(preEl, r);
      if (!lineDiv) continue;
      const cells = Array.from(
        lineDiv.querySelectorAll<HTMLElement>(
          '.md-table-cell-align:not([data-table-cell-role="sep"])'
        )
      );
      const staggerMs = reducedMotion ? 0 : Math.min((r - startLine) * 18, 108);
      playTableLandingPulse({
        elements: cells,
        accentColor,
        durationMs: pulseDur,
        reducedMotion,
        delayMs: staggerMs,
        anims,
      });
    }
    return anims;
  }

  return anims;
}
