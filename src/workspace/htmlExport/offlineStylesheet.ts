import type { FontStyleId, SemanticPalette } from '../../types/editor';
import { FONT_STYLE_PRESETS } from '../../theme/fonts';

export interface StandaloneStylesheetOptions {
  darkMode: boolean;
  fontStyle: FontStyleId;
  fontSize: number;
  lineHeight: number;
  zenWidth?: boolean;
  codeBlockLineHeight?: number;
  codeBlockIndent?: number;
}

export function buildPaletteCssVars(palette: SemanticPalette, darkMode: boolean): string {
  const surfaceBase = darkMode ? '#131314' : '#F8FAFD';
  const surfaceCodeCard = darkMode ? '#18191B' : '#F1F5F9';
  const surfaceCodeTerminal = darkMode ? '#0F1012' : '#EEF2F6';
  const surfaceCodeMinimal = darkMode ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.02)';
  const borderSubtle = darkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)';
  const borderStrong = darkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)';
  const tableHeaderBg = darkMode ? 'rgba(255, 255, 255, 0.035)' : 'rgba(0, 0, 0, 0.03)';
  const tableStripeBg = darkMode ? 'rgba(255, 255, 255, 0.025)' : 'rgba(0, 0, 0, 0.02)';
  const quoteBg = darkMode ? 'rgba(120, 217, 236, 0.05)' : 'rgba(0, 99, 155, 0.04)';
  const checkIconColor = darkMode ? '#131314' : '#FFFFFF';

  return [
    `--surface-base: ${surfaceBase};`,
    `--surface-code-card: ${surfaceCodeCard};`,
    `--surface-code-terminal: ${surfaceCodeTerminal};`,
    `--surface-code-minimal: ${surfaceCodeMinimal};`,
    `--border-subtle: ${borderSubtle};`,
    `--border-strong: ${borderStrong};`,
    `--table-header-bg: ${tableHeaderBg};`,
    `--table-stripe-bg: ${tableStripeBg};`,
    `--quote-bg: ${quoteBg};`,
    `--task-check-color: ${checkIconColor};`,
    `--md-text: ${palette.text};`,
    `--md-heading: ${palette.heading};`,
    `--md-heading-marker: ${palette.headingMarker};`,
    `--md-list-marker: ${palette.listMarker};`,
    `--md-quote: ${palette.quote};`,
    `--md-dialogue: ${palette.dialogue};`,
    `--md-bracket: ${palette.bracket};`,
    `--md-label: ${palette.label};`,
    `--md-emphasis: ${palette.emphasis};`,
    `--md-emphasis-bg: ${palette.emphasisBg};`,
    `--md-code: ${palette.code};`,
    `--md-code-bg: ${palette.codeBg};`,
    `--md-aside: ${palette.aside};`,
    `--md-comment: ${palette.comment};`,
    `--md-number: ${palette.number};`,
    `--md-url: ${palette.url};`,
    `--md-done-task: ${palette.doneTask};`,
  ].join('\n      ');
}

export function buildStandaloneStylesheet(
  options: StandaloneStylesheetOptions,
  activePalette: SemanticPalette,
  printLightPalette: SemanticPalette,
  katexCss: string
): string {
  const fontPreset =
    FONT_STYLE_PRESETS.find((f) => f.id === options.fontStyle) ?? FONT_STYLE_PRESETS[0];
  const monoFontFamily =
    FONT_STYLE_PRESETS.find((f) => f.id === 'mono')?.fontFamily ??
    "'JetBrains Mono', 'SF Mono', monospace";
  const codeBlockLineHeight =
    typeof options.codeBlockLineHeight === 'number' &&
    Number.isFinite(options.codeBlockLineHeight) &&
    options.codeBlockLineHeight > 0
      ? options.codeBlockLineHeight
      : 1.65;
  const codeBlockIndent =
    typeof options.codeBlockIndent === 'number' &&
    Number.isFinite(options.codeBlockIndent) &&
    options.codeBlockIndent > 0
      ? options.codeBlockIndent
      : 0;
  const codeBlockIndentEm =
    codeBlockIndent > 0 ? Math.round(codeBlockIndent * 0.9 * 100) / 100 : 0;
  const useZenWidth = options.zenWidth !== false;

  return `
    :root {
      color-scheme: ${options.darkMode ? 'dark' : 'light'};
      ${buildPaletteCssVars(activePalette, options.darkMode)}
      --doc-font-family: ${fontPreset.fontFamily};
      --doc-mono-family: ${monoFontFamily};
      --doc-font-size: ${options.fontSize}px;
      --doc-line-height: ${options.lineHeight};
      --doc-code-line-height: ${codeBlockLineHeight};
      --doc-code-indent: ${codeBlockIndentEm}em;
    }

    *, *::before, *::after { box-sizing: border-box; }

    html, body {
      margin: 0;
      padding: 0;
      background-color: var(--surface-base);
      color: var(--md-text);
      font-family: var(--doc-font-family);
      font-size: var(--doc-font-size);
      line-height: var(--doc-line-height);
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    .export-page {
      max-width: ${useZenWidth ? '820px' : 'none'};
      margin: ${useZenWidth ? '0 auto' : '0'};
      padding: 48px 32px 72px;
    }

    .export-doc-body {
      word-wrap: break-word;
      overflow-wrap: break-word;
    }

    .md-spacer { height: 0.75rem; }

    .md-hr {
      border: 0;
      height: 1px;
      margin: 1.5rem 0;
      background: linear-gradient(90deg, var(--md-heading), var(--border-subtle), transparent);
      opacity: 0.45;
    }

    .md-heading {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--md-heading);
      font-weight: 600;
      letter-spacing: -0.015em;
      line-height: 1.35;
    }
    .md-h1 { font-size: 1.62em; margin: 1.5rem 0 0.75rem; padding-bottom: 0.6rem; border-bottom: 1px solid var(--border-subtle); }
    .md-h2 { font-size: 1.34em; margin: 1.25rem 0 0.6rem; }
    .md-h2-bar { width: 4px; height: 0.95em; border-radius: 9999px; background-color: var(--md-heading); opacity: 0.8; flex-shrink: 0; }
    .md-h3 { font-size: 1.14em; margin: 1rem 0 0.4rem; }
    .md-h4, .md-h5, .md-h6 { font-size: 1.04em; margin: 0.9rem 0 0.35rem; }

    .md-paragraph { margin: 0.5rem 0; color: var(--md-text); }
    .md-label-prefix { color: var(--md-label); font-weight: 600; }
    .md-bold { color: var(--md-emphasis); font-weight: 600; }
    .md-italic { font-style: italic; opacity: 0.92; }
    .md-strike { text-decoration: line-through; color: var(--md-aside); opacity: 0.8; }
    .md-highlight { color: var(--md-emphasis); background-color: var(--md-emphasis-bg); padding: 0.08em 0.35em; border-radius: 0.35em; }
    .md-dialogue { color: var(--md-dialogue); }
    .md-bracket { color: var(--md-bracket); }
    .md-aside { color: var(--md-aside); }
    .md-number { color: var(--md-number); font-variant-numeric: tabular-nums; }
    .md-tag { color: var(--md-heading); background-color: var(--md-emphasis-bg); padding: 0.08em 0.45em; border-radius: 9999px; font-size: 0.9em; }
    .md-wikilink { color: var(--md-url); text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; }
    .md-link { color: var(--md-url); text-decoration: underline; text-underline-offset: 3px; }
    .md-link-blocked { color: var(--md-aside); text-decoration: line-through; }
    .md-status-badge { display: inline-block; padding: 0.08em 0.5em; border-radius: 9999px; font-size: 0.86em; font-weight: 500; }

    .md-inline-code {
      font-family: var(--doc-mono-family);
      font-size: 0.88em;
      color: var(--md-code);
      background-color: var(--md-code-bg);
      padding: 0.12em 0.42em;
      border-radius: 0.4em;
    }
    .md-inline-code-bold { font-weight: 600; }

    .md-code-block {
      margin: 0.95rem 0;
      padding: 0.9rem 1.25rem;
      font-family: var(--doc-mono-family);
      font-size: 0.86em;
      line-height: var(--doc-code-line-height, 1.65);
      overflow-x: auto;
    }
    .md-code-card {
      border-radius: 1rem;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-card);
    }
    .md-code-terminal {
      border-radius: 1rem;
      border: 1px solid var(--border-strong);
      background-color: var(--surface-code-terminal);
    }
    .md-code-minimal {
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
    }
    .md-code-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 0.5rem;
      user-select: none;
    }
    .md-code-header-left { display: flex; align-items: center; gap: 0.375rem; }
    .md-code-dot { width: 8px; height: 8px; border-radius: 9999px; display: inline-block; }
    .md-code-dot-red { background: rgba(242, 139, 130, 0.55); }
    .md-code-dot-yellow { background: rgba(253, 214, 99, 0.55); }
    .md-code-dot-green { background: rgba(129, 201, 149, 0.55); }
    .md-code-lang { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--md-aside); }
    .md-code-count { font-size: 11px; color: var(--md-aside); font-variant-numeric: tabular-nums; }
    .md-code-pre { margin: 0; padding-left: var(--doc-code-indent, 0em); white-space: pre; overflow-x: auto; font-family: var(--doc-mono-family); color: var(--md-text); }
    .md-code-line { min-height: 1.4em; }
    .md-code-comment { font-style: italic; }
    .md-ct-keyword, .md-code-tok-keyword { color: var(--md-bracket); }
    .md-ct-comment, .md-code-tok-comment { color: var(--md-comment); }
    .md-ct-string, .md-code-tok-string { color: var(--md-dialogue); }
    .md-ct-number, .md-code-tok-number { color: var(--md-number); }
    .md-ct-type, .md-code-tok-type { color: var(--md-heading); }
    .md-ct-decorator, .md-code-tok-decorator { color: var(--md-emphasis); }
    .md-ct-operator, .md-code-tok-operator { color: var(--md-list-marker); }
    .md-ct-property, .md-code-tok-property { color: var(--md-label); }
    .md-ct-punctuation, .md-code-tok-punctuation { color: var(--md-aside); }

    .md-frontmatter {
      margin: 0 0 1.25rem;
      border-radius: 0.85rem;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
      font-size: 0.86em;
    }
    .md-frontmatter-summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0.6rem 0.9rem;
      cursor: pointer;
      color: var(--md-aside);
      font-weight: 500;
      user-select: none;
    }
    .md-frontmatter-title { color: var(--md-heading); }
    .md-frontmatter-count { font-family: var(--doc-mono-family); font-size: 11px; font-variant-numeric: tabular-nums; }
    .md-frontmatter-body {
      border-top: 1px solid var(--border-subtle);
      padding: 0.65rem 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .md-frontmatter-row { display: flex; align-items: baseline; gap: 0.75rem; line-height: 1.5; }
    .md-frontmatter-key { min-width: 5.5rem; color: var(--md-aside); font-family: var(--doc-mono-family); font-size: 0.9em; flex-shrink: 0; }
    .md-frontmatter-value { color: var(--md-text); word-break: break-word; }
    .md-frontmatter-empty { color: var(--md-aside); }
    .md-frontmatter-chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .md-frontmatter-chip {
      display: inline-block;
      padding: 0.08em 0.5em;
      border-radius: 9999px;
      background-color: var(--md-emphasis-bg);
      color: var(--md-heading);
      font-size: 0.9em;
    }

    .md-table-wrap { margin: 0.95rem 0; overflow-x: auto; }
    .md-table-minimal { border-top: 1px solid var(--border-subtle); border-bottom: 1px solid var(--border-subtle); }
    .md-table-bordered, .md-table-striped { border-radius: 1rem; border: 1px solid var(--border-subtle); }
    .md-table-wrap table { width: 100%; border-collapse: collapse; font-size: 0.92em; text-align: left; }
    .md-table-wrap thead tr { border-bottom: 1px solid var(--border-strong); background-color: var(--table-header-bg); }
    .md-table-minimal thead tr { background-color: transparent; }
    .md-table-wrap th { padding: 0.625rem 1rem; font-weight: 600; color: var(--md-heading); }
    .md-table-wrap td { padding: 0.5rem 1rem; color: var(--md-text); border-bottom: 1px solid var(--border-subtle); }
    .md-table-wrap tbody tr:last-child td { border-bottom: 0; }
    .md-table-bordered th, .md-table-bordered td { border-right: 1px solid var(--border-subtle); }
    .md-table-bordered th:last-child, .md-table-bordered td:last-child { border-right: 0; }
    .md-table-striped tbody tr:nth-child(even) { background-color: var(--table-stripe-bg); }

    .md-callout {
      margin: 0.95rem 0;
      padding: 0.8rem 1rem;
      border-radius: 1rem;
      border: 1px solid var(--callout-border);
      border-left: 3px solid var(--callout-accent);
      background-color: var(--callout-bg);
    }
    .md-callout-header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--callout-accent);
      font-size: 0.92em;
      font-weight: 600;
      margin-bottom: 0.35rem;
    }
    .md-callout-body { color: var(--md-text); font-size: 0.96em; }
    .md-callout-line { min-height: 1.4em; margin: 0.15rem 0; }

    .md-quote {
      margin: 1.15rem 0;
      padding: 0.75rem 1.2rem;
      border-left: 3px solid var(--md-quote);
      color: var(--md-quote);
      background-color: color-mix(in srgb, var(--md-quote) 6%, transparent);
      border-radius: 0 0.75rem 0.75rem 0;
    }
    .md-quote-card { border: 1px solid var(--border-subtle); border-left: 3px solid var(--md-quote); border-radius: 0.75rem; }
    .md-quote-editorial { background-color: transparent; font-style: italic; }
    .md-quote-line { min-height: 1.4em; margin: 0.2rem 0; }

    .md-list-item { display: flex; align-items: baseline; gap: 0.85rem; margin: 0.55rem 0; }
    .md-list-marker { color: var(--md-list-marker); flex-shrink: 0; user-select: none; min-width: 1.1em; text-align: center; }
    .md-ordered-marker { font-family: var(--doc-mono-family); font-size: 0.9em; font-weight: 500; font-variant-numeric: tabular-nums; min-width: 1.5em; text-align: right; }
    .md-list-content { flex: 1; min-width: 0; }
    .md-task-box {
      width: 16px;
      height: 16px;
      border-radius: 5px;
      border: 1.5px solid var(--md-list-marker);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transform: translateY(2px);
      color: var(--task-check-color);
    }
    .md-task-box.is-done {
      border-color: var(--md-dialogue);
      background-color: var(--md-dialogue);
    }
    .md-task-item.is-done .md-list-content {
      color: var(--md-done-task);
      text-decoration: line-through;
    }

    .md-image-figure { margin: 1rem 0; text-align: center; }
    .md-image-figure img, .md-image-figure video { max-width: 100%; height: auto; border-radius: 0.75rem; border: 1px solid var(--border-subtle); }
    .md-image-caption { margin-top: 0.4rem; font-size: 0.85em; color: var(--md-aside); }
    .md-image-placeholder {
      display: inline-flex;
      align-items: center;
      gap: 0.6rem;
      margin: 0.5rem 0;
      padding: 0.65rem 0.9rem;
      border-radius: 0.75rem;
      border: 1px dashed var(--border-strong);
      background-color: var(--surface-code-minimal);
      color: var(--md-aside);
      font-size: 0.88em;
    }
    .md-image-placeholder-meta { display: inline-flex; flex-direction: column; gap: 0.15rem; }
    .md-image-placeholder-title { color: var(--md-text); font-weight: 500; }
    .md-image-placeholder-path { font-family: var(--doc-mono-family); font-size: 0.85em; color: var(--md-aside); }
    .md-image-placeholder-badge { font-size: 0.8em; font-weight: 600; color: var(--md-label); }

    .md-math-block {
      margin: 0.85rem 0;
      padding: 0.75rem 1rem;
      border-radius: 1rem;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
      overflow-x: auto;
      text-align: center;
    }
    .md-math-inline { display: inline-block; vertical-align: baseline; margin: 0 0.15em; }
    .md-mermaid-block {
      margin: 1.15rem 0;
      padding: 1rem;
      border-radius: 0.75rem;
      border: 1px solid var(--border-subtle);
      background-color: transparent;
      display: flex;
      justify-content: center;
      overflow-x: auto;
    }
    .md-mermaid-block svg {
      max-width: 100%;
      height: auto;
      display: block;
    }
    .md-mermaid-fallback {
      margin: 1.15rem 0;
    }
    .md-mermaid-fallback-note {
      margin-bottom: 0.45rem;
      padding: 0.45rem 0.75rem;
      border-radius: 0.5rem;
      border: 1px solid var(--border-subtle);
      font-size: 0.84em;
      color: var(--md-aside);
    }
    .md-inline-cmd-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.34em;
      font-size: 0.91em;
      font-weight: 500;
      line-height: 1.35;
      vertical-align: baseline;
      margin: 0 0.1em;
    }
    .md-inline-cmd-badge-toggle,
    .md-inline-cmd-badge-cycle {
      padding: 0.06em 0.48em;
      border-radius: 9999px;
      border: 1px solid var(--border-subtle);
      background-color: var(--surface-code-minimal);
      color: var(--md-text);
    }
    .md-inline-cmd-badge-toggle {
      padding-right: 0.28em;
    }
    .md-inline-badge-switch {
      display: inline-block;
      width: 1.42em;
      height: 0.8em;
      border-radius: 9999px;
      background-color: var(--border-subtle);
      background-image: radial-gradient(circle, var(--md-aside) 0%, var(--md-aside) 55%, transparent 64%);
      background-repeat: no-repeat;
      background-size: 0.58em 0.58em;
      background-position: 0.11em 50%;
    }
    .md-inline-badge-cycle-icon {
      font-size: 0.84em;
      color: var(--md-aside);
    }
    .md-inline-cmd-badge-action {
      padding: 0 0.14em;
      color: var(--md-url);
      border-bottom: 1px solid var(--border-subtle);
    }
    .md-inline-badge-arrow {
      font-size: 0.82em;
      opacity: 0.78;
    }
    .md-footnote-ref {
      font-size: 0.74em;
      line-height: 1;
      vertical-align: super;
      margin-left: 0.14em;
    }
    .md-footnote-ref-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 1.35em;
      padding: 0.06em 0.36em;
      border-radius: 4px;
      font-family: var(--doc-mono-family);
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      text-decoration: none;
      color: var(--md-url);
      background-color: var(--md-emphasis-bg);
    }
    .md-footnote-ref-missing .md-footnote-ref-link {
      color: var(--md-aside);
      background-color: var(--surface-code-minimal);
    }
    .md-footnotes {
      margin-top: 2.25rem;
      padding-top: 1.1rem;
      border-top: 1px solid var(--border-subtle);
    }
    .md-footnotes-title {
      display: flex;
      align-items: center;
      gap: 0.45rem;
      margin-bottom: 0.75rem;
      font-size: 0.82em;
      font-weight: 600;
      color: var(--md-aside);
    }
    .md-footnotes-count {
      padding: 0.05em 0.42em;
      border-radius: 4px;
      font-family: var(--doc-mono-family);
      font-size: 0.9em;
      font-variant-numeric: tabular-nums;
      background-color: var(--surface-code-minimal);
    }
    .md-footnotes-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
    }
    .md-footnote-item {
      display: flex;
      align-items: baseline;
      gap: 0.65rem;
      font-size: 0.92em;
      color: var(--md-text);
    }
    .md-footnote-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 1.55em;
      padding: 0.06em 0.36em;
      border-radius: 4px;
      font-family: var(--doc-mono-family);
      font-size: 0.84em;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
      color: var(--md-url);
      background-color: var(--md-emphasis-bg);
    }
    .md-footnote-content {
      flex: 1;
      min-width: 0;
      word-break: break-word;
    }
    .md-footnote-backref {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-left: 0.45rem;
      padding: 0.04em 0.36em;
      border-radius: 4px;
      font-size: 0.84em;
      text-decoration: none;
      color: var(--md-aside);
      background-color: var(--surface-code-minimal);
    }
    ${katexCss}

    @media print {
      @page {
        size: A4;
        margin: 18mm 16mm;
      }

      :root {
        color-scheme: light;
        ${buildPaletteCssVars(printLightPalette, false)}
        --surface-base: #FFFFFF;
      }

      html, body {
        background: #FFFFFF !important;
        color: var(--md-text) !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }

      .export-page {
        max-width: none;
        padding: 0;
      }

      .md-callout {
        --callout-accent: var(--callout-print-accent);
        --callout-bg: var(--callout-print-bg);
        --callout-border: var(--callout-print-border);
      }

      .md-heading, .md-footnotes-title { break-after: avoid; page-break-after: avoid; }
      .md-code-block, .md-table-wrap, .md-callout, .md-quote, .md-math-block, .md-mermaid-block, .md-image-figure, .md-image-placeholder, .md-frontmatter, .md-footnote-item {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .md-code-pre { white-space: pre-wrap; word-break: break-word; }
      .md-paragraph { orphans: 3; widows: 3; }
    }
  `.trim();
}
