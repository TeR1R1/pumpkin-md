import type { ColorPresetId } from '../../types/editor';
import type { HeatmapIntensityLevel } from '../../utils/writingHeatmapHelpers';

export interface HeatmapPrismLevelToken {
  fillStart: string;
  fillEnd: string;
  border: string;
  facetHighlight: string;
  glow: string;
}

/** 光学写作热力晶阵深浅 8 套主题精密拟物配色令牌 */
export interface HeatmapMatrixThemeTokens {
  /** 一体式阳极氧化拉丝金属底盘渐变 */
  chassisStart: string;
  chassisMid: string;
  chassisEnd: string;
  chassisStroke: string;
  screwHead: string;
  /** 蓝宝石折射腔体与菲涅尔反光 */
  cavityTop: string;
  cavityMid: string;
  cavityBottom: string;
  glassRim: string;
  specularTop: string;
  specularBottom: string;
  innerShadow: string;
  gridGuide: string;
  /** 蚀刻月份/星期标尺文字 */
  scaleLabel: string;
  /** 5 级棱晶亮度梯度（0 空槽 ~ 4 峰值折射） */
  levels: Record<HeatmapIntensityLevel, HeatmapPrismLevelToken>;
  /** 当日焦点微光环 */
  todayRing: string;
  todayGlow: string;
  /** 悬停棱晶克制内晕 */
  hoverStroke: string;
  hoverGlow: string;
  /** 顶部徽章与强调读数 */
  badgeBg: string;
  badgeIcon: string;
  accentText: string;
  streakBg: string;
  streakText: string;
}

const DARK_TOKENS: Record<ColorPresetId, HeatmapMatrixThemeTokens> = {
  aistudio: {
    chassisStart: '#2F333C',
    chassisMid: '#4A505E',
    chassisEnd: '#1D2026',
    chassisStroke: 'rgba(227, 227, 227, 0.22)',
    screwHead: '#23262E',
    cavityTop: '#0E1117',
    cavityMid: '#121722',
    cavityBottom: '#0A0D13',
    glassRim: 'rgba(168, 199, 250, 0.34)',
    specularTop: 'rgba(255, 255, 255, 0.24)',
    specularBottom: 'rgba(255, 255, 255, 0.02)',
    innerShadow: 'rgba(0, 0, 0, 0.72)',
    gridGuide: 'rgba(227, 227, 227, 0.06)',
    scaleLabel: '#9AA0A6',
    levels: {
      0: {
        fillStart: 'rgba(255, 255, 255, 0.045)',
        fillEnd: 'rgba(255, 255, 255, 0.02)',
        border: 'rgba(227, 227, 227, 0.10)',
        facetHighlight: 'rgba(255, 255, 255, 0.08)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#213B6B',
        fillEnd: '#305496',
        border: 'rgba(168, 199, 250, 0.28)',
        facetHighlight: 'rgba(218, 234, 255, 0.28)',
        glow: 'rgba(92, 146, 240, 0.18)',
      },
      2: {
        fillStart: '#315DB3',
        fillEnd: '#4E82E0',
        border: 'rgba(168, 199, 250, 0.42)',
        facetHighlight: 'rgba(232, 242, 255, 0.42)',
        glow: 'rgba(122, 170, 250, 0.26)',
      },
      3: {
        fillStart: '#4F85E6',
        fillEnd: '#85B4FA',
        border: 'rgba(205, 225, 255, 0.56)',
        facetHighlight: 'rgba(244, 249, 255, 0.58)',
        glow: 'rgba(168, 199, 250, 0.34)',
      },
      4: {
        fillStart: '#7CAEF8',
        fillEnd: '#C8DFFE',
        border: 'rgba(238, 246, 255, 0.78)',
        facetHighlight: 'rgba(255, 255, 255, 0.78)',
        glow: 'rgba(168, 199, 250, 0.44)',
      },
    },
    todayRing: '#FDD663',
    todayGlow: 'rgba(253, 214, 99, 0.48)',
    hoverStroke: '#E8F1FF',
    hoverGlow: 'rgba(168, 199, 250, 0.42)',
    badgeBg: 'rgba(168, 199, 250, 0.16)',
    badgeIcon: '#A8C7FA',
    accentText: '#A8C7FA',
    streakBg: 'rgba(253, 214, 99, 0.14)',
    streakText: '#FDD663',
  },
  aurora: {
    chassisStart: '#293533',
    chassisMid: '#465B57',
    chassisEnd: '#1B2422',
    chassisStroke: 'rgba(220, 236, 232, 0.22)',
    screwHead: '#1F2927',
    cavityTop: '#0C1413',
    cavityMid: '#101C1B',
    cavityBottom: '#08100F',
    glassRim: 'rgba(120, 217, 236, 0.34)',
    specularTop: 'rgba(236, 255, 250, 0.24)',
    specularBottom: 'rgba(255, 255, 255, 0.02)',
    innerShadow: 'rgba(5, 12, 10, 0.74)',
    gridGuide: 'rgba(220, 238, 234, 0.06)',
    scaleLabel: '#99B2AC',
    levels: {
      0: {
        fillStart: 'rgba(220, 245, 238, 0.045)',
        fillEnd: 'rgba(220, 245, 238, 0.02)',
        border: 'rgba(210, 236, 230, 0.10)',
        facetHighlight: 'rgba(235, 255, 248, 0.08)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#184A43',
        fillEnd: '#256B60',
        border: 'rgba(129, 201, 149, 0.28)',
        facetHighlight: 'rgba(204, 246, 235, 0.28)',
        glow: 'rgba(65, 175, 152, 0.18)',
      },
      2: {
        fillStart: '#237065',
        fillEnd: '#3B9E8E',
        border: 'rgba(120, 217, 236, 0.42)',
        facetHighlight: 'rgba(220, 252, 248, 0.42)',
        glow: 'rgba(92, 205, 192, 0.26)',
      },
      3: {
        fillStart: '#3DA49B',
        fillEnd: '#6ED4CE',
        border: 'rgba(176, 244, 246, 0.56)',
        facetHighlight: 'rgba(236, 255, 254, 0.58)',
        glow: 'rgba(120, 217, 236, 0.34)',
      },
      4: {
        fillStart: '#68D0D8',
        fillEnd: '#B9F2F7',
        border: 'rgba(232, 254, 255, 0.78)',
        facetHighlight: 'rgba(255, 255, 255, 0.78)',
        glow: 'rgba(120, 217, 236, 0.44)',
      },
    },
    todayRing: '#FDD663',
    todayGlow: 'rgba(253, 214, 99, 0.48)',
    hoverStroke: '#DCFAFF',
    hoverGlow: 'rgba(120, 217, 236, 0.42)',
    badgeBg: 'rgba(120, 217, 236, 0.16)',
    badgeIcon: '#78D9EC',
    accentText: '#78D9EC',
    streakBg: 'rgba(129, 201, 149, 0.15)',
    streakText: '#81C995',
  },
  editorial: {
    chassisStart: '#39322B',
    chassisMid: '#584E43',
    chassisEnd: '#25201B',
    chassisStroke: 'rgba(240, 228, 212, 0.23)',
    screwHead: '#2D2721',
    cavityTop: '#171410',
    cavityMid: '#1F1B16',
    cavityBottom: '#120F0C',
    glassRim: 'rgba(253, 214, 99, 0.32)',
    specularTop: 'rgba(255, 248, 234, 0.23)',
    specularBottom: 'rgba(255, 255, 255, 0.02)',
    innerShadow: 'rgba(10, 8, 5, 0.74)',
    gridGuide: 'rgba(240, 228, 212, 0.06)',
    scaleLabel: '#B5A898',
    levels: {
      0: {
        fillStart: 'rgba(255, 244, 224, 0.045)',
        fillEnd: 'rgba(255, 244, 224, 0.02)',
        border: 'rgba(240, 228, 210, 0.10)',
        facetHighlight: 'rgba(255, 248, 234, 0.08)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#57361C',
        fillEnd: '#7B4D26',
        border: 'rgba(235, 198, 134, 0.28)',
        facetHighlight: 'rgba(255, 236, 200, 0.26)',
        glow: 'rgba(195, 128, 58, 0.18)',
      },
      2: {
        fillStart: '#865324',
        fillEnd: '#B87431',
        border: 'rgba(248, 210, 130, 0.42)',
        facetHighlight: 'rgba(255, 242, 212, 0.40)',
        glow: 'rgba(220, 156, 68, 0.26)',
      },
      3: {
        fillStart: '#B9782C',
        fillEnd: '#E5AB4B',
        border: 'rgba(253, 226, 152, 0.58)',
        facetHighlight: 'rgba(255, 248, 224, 0.56)',
        glow: 'rgba(245, 196, 92, 0.34)',
      },
      4: {
        fillStart: '#DF9F3B',
        fillEnd: '#FFE08A',
        border: 'rgba(255, 246, 208, 0.80)',
        facetHighlight: 'rgba(255, 252, 238, 0.78)',
        glow: 'rgba(253, 214, 99, 0.42)',
      },
    },
    todayRing: '#FFF1C2',
    todayGlow: 'rgba(253, 214, 99, 0.48)',
    hoverStroke: '#FFF5E0',
    hoverGlow: 'rgba(253, 214, 99, 0.40)',
    badgeBg: 'rgba(253, 214, 99, 0.16)',
    badgeIcon: '#FDD663',
    accentText: '#FDD663',
    streakBg: 'rgba(253, 214, 99, 0.16)',
    streakText: '#FFE08A',
  },
  mono: {
    chassisStart: '#2C2E32',
    chassisMid: '#4C4F57',
    chassisEnd: '#1B1C1F',
    chassisStroke: 'rgba(224, 224, 224, 0.24)',
    screwHead: '#222428',
    cavityTop: '#0E0F11',
    cavityMid: '#14161A',
    cavityBottom: '#0A0B0D',
    glassRim: 'rgba(226, 230, 238, 0.30)',
    specularTop: 'rgba(255, 255, 255, 0.24)',
    specularBottom: 'rgba(255, 255, 255, 0.02)',
    innerShadow: 'rgba(0, 0, 0, 0.76)',
    gridGuide: 'rgba(255, 255, 255, 0.06)',
    scaleLabel: '#A0A4AC',
    levels: {
      0: {
        fillStart: 'rgba(255, 255, 255, 0.045)',
        fillEnd: 'rgba(255, 255, 255, 0.02)',
        border: 'rgba(224, 224, 224, 0.10)',
        facetHighlight: 'rgba(255, 255, 255, 0.08)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#343840',
        fillEnd: '#4B505B',
        border: 'rgba(210, 214, 222, 0.28)',
        facetHighlight: 'rgba(240, 242, 248, 0.26)',
        glow: 'rgba(170, 178, 190, 0.16)',
      },
      2: {
        fillStart: '#565C68',
        fillEnd: '#777F8F',
        border: 'rgba(225, 228, 235, 0.42)',
        facetHighlight: 'rgba(248, 250, 255, 0.42)',
        glow: 'rgba(200, 206, 216, 0.22)',
      },
      3: {
        fillStart: '#858D9D',
        fillEnd: '#B4BCCB',
        border: 'rgba(242, 244, 250, 0.58)',
        facetHighlight: 'rgba(255, 255, 255, 0.58)',
        glow: 'rgba(228, 232, 240, 0.30)',
      },
      4: {
        fillStart: '#BAC2D0',
        fillEnd: '#F2F4F8',
        border: 'rgba(255, 255, 255, 0.82)',
        facetHighlight: 'rgba(255, 255, 255, 0.82)',
        glow: 'rgba(255, 255, 255, 0.38)',
      },
    },
    todayRing: '#A8C7FA',
    todayGlow: 'rgba(168, 199, 250, 0.48)',
    hoverStroke: '#FFFFFF',
    hoverGlow: 'rgba(255, 255, 255, 0.36)',
    badgeBg: 'rgba(255, 255, 255, 0.12)',
    badgeIcon: '#E6EAF0',
    accentText: '#E6EAF0',
    streakBg: 'rgba(255, 255, 255, 0.12)',
    streakText: '#FFFFFF',
  },
};

const LIGHT_TOKENS: Record<ColorPresetId, HeatmapMatrixThemeTokens> = {
  aistudio: {
    chassisStart: '#C6CDD8',
    chassisMid: '#EAEFF6',
    chassisEnd: '#AAB4C2',
    chassisStroke: 'rgba(15, 23, 42, 0.20)',
    screwHead: '#9BA5B4',
    cavityTop: '#EEF3FA',
    cavityMid: '#F6F9FE',
    cavityBottom: '#E6EDF7',
    glassRim: 'rgba(11, 87, 208, 0.24)',
    specularTop: 'rgba(255, 255, 255, 0.86)',
    specularBottom: 'rgba(255, 255, 255, 0.10)',
    innerShadow: 'rgba(15, 23, 42, 0.12)',
    gridGuide: 'rgba(15, 23, 42, 0.06)',
    scaleLabel: '#5A6475',
    levels: {
      0: {
        fillStart: 'rgba(15, 23, 42, 0.045)',
        fillEnd: 'rgba(15, 23, 42, 0.025)',
        border: 'rgba(15, 23, 42, 0.11)',
        facetHighlight: 'rgba(255, 255, 255, 0.72)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#C6DCFE',
        fillEnd: '#D9E8FF',
        border: 'rgba(11, 87, 208, 0.24)',
        facetHighlight: 'rgba(255, 255, 255, 0.78)',
        glow: 'rgba(11, 87, 208, 0.12)',
      },
      2: {
        fillStart: '#7EB0FA',
        fillEnd: '#A5C8FC',
        border: 'rgba(11, 87, 208, 0.36)',
        facetHighlight: 'rgba(255, 255, 255, 0.66)',
        glow: 'rgba(11, 87, 208, 0.18)',
      },
      3: {
        fillStart: '#3474E0',
        fillEnd: '#5D96F2',
        border: 'rgba(11, 87, 208, 0.54)',
        facetHighlight: 'rgba(255, 255, 255, 0.52)',
        glow: 'rgba(11, 87, 208, 0.24)',
      },
      4: {
        fillStart: '#0B57D0',
        fillEnd: '#2B6FE0',
        border: 'rgba(7, 56, 140, 0.72)',
        facetHighlight: 'rgba(232, 242, 255, 0.52)',
        glow: 'rgba(11, 87, 208, 0.30)',
      },
    },
    todayRing: '#B45309',
    todayGlow: 'rgba(180, 83, 9, 0.36)',
    hoverStroke: '#0B57D0',
    hoverGlow: 'rgba(11, 87, 208, 0.26)',
    badgeBg: 'rgba(11, 87, 208, 0.10)',
    badgeIcon: '#0B57D0',
    accentText: '#0B57D0',
    streakBg: 'rgba(180, 83, 9, 0.10)',
    streakText: '#92400E',
  },
  aurora: {
    chassisStart: '#BCCAC6',
    chassisMid: '#E4EFEA',
    chassisEnd: '#9EB3AD',
    chassisStroke: 'rgba(20, 38, 34, 0.20)',
    screwHead: '#8EA39D',
    cavityTop: '#EAF5F2',
    cavityMid: '#F4FBF9',
    cavityBottom: '#E1F0EC',
    glassRim: 'rgba(15, 118, 110, 0.24)',
    specularTop: 'rgba(255, 255, 255, 0.86)',
    specularBottom: 'rgba(255, 255, 255, 0.10)',
    innerShadow: 'rgba(15, 52, 48, 0.12)',
    gridGuide: 'rgba(15, 52, 48, 0.06)',
    scaleLabel: '#4A6660',
    levels: {
      0: {
        fillStart: 'rgba(15, 52, 48, 0.045)',
        fillEnd: 'rgba(15, 52, 48, 0.025)',
        border: 'rgba(15, 52, 48, 0.11)',
        facetHighlight: 'rgba(255, 255, 255, 0.74)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#BFECE5',
        fillEnd: '#D6F5F0',
        border: 'rgba(15, 118, 110, 0.24)',
        facetHighlight: 'rgba(255, 255, 255, 0.76)',
        glow: 'rgba(15, 118, 110, 0.12)',
      },
      2: {
        fillStart: '#6FD1C5',
        fillEnd: '#9CE3DA',
        border: 'rgba(15, 118, 110, 0.36)',
        facetHighlight: 'rgba(255, 255, 255, 0.64)',
        glow: 'rgba(15, 118, 110, 0.18)',
      },
      3: {
        fillStart: '#1D9E92',
        fillEnd: '#44BEB2',
        border: 'rgba(15, 118, 110, 0.54)',
        facetHighlight: 'rgba(240, 255, 252, 0.50)',
        glow: 'rgba(15, 118, 110, 0.24)',
      },
      4: {
        fillStart: '#0F766E',
        fillEnd: '#199489',
        border: 'rgba(10, 78, 72, 0.72)',
        facetHighlight: 'rgba(220, 252, 248, 0.50)',
        glow: 'rgba(15, 118, 110, 0.30)',
      },
    },
    todayRing: '#B45309',
    todayGlow: 'rgba(180, 83, 9, 0.36)',
    hoverStroke: '#0F766E',
    hoverGlow: 'rgba(15, 118, 110, 0.26)',
    badgeBg: 'rgba(15, 118, 110, 0.11)',
    badgeIcon: '#0F766E',
    accentText: '#0F766E',
    streakBg: 'rgba(21, 128, 61, 0.10)',
    streakText: '#166534',
  },
  editorial: {
    chassisStart: '#CEC4B7',
    chassisMid: '#F1EAE1',
    chassisEnd: '#B2A596',
    chassisStroke: 'rgba(41, 35, 30, 0.21)',
    screwHead: '#A09383',
    cavityTop: '#F7F1E8',
    cavityMid: '#FCF9F4',
    cavityBottom: '#EFE6DA',
    glassRim: 'rgba(154, 52, 18, 0.22)',
    specularTop: 'rgba(255, 253, 248, 0.86)',
    specularBottom: 'rgba(255, 255, 255, 0.10)',
    innerShadow: 'rgba(52, 36, 20, 0.12)',
    gridGuide: 'rgba(52, 36, 20, 0.06)',
    scaleLabel: '#6D5D4E',
    levels: {
      0: {
        fillStart: 'rgba(52, 36, 20, 0.045)',
        fillEnd: 'rgba(52, 36, 20, 0.025)',
        border: 'rgba(52, 36, 20, 0.11)',
        facetHighlight: 'rgba(255, 252, 245, 0.76)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#F7DFB9',
        fillEnd: '#FDECD1',
        border: 'rgba(180, 83, 9, 0.24)',
        facetHighlight: 'rgba(255, 252, 244, 0.76)',
        glow: 'rgba(180, 83, 9, 0.12)',
      },
      2: {
        fillStart: '#EBBA72',
        fillEnd: '#F4CF96',
        border: 'rgba(180, 83, 9, 0.38)',
        facetHighlight: 'rgba(255, 248, 236, 0.62)',
        glow: 'rgba(180, 83, 9, 0.18)',
      },
      3: {
        fillStart: '#CD7D25',
        fillEnd: '#E59F47',
        border: 'rgba(154, 52, 18, 0.54)',
        facetHighlight: 'rgba(255, 246, 224, 0.48)',
        glow: 'rgba(154, 52, 18, 0.24)',
      },
      4: {
        fillStart: '#9A3412',
        fillEnd: '#C2531D',
        border: 'rgba(112, 34, 10, 0.72)',
        facetHighlight: 'rgba(255, 236, 210, 0.48)',
        glow: 'rgba(154, 52, 18, 0.30)',
      },
    },
    todayRing: '#9A3412',
    todayGlow: 'rgba(154, 52, 18, 0.34)',
    hoverStroke: '#9A3412',
    hoverGlow: 'rgba(154, 52, 18, 0.26)',
    badgeBg: 'rgba(154, 52, 18, 0.10)',
    badgeIcon: '#9A3412',
    accentText: '#9A3412',
    streakBg: 'rgba(154, 52, 18, 0.10)',
    streakText: '#9A3412',
  },
  mono: {
    chassisStart: '#C5C9CF',
    chassisMid: '#EBEEF2',
    chassisEnd: '#A7ACB4',
    chassisStroke: 'rgba(31, 35, 40, 0.21)',
    screwHead: '#969CA4',
    cavityTop: '#EFF1F5',
    cavityMid: '#F8F9FB',
    cavityBottom: '#E7EBEF',
    glassRim: 'rgba(31, 41, 55, 0.22)',
    specularTop: 'rgba(255, 255, 255, 0.88)',
    specularBottom: 'rgba(255, 255, 255, 0.10)',
    innerShadow: 'rgba(15, 23, 42, 0.12)',
    gridGuide: 'rgba(31, 35, 40, 0.06)',
    scaleLabel: '#57606A',
    levels: {
      0: {
        fillStart: 'rgba(31, 35, 40, 0.045)',
        fillEnd: 'rgba(31, 35, 40, 0.025)',
        border: 'rgba(31, 35, 40, 0.11)',
        facetHighlight: 'rgba(255, 255, 255, 0.78)',
        glow: 'transparent',
      },
      1: {
        fillStart: '#D1D6DF',
        fillEnd: '#E2E6ED',
        border: 'rgba(31, 41, 55, 0.24)',
        facetHighlight: 'rgba(255, 255, 255, 0.78)',
        glow: 'rgba(31, 41, 55, 0.10)',
      },
      2: {
        fillStart: '#9AA3B2',
        fillEnd: '#B5BDC9',
        border: 'rgba(31, 41, 55, 0.38)',
        facetHighlight: 'rgba(255, 255, 255, 0.62)',
        glow: 'rgba(31, 41, 55, 0.16)',
      },
      3: {
        fillStart: '#57606E',
        fillEnd: '#778191',
        border: 'rgba(31, 41, 55, 0.56)',
        facetHighlight: 'rgba(240, 244, 250, 0.46)',
        glow: 'rgba(31, 41, 55, 0.22)',
      },
      4: {
        fillStart: '#1F2937',
        fillEnd: '#3A4656',
        border: 'rgba(15, 23, 42, 0.76)',
        facetHighlight: 'rgba(226, 232, 240, 0.48)',
        glow: 'rgba(31, 41, 55, 0.28)',
      },
    },
    todayRing: '#0B57D0',
    todayGlow: 'rgba(11, 87, 208, 0.34)',
    hoverStroke: '#0B57D0',
    hoverGlow: 'rgba(11, 87, 208, 0.24)',
    badgeBg: 'rgba(31, 41, 55, 0.09)',
    badgeIcon: '#1F2937',
    accentText: '#0B57D0',
    streakBg: 'rgba(31, 41, 55, 0.09)',
    streakText: '#0B57D0',
  },
};

export function getHeatmapMatrixThemeTokens(
  darkMode: boolean,
  colorPreset: ColorPresetId
): HeatmapMatrixThemeTokens {
  const modeMap = darkMode ? DARK_TOKENS : LIGHT_TOKENS;
  return modeMap[colorPreset] ?? modeMap.aistudio;
}
