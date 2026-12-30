import React, { useState, useRef, useCallback } from 'react';
import type {
  CommandPaletteMode,
  ContextMenuState,
  PendingLocationJump,
} from '../../types/editor';
import type { LightboxImageState } from '../../components/RichMediaBlocks';
import type { MermaidViewerState } from '../../utils/mermaidLoader';
import type { SelectionBoxRect } from '../../components/SelectionToolbar';
import type { TableToolbarAnchor } from '../../utils/tableToolbarPosition';

export type TopBarOverlayKey =
  | 'explorer'
  | 'controlCenter'
  | 'shortcuts'
  | 'commandPalette'
  | 'tagFilter'
  | 'none';

export interface OverlayExclusionState {
  explorerPopoverOpen: boolean;
  controlCenterOpen: boolean;
  shortcutsOpen: boolean;
  commandPaletteOpen: boolean;
  settingsMaximized: boolean;
  activeTagFilter: string | null;
  findOpen: boolean;
  hasContextMenu: boolean;
  hasSlashMenu: boolean;
  hasWikilinkMenu: boolean;
  hasTagSuggestMenu?: boolean;
}

/**
 * Pure state-transition helper mirroring top-bar overlay mutual exclusion rules
 * for deterministic unit testing.
 */
export function applyOverlayMutualExclusion(
  prev: OverlayExclusionState,
  target: TopBarOverlayKey | 'settingsMaximized',
  nextValue: boolean | string | null
): OverlayExclusionState {
  if (target === 'settingsMaximized') {
    const open = Boolean(nextValue);
    if (!open) return { ...prev, settingsMaximized: false };
    return {
      ...prev,
      settingsMaximized: true,
      explorerPopoverOpen: false,
      controlCenterOpen: false,
      shortcutsOpen: false,
      commandPaletteOpen: false,
      activeTagFilter: null,
      findOpen: false,
      hasContextMenu: false,
      hasSlashMenu: false,
      hasWikilinkMenu: false,
      hasTagSuggestMenu: false,
    };
  }

  if (target === 'tagFilter') {
    const tag = typeof nextValue === 'string' ? nextValue : null;
    if (tag === null) return { ...prev, activeTagFilter: null };
    return {
      ...prev,
      activeTagFilter: tag,
      explorerPopoverOpen: false,
      controlCenterOpen: false,
      shortcutsOpen: false,
      commandPaletteOpen: false,
      hasContextMenu: false,
      hasTagSuggestMenu: false,
    };
  }

  const open = Boolean(nextValue);
  const base: OverlayExclusionState = { ...prev };
  if (open && target !== 'none') {
    base.explorerPopoverOpen = target === 'explorer';
    base.controlCenterOpen = target === 'controlCenter';
    base.shortcutsOpen = target === 'shortcuts';
    base.commandPaletteOpen = target === 'commandPalette';
    base.activeTagFilter = null;
    base.hasContextMenu = false;
    base.hasTagSuggestMenu = false;
    return base;
  }

  switch (target) {
    case 'explorer':
      base.explorerPopoverOpen = open;
      break;
    case 'controlCenter':
      base.controlCenterOpen = open;
      break;
    case 'shortcuts':
      base.shortcutsOpen = open;
      break;
    case 'commandPalette':
      base.commandPaletteOpen = open;
      break;
    case 'none':
      base.explorerPopoverOpen = false;
      base.controlCenterOpen = false;
      base.shortcutsOpen = false;
      base.commandPaletteOpen = false;
      base.activeTagFilter = null;
      base.hasContextMenu = false;
      break;
  }
  return base;
}

export function useUiOverlayState() {
  const [outlineHovered, setOutlineHovered] = useState<boolean>(false);
  const [outlineFocused, setOutlineFocused] = useState<boolean>(false);
  const [activeContextToolbar, setActiveContextToolbar] = useState<
    'table' | 'selection' | 'line-helper' | null
  >(null);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [focusTopBarRevealed, setFocusTopBarRevealed] = useState<boolean>(false);
  const [activeTagFilter, setActiveTagFilterRaw] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImageState | null>(null);
  const [mermaidViewer, setMermaidViewer] = useState<MermaidViewerState | null>(null);

  // Popover & Maximized Settings states (raw setters coordinated below for mutual exclusion)
  const [explorerPopoverOpen, setExplorerPopoverOpenRaw] = useState<boolean>(false);
  const [controlCenterOpen, setControlCenterOpenRaw] = useState<boolean>(false);
  const [settingsMaximized, setSettingsMaximizedRaw] = useState<boolean>(false);
  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [replaceOpen, setReplaceOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpenRaw] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpenRaw] = useState<boolean>(false);
  const [commandPaletteMode, setCommandPaletteMode] = useState<CommandPaletteMode>('files');
  const [pendingLocationJump, setPendingLocationJump] = useState<PendingLocationJump | null>(null);

  // Bounding-box-positioned Selection Bar, Custom Context Menu, Slash Command Menu, and Checkbox Hover
  const [selectionPopupPos, setSelectionPopupPos] = useState<SelectionBoxRect | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [slashMenuState, setSlashMenuState] = useState<{
    open: boolean;
    x: number;
    y: number;
    anchorTop?: number;
    triggerIndex: number;
    query: string;
    selectedIndex: number;
    activeGroup?: import('../../utils/slashCommands').SlashCommandFilterTab;
  } | null>(null);
  const [wikilinkMenuState, setWikilinkMenuState] = useState<{
    open: boolean;
    x: number;
    y: number;
    triggerIndex: number;
    query: string;
    selectedIndex: number;
    isEmbed?: boolean;
  } | null>(null);
  const [tagSuggestMenuState, setTagSuggestMenuState] = useState<{
    open: boolean;
    x: number;
    y: number;
    anchorTop?: number;
    triggerIndex: number;
    query: string;
    selectedIndex: number;
  } | null>(null);
  const [missingWikilinkPrompt, setMissingWikilinkPrompt] = useState<{
    target: string;
  } | null>(null);

  // Coordinated refs & setters: opening any top-bar overlay or entering maximized settings
  // automatically closes mutually exclusive overlays without invoking sibling setState inside updaters.
  const explorerPopoverOpenRef = useRef(explorerPopoverOpen);
  explorerPopoverOpenRef.current = explorerPopoverOpen;
  const controlCenterOpenRef = useRef(controlCenterOpen);
  controlCenterOpenRef.current = controlCenterOpen;
  const shortcutsOpenRef = useRef(shortcutsOpen);
  shortcutsOpenRef.current = shortcutsOpen;
  const commandPaletteOpenRef = useRef(commandPaletteOpen);
  commandPaletteOpenRef.current = commandPaletteOpen;
  const settingsMaximizedRef = useRef(settingsMaximized);
  settingsMaximizedRef.current = settingsMaximized;
  const activeTagFilterRef = useRef(activeTagFilter);
  activeTagFilterRef.current = activeTagFilter;

  const closeOtherTopBarOverlays = useCallback((keep: TopBarOverlayKey) => {
    if (keep !== 'explorer') {
      explorerPopoverOpenRef.current = false;
      setExplorerPopoverOpenRaw(false);
    }
    if (keep !== 'controlCenter') {
      controlCenterOpenRef.current = false;
      setControlCenterOpenRaw(false);
    }
    if (keep !== 'shortcuts') {
      shortcutsOpenRef.current = false;
      setShortcutsOpenRaw(false);
    }
    if (keep !== 'commandPalette') {
      commandPaletteOpenRef.current = false;
      setCommandPaletteOpenRaw(false);
    }
    if (keep !== 'tagFilter') {
      activeTagFilterRef.current = null;
      setActiveTagFilterRaw(null);
    }
    setContextMenu(null);
    setTagSuggestMenuState(null);
  }, []);

  const setExplorerPopoverOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(explorerPopoverOpenRef.current) : action;
      explorerPopoverOpenRef.current = next;
      setExplorerPopoverOpenRaw(next);
      if (next) closeOtherTopBarOverlays('explorer');
    },
    [closeOtherTopBarOverlays]
  );

  const setControlCenterOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(controlCenterOpenRef.current) : action;
      controlCenterOpenRef.current = next;
      setControlCenterOpenRaw(next);
      if (next) closeOtherTopBarOverlays('controlCenter');
    },
    [closeOtherTopBarOverlays]
  );

  const setShortcutsOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(shortcutsOpenRef.current) : action;
      shortcutsOpenRef.current = next;
      setShortcutsOpenRaw(next);
      if (next) closeOtherTopBarOverlays('shortcuts');
    },
    [closeOtherTopBarOverlays]
  );

  const setCommandPaletteOpen = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(commandPaletteOpenRef.current) : action;
      commandPaletteOpenRef.current = next;
      setCommandPaletteOpenRaw(next);
      if (next) closeOtherTopBarOverlays('commandPalette');
    },
    [closeOtherTopBarOverlays]
  );

  const setActiveTagFilter = useCallback<React.Dispatch<React.SetStateAction<string | null>>>(
    (action) => {
      const next = typeof action === 'function' ? action(activeTagFilterRef.current) : action;
      activeTagFilterRef.current = next;
      setActiveTagFilterRaw(next);
      if (next !== null) closeOtherTopBarOverlays('tagFilter');
    },
    [closeOtherTopBarOverlays]
  );

  const setSettingsMaximized = useCallback<React.Dispatch<React.SetStateAction<boolean>>>(
    (action) => {
      const next = typeof action === 'function' ? action(settingsMaximizedRef.current) : action;
      settingsMaximizedRef.current = next;
      setSettingsMaximizedRaw(next);
      if (next) {
        closeOtherTopBarOverlays('none');
        setFindOpen(false);
        setSlashMenuState(null);
        setWikilinkMenuState(null);
        setTagSuggestMenuState(null);
      }
    },
    [closeOtherTopBarOverlays]
  );

  const [hoveringCheckbox, setHoveringCheckbox] = useState<boolean>(false);
  const [hoveringCodeCopy, setHoveringCodeCopy] = useState<boolean>(false);
  const [tableToolbarAnchor, setTableToolbarAnchor] = useState<TableToolbarAnchor | null>(null);
  const [undoSpotlight, setUndoSpotlight] = useState<{
    id: number;
    top: number;
    height: number;
    startY?: number;
    durationMs?: number;
    easing?: string;
  } | null>(null);

  // Find / Replace inputs
  const [findQuery, setFindQuery] = useState<string>('');
  const [replaceQuery, setReplaceQuery] = useState<string>('');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [wholeWord, setWholeWord] = useState<boolean>(false);
  const [useRegex, setUseRegex] = useState<boolean>(false);

  // File creation / rename states
  const [creatingItem, setCreatingItem] = useState<{
    type: 'file' | 'directory';
    parentPath: string;
    name: string;
  } | null>(null);
  const [renamingItem, setRenamingItem] = useState<{
    oldPath: string;
    name: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [docLoadingInfo, setDocLoadingInfo] = useState<{
    active: boolean;
    title: string;
    subtitle: string;
  } | null>(null);

  return {
    outlineHovered,
    setOutlineHovered,
    outlineFocused,
    setOutlineFocused,
    activeContextToolbar,
    setActiveContextToolbar,
    focusMode,
    setFocusMode,
    focusTopBarRevealed,
    setFocusTopBarRevealed,
    activeTagFilter,
    setActiveTagFilter,
    lightboxImage,
    setLightboxImage,
    mermaidViewer,
    setMermaidViewer,
    explorerPopoverOpen,
    setExplorerPopoverOpen,
    controlCenterOpen,
    setControlCenterOpen,
    settingsMaximized,
    setSettingsMaximized,
    findOpen,
    setFindOpen,
    replaceOpen,
    setReplaceOpen,
    shortcutsOpen,
    setShortcutsOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
    commandPaletteMode,
    setCommandPaletteMode,
    pendingLocationJump,
    setPendingLocationJump,
    selectionPopupPos,
    setSelectionPopupPos,
    contextMenu,
    setContextMenu,
    slashMenuState,
    setSlashMenuState,
    wikilinkMenuState,
    setWikilinkMenuState,
    tagSuggestMenuState,
    setTagSuggestMenuState,
    missingWikilinkPrompt,
    setMissingWikilinkPrompt,
    hoveringCheckbox,
    setHoveringCheckbox,
    hoveringCodeCopy,
    setHoveringCodeCopy,
    tableToolbarAnchor,
    setTableToolbarAnchor,
    undoSpotlight,
    setUndoSpotlight,
    findQuery,
    setFindQuery,
    replaceQuery,
    setReplaceQuery,
    caseSensitive,
    setCaseSensitive,
    wholeWord,
    setWholeWord,
    useRegex,
    setUseRegex,
    creatingItem,
    setCreatingItem,
    renamingItem,
    setRenamingItem,
    copiedId,
    setCopiedId,
    docLoadingInfo,
    setDocLoadingInfo,
  };
}
