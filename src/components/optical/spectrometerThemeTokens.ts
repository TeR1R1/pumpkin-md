import type { ColorPresetId } from '../../types/editor';
import type { CadenceBandId } from '../../utils/proseCadenceHelpers';

/** 光学写作韵律仪深浅 8 套主题精密拟物配色 Token */
export interface SpectrometerThemeTokens {
  /** 一体式阳极氧化拉丝金属底盘渐变 */
  chassisStart: string;
  chassisMid: string;
  chassisEnd: string;
  chassisStroke: string;
  screwHead: string;
  /** 蓝宝石玻璃折射槽腔与菲涅尔反光 */
  cavityTop: string;
  cavityMid: string;
  cavityBottom: string;
  glassRim: string;
  specularTop: string;
  specularBottom: string;
  causticBounce: string;
  innerShadow: string;
  /** 蚀刻刻度线与标尺读数 */
  tickMinor: string;
  tickMajor: string;
  scaleLabel: string;
  gridLine: string;
  /** 阻尼光学游标与折射光束 */
  cursorStroke: string;
  cursorGlow: string;
  beamCore: string;
  beamHalo: string;
  /** 顶部徽章底色与图标前景色 */
  badgeBg: string;
  badgeIcon: string;
  /** 四档句长光谱色（短句 / 中句 / 长句 / 超长句） */
  bandColors: Record<CadenceBandId, { start: string; end: string; glow: string; softBg: string; text: string }>;
}

const DARK_TOKENS: Record<ColorPresetId, SpectrometerThemeTokens> = {
  aistudio: {
    chassisStart: '#30333B',
    chassisMid: '#484D59',
    chassisEnd: '#1E2026',
    chassisStroke: 'rgba(227, 227, 227, 0.22)',
    screwHead: '#24272E',
    cavityTop: '#0E1117',
    cavityMid: '#121620',
    cavityBottom: '#0A0D12',
    glassRim: 'rgba(168, 199, 250, 0.34)',
    specularTop: 'rgba(255, 255, 255, 0.26)',
    specularBottom: 'rgba(255, 255, 255, 0.02)',
    causticBounce: 'rgba(168, 199, 250, 0.20)',
    innerShadow: 'rgba(0, 0, 0, 0.72)',
    tickMinor: 'rgba(227, 227, 227, 0.24)',
    tickMajor: 'rgba(227, 227, 227, 0.54)',
    scaleLabel: '#9AA0A6',
    gridLine: 'rgba(227, 227, 227, 0.07)',
    cursorStroke: '#E8F1FF',
    cursorGlow: 'rgba(168, 199, 250, 0.55)',
    beamCore: '#A8C7FA',
    beamHalo: 'rgba(168, 199, 250, 0.22)',
    badgeBg: 'rgba(168, 199, 250, 0.16)',
    badgeIcon: '#A8C7FA',
    bandColors: {
      short: { start: '#2E7D78', end: '#7AD7CD', glow: 'rgba(122, 215, 205, 0.42)', softBg: 'rgba(122, 215, 205, 0.14)', text: '#8CE2D8' },
      medium: { start: '#3B6FD8', end: '#A8C7FA', glow: 'rgba(168, 199, 250, 0.45)', softBg: 'rgba(168, 199, 250, 0.16)', text: '#A8C7FA' },
      long: { start: '#B88424', end: '#FDD663', glow: 'rgba(253, 214, 99, 0.42)', softBg: 'rgba(253, 214, 99, 0.15)', text: '#FDD663' },
      veryLong: { start: '#B84A44', end: '#F28B82', glow: 'rgba(242, 139, 130, 0.45)', softBg: 'rgba(242, 139, 130, 0.16)', text: '#F28B82' },
    },
  },
  aurora: {
    chassisStart: '#313746',
    chassisMid: '#4A5268',
    chassisEnd: '#202430',
    chassisStroke: 'rgba(218, 226, 244, 0.24)',
    screwHead: '#272C3A',
    cavityTop: '#131722',
    cavityMid: '#181E2C',
    cavityBottom: '#0E121B',
    glassRim: 'rgba(136, 192, 208, 0.36)',
    specularTop: 'rgba(236, 239, 244, 0.25)',
    specularBottom: 'rgba(236, 239, 244, 0.02)',
    causticBounce: 'rgba(196, 167, 231, 0.22)',
    innerShadow: 'rgba(10, 14, 20, 0.72)',
    tickMinor: 'rgba(216, 222, 233, 0.24)',
    tickMajor: 'rgba(216, 222, 233, 0.56)',
    scaleLabel: '#A3B0C2',
    gridLine: 'rgba(216, 222, 233, 0.08)',
    cursorStroke: '#ECEFF4',
    cursorGlow: 'rgba(136, 192, 208, 0.56)',
    beamCore: '#88C0D0',
    beamHalo: 'rgba(136, 192, 208, 0.22)',
    badgeBg: 'rgba(136, 192, 208, 0.16)',
    badgeIcon: '#88C0D0',
    bandColors: {
      short: { start: '#4E8F8A', end: '#8FBCBB', glow: 'rgba(143, 188, 187, 0.42)', softBg: 'rgba(143, 188, 187, 0.15)', text: '#8FBCBB' },
      medium: { start: '#5F73B8', end: '#A5B4FC', glow: 'rgba(165, 180, 252, 0.45)', softBg: 'rgba(165, 180, 252, 0.16)', text: '#A5B4FC' },
      long: { start: '#B5894A', end: '#EBCB8B', glow: 'rgba(235, 203, 139, 0.42)', softBg: 'rgba(235, 203, 139, 0.15)', text: '#EBCB8B' },
      veryLong: { start: '#9B4852', end: '#E08A95', glow: 'rgba(224, 138, 149, 0.45)', softBg: 'rgba(224, 138, 149, 0.16)', text: '#E69AA4' },
    },
  },
  editorial: {
    chassisStart: '#3A342E',
    chassisMid: '#564E45',
    chassisEnd: '#26221E',
    chassisStroke: 'rgba(240, 228, 210, 0.24)',
    screwHead: '#2E2924',
    cavityTop: '#191613',
    cavityMid: '#201C18',
    cavityBottom: '#13110E',
    glassRim: 'rgba(235, 198, 134, 0.34)',
    specularTop: 'rgba(255, 248, 235, 0.24)',
    specularBottom: 'rgba(255, 248, 235, 0.02)',
    causticBounce: 'rgba(235, 198, 134, 0.20)',
    innerShadow: 'rgba(12, 9, 6, 0.74)',
    tickMinor: 'rgba(240, 228, 210, 0.24)',
    tickMajor: 'rgba(240, 228, 210, 0.54)',
    scaleLabel: '#B5A898',
    gridLine: 'rgba(240, 228, 210, 0.07)',
    cursorStroke: '#FFF5E4',
    cursorGlow: 'rgba(235, 198, 134, 0.54)',
    beamCore: '#EBC686',
    beamHalo: 'rgba(235, 198, 134, 0.22)',
    badgeBg: 'rgba(235, 198, 134, 0.16)',
    badgeIcon: '#EBC686',
    bandColors: {
      short: { start: '#4F7D63', end: '#95C9AA', glow: 'rgba(149, 201, 170, 0.40)', softBg: 'rgba(149, 201, 170, 0.14)', text: '#9FD1B3' },
      medium: { start: '#8C6E42', end: '#EBC686', glow: 'rgba(235, 198, 134, 0.44)', softBg: 'rgba(235, 198, 134, 0.16)', text: '#EBC686' },
      long: { start: '#B56B33', end: '#F2AD6E', glow: 'rgba(242, 173, 110, 0.42)', softBg: 'rgba(242, 173, 110, 0.15)', text: '#F4B880' },
      veryLong: { start: '#A6463D', end: '#E6837A', glow: 'rgba(230, 131, 122, 0.44)', softBg: 'rgba(230, 131, 122, 0.16)', text: '#EB928A' },
    },
  },
  mono: {
    chassisStart: '#323234',
    chassisMid: '#4A4A4E',
    chassisEnd: '#1E1E20',
    chassisStroke: 'rgba(235, 235, 238, 0.22)',
    screwHead: '#262628',
    cavityTop: '#121214',
    cavityMid: '#18181B',
    cavityBottom: '#0D0D0F',
    glassRim: 'rgba(212, 212, 216, 0.30)',
    specularTop: 'rgba(255, 255, 255, 0.24)',
    specularBottom: 'rgba(255, 255, 255, 0.02)',
    causticBounce: 'rgba(212, 212, 216, 0.16)',
    innerShadow: 'rgba(0, 0, 0, 0.74)',
    tickMinor: 'rgba(228, 228, 231, 0.22)',
    tickMajor: 'rgba(228, 228, 231, 0.52)',
    scaleLabel: '#A1A1AA',
    gridLine: 'rgba(228, 228, 231, 0.07)',
    cursorStroke: '#FAFAFA',
    cursorGlow: 'rgba(212, 212, 216, 0.50)',
    beamCore: '#D4D4D8',
    beamHalo: 'rgba(212, 212, 216, 0.20)',
    badgeBg: 'rgba(212, 212, 216, 0.16)',
    badgeIcon: '#E4E4E7',
    bandColors: {
      short: { start: '#4E7D78', end: '#8CCAC4', glow: 'rgba(140, 202, 196, 0.38)', softBg: 'rgba(140, 202, 196, 0.14)', text: '#9AD4CE' },
      medium: { start: '#63666F', end: '#C4C7CE', glow: 'rgba(196, 199, 206, 0.40)', softBg: 'rgba(196, 199, 206, 0.15)', text: '#D4D6DC' },
      long: { start: '#9E8148', end: '#E0C285', glow: 'rgba(224, 194, 133, 0.40)', softBg: 'rgba(224, 194, 133, 0.14)', text: '#E6CB94' },
      veryLong: { start: '#A24B4B', end: '#E58A8A', glow: 'rgba(229, 138, 138, 0.42)', softBg: 'rgba(229, 138, 138, 0.16)', text: '#EB9999' },
    },
  },
};

const LIGHT_TOKENS: Record<ColorPresetId, SpectrometerThemeTokens> = {
  aistudio: {
    chassisStart: '#E9EEF6',
    chassisMid: '#F8FAFD',
    chassisEnd: '#D3DCEB',
    chassisStroke: 'rgba(15, 23, 42, 0.16)',
    screwHead: '#CBD5E1',
    cavityTop: '#F3F7FC',
    cavityMid: '#FFFFFF',
    cavityBottom: '#EAF0F9',
    glassRim: 'rgba(11, 87, 208, 0.26)',
    specularTop: 'rgba(255, 255, 255, 0.88)',
    specularBottom: 'rgba(255, 255, 255, 0.06)',
    causticBounce: 'rgba(11, 87, 208, 0.12)',
    innerShadow: 'rgba(15, 23, 42, 0.12)',
    tickMinor: 'rgba(31, 31, 31, 0.22)',
    tickMajor: 'rgba(31, 31, 31, 0.50)',
    scaleLabel: '#5F6368',
    gridLine: 'rgba(15, 23, 42, 0.06)',
    cursorStroke: '#0B57D0',
    cursorGlow: 'rgba(11, 87, 208, 0.30)',
    beamCore: '#0B57D0',
    beamHalo: 'rgba(11, 87, 208, 0.14)',
    badgeBg: '#D3E3FD',
    badgeIcon: '#0B57D0',
    bandColors: {
      short: { start: '#0F766E', end: '#2AA89B', glow: 'rgba(15, 118, 110, 0.26)', softBg: 'rgba(15, 118, 110, 0.11)', text: '#0F6A63' },
      medium: { start: '#0B57D0', end: '#4C8BF5', glow: 'rgba(11, 87, 208, 0.28)', softBg: 'rgba(11, 87, 208, 0.11)', text: '#0B57D0' },
      long: { start: '#A14607', end: '#D97706', glow: 'rgba(180, 83, 9, 0.26)', softBg: 'rgba(180, 83, 9, 0.11)', text: '#9A4408' },
      veryLong: { start: '#B3261E', end: '#DC4C43', glow: 'rgba(179, 38, 30, 0.28)', softBg: 'rgba(179, 38, 30, 0.11)', text: '#B3261E' },
    },
  },
  aurora: {
    chassisStart: '#E6E9F3',
    chassisMid: '#F6F8FC',
    chassisEnd: '#D1D7EA',
    chassisStroke: 'rgba(46, 52, 64, 0.18)',
    screwHead: '#C5CEDD',
    cavityTop: '#F1F4FB',
    cavityMid: '#FAFCFF',
    cavityBottom: '#E7ECF7',
    glassRim: 'rgba(79, 70, 229, 0.24)',
    specularTop: 'rgba(255, 255, 255, 0.88)',
    specularBottom: 'rgba(255, 255, 255, 0.06)',
    causticBounce: 'rgba(79, 70, 229, 0.12)',
    innerShadow: 'rgba(46, 52, 64, 0.12)',
    tickMinor: 'rgba(46, 52, 64, 0.22)',
    tickMajor: 'rgba(46, 52, 64, 0.50)',
    scaleLabel: '#4C566A',
    gridLine: 'rgba(46, 52, 64, 0.06)',
    cursorStroke: '#4338CA',
    cursorGlow: 'rgba(67, 56, 202, 0.28)',
    beamCore: '#4338CA',
    beamHalo: 'rgba(67, 56, 202, 0.14)',
    badgeBg: 'rgba(67, 56, 202, 0.12)',
    badgeIcon: '#4338CA',
    bandColors: {
      short: { start: '#0F766E', end: '#2FA39A', glow: 'rgba(15, 118, 110, 0.26)', softBg: 'rgba(15, 118, 110, 0.11)', text: '#0E6B63' },
      medium: { start: '#4338CA', end: '#6366F1', glow: 'rgba(67, 56, 202, 0.28)', softBg: 'rgba(67, 56, 202, 0.12)', text: '#3730A3' },
      long: { start: '#9A631A', end: '#C98A2E', glow: 'rgba(154, 99, 26, 0.26)', softBg: 'rgba(154, 99, 26, 0.11)', text: '#8C5916' },
      veryLong: { start: '#A23743', end: '#C95A66', glow: 'rgba(162, 55, 67, 0.28)', softBg: 'rgba(162, 55, 67, 0.11)', text: '#9D333F' },
    },
  },
  editorial: {
    chassisStart: '#EFE7DB',
    chassisMid: '#FAF6F0',
    chassisEnd: '#DDD1C0',
    chassisStroke: 'rgba(62, 49, 36, 0.18)',
    screwHead: '#D0C2AE',
    cavityTop: '#F8F3EB',
    cavityMid: '#FFFDFA',
    cavityBottom: '#EFE6D9',
    glassRim: 'rgba(140, 92, 34, 0.28)',
    specularTop: 'rgba(255, 252, 245, 0.88)',
    specularBottom: 'rgba(255, 252, 245, 0.06)',
    causticBounce: 'rgba(140, 92, 34, 0.12)',
    innerShadow: 'rgba(62, 49, 36, 0.12)',
    tickMinor: 'rgba(62, 49, 36, 0.22)',
    tickMajor: 'rgba(62, 49, 36, 0.50)',
    scaleLabel: '#665848',
    gridLine: 'rgba(62, 49, 36, 0.06)',
    cursorStroke: '#8C5C22',
    cursorGlow: 'rgba(140, 92, 34, 0.30)',
    beamCore: '#8C5C22',
    beamHalo: 'rgba(140, 92, 34, 0.14)',
    badgeBg: 'rgba(140, 92, 34, 0.14)',
    badgeIcon: '#8C5C22',
    bandColors: {
      short: { start: '#2F6F4E', end: '#569A75', glow: 'rgba(47, 111, 78, 0.26)', softBg: 'rgba(47, 111, 78, 0.11)', text: '#2A6345' },
      medium: { start: '#8C5C22', end: '#BA8442', glow: 'rgba(140, 92, 34, 0.28)', softBg: 'rgba(140, 92, 34, 0.12)', text: '#7D511D' },
      long: { start: '#A6521B', end: '#D47B3D', glow: 'rgba(166, 82, 27, 0.26)', softBg: 'rgba(166, 82, 27, 0.11)', text: '#994A17' },
      veryLong: { start: '#A83228', end: '#CF564B', glow: 'rgba(168, 50, 40, 0.28)', softBg: 'rgba(168, 50, 40, 0.11)', text: '#9E2E24' },
    },
  },
  mono: {
    chassisStart: '#EAECEF',
    chassisMid: '#F8F9FA',
    chassisEnd: '#D6D9DF',
    chassisStroke: 'rgba(24, 24, 27, 0.16)',
    screwHead: '#CBD0D8',
    cavityTop: '#F4F5F7',
    cavityMid: '#FFFFFF',
    cavityBottom: '#ECEEF1',
    glassRim: 'rgba(63, 63, 70, 0.24)',
    specularTop: 'rgba(255, 255, 255, 0.90)',
    specularBottom: 'rgba(255, 255, 255, 0.06)',
    causticBounce: 'rgba(63, 63, 70, 0.10)',
    innerShadow: 'rgba(24, 24, 27, 0.11)',
    tickMinor: 'rgba(24, 24, 27, 0.22)',
    tickMajor: 'rgba(24, 24, 27, 0.50)',
    scaleLabel: '#52525B',
    gridLine: 'rgba(24, 24, 27, 0.06)',
    cursorStroke: '#27272A',
    cursorGlow: 'rgba(39, 39, 42, 0.26)',
    beamCore: '#3F3F46',
    beamHalo: 'rgba(63, 63, 70, 0.12)',
    badgeBg: 'rgba(39, 39, 42, 0.10)',
    badgeIcon: '#27272A',
    bandColors: {
      short: { start: '#1F6E68', end: '#499E97', glow: 'rgba(31, 110, 104, 0.24)', softBg: 'rgba(31, 110, 104, 0.11)', text: '#1A5E59' },
      medium: { start: '#3F3F46', end: '#71717A', glow: 'rgba(63, 63, 70, 0.24)', softBg: 'rgba(63, 63, 70, 0.11)', text: '#27272A' },
      long: { start: '#8C6214', end: '#C28F2C', glow: 'rgba(140, 98, 20, 0.24)', softBg: 'rgba(140, 98, 20, 0.11)', text: '#7C5610' },
      veryLong: { start: '#A62828', end: '#CF5353', glow: 'rgba(166, 40, 40, 0.26)', softBg: 'rgba(166, 40, 40, 0.11)', text: '#992222' },
    },
  },
};

export function getSpectrometerThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): SpectrometerThemeTokens {
  const table = darkMode ? DARK_TOKENS : LIGHT_TOKENS;
  return table[colorPreset] ?? table.aistudio;
}
