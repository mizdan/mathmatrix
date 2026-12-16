import {
  EXPERIMENTAL_PRESETS,
  PRESET_CATEGORIES as BASE_PRESET_CATEGORIES,
} from './experimentalPresets';
import {
  EXPERIMENTAL_1000_CATEGORIES,
  EXPERIMENTAL_PRESETS_1000,
} from './experimentalPresets1000';
import {
  ANALOG_1000_CATEGORIES,
  ANALOG_PRESETS_1000,
} from './analogPresets1000';
import {
  NOISE_1000_CATEGORIES,
  NOISE_PRESETS_1000,
} from './noisePresets1000';
import {
  PWM_AND_PADS_400_CATEGORIES,
  PWM_AND_PADS_PRESETS_400,
} from './pwmAndPadsPresets400';
import {
  DRUMS_AND_PERCUSSION_200_CATEGORIES,
  DRUMS_AND_PERCUSSION_PRESETS_200,
} from './drumsAndPercussionPresets200';
import {
  ModSlot,
  Preset,
  RANDOM_SLIDE_MAX,
  RANDOM_SLIDE_MIN,
  SequencerPattern,
  StepData,
  SynthPatch,
} from './types';

/**
 * Deterministic per-step slide-length generator in [RANDOM_SLIDE_MIN, RANDOM_SLIDE_MAX]
 * (half of default 0.065s up to default 0.065s -> 0.0325s..0.065s).
 */
export function computeRandomStepSlideTime(seedKey: string, stepIndex: number): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= (stepIndex + 1) * 0x9e3779b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  const u = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  return Number((RANDOM_SLIDE_MIN + u * (RANDOM_SLIDE_MAX - RANDOM_SLIDE_MIN)).toFixed(4));
}

export function applyRandomSlideTimesToPattern(
  pattern: SequencerPattern,
  seedKey: string,
  onlyMissing = false
): SequencerPattern {
  return {
    ...pattern,
    steps: pattern.steps.map((step, idx) => ({
      ...step,
      slideTime:
        onlyMissing && typeof step.slideTime === 'number'
          ? step.slideTime
          : computeRandomStepSlideTime(seedKey, idx),
    })),
  };
}

function makeModSlots(overrides: Partial<ModSlot>[] = []): ModSlot[] {
  return Array.from({ length: 8 }, (_, idx) => ({
    id: idx + 1,
    enabled: false,
    source: 'none',
    destination: 'none',
    amount: 0,
    ...(overrides[idx] || {}),
  }));
}

function makeSteps(
  defs: Array<Partial<StepData> & { active?: boolean; note?: number }>
): StepData[] {
  return Array.from({ length: 16 }, (_, i) => {
    const d = defs[i] || {};
    return {
      active: d.active ?? false,
      note: d.note ?? 48,
      velocity: d.velocity ?? 100,
      gate: d.gate ?? 0.65,
      tie: d.tie ?? false,
      accent: d.accent ?? false,
      slide: d.slide ?? false,
      slideTime: d.slideTime ?? computeRandomStepSlideTime('default-pattern', i),
      probability: d.probability ?? 100,
      ratchet: d.ratchet ?? 1,
      cutoffOffset: d.cutoffOffset ?? 0,
    };
  });
}

export const DEFAULT_PATTERN: SequencerPattern = {
  length: 16,
  direction: 'forward',
  division: '1/16',
  swing: 52,
  scale: 'minor',
  rootNote: 0, // C
  transpose: 0,
  steps: makeSteps([
    { active: true, note: 36, velocity: 118, accent: true, gate: 0.65, cutoffOffset: 15 },
    { active: false, note: 36 },
    { active: true, note: 48, velocity: 92, gate: 0.6 },
    { active: true, note: 43, velocity: 105, gate: 0.55 },
    { active: true, note: 39, velocity: 110, accent: true, gate: 0.65, cutoffOffset: 20 },
    { active: false, note: 39 },
    { active: true, note: 43, velocity: 88, gate: 0.5, probability: 85 },
    { active: true, note: 46, velocity: 98, gate: 0.65 },
    { active: true, note: 36, velocity: 116, accent: true, gate: 0.65, cutoffOffset: 10 },
    { active: true, note: 48, velocity: 85, gate: 0.45, probability: 80 },
    { active: true, note: 51, velocity: 102, gate: 0.6, cutoffOffset: 12 },
    { active: false, note: 48 },
    { active: true, note: 43, velocity: 108, accent: true, gate: 0.55 },
    { active: true, note: 41, velocity: 90, gate: 0.6 },
    { active: true, note: 39, velocity: 96, ratchet: 2, gate: 0.5, cutoffOffset: 18 },
    { active: true, note: 46, velocity: 100, gate: 0.5, probability: 90 },
  ]),
};

export const INIT_PATCH: SynthPatch = {
  osc1: {
    waveform: 'sawtooth',
    noiseType: 'white',
    pulseWidth: 50,
    pwmDepth: 0,
    pwmSource: 'lfo1',
    octave: 0,
    semitone: 0,
    fine: 0,
    unison: false,
    spread: 25,
    level: 0.85,
  },
  osc2: {
    waveform: 'square',
    noiseType: 'white',
    pulseWidth: 50,
    pwmDepth: 0,
    pwmSource: 'lfo2',
    octave: 0,
    semitone: 0,
    fine: 6,
    unison: false,
    spread: 20,
    level: 0.45,
  },
  env1: {
    attack: 0.008,
    decay: 0.35,
    sustain: 0.75,
    release: 0.3,
    legato: false,
  },
  env2: {
    attack: 0.015,
    decay: 0.45,
    sustain: 0.25,
    release: 0.4,
    legato: false,
  },
  pitchEnv: {
    attack: 0.003,
    decay: 0.12,
    sustain: 0,
    release: 0.1,
    legato: false,
    amount: 0,
    target: 'both',
  },
  lfo1: {
    waveform: 'sine',
    rate: 2.4,
    sync: false,
    syncDivision: '1/4',
    depth: 0.6,
    fadeIn: 0,
    retrigger: false,
  },
  lfo2: {
    waveform: 'triangle',
    rate: 0.45,
    sync: false,
    syncDivision: '1/2',
    depth: 0.5,
    fadeIn: 0,
    retrigger: false,
  },
  filter: {
    type: 'ladder',
    cutoff: 2400,
    resonance: 0.28,
    morph: 0,
    env2Amount: 42,
    keytrack: 35,
    drive: 18,
  },
  modMatrix: makeModSlots([
    { enabled: true, source: 'modWheel', destination: 'cutoff', amount: 45 },
    { enabled: true, source: 'velocity', destination: 'cutoff', amount: 28 },
  ]),
  master: {
    ringModMix: 0,
    analogDrift: 18,
    glide: 0,
    glideCurve: 'exp',
    polyMode: 'poly',
    legato: false,
    volume: 0.78,
    chorusMix: 0.16,
    delayMix: 0.14,
    delayTime: 0.34,
    delayFeedback: 0.32,
  },
};

const RAW_FACTORY_PRESETS: Preset[] = [
  ...PWM_AND_PADS_PRESETS_400,
  ...DRUMS_AND_PERCUSSION_PRESETS_200,
  ...EXPERIMENTAL_PRESETS,
  ...EXPERIMENTAL_PRESETS_1000,
  ...NOISE_PRESETS_1000,
  ...ANALOG_PRESETS_1000,
];

export const FACTORY_PRESETS: Preset[] = RAW_FACTORY_PRESETS.map((preset) =>
  preset.pattern
    ? {
        ...preset,
        pattern: applyRandomSlideTimesToPattern(preset.pattern, preset.id, false),
      }
    : preset
);

export const PRESET_CATEGORIES: string[] = Array.from(
  new Set([
    ...PWM_AND_PADS_400_CATEGORIES,
    ...BASE_PRESET_CATEGORIES,
    ...EXPERIMENTAL_1000_CATEGORIES,
    ...NOISE_1000_CATEGORIES,
    ...ANALOG_1000_CATEGORIES,
    ...DRUMS_AND_PERCUSSION_200_CATEGORIES,
  ])
);
