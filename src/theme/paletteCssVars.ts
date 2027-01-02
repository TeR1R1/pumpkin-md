import type React from 'react';
import type { SemanticPalette } from '../types/editor';

export const PALETTE_CSS_VAR_FIELDS = [
  ['--md-text', 'text'],
  ['--md-heading', 'heading'],
  ['--md-heading-marker', 'headingMarker'],
  ['--md-list-marker', 'listMarker'],
  ['--md-quote', 'quote'],
  ['--md-dialogue', 'dialogue'],
  ['--md-bracket', 'bracket'],
  ['--md-label', 'label'],
  ['--md-emphasis', 'emphasis'],
  ['--md-emphasis-bg', 'emphasisBg'],
  ['--md-code', 'code'],
  ['--md-code-bg', 'codeBg'],
  ['--md-aside', 'aside'],
  ['--md-comment', 'comment'],
  ['--md-number', 'number'],
  ['--md-url', 'url'],
  ['--md-done-task', 'doneTask'],
] as const satisfies ReadonlyArray<readonly [string, keyof SemanticPalette]>;

export function applyPaletteCssVarsToStyle(
  style: Pick<CSSStyleDeclaration, 'setProperty'>,
  palette: SemanticPalette
): void {
  for (let i = 0; i < PALETTE_CSS_VAR_FIELDS.length; i++) {
    const [varName, field] = PALETTE_CSS_VAR_FIELDS[i];
    style.setProperty(varName, palette[field]);
  }
}

const paletteCssVarStyleCache = new WeakMap<SemanticPalette, React.CSSProperties>();

/**
 * 为独立色板视图（打印视图、演示放映器、摘录卡片等）生成容器级 `--md-*` CSS 变量样式对象。
 * 基于 WeakMap 缓存并冻结，避免每次渲染重复分配。
 */
export function getPaletteCssVarStyle(palette: SemanticPalette): React.CSSProperties {
  let cached = paletteCssVarStyleCache.get(palette);
  if (!cached) {
    const vars: Record<string, string> = {};
    for (let i = 0; i < PALETTE_CSS_VAR_FIELDS.length; i++) {
      const [varName, field] = PALETTE_CSS_VAR_FIELDS[i];
      vars[varName] = palette[field];
    }
    cached = Object.freeze(vars) as React.CSSProperties;
    paletteCssVarStyleCache.set(palette, cached);
  }
  return cached;
}
