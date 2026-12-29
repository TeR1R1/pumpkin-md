/**
 * 编辑室极简同源画布浮动表面令牌。
 *
 * 全站所有浮动面板、菜单浮层、提示条与遮罩统一消费此令牌：
 * 基于当前主题主画布 `--bg-primary` / `--surface-base` 进行半透明轻雾化融合
 * （`color-mix` + 柔和 `backdrop-filter`），配合极轻盈弥散环境光晕，
 * 彻底消除“贴在画布上的异色独立盒子”割裂感，同时保证叠在正文上方时文字清晰可读。
 */

export type SurfaceTier = 'panel' | 'popover' | 'pill' | 'scrim';

export interface SurfaceVariant {
  readonly dark: string;
  readonly light: string;
}

/**
 * 编辑室克制圆角层级（8px–12px），避免笨重的胶囊卡片观感。
 */
export const FLOATING_RADIUS_CLASSES = {
  /** 主浮动面板与模态框（12px） */
  panel: 'rounded-xl',
  /** 次级菜单、悬浮浮层、预览卡与浮动工具条（10px） */
  popover: 'rounded-[10px]',
  /** 紧凑轻提示条与行内辅助浮条（8px） */
  pill: 'rounded-lg',
} as const;

/**
 * 编辑器及阅读/分屏预览内部微圆角令牌（4px–8px），保持正文画布纸墨利落感：
 * - `block`   (`rounded-lg`, 8px): 正文块级容器（代码块、表格、引用块、Callout、媒体/Mermaid/双链嵌入卡、Frontmatter 卡片）
 * - `overlay` (`rounded-lg`, 8px): 编辑器内部浮动工具条、斜杠/双链菜单、查找替换栏与悬浮预览卡
 * - `control` (`rounded-md`, 6px): 编辑器内部浮条按钮、菜单选项行、输入框与内嵌操作控件
 * - `badge`   (`rounded`, 4px):    正文与浮层内紧凑徽章、标签、代码复制按钮、脚标与行内指示器
 */
export const EDITOR_RADIUS_CLASSES = {
  block: 'rounded-lg',
  overlay: 'rounded-lg',
  control: 'rounded-md',
  badge: 'rounded',
} as const;

/**
 * 文档流内联块级容器统一圆角令牌（8px），用于正文代码块、表格、引用块、
 * Callout、块级公式、富媒体本体与占位条及前置属性卡片，保持编辑态与阅读态严格对称。
 */
export const INLINE_BLOCK_RADIUS_CLASS = EDITOR_RADIUS_CLASSES.block;

/**
 * 文档内联嵌套媒体圆角令牌（8px，与 `UI_RADIUS_CLASSES.card` 一致），
 * 用于灯箱等 `rounded-xl` 浮层内部的媒体内容，形成同心嵌套、避免圆角倒挂。
 */
export const INLINE_NESTED_MEDIA_RADIUS_CLASS = 'rounded-lg' as const;

/**
 * 文档流内联柔底表面令牌（不含 `surface-shadow-*` 与 `backdrop-filter`），
 * 基于 `:root` / `.light-mode` 同源语义变量驱动，保证深浅双主题严格对称。
 */
export const INLINE_SURFACE_CLASSES = {
  /** 正文内联加载/失败/不兼容等状态提示条柔底表面 */
  notice:
    'bg-[var(--surface-input-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)]',
} as const;

/**
 * 基于 `:root` / `.light-mode` 同源画布变量驱动的浮动表面类名，
 * 与 `SURFACE_CLASSES` 保持完全一致，深浅主题严格对称。
 */
export const SURFACE_VAR_CLASSES: Record<SurfaceTier, string> = {
  panel: 'bg-[var(--surface-elevated)] text-[var(--text-primary)] surface-shadow-panel',
  popover: 'bg-[var(--surface-popover)] text-[var(--text-primary)] surface-shadow-popover',
  pill: 'bg-[var(--surface-pill)] text-[var(--text-primary)] surface-shadow-pill',
  scrim: 'bg-[var(--surface-scrim)]',
};

export const SURFACE_CLASSES: Record<SurfaceTier, SurfaceVariant> = {
  /** 主浮动面板与模态弹窗（同源画布 90% 轻雾化融合 + 极轻盈环境光晕） */
  panel: {
    dark: SURFACE_VAR_CLASSES.panel,
    light: SURFACE_VAR_CLASSES.panel,
  },
  /** 次级菜单、浮层、预览卡与浮动工具栏（同源画布 88% 轻雾化融合） */
  popover: {
    dark: SURFACE_VAR_CLASSES.popover,
    light: SURFACE_VAR_CLASSES.popover,
  },
  /** 紧凑浮动轻提示条与行内辅助栏（同源画布 86% 轻雾化融合） */
  pill: {
    dark: SURFACE_VAR_CLASSES.pill,
    light: SURFACE_VAR_CLASSES.pill,
  },
  /** 全屏模态与加载遮罩（克制柔和压暗，避免割裂感） */
  scrim: {
    dark: 'bg-[#131314]/56',
    light: 'bg-[#0F172A]/16',
  },
};

export function getSurfaceClass(tier: SurfaceTier, darkMode: boolean): string {
  return darkMode ? SURFACE_CLASSES[tier].dark : SURFACE_CLASSES[tier].light;
}

/**
 * Semantic box-shadow CSS variable references backed by `:root` / `.light-mode`
 * in `src/index.css`. Use in JS/Motion inline styles (e.g. `whileDrag`) so dark
 * and light themes stay strictly symmetric without hardcoded heavy black shadows.
 */
export const SURFACE_SHADOW_VARS = {
  panel: 'var(--shadow-surface-panel)',
  popover: 'var(--shadow-surface-popover)',
  pill: 'var(--shadow-surface-pill)',
  drag: 'var(--shadow-surface-drag)',
} as const;

/**
 * Semantic UI control & interactive token classes backed by `:root` / `.light-mode`
 * CSS custom properties in `src/index.css`. Automatically adapt to dark and light themes
 * without needing per-component `darkMode ? ... : ...` boilerplate.
 */
export const UI_TOKEN_CLASSES = {
  inlineInput:
    'bg-[var(--surface-input)] text-[var(--text-primary)] ring-1 ring-[var(--focus-ring-color)] focus-ring-surface',
  controlButton:
    'bg-[var(--surface-control)] hover:bg-[var(--surface-control-hover)] text-[var(--text-primary)]',
  primaryButton:
    'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]',
  dangerButton:
    'bg-[var(--accent-danger)] text-[var(--accent-on-danger)]',
  sliderTrack:
    'bg-[var(--surface-track)] accent-[var(--accent-primary)]',
  dividerTop:
    'border-t border-[var(--border-divider)]',
  /** 光学器件内部展示舞台的柔和语义底色（无硬边框） */
  opticalStage:
    'bg-[var(--surface-input-subtle)] hover:bg-[var(--surface-hover)] transition-colors',
  /** 设置表单输入框的语义表面类名 */
  formInput:
    'bg-[var(--surface-input)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)]',
} as const;
