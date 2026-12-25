import { ColorPresetId, SemanticPalette } from '../types/editor';

export interface ColorPresetMeta {
  id: ColorPresetId;
  name: string;
  desc: string;
  swatches: [string, string, string, string];
}

export const COLOR_PRESET_META: ColorPresetMeta[] = [
  {
    id: 'aistudio',
    name: 'AI Studio 星夜',
    desc: '蓝金青粉 · 语义最鲜明',
    swatches: ['#A8C7FA', '#FDD663', '#81C995', '#F28B82'],
  },
  {
    id: 'aurora',
    name: '极光森林',
    desc: '翠绿冰蓝 · 清新自然',
    swatches: ['#81C995', '#78D9EC', '#FDD663', '#D7AEFB'],
  },
  {
    id: 'editorial',
    name: '暖金文学',
    desc: '琥珀暖调 · 纸感阅读',
    swatches: ['#FDD663', '#FFB4AB', '#81C995', '#E8EAED'],
  },
  {
    id: 'mono',
    name: '极简银灰',
    desc: '克制单色 · 纯粹留白',
    swatches: ['#FFFFFF', '#A8C7FA', '#C4C7C5', '#8E918F'],
  },
];

export const DARK_PALETTES: Record<ColorPresetId, SemanticPalette> = {
  aistudio: {
    name: 'AI Studio 星夜',
    desc: '蓝金青粉 · 语义最鲜明',
    text: '#E3E3E3',
    heading: '#A8C7FA',
    headingMarker: '#5A769E',
    listMarker: '#FDD663',
    quote: '#78D9EC',
    dialogue: '#81C995',
    bracket: '#D7AEFB',
    label: '#F28B82',
    emphasis: '#FDD663',
    emphasisBg: 'rgba(253, 214, 99, 0.14)',
    code: '#FFB4AB',
    codeBg: 'rgba(255, 180, 171, 0.14)',
    aside: '#9AA0A6',
    comment: '#6E7275',
    number: '#FDD663',
    url: '#78D9EC',
    doneTask: '#6E7275',
  },
  aurora: {
    name: '极光森林',
    desc: '翠绿冰蓝 · 清新自然',
    text: '#E1E6E3',
    heading: '#81C995',
    headingMarker: '#4E7A5B',
    listMarker: '#78D9EC',
    quote: '#A8C7FA',
    dialogue: '#FDD663',
    bracket: '#78D9EC',
    label: '#D7AEFB',
    emphasis: '#81C995',
    emphasisBg: 'rgba(129, 201, 149, 0.14)',
    code: '#FDD663',
    codeBg: 'rgba(253, 214, 99, 0.12)',
    aside: '#8F9E95',
    comment: '#5E6E64',
    number: '#78D9EC',
    url: '#A8C7FA',
    doneTask: '#5E6E64',
  },
  editorial: {
    name: '暖金文学',
    desc: '琥珀暖调 · 纸感阅读',
    text: '#EAE4DC',
    heading: '#FDD663',
    headingMarker: '#8C7536',
    listMarker: '#F28B82',
    quote: '#C4C7C5',
    dialogue: '#FFB4AB',
    bracket: '#A8C7FA',
    label: '#FDD663',
    emphasis: '#FFB4AB',
    emphasisBg: 'rgba(255, 180, 171, 0.14)',
    code: '#81C995',
    codeBg: 'rgba(129, 201, 149, 0.12)',
    aside: '#A69F95',
    comment: '#756F67',
    number: '#F28B82',
    url: '#A8C7FA',
    doneTask: '#756F67',
  },
  mono: {
    name: '极简银灰',
    desc: '克制单色 · 纯粹留白',
    text: '#D8D8D8',
    heading: '#FFFFFF',
    headingMarker: '#6E6E6E',
    listMarker: '#A8C7FA',
    quote: '#9AA0A6',
    dialogue: '#FFFFFF',
    bracket: '#A8C7FA',
    label: '#C4C7C5',
    emphasis: '#FFFFFF',
    emphasisBg: 'rgba(255, 255, 255, 0.12)',
    code: '#A8C7FA',
    codeBg: 'rgba(168, 199, 250, 0.14)',
    aside: '#8E918F',
    comment: '#5E6060',
    number: '#A8C7FA',
    url: '#A8C7FA',
    doneTask: '#5E6060',
  },
};

export const LIGHT_PALETTE: SemanticPalette = {
  name: '晴空纸白',
  desc: '清爽浅色 · 日间阅读',
  text: '#1F1F1F',
  heading: '#0B57D0',
  headingMarker: '#747775',
  listMarker: '#D97706',
  quote: '#0F766E',
  dialogue: '#15803D',
  bracket: '#7E22CE',
  label: '#B91C1C',
  emphasis: '#B45309',
  emphasisBg: 'rgba(245, 158, 11, 0.15)',
  code: '#BE123C',
  codeBg: 'rgba(244, 63, 94, 0.1)',
  aside: '#64748B',
  comment: '#94A3B8',
  number: '#D97706',
  url: '#0284C7',
  doneTask: '#94A3B8',
};

export function getActivePalette(darkMode: boolean, preset: ColorPresetId): SemanticPalette {
  return darkMode ? DARK_PALETTES[preset] : LIGHT_PALETTE;
}
