import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { safeGetItem } from '../../utils/safeStorage';
import type { ColorPresetId, FontStyleId, SemanticPalette, ThemeMode } from '../../types/editor';
import { getActivePalette } from '../../theme';
import { runThemeTransition, type ThemeTransitionOrigin } from '../../utils/themeTransition';

export interface UseThemeAndPaletteStateOptions {
  colorPreset: ColorPresetId;
  fontStyle: FontStyleId;
}

export function applyDocumentThemeClass(isDark: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('light-mode', !isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
}

/**
 * 将当前颜色预设标识同步至 `:root[data-palette]`，
 * 供 `src/index.css` 中 4 组调色盘 × 深浅双模式（共 8 套配色）的焦点光环等纯 CSS 语义令牌实时生效。
 */
export function applyDocumentPalettePreset(colorPreset: ColorPresetId): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.palette = colorPreset;
}

/**
 * 将当前激活的语义调色盘（4 套调色盘 × 深浅双模式）同步至 `:root` CSS 变量，
 * 供 `.md-hr-line-bar`、聚焦行号、无序列表圆点、任务复选框等纯 CSS 规则实时响应。
 */
export function applyDocumentPaletteCssVars(palette: SemanticPalette): void {
  if (typeof document === 'undefined') return;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--md-heading', palette.heading);
  rootStyle.setProperty('--md-list-marker', palette.listMarker);
  rootStyle.setProperty('--md-quote', palette.quote);
  rootStyle.setProperty('--md-dialogue', palette.dialogue);
  rootStyle.setProperty('--md-code', palette.code);
  rootStyle.setProperty('--md-url', palette.url);
}

export function useThemeAndPaletteState({
  colorPreset,
  fontStyle,
}: UseThemeAndPaletteStateOptions) {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    const savedMode = safeGetItem('teriri_theme_mode');
    if (savedMode === 'dark' || savedMode === 'light' || savedMode === 'system') {
      return savedMode;
    }
    const legacyDark = safeGetItem('teriri_dark_mode');
    if (legacyDark !== null) {
      return legacyDark === 'true' ? 'dark' : 'light';
    }
    return 'dark';
  });

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return true;
  });

  const darkMode = themeMode === 'system' ? systemPrefersDark : themeMode === 'dark';
  const themeModeRef = useRef<ThemeMode>(themeMode);
  themeModeRef.current = themeMode;
  const darkModeRef = useRef<boolean>(darkMode);
  darkModeRef.current = darkMode;
  const systemPrefersDarkRef = useRef<boolean>(systemPrefersDark);
  systemPrefersDarkRef.current = systemPrefersDark;

  const syncDocumentThemeClass = useCallback((isDark: boolean) => {
    applyDocumentThemeClass(isDark);
  }, []);

  useLayoutEffect(() => {
    syncDocumentThemeClass(darkMode);
  }, [darkMode, syncDocumentThemeClass]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    let rafId: number | null = null;
    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      const nextSystemDark = e.matches;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (themeModeRef.current === 'system' && nextSystemDark !== darkModeRef.current) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          runThemeTransition(() => {
            setSystemPrefersDark(nextSystemDark);
            syncDocumentThemeClass(nextSystemDark);
          });
        });
      } else {
        setSystemPrefersDark(nextSystemDark);
      }
    };
    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleSystemThemeChange);
      return () => {
        cleanup();
        mql.removeEventListener('change', handleSystemThemeChange);
      };
    }
    mql.addListener(handleSystemThemeChange);
    return () => {
      cleanup();
      mql.removeListener(handleSystemThemeChange);
    };
  }, [syncDocumentThemeClass]);

  const handleThemeModeChange = useCallback(
    (nextMode: ThemeMode, origin?: ThemeTransitionOrigin) => {
      const nextEffectiveDark =
        nextMode === 'system' ? systemPrefersDarkRef.current : nextMode === 'dark';
      if (nextEffectiveDark === darkModeRef.current) {
        setThemeModeState(nextMode);
        return;
      }
      runThemeTransition(() => {
        setThemeModeState(nextMode);
        syncDocumentThemeClass(nextEffectiveDark);
      }, origin);
    },
    [syncDocumentThemeClass]
  );

  const setDarkMode: React.Dispatch<React.SetStateAction<boolean>> = useCallback(
    (value) => {
      const nextDark = typeof value === 'function' ? value(darkModeRef.current) : value;
      handleThemeModeChange(nextDark ? 'dark' : 'light');
    },
    [handleThemeModeChange]
  );

  const activePalette = useMemo(
    () => getActivePalette(darkMode, colorPreset),
    [darkMode, colorPreset]
  );

  useLayoutEffect(() => {
    applyDocumentPalettePreset(colorPreset);
    applyDocumentPaletteCssVars(activePalette);
  }, [colorPreset, activePalette]);

  // On-demand Noto Serif SC stylesheet injection (PR #20)
  useEffect(() => {
    if (
      fontStyle === 'serif' &&
      typeof document !== 'undefined' &&
      !document.getElementById('teriri-noto-serif-sc-font')
    ) {
      const link = document.createElement('link');
      link.id = 'teriri-noto-serif-sc-font';
      link.rel = 'stylesheet';
      link.href =
        'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;500;600&display=swap';
      document.head.appendChild(link);
    }
  }, [fontStyle]);

  return {
    darkMode,
    setDarkMode,
    themeMode,
    setThemeMode: setThemeModeState,
    handleThemeModeChange,
    activePalette,
  };
}
