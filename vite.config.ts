import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {createPrecompressAssetsPlugin} from './server/vitePrecompressPlugin.ts';

const KATEX_MIN_CSS_ID_RE = /(?:^|[\\/])katex[\\/]dist[\\/]katex\.min\.css(?:\?.*)?$/;
const KATEX_LEGACY_FONT_SRC_RE =
  /,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\((?:"(?:woff|truetype)"|'(?:woff|truetype)')\)/gi;

/** 判断模块路径是否为 KaTeX 样式文件（兼容 POSIX 与 Windows 路径分隔符） */
export function isKatexMinCssId(id: string): boolean {
  return KATEX_MIN_CSS_ID_RE.test(id);
}

/** 剥离 katex.min.css 中 @font-face 的旧版 .woff 与 .ttf 回退声明，仅保留现代 .woff2 字体源 */
export function stripKatexLegacyFontFallbacks(css: string): string {
  return css.replace(KATEX_LEGACY_FONT_SRC_RE, '');
}

/**
 * 构建阶段轻量插件：在 Vite 解析 CSS 资源前裁剪 katex.min.css 中的旧版 .woff/.ttf 回退源，
 * 避免向 dist/assets/ 产出 40 个冗余旧版字体文件，同时完整保留全部 20 套 .woff2 字体。
 */
export function createStripKatexLegacyFontsPlugin(): Plugin {
  return {
    name: 'pumpkin-md-strip-katex-legacy-fonts',
    enforce: 'pre',
    transform(code, id) {
      if (!isKatexMinCssId(id)) {
        return null;
      }
      const transformed = stripKatexLegacyFontFallbacks(code);
      if (transformed === code) {
        return null;
      }
      return {code: transformed, map: null};
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      createStripKatexLegacyFontsPlugin(),
      createPrecompressAssetsPlugin(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-motion',
                test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/,
                priority: 20,
              },
              {
                name: 'shared-core',
                test: /src[\\/](theme|constants|contexts)[\\/]|src[\\/]utils[\\/](textHelpers|markdownGrammar|prefValidation|safeStorage|wikilinkHelpers|headingFoldHelpers|frontmatterAndFootnoteHelpers|tabKeyboardNav|editorOverlayKeyboardNav|experimentalPrefsHelpers|dailyNoteHelpers|ambientSoundscapeLoader)\.ts$|src[\\/]components[\\/]MotionPrimitives\.tsx$/,
                priority: 12,
              },
              {
                name: 'editor-renderer',
                test: /src[\\/]utils[\\/](semanticHighlightRenderer|editorLineBlocks)\.tsx$|src[\\/]utils[\\/](codeSyntaxTokenizer|inlineSettingLinks|longSentenceHelpers)\.ts$/,
                priority: 8,
                includeDependenciesRecursively: false,
              },
              {
                name: 'editor-canvas',
                test: /src[\\/]components[\\/](DualLayerEditorView|DualLayerCanvas|CustomCaretOverlay)\.tsx$|src[\\/]utils[\\/](typewriterMotionHelpers|caretDomMeasure)\.ts$/,
                priority: 7,
                includeDependenciesRecursively: false,
              },
              {
                name: 'editor-state',
                test: /src[\\/]hooks[\\/]editorState[\\/]|src[\\/]hooks[\\/](prefsPersistence|prefsStorageSync|useDocumentMetricsAndBacklinks|useEditorStateAndPrefs|useEditorCommands|useDualLayerMetrics)\.ts$/,
                priority: 6,
                includeDependenciesRecursively: false,
              },
            ],
          },
        },
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
