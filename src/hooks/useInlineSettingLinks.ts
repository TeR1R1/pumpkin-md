import { useCallback, useMemo, useRef } from 'react';
import type { InlineSettingSnapshot } from '../utils/inlineSettingLinks';
import type { EditorStateAndPrefs } from './useEditorStateAndPrefs';
import type { WorkspaceSyncState } from './useWorkspaceSync';
import type { VersionHistoryState } from './useVersionHistory';

const INLINE_PROTOCOL_PREFIX_RE = /(?:setting|action):/i;

/**
 * 轻量特征预检：判断文档正文是否可能包含内嵌 `setting:` 或 `action:` 协议前缀。
 * 不含协议前缀的普通文档可直接向渲染器传递 `undefined` 作为有效设置快照，
 * 避免 31 键全局设置变化击穿主编辑器、分屏侧栏与阅读模式整屏渲染缓存。
 */
export function hasInlineProtocolPrefix(content: string | undefined | null): boolean {
  if (!content) return false;
  return INLINE_PROTOCOL_PREFIX_RE.test(content);
}

/**
 * 按文档内容门控内嵌设置快照：不含 `setting:` / `action:` 前缀时返回 `undefined`。
 */
export function resolveEffectiveInlineSettingSnapshot(
  content: string | undefined | null,
  snapshot: InlineSettingSnapshot | undefined
): InlineSettingSnapshot | undefined {
  if (!snapshot) return undefined;
  return hasInlineProtocolPrefix(content) ? snapshot : undefined;
}

export interface InlineSettingLinksHookDeps {
  editorState: EditorStateAndPrefs;
  workspaceSync: WorkspaceSyncState;
  versionHistory: VersionHistoryState;
  openExcerptCardStudioRef?: { current: (() => void) | null };
}

/**
 * 构建文本内嵌 `setting:` / `action:` 协议所需的实时状态快照与稳定执行器。
 * 协议执行器 `inlineSettingExecutor` 采用按需动态导入，零主包体积负担。
 */
export function useInlineSettingLinks({
  editorState,
  workspaceSync,
  versionHistory,
  openExcerptCardStudioRef,
}: InlineSettingLinksHookDeps) {
  const inlineSettingSnapshot = useMemo<InlineSettingSnapshot>(
    () => ({
      darkMode: editorState.darkMode,
      themeMode: editorState.themeMode,
      colorPreset: editorState.colorPreset,
      fontStyle: editorState.fontStyle,
      focusMode: editorState.focusMode,
      expFocusDimming: editorState.expFocusDimming,
      expSentenceFocus: editorState.expSentenceFocus,
      expTypewriterScroll: editorState.expTypewriterScroll,
      zenWidth: editorState.zenWidth,
      showLineNumbers: editorState.showLineNumbers,
      showOutlineRail: editorState.showOutlineRail,
      liveMarkdown: editorState.liveMarkdown,
      readableMdMode: editorState.readableMdMode,
      wordWrap: editorState.wordWrap,
      tableVisualStyle: editorState.tableVisualStyle,
      codeBlockStyle: editorState.codeBlockStyle,
      quoteBlockStyle: editorState.quoteBlockStyle,
      animPreset: editorState.animPreset,
      reducedMotion: editorState.reducedMotion,
      osReducedMotion: editorState.prefersReducedMotion,
      expSplitView: editorState.expSplitView,
      expKeySound: editorState.expKeySound,
      expSoundscapeResonator: editorState.expSoundscapeResonator,
      expProseCadenceSpectrometer: editorState.expProseCadenceSpectrometer,
      expWritingHeatmapMatrix: editorState.expWritingHeatmapMatrix,
      expWordGoalVial: editorState.expWordGoalVial,
      expFocusPrism: editorState.expFocusPrism,
      expWikilinkAstrolabe: editorState.expWikilinkAstrolabe,
      expWikilinkPreview: editorState.expWikilinkPreview,
      expLongSentenceHint: editorState.expLongSentenceHint,
      expPushAnim: editorState.expPushAnim,
      expSmoothCaret: editorState.expSmoothCaret,
      expOpticalSlideProjector: editorState.expOpticalSlideProjector,
      expExcerptCardStudio: editorState.expExcerptCardStudio,
      showMermaidDiagrams: editorState.showMermaidDiagrams,
      showWikilinkEmbeds: editorState.showWikilinkEmbeds,
    }),
    [
      editorState.darkMode,
      editorState.themeMode,
      editorState.colorPreset,
      editorState.fontStyle,
      editorState.focusMode,
      editorState.expFocusDimming,
      editorState.expSentenceFocus,
      editorState.expTypewriterScroll,
      editorState.zenWidth,
      editorState.showLineNumbers,
      editorState.showOutlineRail,
      editorState.liveMarkdown,
      editorState.readableMdMode,
      editorState.wordWrap,
      editorState.tableVisualStyle,
      editorState.codeBlockStyle,
      editorState.quoteBlockStyle,
      editorState.animPreset,
      editorState.reducedMotion,
      editorState.prefersReducedMotion,
      editorState.expSplitView,
      editorState.expKeySound,
      editorState.expSoundscapeResonator,
      editorState.expProseCadenceSpectrometer,
      editorState.expWritingHeatmapMatrix,
      editorState.expWordGoalVial,
      editorState.expFocusPrism,
      editorState.expWikilinkAstrolabe,
      editorState.expWikilinkPreview,
      editorState.expLongSentenceHint,
      editorState.expPushAnim,
      editorState.expSmoothCaret,
      editorState.expOpticalSlideProjector,
      editorState.expExcerptCardStudio,
      editorState.showMermaidDiagrams,
      editorState.showWikilinkEmbeds,
    ]
  );

  const runtimeRef = useRef({
    editorState,
    workspaceSync,
    versionHistory,
    inlineSettingSnapshot,
    openExcerptCardStudioRef,
  });
  runtimeRef.current = {
    editorState,
    workspaceSync,
    versionHistory,
    inlineSettingSnapshot,
    openExcerptCardStudioRef,
  };

  const handleExecuteInlineCommand = useCallback((rawUrl: string) => {
    void import('../utils/inlineSettingExecutor').then(({ executeInlineProtocolCommand }) => {
      const {
        editorState: es,
        workspaceSync: ws,
        versionHistory: vh,
        inlineSettingSnapshot: snap,
        openExcerptCardStudioRef: excerptRef,
      } = runtimeRef.current;
      executeInlineProtocolCommand(rawUrl, snap, {
        handleThemeModeChange: es.handleThemeModeChange,
        setColorPreset: es.setColorPreset,
        setFontStyle: es.setFontStyle,
        toggleFocusMode: (force) =>
          es.setFocusMode((prev) => (typeof force === 'boolean' ? force : !prev)),
        setExpFocusDimming: es.setExpFocusDimming,
        setExpSentenceFocus: es.setExpSentenceFocus,
        setExpTypewriterScroll: es.setExpTypewriterScroll,
        setZenWidth: es.setZenWidth,
        setShowLineNumbers: es.setShowLineNumbers,
        setShowOutlineRail: es.setShowOutlineRail,
        setLiveMarkdown: es.setLiveMarkdown,
        setReadableMdMode: es.setReadableMdMode,
        setWordWrap: es.setWordWrap,
        setTableVisualStyle: es.setTableVisualStyle,
        setCodeBlockStyle: es.setCodeBlockStyle,
        setQuoteBlockStyle: es.setQuoteBlockStyle,
        setAnimPreset: es.setAnimPreset,
        setExpSplitView: es.setExpSplitView,
        setExpKeySound: es.setExpKeySound,
        setExpSoundscapeResonator: es.setExpSoundscapeResonator,
        setExpProseCadenceSpectrometer: es.setExpProseCadenceSpectrometer,
        setExpWritingHeatmapMatrix: es.setExpWritingHeatmapMatrix,
        setExpWordGoalVial: es.setExpWordGoalVial,
        setExpFocusPrism: es.setExpFocusPrism,
        setExpWikilinkAstrolabe: es.setExpWikilinkAstrolabe,
        setExpWikilinkPreview: es.setExpWikilinkPreview,
        setExpLongSentenceHint: es.setExpLongSentenceHint,
        setExpPushAnim: es.setExpPushAnim,
        setExpSmoothCaret: es.setExpSmoothCaret,
        setExpOpticalSlideProjector: es.setExpOpticalSlideProjector,
        setExpExcerptCardStudio: es.setExpExcerptCardStudio,
        setShowMermaidDiagrams: es.setShowMermaidDiagrams,
        setShowWikilinkEmbeds: es.setShowWikilinkEmbeds,
        openCommandPalette: (mode) => {
          es.setCommandPaletteMode(mode);
          es.setCommandPaletteOpen(true);
        },
        openSettingsPopover: () => {
          es.setSettingsMaximized(false);
          es.setControlCenterOpen(true);
        },
        openSettingsCenter: () => {
          es.setControlCenterOpen(false);
          es.setSettingsMaximized(true);
        },
        openShortcutsModal: () => {
          es.setShortcutsOpen(true);
        },
        openDailyNote: () => ws.openDailyNote(),
        openVersionHistory: () => {
          vh.openVersionHistory();
        },
        openSoundscapeShowcase: () => {
          es.setExpSoundscapeResonator(true);
          es.setSoundscapeShowcaseOpen(true);
        },
        openAstrolabeShowcase: () => {
          es.setExpWikilinkAstrolabe(true);
          es.setAstrolabeShowcaseOpen(true);
        },
        openCadenceShowcase: () => {
          es.setExpProseCadenceSpectrometer(true);
          es.setCadenceShowcaseOpen(true);
        },
        openHeatmapShowcase: () => {
          es.setExpWritingHeatmapMatrix(true);
          es.setWritingHeatmapShowcaseOpen(true);
        },
        openWordGoalShowcase: () => {
          es.setExpWordGoalVial(true);
          es.setWordGoalShowcaseOpen(true);
        },
        openPomodoroShowcase: () => {
          es.setExpFocusPrism(true);
          es.setFocusPrismShowcaseOpen(true);
        },
        openSlideProjectorShowcase: () => {
          es.setExpOpticalSlideProjector(true);
          es.setSlideProjectorShowcaseOpen(true);
        },
        openExcerptCardStudio: () => {
          es.setExpExcerptCardStudio(true);
          excerptRef?.current?.();
        },
        showToast: ws.showToast,
      });
    });
  }, []);

  return {
    inlineSettingSnapshot,
    handleExecuteInlineCommand,
  };
}
