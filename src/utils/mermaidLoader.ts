import type { ColorPresetId } from '../types/editor';
import { DARK_PALETTES, LIGHT_PALETTES } from '../theme/palettes';

export interface MermaidRenderResult {
  svg: string | null;
  error: string | null;
}

export interface MermaidRenderOptions {
  darkMode: boolean;
  colorPreset: ColorPresetId;
  /** 可选自定义渲染器（供 Node 单测注入替身，避免依赖真实浏览器 SVG DOM） */
  customRenderer?: (
    source: string,
    config: MermaidRuntimeConfig
  ) => Promise<string>;
}

export interface MermaidViewerState {
  source: string;
  svg: string | null;
  title?: string;
  error?: string | null;
}

export interface MermaidThemeVariables {
  darkMode: boolean;
  background: string;
  fontFamily: string;
  fontSize: string;
  primaryColor: string;
  primaryTextColor: string;
  primaryBorderColor: string;
  secondaryColor: string;
  secondaryTextColor: string;
  secondaryBorderColor: string;
  tertiaryColor: string;
  tertiaryTextColor: string;
  tertiaryBorderColor: string;
  mainBkg: string;
  nodeBkg: string;
  nodeBorder: string;
  clusterBkg: string;
  clusterBorder: string;
  lineColor: string;
  textColor: string;
  titleColor: string;
  edgeLabelBackground: string;
  actorBkg: string;
  actorBorder: string;
  actorTextColor: string;
  actorLineColor: string;
  signalColor: string;
  signalTextColor: string;
  labelBoxBkgColor: string;
  labelBoxBorderColor: string;
  labelTextColor: string;
  loopTextColor: string;
  noteBkgColor: string;
  noteTextColor: string;
  noteBorderColor: string;
  activationBorderColor: string;
  activationBkgColor: string;
  sequenceNumberColor: string;
  cScale0: string;
  cScale1: string;
  cScale2: string;
  cScale3: string;
}

export interface MermaidRuntimeConfig {
  startOnLoad: false;
  securityLevel: 'strict';
  suppressErrorRendering: true;
  theme: 'base';
  themeVariables: MermaidThemeVariables;
  flowchart: {
    useMaxWidth: true;
    htmlLabels: false;
    curve: 'basis';
  };
  sequence: {
    useMaxWidth: true;
  };
}

export interface MermaidPreviewFrameState {
  svg: string | null;
  error: string | null;
  isStale: boolean;
}

interface MermaidApiLike {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string) => Promise<{ svg: string }>;
}

let mermaidPromise: Promise<MermaidApiLike> | null = null;
let loadedMermaid: MermaidApiLike | null = null;
let renderIdSeq = 0;
let renderQueue: Promise<unknown> = Promise.resolve();

export const MERMAID_CACHE_MAX = 200;
const mermaidRenderCache = new Map<string, MermaidRenderResult>();

const MERMAID_FONT_STACK =
  '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';

/**
 * 读取 DARK_PALETTES / LIGHT_PALETTES 共 8 套深浅语义色板，动态生成 Mermaid themeVariables。
 * 遵循 pumpkin-md-design-system 深浅严格对称规范：深色画布 #131314 / 浮层 #1E1F20，浅色画布 #F8FAFD / 浮层 #FFFFFF。
 */
export function buildMermaidThemeVariables(
  darkMode: boolean,
  colorPreset: ColorPresetId
): MermaidThemeVariables {
  const palettes = darkMode ? DARK_PALETTES : LIGHT_PALETTES;
  const palette = palettes[colorPreset] ?? palettes.aistudio;

  const canvasBg = darkMode ? '#131314' : '#F8FAFD';
  const surfaceBg = darkMode ? '#1E1F20' : '#FFFFFF';
  const secondaryBg = darkMode ? '#26282B' : '#EEF2F7';
  const clusterBg = darkMode ? '#1A1B1E' : '#F1F5FA';
  const noteBg = darkMode ? '#252629' : '#FFFDF5';

  return {
    darkMode,
    background: canvasBg,
    fontFamily: MERMAID_FONT_STACK,
    fontSize: '14px',
    primaryColor: surfaceBg,
    primaryTextColor: palette.text,
    primaryBorderColor: palette.heading,
    secondaryColor: secondaryBg,
    secondaryTextColor: palette.text,
    secondaryBorderColor: palette.quote,
    tertiaryColor: clusterBg,
    tertiaryTextColor: palette.text,
    tertiaryBorderColor: palette.comment,
    mainBkg: surfaceBg,
    nodeBkg: surfaceBg,
    nodeBorder: palette.heading,
    clusterBkg: clusterBg,
    clusterBorder: palette.headingMarker,
    lineColor: palette.aside,
    textColor: palette.text,
    titleColor: palette.heading,
    edgeLabelBackground: canvasBg,
    actorBkg: surfaceBg,
    actorBorder: palette.heading,
    actorTextColor: palette.text,
    actorLineColor: palette.aside,
    signalColor: palette.text,
    signalTextColor: palette.text,
    labelBoxBkgColor: secondaryBg,
    labelBoxBorderColor: palette.quote,
    labelTextColor: palette.text,
    loopTextColor: palette.heading,
    noteBkgColor: noteBg,
    noteTextColor: palette.text,
    noteBorderColor: palette.listMarker,
    activationBorderColor: palette.heading,
    activationBkgColor: secondaryBg,
    sequenceNumberColor: canvasBg,
    cScale0: palette.heading,
    cScale1: palette.quote,
    cScale2: palette.dialogue,
    cScale3: palette.listMarker,
  };
}

export function buildMermaidRuntimeConfig(
  darkMode: boolean,
  colorPreset: ColorPresetId
): MermaidRuntimeConfig {
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    themeVariables: buildMermaidThemeVariables(darkMode, colorPreset),
    flowchart: {
      useMaxWidth: true,
      htmlLabels: false,
      curve: 'basis',
    },
    sequence: {
      useMaxWidth: true,
    },
  };
}

/**
 * 对 Mermaid 输出的 SVG 执行严格安全清理：
 * 拦截 <script>、<iframe>、<object>、<embed>、内联 on* 事件属性与 javascript:/vbscript:/data:text/html 协议。
 */
export function sanitizeMermaidSvg(rawSvg: string): string {
  if (!rawSvg || typeof rawSvg !== 'string') return '';

  let cleaned = rawSvg
    // 移除危险标签及其内容
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<link\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*\/?>/gi, '')
    // 移除所有 on* 事件属性（双引号、单引号、无引号）
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // 清理 href / xlink:href / src 中的危险协议
    .replace(
      /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*')/gi,
      ''
    )
    .replace(
      /\s+src\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*')/gi,
      ''
    );

  // 确保输出以 <svg 开头且闭合，防止夹带非 SVG 载荷
  const svgStart = cleaned.search(/<svg\b/i);
  const svgEnd = cleaned.lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1 || svgEnd <= svgStart) {
    return '';
  }
  cleaned = cleaned.slice(svgStart, svgEnd + '</svg>'.length).trim();
  return cleaned;
}

export function getMermaidRenderCacheKey(
  source: string,
  darkMode: boolean,
  colorPreset: ColorPresetId
): string {
  return `${darkMode ? 'D' : 'L'}:${colorPreset}:${source.trim()}`;
}

export function getCachedMermaidRender(
  source: string,
  darkMode: boolean,
  colorPreset: ColorPresetId
): MermaidRenderResult | undefined {
  const key = getMermaidRenderCacheKey(source, darkMode, colorPreset);
  const hit = mermaidRenderCache.get(key);
  if (hit) {
    // LRU 命中刷新：删除后重新插入队尾
    mermaidRenderCache.delete(key);
    mermaidRenderCache.set(key, hit);
  }
  return hit;
}

function setCachedMermaidRender(key: string, result: MermaidRenderResult): void {
  if (mermaidRenderCache.has(key)) {
    mermaidRenderCache.delete(key);
  } else if (mermaidRenderCache.size >= MERMAID_CACHE_MAX) {
    const oldest = mermaidRenderCache.keys().next().value;
    if (oldest !== undefined) {
      mermaidRenderCache.delete(oldest);
    }
  }
  mermaidRenderCache.set(key, result);
}

export function clearMermaidRenderCache(): void {
  mermaidRenderCache.clear();
}

export function getMermaidRenderCacheSize(): number {
  return mermaidRenderCache.size;
}

export function allocateMermaidRenderId(): string {
  renderIdSeq += 1;
  return `pumpkin-mmd-${renderIdSeq}`;
}

/**
 * 动态按需懒加载 mermaid 运行时（单飞并发锁）。
 * 纯文本文档首屏绝不触发此导入，实现零下载开销。
 */
export async function loadMermaid(): Promise<MermaidApiLike> {
  if (loadedMermaid) return loadedMermaid;
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((mod) => {
        const resolved =
          (mod as unknown as { default?: MermaidApiLike }).default ||
          (mod as unknown as MermaidApiLike);
        loadedMermaid = resolved;
        return resolved;
      })
      .catch((err) => {
        mermaidPromise = null;
        throw err;
      });
  }
  return mermaidPromise;
}

/**
 * 保留上一帧有效 SVG 的降级辅助函数：
 * 编辑态输入未完成语法导致解析失败时，继续展示上一帧有效 SVG 并附带错误提示，避免画面闪烁与高度跳变。
 */
export function resolveMermaidPreviewFrame(
  prevGoodSvg: string | null,
  nextResult: MermaidRenderResult
): MermaidPreviewFrameState {
  if (nextResult.svg) {
    return {
      svg: nextResult.svg,
      error: null,
      isStale: false,
    };
  }
  if (prevGoodSvg) {
    return {
      svg: prevGoodSvg,
      error: nextResult.error || 'Mermaid 语法解析失败',
      isStale: true,
    };
  }
  return {
    svg: null,
    error: nextResult.error || 'Mermaid 语法解析失败',
    isStale: false,
  };
}

function formatMermaidError(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message.trim();
    if (msg) {
      // 取首行简洁错误说明，避免冗长堆栈污染 UI
      return msg.split('\n')[0].slice(0, 180);
    }
  }
  return 'Mermaid 图表语法解析失败';
}

/**
 * 按需渲染 Mermaid 图表源码为经过安全清理的矢量 SVG。
 * 串行化 initialize + render，避免并发切换深浅色板时产生主题竞争。
 */
export async function renderMermaidDiagram(
  source: string,
  options: MermaidRenderOptions
): Promise<MermaidRenderResult> {
  const trimmed = source.trim();
  if (!trimmed) {
    return { svg: null, error: '空 Mermaid 图表' };
  }

  const { darkMode, colorPreset, customRenderer } = options;
  const cacheKey = getMermaidRenderCacheKey(trimmed, darkMode, colorPreset);

  // 非测试注入模式下命中 LRU 缓存直接返回
  if (!customRenderer) {
    const cached = getCachedMermaidRender(trimmed, darkMode, colorPreset);
    if (cached) return cached;
  }

  const runtimeConfig = buildMermaidRuntimeConfig(darkMode, colorPreset);

  const executeRender = async (): Promise<MermaidRenderResult> => {
    try {
      let rawSvg: string;
      if (customRenderer) {
        rawSvg = await customRenderer(trimmed, runtimeConfig);
      } else {
        const mermaid = await loadMermaid();
        mermaid.initialize(runtimeConfig as unknown as Record<string, unknown>);
        const renderId = allocateMermaidRenderId();
        const output = await mermaid.render(renderId, trimmed);
        rawSvg = output?.svg ?? '';
      }

      const safeSvg = sanitizeMermaidSvg(rawSvg);
      if (!safeSvg) {
        const failRes: MermaidRenderResult = {
          svg: null,
          error: 'Mermaid 渲染输出为空或未通过安全校验',
        };
        if (!customRenderer) {
          setCachedMermaidRender(cacheKey, failRes);
        }
        return failRes;
      }

      const okRes: MermaidRenderResult = { svg: safeSvg, error: null };
      if (!customRenderer) {
        setCachedMermaidRender(cacheKey, okRes);
      }
      return okRes;
    } catch (err: unknown) {
      const failRes: MermaidRenderResult = {
        svg: null,
        error: formatMermaidError(err),
      };
      if (!customRenderer) {
        setCachedMermaidRender(cacheKey, failRes);
      }
      return failRes;
    }
  };

  if (customRenderer) {
    return executeRender();
  }

  const queued = renderQueue.then(executeRender, executeRender);
  renderQueue = queued.then(
    () => undefined,
    () => undefined
  );
  return queued;
}
