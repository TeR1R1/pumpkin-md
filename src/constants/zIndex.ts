/**
 * Centralized global overlay z-index hierarchy for Pumpkin MD.
 *
 * All global floating overlays, bars, popovers, modals, portals, and toasts MUST
 * reference `Z_INDEX` (numeric) or `Z_CLASS` (static Tailwind utility classes)
 * from this module instead of scattering magic `z-*` numbers across components.
 *
 * Local stacking contexts (such as `relative z-10` button labels over active pills
 * or `.editor-sync-layer` internal `z-0`/`z-10` layers) remain locally encapsulated
 * and are intentionally excluded from this global registry.
 */

export const Z_INDEX = {
  /** Ambient editor overlays: outline rail, status bar metadata. */
  ambientOverlay: 20,
  /** Subtle bottom-edge reading progress indicator. */
  readingProgress: 25,
  /** In-view floating editor toolbars, split resize handle, rich preview dock, hub ask bar, and dragged reorder items. */
  editorToolbar: 30,
  /** Document loading transition scrim within the main canvas. */
  viewLoadingOverlay: 32,
  /** Full-canvas Maximized Settings view container (covers main canvas, stays below top bar). */
  maximizedSettings: 35,
  /** Click-away backdrop behind top-bar popovers and hub config panel (above maximized settings, below top bar). */
  popoverBackdrop: 40,
  /** Persistent or focus-revealed top navigation bar. */
  topBar: 45,
  /** Top-bar dropdown panels & popovers (explorer, quick settings, Gemini quick menu, tag aggregation, hub config). */
  topBarPopover: 50,
  /** Secondary portal submenus spawned from inside a popover (e.g. WorkspaceSwitcher). */
  popoverSubmenu: 60,
  /** Click-away backdrop behind editor context menu. */
  contextMenuBackdrop: 65,
  /** Editor floating contextual controls: selection toolbar, slash command menu, editor context menu. */
  contextMenu: 70,
  /** Global modal dialogs: CommandPalette, ShortcutsModal, ImageLightboxModal, CloudSyncConflictModal. */
  modal: 80,
  /** Top-most portal context menus (PinContextMenuPortal, ExplorerSidebar tree context menu). */
  portalContextMenu: 90,
  /** Global feedback toast notifications (always visible above modals and settings). */
  toast: 100,
} as const;

export type ZIndexLayer = keyof typeof Z_INDEX;

/**
 * Static Tailwind v4 utility class strings corresponding 1:1 to `Z_INDEX`.
 * Literal strings ensure Tailwind's static scanner emits every arbitrary `z-[...]` utility.
 */
export const Z_CLASS: Record<ZIndexLayer, string> = {
  ambientOverlay: 'z-[20]',
  readingProgress: 'z-[25]',
  editorToolbar: 'z-[30]',
  viewLoadingOverlay: 'z-[32]',
  maximizedSettings: 'z-[35]',
  popoverBackdrop: 'z-[40]',
  topBar: 'z-[45]',
  topBarPopover: 'z-[50]',
  popoverSubmenu: 'z-[60]',
  contextMenuBackdrop: 'z-[65]',
  contextMenu: 'z-[70]',
  modal: 'z-[80]',
  portalContextMenu: 'z-[90]',
  toast: 'z-[100]',
};

/**
 * Canonical strictly ascending order of global z-index tiers.
 */
export const Z_INDEX_ORDER: readonly ZIndexLayer[] = [
  'ambientOverlay',
  'readingProgress',
  'editorToolbar',
  'viewLoadingOverlay',
  'maximizedSettings',
  'popoverBackdrop',
  'topBar',
  'topBarPopover',
  'popoverSubmenu',
  'contextMenuBackdrop',
  'contextMenu',
  'modal',
  'portalContextMenu',
  'toast',
] as const;
