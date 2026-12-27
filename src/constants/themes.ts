export {
  DARK_PALETTES,
  LIGHT_PALETTES,
  LIGHT_PALETTE,
  COLOR_PRESET_META,
  getActivePalette,
  FONT_STYLE_PRESETS,
  getFontClass,
} from '../theme';
import { MAC_SPRING_BASE, MAC_POPOVER_TRANSITION_BASE } from '../theme';

export const GEMINI_HUB_PATH = "/TeRiRi's Home/Gemini 联动.txt";

// Ultra-responsive macOS Spring & Popover curves (Zero sluggishness; derived from src/theme/motion.ts)
export const MAC_SPRING = MAC_SPRING_BASE;

export const MAC_POPOVER_TRANSITION = MAC_POPOVER_TRANSITION_BASE;

export const AGENT_PERSONAS = [
  {
    id: 'concise',
    label: '极简直答',
    rule: '回答请保持极度精炼、直奔主题，用短句或要点列出核心结论，不写多余客套话。',
  },
  {
    id: 'deep',
    label: '深度剖析',
    rule: '回答请从第一性原理出发，剖析底层机制、边界条件与潜在盲点，提供结构化深度推演。',
  },
  {
    id: 'creative',
    label: '灵感缪斯',
    rule: '回答请注重文学质感、意象张力与多维联想，提供3个不同方向的创意延展方案。',
  },
  {
    id: 'Action',
    label: '行动清单',
    rule: '回答请直接转化为可落地的分步执行清单（使用 - [ ] 待办格式），明确优先级与关键产出。',
  },
];

export const PAIR_MAP: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '"': '"',
  "'": "'",
  '`': '`',
  '（': '）',
  '【': '】',
  '《': '》',
  '「': '」',
  '『': '』',
  '“': '”',
  '‘': '’',
};
