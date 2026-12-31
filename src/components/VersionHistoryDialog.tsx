import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BookmarkPlus,
  Check,
  Clock,
  Copy,
  FileDiff,
  FileText,
  History,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteDocSnapshot,
  listDocSnapshots,
  type DocSnapshotLabel,
  type DocSnapshotRecord,
} from '../utils/idbDocStore';
import {
  computeLineDiff,
  formatRelativeSnapshotTime,
  formatSnapshotTimestamp,
} from '../utils/lineDiff';
import { copyTextToClipboard } from '../utils/clipboardHelpers';
import {
  FLOATING_RADIUS_CLASSES,
  UI_TOKEN_CLASSES,
  getSurfaceClass,
} from '../theme';
import { Z_CLASS } from '../constants/zIndex';
import { INSTANT_TRANSITION, useMotionConfig } from '../contexts/MotionConfigContext';
import { SmoothResizeContainer, SmoothSwap, StableLabelSlot, TactileButton } from './MotionPrimitives';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { useFocusTrapAndRestore } from '../hooks/useFocusTrapAndRestore';
import { computeNextVerticalIndex } from '../utils/settingsKeyboardNav';
import { computeNextTabIndex } from '../utils/tabKeyboardNav';
import { resolvePostRemovalFocusIndex } from '../utils/editorOverlayKeyboardNav';

export interface VersionHistoryDialogProps {
  open: boolean;
  docPath: string | null;
  workspaceId: string;
  /** 外部快照版本计数，用于保存/创建里程碑/恢复后自动刷新列表 */
  snapshotRevision: number;
  darkMode: boolean;
  /** 是否开启自动版本快照（默认 true） */
  autoSnapshotEnabled?: boolean;
  /** 自动快照间隔分钟数（默认 5） */
  autoSnapshotIntervalMinutes?: number;
  /** 单文档保留快照上限（默认 30） */
  maxSnapshots?: number;
  onClose: () => void;
  onCreateMilestone: (docPath?: string) => Promise<boolean>;
  onRestoreSnapshot: (docPath: string, snapshot: DocSnapshotRecord) => Promise<boolean>;
  loadCurrentContent: (docPath: string) => Promise<string>;
  showToast: (msg: string) => void;
}

type DetailViewMode = 'diff' | 'preview';

const SNAPSHOT_LABEL_META: Record<
  DocSnapshotLabel,
  { text: string; badgeClass: string; selectedBadgeClass: string }
> = {
  milestone: {
    text: '里程碑',
    badgeClass: 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]',
    selectedBadgeClass: 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]',
  },
  'pre-restore': {
    text: '恢复前备份',
    badgeClass: 'bg-[var(--surface-hover)] text-[var(--accent-warning)]',
    selectedBadgeClass: 'bg-[var(--surface-elevated)] text-[var(--accent-warning)]',
  },
  auto: {
    text: '自动快照',
    badgeClass: 'bg-[var(--surface-hover)] text-[var(--text-secondary)]',
    selectedBadgeClass: 'bg-[var(--surface-elevated)] text-[var(--text-secondary)]',
  },
};

export const VersionHistoryDialog = React.memo(function VersionHistoryDialog({
  open,
  docPath,
  workspaceId,
  snapshotRevision,
  darkMode,
  autoSnapshotEnabled = true,
  autoSnapshotIntervalMinutes = 5,
  maxSnapshots = 30,
  onClose,
  onCreateMilestone,
  onRestoreSnapshot,
  loadCurrentContent,
  showToast,
}: VersionHistoryDialogProps) {
  const {
    reducedMotion,
    uiScrimTransition,
    uiPopoverTransition,
    uiSpring,
  } = useMotionConfig();

  const [snapshots, setSnapshots] = useState<DocSnapshotRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [currentContent, setCurrentContent] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<DetailViewMode>('diff');
  const [creatingMilestone, setCreatingMilestone] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const copyResetTimerRef = useRef<number | null>(null);
  const deleteFocusRafRef = useRef<number | null>(null);
  const snapshotOptionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const snapshotOptionByIdRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const viewModeTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const docName = useMemo(() => {
    if (!docPath) return '';
    return docPath.split('/').pop() || docPath;
  }, [docPath]);

  // 加载快照列表与当前文档正文
  const refreshData = useCallback(async () => {
    if (!open || !docPath) return;
    setLoading(true);
    try {
      const [list, liveText] = await Promise.all([
        listDocSnapshots(docPath, workspaceId),
        loadCurrentContent(docPath),
      ]);
      setSnapshots(list);
      setCurrentContent(liveText);
      setSelectedId((prev) => {
        if (prev && list.some((item) => item.id === prev)) {
          return prev;
        }
        return list[0]?.id ?? null;
      });
    } finally {
      setLoading(false);
    }
  }, [open, docPath, workspaceId, loadCurrentContent]);

  useEffect(() => {
    void refreshData();
  }, [refreshData, snapshotRevision]);

  const isDialogOpen = Boolean(open && docPath);

  useOverlayLayer({
    id: 'version-history-dialog',
    open: isDialogOpen,
    mode: 'modal',
    onClose,
  });

  useFocusTrapAndRestore({
    open: isDialogOpen,
    containerRef: dialogRef,
    overlayId: 'version-history-dialog',
  });

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      if (deleteFocusRafRef.current !== null) {
        window.cancelAnimationFrame(deleteFocusRafRef.current);
        deleteFocusRafRef.current = null;
      }
    };
  }, []);

  const selectedSnapshot = useMemo(
    () => snapshots.find((s) => s.id === selectedId) ?? snapshots[0] ?? null,
    [snapshots, selectedId]
  );

  const selectedSnapshotIndex = useMemo(() => {
    if (!selectedSnapshot) return 0;
    const idx = snapshots.findIndex((s) => s.id === selectedSnapshot.id);
    return idx >= 0 ? idx : 0;
  }, [snapshots, selectedSnapshot]);

  const diffResult = useMemo(() => {
    if (!selectedSnapshot) return null;
    return computeLineDiff(selectedSnapshot.content, currentContent);
  }, [selectedSnapshot, currentContent]);

  const previewLines = useMemo(() => {
    if (!selectedSnapshot) return [];
    return selectedSnapshot.content.replace(/\r\n?/g, '\n').split('\n');
  }, [selectedSnapshot]);

  const handleCreateMilestone = async () => {
    if (!docPath || creatingMilestone) return;
    setCreatingMilestone(true);
    try {
      await onCreateMilestone(docPath);
      await refreshData();
    } finally {
      setCreatingMilestone(false);
    }
  };

  const handleDeleteSnapshot = async (snapshot: DocSnapshotRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    const triggerEl = e.currentTarget as HTMLElement | null;
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const deletedOptionEl = snapshotOptionByIdRef.current.get(snapshot.id) ?? null;
    const wasFocusedInDeletedItem = Boolean(
      activeEl &&
        (activeEl === triggerEl ||
          Boolean(deletedOptionEl?.parentElement?.contains(activeEl)))
    );

    const ok = await deleteDocSnapshot(snapshot.id);
    if (ok) {
      const removedIdx = snapshots.findIndex((item) => item.id === snapshot.id);
      const remaining = snapshots.filter((item) => item.id !== snapshot.id);
      const targetIndex = resolvePostRemovalFocusIndex(removedIdx, remaining.length);
      const targetSnapshotId = targetIndex >= 0 ? remaining[targetIndex]?.id ?? null : null;
      setSnapshots((prev) => prev.filter((item) => item.id !== snapshot.id));
      if (selectedId === snapshot.id) {
        setSelectedId(targetSnapshotId ?? remaining[0]?.id ?? null);
      }
      if (
        wasFocusedInDeletedItem &&
        typeof window !== 'undefined' &&
        typeof window.requestAnimationFrame === 'function'
      ) {
        if (deleteFocusRafRef.current !== null) {
          window.cancelAnimationFrame(deleteFocusRafRef.current);
        }
        // 删除聚焦快照后在下一帧将焦点迁移至相邻快照项，列表已空时安全回落至关闭按钮或弹窗容器
        deleteFocusRafRef.current = window.requestAnimationFrame(() => {
          deleteFocusRafRef.current = null;
          const nextOptionEl =
            (targetSnapshotId ? snapshotOptionByIdRef.current.get(targetSnapshotId) : null) ??
            (targetIndex >= 0 ? snapshotOptionRefs.current[targetIndex] : null);
          if (nextOptionEl?.isConnected) {
            nextOptionEl.focus({ preventScroll: true });
            return;
          }
          if (closeBtnRef.current?.isConnected) {
            closeBtnRef.current.focus({ preventScroll: true });
            return;
          }
          dialogRef.current?.focus({ preventScroll: true });
        });
      }
      showToast('已删除该条本地快照');
    } else {
      showToast('删除快照失败');
    }
  };

  const handleCopySnapshot = async () => {
    if (!selectedSnapshot) return;
    const ok = await copyTextToClipboard(selectedSnapshot.content);
    if (ok) {
      setCopiedId(selectedSnapshot.id);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
      }, 1800);
      showToast('已复制所选快照完整内容');
    } else {
      showToast('复制失败，请检查剪贴板权限');
    }
  };

  const handleRestore = async () => {
    if (!docPath || !selectedSnapshot || restoringId) return;
    setRestoringId(selectedSnapshot.id);
    try {
      const restored = await onRestoreSnapshot(docPath, selectedSnapshot);
      if (restored) {
        await refreshData();
      }
    } finally {
      setRestoringId(null);
    }
  };

  const panelTransition = reducedMotion ? INSTANT_TRANSITION : uiPopoverTransition;
  const springTransition = reducedMotion ? INSTANT_TRANSITION : uiSpring;
  const isCopied = Boolean(selectedSnapshot && copiedId === selectedSnapshot.id);
  const timelineStateKey =
    loading && snapshots.length === 0
      ? 'loading'
      : snapshots.length === 0
      ? 'empty'
      : 'list';

  return (
    <AnimatePresence>
      {open && docPath && (
        <motion.div
          key="version-history-modal-root"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={uiScrimTransition}
          className={`fixed inset-0 ${Z_CLASS.modal} flex items-center justify-center p-4 sm:p-6`}
        >
          {/* 同源轻雾化背景遮罩 */}
          <motion.div
            key="version-history-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={uiScrimTransition}
            onClick={onClose}
            className={`fixed inset-0 ${getSurfaceClass('scrim', darkMode)}`}
          />

          {/* 主浮窗容器 */}
          <motion.div
            key="version-history-panel"
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="文档本地版本历史"
            data-testid="version-history-dialog"
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.96, y: 10 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.96, y: 6 }
            }
            transition={panelTransition}
            onClick={(e) => e.stopPropagation()}
            className={`relative z-10 w-full max-w-5xl max-h-[84vh] flex flex-col overflow-hidden outline-none ${FLOATING_RADIUS_CLASSES.panel} ${getSurfaceClass('panel', darkMode)}`}
          >
            {/* 顶部标题栏 */}
            <div className="shrink-0 flex items-center justify-between gap-4 px-5 pt-4 pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
                  <History className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold tracking-tight truncate">
                      本地版本历史
                    </h2>
                    <span
                      data-testid="version-history-count-badge"
                      className="text-[11px] font-editorial-mono tabular-nums px-2 py-0.5 rounded-full bg-[var(--surface-input-subtle)] text-[var(--text-muted)] shrink-0"
                    >
                      {snapshots.length} / {maxSnapshots}
                    </span>
                  </div>
                  <p className="text-[11px] font-editorial-mono truncate text-[var(--text-muted)] mt-0.5">
                    {docName} · {docPath}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <TactileButton
                  type="button"
                  disabled={creatingMilestone}
                  onClick={() => void handleCreateMilestone()}
                  data-testid="version-history-create-milestone"
                  className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${UI_TOKEN_CLASSES.controlButton}`}
                >
                  <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <StableLabelSlot
                    activeKey={creatingMilestone ? 'creating' : 'idle'}
                    label={creatingMilestone ? '正在创建…' : '创建里程碑'}
                    reserveLabels={['创建里程碑', '正在创建…']}
                  />
                </TactileButton>
                <TactileButton
                  ref={closeBtnRef}
                  type="button"
                  onClick={onClose}
                  aria-label="关闭版本历史浮窗"
                  data-testid="version-history-close"
                  className="p-1.5 rounded-full hover:bg-[var(--surface-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </TactileButton>
              </div>
            </div>

            {/* 主体内容区：使用 SmoothResizeContainer 实现加载/切换时的平滑尺寸过渡 */}
            <SmoothResizeContainer
              axis="height"
              minHeight={360}
              maxHeight={620}
              className="flex-1 min-h-0"
              contentClassName="h-full"
            >
              <div className="flex flex-col md:flex-row gap-3 px-5 pb-5 h-[min(64vh,580px)] min-h-[360px]">
                {/* 左侧：时间轴快照列表 */}
                <aside
                  aria-label="版本快照侧栏"
                  className="w-full md:w-72 shrink-0 flex flex-col rounded-lg bg-[var(--surface-input-subtle)] p-2 overflow-hidden max-h-48 md:max-h-none"
                >
                  <div className="px-2 py-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--text-muted)] shrink-0">
                    <span>时间轴快照</span>
                    <span className="tabular-nums" data-testid="version-history-retention-hint">
                      保留最近 {maxSnapshots} 条
                    </span>
                  </div>

                  <motion.div
                    layoutScroll
                    role="listbox"
                    aria-label="版本快照时间轴"
                    className="flex-1 overflow-y-auto space-y-1 pr-0.5"
                    data-testid="version-history-timeline"
                  >
                    <SmoothSwap
                      swapKey={timelineStateKey}
                      as="div"
                      y={4}
                      scale={0.995}
                      className="space-y-1"
                    >
                      {timelineStateKey === 'loading' ? (
                        <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                          正在读取本地快照…
                        </div>
                      ) : timelineStateKey === 'empty' ? (
                        <div className="py-10 px-3 text-center space-y-3">
                          <Clock className="w-6 h-6 mx-auto text-[var(--text-muted)] opacity-60" />
                          <div className="text-xs text-[var(--text-secondary)]">
                            该文档暂无本地版本快照
                          </div>
                          <p
                            data-testid="version-history-empty-hint"
                            className="text-[11px] leading-relaxed text-[var(--text-muted)]"
                          >
                            {autoSnapshotEnabled
                              ? `保存文档或间隔 ${autoSnapshotIntervalMinutes} 分钟编辑后将自动静默归档，也可以立即手动创建一个里程碑快照。`
                              : '自动快照当前已关闭，你仍可以随时手动创建里程碑快照并回溯恢复既有版本。'}
                          </p>
                        </div>
                      ) : (
                        <AnimatePresence mode="popLayout" initial={false}>
                          {snapshots.map((snap, idx) => {
                            const isSelected = selectedSnapshot?.id === snap.id;
                            const olderSnap = snapshots[idx + 1] ?? null;
                            const charDelta = olderSnap
                              ? snap.charCount - olderSnap.charCount
                              : null;
                            const labelMeta = SNAPSHOT_LABEL_META[snap.label];

                            return (
                              <motion.div
                                key={snap.id}
                                layout={reducedMotion ? false : 'position'}
                                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                                transition={springTransition}
                                className="group relative"
                              >
                                <div
                                  ref={(el) => {
                                    snapshotOptionRefs.current[idx] = el;
                                    if (el) {
                                      snapshotOptionByIdRef.current.set(snap.id, el);
                                    } else {
                                      snapshotOptionByIdRef.current.delete(snap.id);
                                    }
                                  }}
                                  role="option"
                                  aria-selected={isSelected}
                                  tabIndex={idx === selectedSnapshotIndex ? 0 : -1}
                                  data-testid="version-history-item"
                                  data-selected={isSelected ? 'true' : 'false'}
                                  onClick={() => setSelectedId(snap.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setSelectedId(snap.id);
                                      return;
                                    }
                                    const nextIdx = computeNextVerticalIndex(
                                      idx,
                                      snapshots.length,
                                      e.key
                                    );
                                    if (nextIdx < 0) return;
                                    e.preventDefault();
                                    const targetSnap = snapshots[nextIdx];
                                    if (targetSnap) {
                                      setSelectedId(targetSnap.id);
                                      snapshotOptionRefs.current[nextIdx]?.focus();
                                    }
                                  }}
                                  className={`relative rounded-lg px-2.5 py-2 transition-colors cursor-pointer select-none ${
                                    isSelected
                                      ? 'text-[var(--text-primary)]'
                                      : 'hover:bg-[var(--surface-hover)] text-[var(--text-secondary)]'
                                  }`}
                                >
                                  {isSelected && (
                                    <motion.div
                                      layoutId={reducedMotion ? undefined : 'versionHistoryActiveSnapshot'}
                                      transition={springTransition}
                                      className="absolute inset-0 rounded-lg bg-[var(--accent-primary-soft)] pointer-events-none"
                                    />
                                  )}
                                  <div className="relative z-10 flex items-center justify-between gap-1.5 pr-6">
                                    <span
                                      className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[11px] font-medium ${
                                        isSelected
                                          ? labelMeta.selectedBadgeClass
                                          : labelMeta.badgeClass
                                      }`}
                                    >
                                      {labelMeta.text}
                                    </span>
                                    <span
                                      className={`text-[11px] tabular-nums ${
                                        isSelected
                                          ? 'text-[var(--text-secondary)]'
                                          : 'text-[var(--text-muted)]'
                                      }`}
                                    >
                                      {formatRelativeSnapshotTime(snap.createdAt)}
                                    </span>
                                  </div>

                                  <div className="relative z-10 mt-1.5 flex items-center justify-between gap-2 text-[11px] font-editorial-mono tabular-nums">
                                    <span
                                      className={`truncate ${
                                        isSelected
                                          ? 'text-[var(--text-secondary)]'
                                          : 'text-[var(--text-muted)]'
                                      }`}
                                    >
                                      {formatSnapshotTimestamp(snap.createdAt)}
                                    </span>
                                    <span className="shrink-0 text-[var(--text-secondary)]">
                                      {snap.charCount.toLocaleString()} 字
                                      {charDelta !== null && charDelta !== 0 && (
                                        <span
                                          className={`ml-1 ${
                                            charDelta > 0
                                              ? 'text-[var(--accent-success)]'
                                              : 'text-[var(--accent-danger)]'
                                          }`}
                                        >
                                          {charDelta > 0 ? `+${charDelta}` : charDelta}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                </div>
                                <TactileButton
                                  type="button"
                                  aria-label="删除此快照"
                                  title="删除此快照"
                                  onClick={(e) => void handleDeleteSnapshot(snap, e)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.stopPropagation();
                                    }
                                  }}
                                  className="absolute top-1.5 right-1.5 z-10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 rounded-full hover:bg-[var(--accent-danger-soft)] text-[var(--text-muted)] hover:text-[var(--accent-danger)] transition-opacity cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </TactileButton>
                              </motion.div>
                            );
                          })}
                        </AnimatePresence>
                      )}
                    </SmoothSwap>
                  </motion.div>
                </aside>

                {/* 右侧：行级差异对比 / 完整只读预览 */}
                <section className="flex-1 min-w-0 flex flex-col rounded-lg bg-[var(--surface-input-subtle)] overflow-hidden">
                  {/* 右侧顶部操作栏 */}
                  <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      {/* 分段模式切换 */}
                      <div
                        role="tablist"
                        aria-label="版本查看模式"
                        className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-[var(--surface-control)]"
                      >
                        {(
                          [
                            { id: 'diff', label: '行级差异对比', icon: FileDiff },
                            { id: 'preview', label: '完整只读预览', icon: FileText },
                          ] as const
                        ).map((tab, tabIdx, tabList) => {
                          const active = viewMode === tab.id;
                          const Icon = tab.icon;
                          return (
                            <TactileButton
                              key={tab.id}
                              ref={(el) => {
                                viewModeTabRefs.current[tabIdx] = el;
                              }}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              tabIndex={active ? 0 : -1}
                              data-testid={`version-history-mode-${tab.id}`}
                              onClick={() => setViewMode(tab.id)}
                              onKeyDown={(e) => {
                                const nextIdx = computeNextTabIndex(
                                  tabIdx,
                                  tabList.length,
                                  e.key
                                );
                                if (nextIdx < 0) return;
                                e.preventDefault();
                                const nextTab = tabList[nextIdx];
                                if (nextTab) {
                                  setViewMode(nextTab.id);
                                  viewModeTabRefs.current[nextIdx]?.focus();
                                }
                              }}
                              className={`relative inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer select-none ${
                                active
                                  ? 'text-[var(--accent-on-primary)]'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {active &&
                                (reducedMotion ? (
                                  <span
                                    data-segmented-pill="static"
                                    className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                                  />
                                ) : (
                                  <motion.span
                                    data-segmented-pill="animated"
                                    layoutId="versionHistoryViewModePill"
                                    transition={springTransition}
                                    className="absolute inset-0 rounded-full bg-[var(--accent-primary)]"
                                  />
                                ))}
                              <Icon className="relative z-10 w-3.5 h-3.5" />
                              <span className="relative z-10">{tab.label}</span>
                            </TactileButton>
                          );
                        })}
                      </div>

                      {/* 差异统计徽章 */}
                      {selectedSnapshot && diffResult && (
                        <div
                          className="inline-flex items-center gap-1.5 text-[11px] font-editorial-mono tabular-nums"
                          data-testid="version-history-diff-stats"
                        >
                          <span className="px-2 py-0.5 rounded-full bg-[var(--accent-success-soft)] text-[var(--accent-success)]">
                            +{diffResult.addedCount}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[var(--accent-danger-soft)] text-[var(--accent-danger)]">
                            -{diffResult.removedCount}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* 复制与一键恢复 */}
                    {selectedSnapshot && (
                      <div className="flex items-center gap-2">
                        <TactileButton
                          type="button"
                          onClick={() => void handleCopySnapshot()}
                          data-testid="version-history-copy"
                          className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${UI_TOKEN_CLASSES.controlButton}`}
                        >
                          <SmoothSwap swapKey={isCopied ? 'copied' : 'copy'} className="inline-flex">
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-[var(--accent-success)]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </SmoothSwap>
                          <StableLabelSlot
                            activeKey={isCopied ? 'copied' : 'copy'}
                            label={isCopied ? '已复制' : '复制快照内容'}
                            reserveLabels={['复制快照内容', '已复制']}
                          />
                        </TactileButton>

                        <TactileButton
                          type="button"
                          disabled={restoringId !== null}
                          onClick={() => void handleRestore()}
                          data-testid="version-history-restore"
                          title="恢复前将自动备份当前文档为一条新快照，确保零误操作风险"
                          className={`inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs font-medium transition-opacity cursor-pointer hover:opacity-90 disabled:opacity-50 ${UI_TOKEN_CLASSES.primaryButton}`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <StableLabelSlot
                            activeKey={restoringId === selectedSnapshot.id ? 'restoring' : 'idle'}
                            label={
                              restoringId === selectedSnapshot.id
                                ? '正在恢复…'
                                : '恢复为当前内容'
                            }
                            reserveLabels={['恢复为当前内容', '正在恢复…']}
                          />
                        </TactileButton>
                      </div>
                    )}
                  </div>

                  {/* 右侧内容滚动区 */}
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label={
                      viewMode === 'diff'
                        ? '版本行级差异对比内容'
                        : '版本快照完整只读预览'
                    }
                    className="flex-1 min-h-0 overflow-y-auto px-3.5 pb-3.5 rounded-b-lg focus-ring-inset"
                  >
                    {!selectedSnapshot ? (
                      <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-xs text-[var(--text-muted)]">
                        <FileDiff className="w-7 h-7 opacity-40" />
                        <span>请选择左侧快照查看差异对比或全文预览</span>
                      </div>
                    ) : (
                      <SmoothSwap
                        swapKey={`${selectedSnapshot.id}-${viewMode}`}
                        as="div"
                        scale={0.995}
                        y={4}
                        className="h-full"
                      >
                        {viewMode === 'diff' && diffResult ? (
                          <div className="space-y-2" data-testid="version-history-diff-view">
                            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--surface-hover)] text-[11px] text-[var(--text-muted)]">
                              <span>
                                对比方向：所选快照（{formatSnapshotTimestamp(selectedSnapshot.createdAt)}）→ 当前文档
                              </span>
                              {diffResult.truncatedFallback && (
                                <span className="text-[var(--accent-warning)]">
                                  超大文档已自动切换快速线性比对
                                </span>
                              )}
                            </div>

                            {diffResult.addedCount === 0 && diffResult.removedCount === 0 && (
                              <div className="px-3 py-2 rounded-lg bg-[var(--accent-primary-soft)] text-[var(--accent-primary)] text-xs">
                                该快照与当前文档正文完全一致，无行级差异。
                              </div>
                            )}

                            <div className="rounded-lg overflow-hidden font-editorial-mono text-xs leading-relaxed">
                              {diffResult.rows.map((row, idx) => {
                                const isAdd = row.type === 'add';
                                const isRemove = row.type === 'remove';
                                const rowBg = isAdd
                                  ? 'bg-[var(--accent-success-soft)]'
                                  : isRemove
                                  ? 'bg-[var(--accent-danger-soft)]'
                                  : '';
                                const markerCls = isAdd
                                  ? 'text-[var(--accent-success)] font-semibold'
                                  : isRemove
                                  ? darkMode
                                    ? 'text-[var(--accent-danger)] font-semibold'
                                    : 'text-[#B31412] font-semibold'
                                  : 'text-[var(--text-muted)]';
                                const lineNumCls =
                                  isAdd || isRemove
                                    ? 'text-[var(--text-secondary)]'
                                    : 'text-[var(--text-muted)]';
                                const textCls =
                                  isAdd || isRemove
                                    ? 'text-[var(--text-primary)]'
                                    : 'text-[var(--text-secondary)]';

                                return (
                                  <div
                                    key={`${row.type}-${row.oldLineNumber ?? 'n'}-${row.newLineNumber ?? 'n'}-${idx}`}
                                    className={`flex items-start px-2 py-0.5 ${rowBg}`}
                                  >
                                    <span
                                      className={`w-9 shrink-0 text-right pr-2 select-none tabular-nums text-[11px] ${lineNumCls}`}
                                    >
                                      {row.oldLineNumber ?? ''}
                                    </span>
                                    <span
                                      className={`w-9 shrink-0 text-right pr-2 select-none tabular-nums text-[11px] ${lineNumCls}`}
                                    >
                                      {row.newLineNumber ?? ''}
                                    </span>
                                    <span
                                      className={`w-4 shrink-0 select-none text-center ${markerCls}`}
                                    >
                                      {isAdd ? '+' : isRemove ? '−' : ' '}
                                    </span>
                                    <span
                                      className={`flex-1 whitespace-pre-wrap break-words ${textCls}`}
                                    >
                                      {row.text.length > 0 ? row.text : '\u00A0'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div
                            className="rounded-lg font-editorial-mono text-xs leading-relaxed"
                            data-testid="version-history-preview-view"
                          >
                            {previewLines.map((line, idx) => (
                              <div
                                key={idx}
                                className="flex items-start px-2 py-0.5 hover:bg-[var(--surface-hover)] rounded"
                              >
                                <span className="w-10 shrink-0 text-right pr-3 select-none tabular-nums text-[11px] text-[var(--text-muted)]">
                                  {idx + 1}
                                </span>
                                <span className="flex-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                                  {line.length > 0 ? line : '\u00A0'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </SmoothSwap>
                    )}
                  </div>
                </section>
              </div>
            </SmoothResizeContainer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
