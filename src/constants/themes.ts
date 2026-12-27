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

// Ultra-responsive macOS Spring & Popover curves (Zero sluggishness; derived from src/theme/motion.ts)
export const MAC_SPRING = MAC_SPRING_BASE;

export const MAC_POPOVER_TRANSITION = MAC_POPOVER_TRANSITION_BASE;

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
