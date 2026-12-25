import { FontStyleId } from '../types/editor';

export interface FontStylePreset {
  id: FontStyleId;
  label: string;
  desc: string;
  className: string;
  fontFamily: string;
}

export const FONT_STYLE_PRESETS: FontStylePreset[] = [
  {
    id: 'sans',
    label: '现代黑体',
    desc: 'SF Pro / 苹方，清晰干净的现代屏幕阅读体验',
    className: 'font-editorial-sans',
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Plus Jakarta Sans', 'Noto Sans SC', sans-serif",
  },
  {
    id: 'serif',
    label: '人文宋体',
    desc: '宋体 / 思源宋体，适合沉浸长文与散文创作',
    className: 'font-editorial-serif',
    fontFamily: "'Songti SC', 'STSong', 'Noto Serif SC', Georgia, serif",
  },
  {
    id: 'mono',
    label: '等宽代码',
    desc: 'JetBrains Mono / 等宽，精准对齐表格与架构图',
    className: 'font-editorial-mono',
    fontFamily: "'JetBrains Mono', 'SF Mono', 'PingFang SC', 'Noto Sans SC', monospace",
  },
];

export function getFontClass(fontStyle: FontStyleId): string {
  switch (fontStyle) {
    case 'serif':
      return 'font-editorial-serif';
    case 'mono':
      return 'font-editorial-mono';
    case 'sans':
    default:
      return 'font-editorial-sans';
  }
}
