import React, { createContext, useContext } from 'react';
import { KnobAccent } from './RotaryKnob';

export type SkinId = 'latte' | 'obsidian' | 'atelier' | 'crimson';
export type KnobStyle = 'knurled' | 'fluted' | 'pointer';

export interface KnobAccentColors {
  arc: string;
  capSpec: string;
  capLight: string;
  capMid: string;
  capDark: string;
  capRim: string;
  activeText: string;
}

export interface SkinTheme {
  id: SkinId;
  name: string;
  knobStyle: KnobStyle;
  swatchPrimary: string;
  swatchAccent: string;
  // Knob SVG palette
  knobs: Record<KnobAccent, KnobAccentColors>;
  knobBaseGrad: [string, string, string, string];
  knobSkirtGrad: [string, string, string, string];
  knobBevelGrad: [string, string, string, string, string];
  knobPointerCap: string;
  knobPointerSkirt: string;
  knobTickMajor: string;
  knobTickMinor: string;
  knobTrackStroke: string;
  knobRingOuter: string;
  knobRingHi: string;
  knobShadowRgb: string;
  knobLabelColor: string;
  knobValueColor: string;
  knobSublabelColor: string;
  // Envelope & LFO OLED accent hexes
  envStroke: Record<KnobAccent, string>;
  ledHex: Record<KnobAccent, string>;
  ledOffHex: string;
  // Galvanometer meter colors
  meterArc: string;
  meterTick: string;
  meterTickEnd: string;
  meterText: string;
  meterNeedle1: string;
  meterNeedle2: string;
  meterHub: string;
  // Mod Matrix live meter
  modPosHex: string;
  modNegHex: string;
  // Stereo Output VU Meter (unique per skin; red appears only in the hot zone)
  vu: VuMeterColors;
}

export interface VuMeterColors {
  low: string;
  lowBright: string;
  mid: string;
  midBright: string;
  hot: string;
  hotBright: string;
  off: string;
  peak: string;
  scaleText: string;
  scaleHot: string;
}

export const SKIN_LIST: SkinId[] = ['latte', 'obsidian', 'atelier', 'crimson'];

export const SKIN_THEMES: Record<SkinId, SkinTheme> = {
  // SKIN 1: Aged Brushed Café Latte + Oiled Walnut + Steel-Blue & Botanical Green (Knurled Aluminum Cap)
  latte: {
    id: 'latte',
    name: 'Café Latte',
    knobStyle: 'knurled',
    swatchPrimary: '#e5ccbe',
    swatchAccent: '#2f729c',
    knobs: {
      blue: {
        arc: '#2c6f99',
        capSpec: '#f5f8fb',
        capLight: '#cfd9e3',
        capMid: '#91a2b2',
        capDark: '#4f6070',
        capRim: '#4a8cb5',
        activeText: '#1a4d6d',
      },
      green: {
        arc: '#237d65',
        capSpec: '#f4faf7',
        capLight: '#cadfd7',
        capMid: '#8ba49b',
        capDark: '#4c625a',
        capRim: '#439c84',
        activeText: '#155846',
      },
      teal: {
        arc: '#256978',
        capSpec: '#f3f9fa',
        capLight: '#c8dce0',
        capMid: '#88a1a8',
        capDark: '#4a5f66',
        capRim: '#478b99',
        activeText: '#154a56',
      },
    },
    knobBaseGrad: ['#6a6258', '#2e2924', '#12100e', '#3b352f'],
    knobSkirtGrad: ['#524a42', '#27231f', '#141210', '#090807'],
    knobBevelGrad: ['#fbf8f3', '#b8b0a6', '#3d3731', '#181512', '#8f867c'],
    knobPointerCap: '#1c1814',
    knobPointerSkirt: '#ece4d8',
    knobTickMajor: '#33271c',
    knobTickMinor: '#73604d',
    knobTrackStroke: 'rgba(54,36,18,0.26)',
    knobRingOuter: 'rgba(64,44,24,0.22)',
    knobRingHi: 'rgba(255,250,242,0.42)',
    knobShadowRgb: '22,12,4',
    knobLabelColor: '#3c2f23',
    knobValueColor: '#1f1711',
    knobSublabelColor: '#665442',
    envStroke: { blue: '#6cb7e3', green: '#68d4b7', teal: '#67c2d4' },
    ledHex: { blue: '#357ea8', green: '#2b8b72', teal: '#2c798a' },
    ledOffHex: '#7a6d5f',
    meterArc: '#4a3820',
    meterTick: '#3a2b18',
    meterTickEnd: '#1f6452',
    meterText: '#523d23',
    meterNeedle1: '#1f1810',
    meterNeedle2: '#256787',
    meterHub: '#2b2116',
    modPosHex: '#4dc4a5',
    modNegHex: '#5caae0',
    vu: {
      low: '#238c6f',
      lowBright: '#4cd6b0',
      mid: '#2e80b3',
      midBright: '#6cc2f5',
      hot: '#cc4a45',
      hotBright: '#f2635e',
      off: 'rgba(218,202,184,0.11)',
      peak: '#f7f1e6',
      scaleText: '#a89a87',
      scaleHot: '#eb6c67',
    },
  },

  // SKIN 2: Obsidian — Matte Carbon + Gunmetal + Strictly 2 Desaturated Colors (Dark Oxblood Red & Muted Pewter-Steel)
  // Hardware Knob Type: Vintage Moog / Oberheim Scalloped Fluted Skirt + Flat Brushed Pewter Top Inlay
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian',
    knobStyle: 'fluted',
    swatchPrimary: '#1a1d22',
    swatchAccent: '#8c2932',
    knobs: {
      // Accent 1: Dark Desaturated Crimson / Oxblood Red
      blue: {
        arc: '#963039',
        capSpec: '#eceff4',
        capLight: '#adb3bd',
        capMid: '#69707a',
        capDark: '#2b3038',
        capRim: '#b34650',
        activeText: '#d4747d',
      },
      // Accent 2: Muted Cool Pewter-Steel
      green: {
        arc: '#6c7988',
        capSpec: '#eef2f6',
        capLight: '#acb4be',
        capMid: '#69727d',
        capDark: '#2a3038',
        capRim: '#8d9bab',
        activeText: '#aebbc9',
      },
      // Unified with Accent 1 (Dark Red) — strictly 2 desaturated colors max
      teal: {
        arc: '#963039',
        capSpec: '#eceff4',
        capLight: '#adb3bd',
        capMid: '#69707a',
        capDark: '#2b3038',
        capRim: '#b34650',
        activeText: '#d4747d',
      },
    },
    knobBaseGrad: ['#32363e', '#1a1d22', '#0b0c0f', '#252930'],
    knobSkirtGrad: ['#2d3138', '#191c21', '#0e1013', '#07080a'],
    knobBevelGrad: ['#e2e7ef', '#8e96a3', '#30353e', '#14171c', '#767e8b'],
    knobPointerCap: '#f2e8e9',
    knobPointerSkirt: '#b54852',
    knobTickMajor: '#9aa0aa',
    knobTickMinor: '#4d535e',
    knobTrackStroke: 'rgba(255,255,255,0.1)',
    knobRingOuter: 'rgba(0,0,0,0.68)',
    knobRingHi: 'rgba(255,255,255,0.09)',
    knobShadowRgb: '0,0,0',
    knobLabelColor: '#a8aeb7',
    knobValueColor: '#e2dde0',
    knobSublabelColor: '#777e88',
    envStroke: { blue: '#c45660', green: '#8c9eb0', teal: '#c45660' },
    ledHex: { blue: '#9e333d', green: '#6d7c8c', teal: '#9e333d' },
    ledOffHex: '#353942',
    meterArc: '#73383e',
    meterTick: '#9c5259',
    meterTickEnd: '#7a8a9c',
    meterText: '#b56c73',
    meterNeedle1: '#cc545f',
    meterNeedle2: '#8d9fb0',
    meterHub: '#111317',
    modPosHex: '#c45660',
    modNegHex: '#8c9eb0',
    vu: {
      low: '#55677a',
      lowBright: '#859db5',
      mid: '#a6bacf',
      midBright: '#dce8f5',
      hot: '#ab2b37',
      hotBright: '#e34453',
      off: 'rgba(182,196,214,0.08)',
      peak: '#eef3f9',
      scaleText: '#7a8594',
      scaleHot: '#dc5663',
    },
  },

  // SKIN 3: Cobalt Lab — Matte Silver-Porcelain + Strictly 2 Desaturated Colors (Muted Slate-Cobalt & Muted Oxide-Clay)
  // Hardware Knob Type: Precision Braun / Buchla / Davies 1900H Cylindrical Pointer Beak Knob
  atelier: {
    id: 'atelier',
    name: 'Cobalt Lab',
    knobStyle: 'pointer',
    swatchPrimary: '#dde3e8',
    swatchAccent: '#4b6682',
    knobs: {
      // Accent 1: Muted Slate-Cobalt (unified with teal so max 2 desaturated colors exist)
      blue: {
        arc: '#4b6682',
        capSpec: '#f7f9fc',
        capLight: '#d4dde5',
        capMid: '#96a3b0',
        capDark: '#53606e',
        capRim: '#4b6682',
        activeText: '#3b536b',
      },
      // Accent 2: Muted Oxide-Clay
      green: {
        arc: '#8f5a4f',
        capSpec: '#faf6f5',
        capLight: '#ded2ce',
        capMid: '#a3938f',
        capDark: '#5e504c',
        capRim: '#8f5a4f',
        activeText: '#75473e',
      },
      // Unified with Accent 1 (Slate-Cobalt) — strictly 2 colors max
      teal: {
        arc: '#4b6682',
        capSpec: '#f7f9fc',
        capLight: '#d4dde5',
        capMid: '#96a3b0',
        capDark: '#53606e',
        capRim: '#4b6682',
        activeText: '#3b536b',
      },
    },
    knobBaseGrad: ['#5b6570', '#38404a', '#1d2329', '#49525c'],
    knobSkirtGrad: ['#4b545e', '#323a42', '#20262c', '#15191e'],
    knobBevelGrad: ['#f5f8fb', '#bcc6d0', '#58636e', '#262d34', '#9aa6b2'],
    knobPointerCap: '#1f2833',
    knobPointerSkirt: '#f4f7fa',
    knobTickMajor: '#34404d',
    knobTickMinor: '#7b8896',
    knobTrackStroke: 'rgba(32,46,60,0.16)',
    knobRingOuter: 'rgba(34,46,60,0.16)',
    knobRingHi: 'rgba(255,255,255,0.72)',
    knobShadowRgb: '20,28,38',
    knobLabelColor: '#3a4654',
    knobValueColor: '#1d2630',
    knobSublabelColor: '#677482',
    envStroke: { blue: '#8aa7c4', green: '#bd887d', teal: '#8aa7c4' },
    ledHex: { blue: '#4d6a87', green: '#915c51', teal: '#4d6a87' },
    ledOffHex: '#929ca8',
    meterArc: '#5a6875',
    meterTick: '#394654',
    meterTickEnd: '#8f5a4f',
    meterText: '#495866',
    meterNeedle1: '#8f5a4f',
    meterNeedle2: '#46617d',
    meterHub: '#2a343e',
    modPosHex: '#bd887d',
    modNegHex: '#8aa7c4',
    vu: {
      low: '#3e6e9e',
      lowBright: '#72aae0',
      mid: '#a6715b',
      midBright: '#d99e84',
      hot: '#c73e36',
      hotBright: '#ed564d',
      off: 'rgba(176,196,216,0.10)',
      peak: '#f2f6fa',
      scaleText: '#8da2b8',
      scaleHot: '#e86158',
    },
  },

  // SKIN 4: Crimson — Anodized Multi-Tone Studio Crimson Red + Crisp Pure White Typography
  // Hardware Knob Type: Knurled Charcoal-Oxblood Skirt + High-Luster Brushed Silver-White Flat Metal Cap
  crimson: {
    id: 'crimson',
    name: 'Crimson',
    knobStyle: 'knurled',
    swatchPrimary: '#7d1c26',
    swatchAccent: '#ffffff',
    knobs: {
      blue: {
        arc: '#ffffff',
        capSpec: '#ffffff',
        capLight: '#e3d8da',
        capMid: '#a38f92',
        capDark: '#59484b',
        capRim: '#ffffff',
        activeText: '#ffffff',
      },
      green: {
        arc: '#f2b8bf',
        capSpec: '#ffffff',
        capLight: '#e6d3d6',
        capMid: '#a8898e',
        capDark: '#5c4246',
        capRim: '#f7c8ce',
        activeText: '#ffffff',
      },
      teal: {
        arc: '#ffffff',
        capSpec: '#ffffff',
        capLight: '#e3d8da',
        capMid: '#a38f92',
        capDark: '#59484b',
        capRim: '#ffffff',
        activeText: '#ffffff',
      },
    },
    knobBaseGrad: ['#4d1c22', '#260b0f', '#120406', '#381318'],
    knobSkirtGrad: ['#3b1318', '#1f080b', '#120406', '#090203'],
    knobBevelGrad: ['#ffffff', '#cfb8bc', '#523439', '#1c0c0f', '#a6878c'],
    knobPointerCap: '#29080c',
    knobPointerSkirt: '#ffffff',
    knobTickMajor: '#ffffff',
    knobTickMinor: 'rgba(255,235,238,0.52)',
    knobTrackStroke: 'rgba(255,255,255,0.2)',
    knobRingOuter: 'rgba(28,4,8,0.55)',
    knobRingHi: 'rgba(255,220,225,0.22)',
    knobShadowRgb: '24,3,6',
    knobLabelColor: '#ffffff',
    knobValueColor: '#ffffff',
    knobSublabelColor: '#f0cfd4',
    envStroke: { blue: '#ffffff', green: '#f5adb5', teal: '#ffffff' },
    ledHex: { blue: '#ffffff', green: '#f5adb5', teal: '#ffffff' },
    ledOffHex: '#4f181f',
    meterArc: 'rgba(255,255,255,0.45)',
    meterTick: '#f7d7db',
    meterTickEnd: '#ffffff',
    meterText: '#ffffff',
    meterNeedle1: '#ffffff',
    meterNeedle2: '#f5a6b0',
    meterHub: '#26090d',
    modPosHex: '#ffffff',
    modNegHex: '#f59aa4',
    vu: {
      low: '#cfc1c4',
      lowBright: '#ffffff',
      mid: '#f0b8bf',
      midBright: '#ffe0e4',
      hot: '#e02d3d',
      hotBright: '#ff4a5a',
      off: 'rgba(255,224,228,0.10)',
      peak: '#ffffff',
      scaleText: '#dbb5bb',
      scaleHot: '#ff6170',
    },
  },
};

const SkinContext = createContext<SkinTheme>(SKIN_THEMES.latte);

export const SkinProvider: React.FC<{ skin: SkinId; children: React.ReactNode }> = ({
  skin,
  children,
}) => {
  return <SkinContext.Provider value={SKIN_THEMES[skin]}>{children}</SkinContext.Provider>;
};

export function useSkin(): SkinTheme {
  return useContext(SkinContext);
}
