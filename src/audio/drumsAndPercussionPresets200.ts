import {
  DelaySyncDivision,
  FilterType,
  LfoSyncDivision,
  LfoWaveform,
  ModSlot,
  NoiseType,
  OscWaveform,
  Preset,
  ScaleId,
  SequencerDirection,
  SequencerDivision,
  SequencerPattern,
  StepData,
  SynthPatch,
} from './types';

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function roundTo(v: number, dec = 3): number {
  const f = Math.pow(10, dec);
  return Math.round(v * f) / f;
}

function range(rng: Rng, min: number, max: number, dec = 3): number {
  return roundTo(min + rng() * (max - min), dec);
}

function rangeInt(rng: Rng, min: number, max: number): number {
  return Math.floor(min + rng() * (max - min + 1));
}

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function chance(rng: Rng, p: number): boolean {
  return rng() < p;
}

function makeSlots(entries: Array<Partial<ModSlot>>): ModSlot[] {
  return Array.from({ length: 8 }, (_, idx) => ({
    id: idx + 1,
    enabled: false,
    source: 'none',
    destination: 'none',
    amount: 0,
    ...(entries[idx] || {}),
  }));
}

const SCALE_INTERVALS: Record<ScaleId, number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  pentatonicMinor: [0, 3, 5, 7, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  hirajoshi: [0, 2, 3, 7, 8],
};

interface DrumPatternSpec {
  rng: Rng;
  scale: ScaleId;
  rootNote?: number;
  baseOctaveMidi: number;
  octaveSpan: number;
  density: number;
  gateMin: number;
  gateMax: number;
  accentChance: number;
  ratchetChance?: number;
  probMin?: number;
  cutoffSpread?: number;
  division?: SequencerDivision;
  direction?: SequencerDirection;
  swing?: number;
  length?: number;
  mask?: boolean[];
}

function buildDrumPattern(spec: DrumPatternSpec): SequencerPattern {
  const { rng, scale, baseOctaveMidi, octaveSpan, density } = spec;
  const intervals = SCALE_INTERVALS[scale];
  const rootNote = spec.rootNote ?? rangeInt(rng, 0, 11);
  const length = spec.length ?? 16;
  const direction = spec.direction ?? 'forward';
  const division = spec.division ?? '1/16';
  const swing = spec.swing ?? rangeInt(rng, 50, 58);

  const steps: StepData[] = Array.from({ length: 16 }, (_, idx) => {
    const active = spec.mask
      ? spec.mask[idx % spec.mask.length]
      : idx === 0
        ? true
        : chance(rng, density);
    const oct = rangeInt(rng, 0, Math.max(0, octaveSpan));
    const deg = octaveSpan === 0 && spec.mask ? 0 : pick(rng, intervals);
    const note = clamp(baseOctaveMidi + rootNote + deg + oct * 12, 24, 84);
    const accent = active && chance(rng, spec.accentChance);
    const ratchet: 1 | 2 | 3 | 4 =
      active && chance(rng, spec.ratchetChance ?? 0.06)
        ? pick(rng, [2, 2, 3, 4] as const)
        : 1;
    const probMin = spec.probMin ?? 90;
    const probability = active && idx > 0 && chance(rng, 0.16) ? rangeInt(rng, probMin, 99) : 100;
    const spread = spec.cutoffSpread ?? 20;
    const cutoffOffset = active ? rangeInt(rng, -spread, spread) : 0;

    return {
      active,
      note,
      velocity: accent ? rangeInt(rng, 114, 127) : rangeInt(rng, 76, 108),
      gate: range(rng, spec.gateMin, spec.gateMax, 2),
      tie: false,
      accent,
      slide: false,
      probability,
      ratchet,
      cutoffOffset,
    };
  });

  return {
    length,
    direction,
    division,
    swing,
    scale,
    rootNote,
    transpose: 0,
    steps,
  };
}

interface SubFamilyDef {
  idPrefix: string;
  category: 'Drums' | 'Percussion';
  count: number;
  seedBase: number;
  bpmRange: [number, number];
  adjectives: readonly string[];
  nouns: readonly string[];
  make: (rng: Rng, variantIdx: number) => { patch: SynthPatch; pattern: SequencerPattern };
}

// ============================================================================
// 100 DRUMS PRESETS (8 Distinct Analog & Electronic Drum Families)
// ============================================================================
const DRUM_FAMILIES: SubFamilyDef[] = [
  {
    idPrefix: 'drm-808',
    category: 'Drums',
    count: 14,
    seedBase: 81001,
    bpmRange: [116, 134],
    adjectives: ['808 Sub', 'Boom Tape', 'Deep Low', 'Analog Sub', 'Warm 808', 'Earth', 'Trunk', 'Fat Sub', 'Liquid 808', 'Dark Sub', 'Saturated', 'Vintage 808', 'Heavy Sub', 'Pulse 808'],
    nouns: ['Kick', 'Thump', 'Boom', 'Drop', 'Bassdrum', 'Stomp'],
    make: (rng) => {
      const longTail = chance(rng, 0.55);
      const patch: SynthPatch = {
        osc1: {
          waveform: 'sine',
          noiseType: 'brown',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: -2,
          semitone: 0,
          fine: rangeInt(rng, -4, 4),
          unison: false,
          spread: 0,
          level: 0.98,
        },
        osc2: {
          waveform: chance(rng, 0.45) ? 'sine' : 'noise',
          noiseType: 'brown',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: -1,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: range(rng, 0.1, 0.28, 2),
        },
        env1: {
          attack: 0.002,
          decay: longTail ? range(rng, 0.42, 0.85, 2) : range(rng, 0.24, 0.44, 2),
          sustain: 0,
          release: longTail ? range(rng, 0.18, 0.42, 2) : range(rng, 0.08, 0.18, 2),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.02, 0.07, 3), sustain: 0, release: 0.04, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.032, 0.088, 3),
          sustain: 0,
          release: 0.03,
          legato: false,
          amount: rangeInt(rng, 18, 24),
          target: 'osc1',
        },
        lfo1: { waveform: 'sine', rate: 1, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'sine', rate: 1, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        filter: {
          type: 'ladder',
          cutoff: rangeInt(rng, 130, 380),
          resonance: range(rng, 0.06, 0.26, 2),
          morph: 0,
          env2Amount: rangeInt(rng, 25, 58),
          keytrack: 15,
          drive: rangeInt(rng, 34, 78),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'drive', amount: rangeInt(rng, 18, 42) },
          { enabled: true, source: 'env2', destination: 'osc2Level', amount: rangeInt(rng, 25, 65) },
        ]),
        master: {
          ringModMix: 0,
          analogDrift: rangeInt(rng, 2, 10),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'mono',
          legato: false,
          volume: 0.9,
          chorusMix: 0,
          delayMix: 0,
          delayTime: 0.25,
          delayFeedback: 0.15,
          delaySync: true,
          delaySyncDivision: '1/8',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 0,
          baseOctaveMidi: 36,
          octaveSpan: 0,
          density: 0.25,
          gateMin: 0.3,
          gateMax: 0.55,
          accentChance: 0.35,
          mask: [true, false, false, false, false, false, true, false, false, false, true, false, false, false, chance(rng, 0.45), false],
        }),
      };
    },
  },
  {
    idPrefix: 'drm-909',
    category: 'Drums',
    count: 14,
    seedBase: 81101,
    bpmRange: [124, 138],
    adjectives: ['909 Punch', 'House', 'Techno', 'Club', 'Crisp', 'Tight', 'Snap', 'Berlin', 'Detroit', 'Warehouse', 'Analog 909', 'Peak', 'Knock', 'Solid'],
    nouns: ['Kick', 'Four-Floor', 'Punch', 'Thud', 'BD', 'Drive'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: 'sine',
          noiseType: 'white',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: -2,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: 0.98,
        },
        osc2: {
          waveform: 'noise',
          noiseType: pick(rng, ['white', 'pink', 'brown'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 0,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: range(rng, 0.22, 0.46, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.12, 0.26, 2),
          sustain: 0,
          release: range(rng, 0.04, 0.11, 2),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.015, 0.045, 3), sustain: 0, release: 0.03, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.02, 0.052, 3),
          sustain: 0,
          release: 0.02,
          legato: false,
          amount: rangeInt(rng, 19, 24),
          target: 'osc1',
        },
        lfo1: { waveform: 'sine', rate: 1, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'sine', rate: 1, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        filter: {
          type: 'ladder',
          cutoff: rangeInt(rng, 220, 620),
          resonance: range(rng, 0.1, 0.34, 2),
          morph: 0,
          env2Amount: rangeInt(rng, 52, 92),
          keytrack: 10,
          drive: rangeInt(rng, 44, 86),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'env2', destination: 'osc2Level', amount: 85 },
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 32 },
        ]),
        master: {
          ringModMix: 0,
          analogDrift: rangeInt(rng, 2, 10),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'mono',
          legato: false,
          volume: 0.9,
          chorusMix: 0,
          delayMix: 0,
          delayTime: 0.25,
          delayFeedback: 0.15,
          delaySync: true,
          delaySyncDivision: '1/8',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 0,
          baseOctaveMidi: 36,
          octaveSpan: 0,
          density: 0.25,
          gateMin: 0.24,
          gateMax: 0.4,
          accentChance: 0.4,
          mask: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, false, chance(rng, 0.3)],
        }),
      };
    },
  },
  {
    idPrefix: 'drm-ind',
    category: 'Drums',
    count: 12,
    seedBase: 81201,
    bpmRange: [128, 146],
    adjectives: ['Gabber', 'Industrial', 'Overdrive', 'Rave', 'Iron', 'Crushed', 'Rumble', 'Distorted', 'Brutal', 'Hydraulic', 'Grind', 'Reactor'],
    nouns: ['Kick', 'Hammer', 'Stomp', 'Pulse', 'Slam', 'Impact'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as OscWaveform[]),
          noiseType: 'brown',
          pulseWidth: rangeInt(rng, 38, 62),
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: -2,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: 0.98,
        },
        osc2: {
          waveform: pick(rng, ['noise', 'square'] as OscWaveform[]),
          noiseType: pick(rng, ['brown', 'metallic', 'white'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: -1,
          semitone: pick(rng, [0, 7]),
          fine: 0,
          unison: false,
          spread: 24,
          level: range(rng, 0.3, 0.62, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.18, 0.42, 2),
          sustain: 0,
          release: range(rng, 0.08, 0.2, 2),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.03, 0.11, 3), sustain: 0, release: 0.06, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.03, 0.095, 3),
          sustain: 0,
          release: 0.03,
          legato: false,
          amount: rangeInt(rng, 16, 24),
          target: 'both',
        },
        lfo1: { waveform: 'square', rate: 8, sync: false, syncDivision: '1/16', depth: 0.2, fadeIn: 0, retrigger: true },
        lfo2: { waveform: 'random', rate: 12, sync: false, syncDivision: '1/16', depth: 0.2, fadeIn: 0, retrigger: false },
        filter: {
          type: pick(rng, ['ladder', 'dual'] as FilterType[]),
          cutoff: rangeInt(rng, 260, 1100),
          resonance: range(rng, 0.28, 0.62, 2),
          morph: 0,
          env2Amount: rangeInt(rng, 45, 88),
          keytrack: 20,
          drive: rangeInt(rng, 72, 100),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'env2', destination: 'drive', amount: 42 },
          { enabled: true, source: 'env2', destination: 'ringMod', amount: rangeInt(rng, 15, 50) },
        ]),
        master: {
          ringModMix: range(rng, 0.12, 0.42, 2),
          analogDrift: rangeInt(rng, 8, 22),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'mono',
          legato: false,
          volume: 0.88,
          chorusMix: 0,
          delayMix: range(rng, 0, 0.14, 2),
          delayTime: 0.18,
          delayFeedback: 0.25,
          delaySync: true,
          delaySyncDivision: '1/16',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'phrygian',
          rootNote: 0,
          baseOctaveMidi: 36,
          octaveSpan: 0,
          density: 0.3,
          gateMin: 0.25,
          gateMax: 0.48,
          accentChance: 0.45,
          mask: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, true, false],
        }),
      };
    },
  },
  {
    idPrefix: 'drm-snr',
    category: 'Drums',
    count: 16,
    seedBase: 81301,
    bpmRange: [116, 136],
    adjectives: ['808 Snappy', '909 Crack', 'Analog', 'Electro', 'Crisp', 'Lo-Fi Tape', 'Tight', 'Fat', 'Punchy', 'Dry Studio', 'Disco', 'Breakbeat', 'Rim', 'Cyber', 'Sizzle', 'Sharp'],
    nouns: ['Snare', 'Crack', 'Snap', 'Backbeat', 'SD', 'Wire'],
    make: (rng) => {
      const pitchBody = rangeInt(rng, 8, 18);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'sine', 'square'] as OscWaveform[]),
          noiseType: 'white',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: -1,
          semitone: rangeInt(rng, 0, 5),
          fine: 0,
          unison: false,
          spread: 0,
          level: range(rng, 0.56, 0.86, 2),
        },
        osc2: {
          waveform: 'noise',
          noiseType: pick(rng, ['white', 'pink', 'white'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 0,
          semitone: 0,
          fine: 0,
          unison: chance(rng, 0.5),
          spread: rangeInt(rng, 35, 76),
          level: range(rng, 0.72, 0.96, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.095, 0.26, 3),
          sustain: 0,
          release: range(rng, 0.05, 0.16, 3),
          legato: false,
        },
        env2: {
          attack: 0.002,
          decay: range(rng, 0.045, 0.14, 3),
          sustain: 0,
          release: 0.06,
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.018, 0.052, 3),
          sustain: 0,
          release: 0.025,
          legato: false,
          amount: pitchBody,
          target: 'osc1',
        },
        lfo1: { waveform: 'random', rate: 16, sync: false, syncDivision: '1/16', depth: 0.15, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'sine', rate: 4, sync: false, syncDivision: '1/8', depth: 0.1, fadeIn: 0, retrigger: false },
        filter: {
          type: pick(rng, ['svf', 'dual'] as FilterType[]),
          cutoff: rangeInt(rng, 750, 2800),
          resonance: range(rng, 0.14, 0.46, 2),
          morph: range(rng, 0.25, 1.15, 2),
          env2Amount: rangeInt(rng, 22, 60),
          keytrack: 15,
          drive: rangeInt(rng, 24, 62),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 24, 48) },
          { enabled: true, source: 'env2', destination: 'osc2Level', amount: rangeInt(rng, 20, 45) },
        ]),
        master: {
          ringModMix: chance(rng, 0.2) ? range(rng, 0.1, 0.26, 2) : 0,
          analogDrift: rangeInt(rng, 6, 18),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.86,
          chorusMix: range(rng, 0, 0.16, 2),
          delayMix: range(rng, 0, 0.14, 2),
          delayTime: 0.2,
          delayFeedback: 0.22,
          delaySync: true,
          delaySyncDivision: '1/16',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 2,
          baseOctaveMidi: 48,
          octaveSpan: 0,
          density: 0.25,
          gateMin: 0.22,
          gateMax: 0.38,
          accentChance: 0.4,
          mask: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, chance(rng, 0.35), false],
        }),
      };
    },
  },
  {
    idPrefix: 'drm-clp',
    category: 'Drums',
    count: 12,
    seedBase: 81401,
    bpmRange: [118, 132],
    adjectives: ['808 Hand', '909', 'Wide Stereo', 'Crowd', 'Analog', 'Vintage', 'Sharp', 'Disco', 'Electro', 'Crisp', 'Lo-Fi', 'Tight'],
    nouns: ['Clap', 'Snap', 'Slap', 'Handclap', 'Burst', 'CP'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: 'noise',
          noiseType: 'white',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: 0,
          semitone: 0,
          fine: 0,
          unison: true,
          spread: rangeInt(rng, 45, 86),
          level: 0.88,
        },
        osc2: {
          waveform: 'noise',
          noiseType: pick(rng, ['pink', 'white'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 1,
          semitone: 0,
          fine: 0,
          unison: true,
          spread: rangeInt(rng, 52, 90),
          level: range(rng, 0.55, 0.86, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.009, 3),
          decay: range(rng, 0.11, 0.26, 3),
          sustain: 0,
          release: range(rng, 0.07, 0.18, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.05, 0.14, 3), sustain: 0, release: 0.07, legato: false },
        pitchEnv: { attack: 0.002, decay: 0.02, sustain: 0, release: 0.02, legato: false, amount: 0, target: 'both' },
        lfo1: {
          waveform: 'square',
          rate: range(rng, 20, 30, 1),
          sync: false,
          syncDivision: '1/16',
          depth: range(rng, 0.45, 0.78, 2),
          fadeIn: 0,
          retrigger: true,
        },
        lfo2: { waveform: 'random', rate: 16, sync: false, syncDivision: '1/16', depth: 0.3, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 1000, 2600),
          resonance: range(rng, 0.28, 0.58, 2),
          morph: range(rng, 0.92, 1.38, 2),
          env2Amount: rangeInt(rng, 18, 48),
          keytrack: 10,
          drive: rangeInt(rng, 22, 56),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'lfo1', destination: 'ampLevel', amount: rangeInt(rng, 24, 48) },
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 30 },
        ]),
        master: {
          ringModMix: 0,
          analogDrift: rangeInt(rng, 10, 24),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.86,
          chorusMix: range(rng, 0.2, 0.56, 2),
          delayMix: range(rng, 0.04, 0.16, 2),
          delayTime: 0.2,
          delayFeedback: 0.24,
          delaySync: true,
          delaySyncDivision: '1/16',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 0,
          baseOctaveMidi: 52,
          octaveSpan: 0,
          density: 0.25,
          gateMin: 0.22,
          gateMax: 0.4,
          accentChance: 0.35,
          mask: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, false],
        }),
      };
    },
  },
  {
    idPrefix: 'drm-hat',
    category: 'Drums',
    count: 14,
    seedBase: 81501,
    bpmRange: [120, 138],
    adjectives: ['808 Closed', '909 Closed', 'Crisp Metal', 'Sizzle Open', 'Tight Tick', 'Analog Open', 'Bright', 'Dark Metal', 'Shaker', 'House Open', 'Techno', 'Choked', 'Silver', 'Spark'],
    nouns: ['Hi-Hat', 'Hat', 'CH', 'OH', 'Cymbal Hat', 'Tick'],
    make: (rng, idx) => {
      const isOpen = idx % 3 === 2;
      const patch: SynthPatch = {
        osc1: {
          waveform: 'noise',
          noiseType: 'metallic',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: 1,
          semitone: rangeInt(rng, 0, 7),
          fine: rangeInt(rng, -25, 25),
          unison: true,
          spread: rangeInt(rng, 35, 84),
          level: 0.92,
        },
        osc2: {
          waveform: 'noise',
          noiseType: pick(rng, ['white', 'metallic'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 2,
          semitone: rangeInt(rng, 0, 5),
          fine: 0,
          unison: false,
          spread: 24,
          level: range(rng, 0.55, 0.88, 2),
        },
        env1: {
          attack: 0.002,
          decay: isOpen ? range(rng, 0.18, 0.44, 3) : range(rng, 0.022, 0.068, 3),
          sustain: 0,
          release: isOpen ? range(rng, 0.1, 0.24, 3) : range(rng, 0.018, 0.045, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: 0.04, sustain: 0, release: 0.03, legato: false },
        pitchEnv: { attack: 0.002, decay: 0.02, sustain: 0, release: 0.02, legato: false, amount: 0, target: 'both' },
        lfo1: { waveform: 'random', rate: 20, sync: false, syncDivision: '1/16', depth: 0.22, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'sine', rate: 6, sync: false, syncDivision: '1/8', depth: 0.14, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 4800, 12500),
          resonance: range(rng, 0.18, 0.54, 2),
          morph: range(rng, 1.85, 2.28, 2),
          env2Amount: rangeInt(rng, 8, 30),
          keytrack: 20,
          drive: rangeInt(rng, 14, 46),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 28 },
          { enabled: true, source: 'random', destination: 'pan', amount: 26 },
        ]),
        master: {
          ringModMix: range(rng, 0.32, 0.76, 2),
          analogDrift: rangeInt(rng, 8, 24),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'mono',
          legato: false,
          volume: 0.8,
          chorusMix: 0,
          delayMix: 0,
          delayTime: 0.16,
          delayFeedback: 0.18,
          delaySync: true,
          delaySyncDivision: '1/16',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 0,
          baseOctaveMidi: 64,
          octaveSpan: 0,
          density: isOpen ? 0.25 : 0.88,
          gateMin: 0.18,
          gateMax: 0.42,
          accentChance: 0.34,
          ratchetChance: isOpen ? 0 : 0.14,
          mask: isOpen
            ? [false, false, true, false, false, false, true, false, false, false, true, false, false, false, true, false]
            : undefined,
        }),
      };
    },
  },
  {
    idPrefix: 'drm-tom',
    category: 'Drums',
    count: 10,
    seedBase: 81601,
    bpmRange: [116, 134],
    adjectives: ['808 Low', '909 Mid', 'Simmons', 'Laser', 'Analog High', 'Floor', 'Disco', 'Synth', 'Punch', 'Reso'],
    nouns: ['Tom', 'Floor Tom', 'Synth Drum', 'Zap Drum', 'Fill Tom'],
    make: (rng) => {
      const oct = pick(rng, [-2, -1, -1, 0]);
      const patch: SynthPatch = {
        osc1: {
          waveform: 'sine',
          noiseType: 'pink',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: oct,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: 0.94,
        },
        osc2: {
          waveform: 'noise',
          noiseType: pick(rng, ['pink', 'brown'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 0,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: range(rng, 0.12, 0.32, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.16, 0.42, 2),
          sustain: 0,
          release: range(rng, 0.08, 0.22, 2),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.05, 0.15, 2), sustain: 0, release: 0.06, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.045, 0.14, 3),
          sustain: 0,
          release: 0.04,
          legato: false,
          amount: rangeInt(rng, 9, 20),
          target: 'osc1',
        },
        lfo1: { waveform: 'sine', rate: 2, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'sine', rate: 2, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        filter: {
          type: 'ladder',
          cutoff: rangeInt(rng, 380, 1450),
          resonance: range(rng, 0.24, 0.56, 2),
          morph: 0,
          env2Amount: rangeInt(rng, 32, 68),
          keytrack: 60,
          drive: rangeInt(rng, 22, 54),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 34 },
          { enabled: true, source: 'keytrack', destination: 'pan', amount: 32 },
        ]),
        master: {
          ringModMix: 0,
          analogDrift: rangeInt(rng, 6, 16),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.86,
          chorusMix: 0.08,
          delayMix: range(rng, 0.04, 0.14, 2),
          delayTime: 0.24,
          delayFeedback: 0.24,
          delaySync: true,
          delaySyncDivision: '1/8',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'pentatonicMinor',
          baseOctaveMidi: 43,
          octaveSpan: 1,
          density: 0.52,
          gateMin: 0.24,
          gateMax: 0.5,
          accentChance: 0.34,
          ratchetChance: 0.08,
        }),
      };
    },
  },
  {
    idPrefix: 'drm-cym',
    category: 'Drums',
    count: 8,
    seedBase: 81701,
    bpmRange: [118, 134],
    adjectives: ['Analog Ride', '808 Crash', 'Metal Wash', 'Bronze', 'Sizzle', 'Splash', 'Dark Ride', 'Shimmer'],
    nouns: ['Cymbal', 'Ride', 'Crash', 'Splash', 'Bell Ride'],
    make: (rng, idx) => {
      const isCrash = idx % 2 === 1;
      const patch: SynthPatch = {
        osc1: {
          waveform: 'noise',
          noiseType: 'metallic',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: 1,
          semitone: rangeInt(rng, 0, 11),
          fine: rangeInt(rng, -30, 30),
          unison: true,
          spread: rangeInt(rng, 58, 94),
          level: 0.9,
        },
        osc2: {
          waveform: 'noise',
          noiseType: pick(rng, ['white', 'pink'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 2,
          semitone: rangeInt(rng, 0, 7),
          fine: 0,
          unison: true,
          spread: 70,
          level: range(rng, 0.45, 0.78, 2),
        },
        env1: {
          attack: 0.003,
          decay: isCrash ? range(rng, 0.75, 1.65, 2) : range(rng, 0.26, 0.58, 2),
          sustain: 0,
          release: isCrash ? range(rng, 0.55, 1.2, 2) : range(rng, 0.2, 0.45, 2),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.12, 0.35, 2), sustain: 0, release: 0.2, legato: false },
        pitchEnv: { attack: 0.002, decay: 0.02, sustain: 0, release: 0.02, legato: false, amount: 0, target: 'both' },
        lfo1: { waveform: 'sine', rate: range(rng, 3, 9, 1), sync: false, syncDivision: '1/8', depth: 0.25, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'random', rate: 12, sync: false, syncDivision: '1/16', depth: 0.2, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 3400, 8800),
          resonance: range(rng, 0.24, 0.58, 2),
          morph: range(rng, 1.55, 2.15, 2),
          env2Amount: rangeInt(rng, 16, 38),
          keytrack: 20,
          drive: rangeInt(rng, 14, 40),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'lfo1', destination: 'pan', amount: 28 },
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 26 },
        ]),
        master: {
          ringModMix: range(rng, 0.4, 0.8, 2),
          analogDrift: rangeInt(rng, 12, 28),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.78,
          chorusMix: range(rng, 0.14, 0.36, 2),
          delayMix: range(rng, 0.08, 0.2, 2),
          delayTime: 0.28,
          delayFeedback: 0.28,
          delaySync: true,
          delaySyncDivision: '1/8',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 0,
          baseOctaveMidi: 60,
          octaveSpan: 0,
          density: isCrash ? 0.12 : 0.5,
          gateMin: 0.3,
          gateMax: 0.6,
          accentChance: 0.3,
          mask: isCrash
            ? [true, false, false, false, false, false, false, false, false, false, false, false, false, false, false, false]
            : [true, false, true, false, true, false, true, false, true, false, true, false, true, false, true, false],
        }),
      };
    },
  },
];

// ============================================================================
// 100 PERCUSSION PRESETS (8 Distinct Analog, Acoustic-Synth & Modular Families)
// ============================================================================
const PERCUSSION_FAMILIES: SubFamilyDef[] = [
  {
    idPrefix: 'prc-cng',
    category: 'Percussion',
    count: 14,
    seedBase: 82001,
    bpmRange: [114, 130],
    adjectives: ['808 Conga', 'Warm Bongo', 'Tribal', 'Afro', 'Latin', 'Hollow', 'Resonant', 'Deep Hand', 'House Conga', 'Tuned', 'Organic', 'Skin', 'Muted', 'Groove'],
    nouns: ['Conga', 'Bongo', 'Hand Drum', 'Slap', 'Tumbao', 'Hit'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: 'sine',
          noiseType: 'pink',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [-1, 0]),
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: 0.94,
        },
        osc2: {
          waveform: pick(rng, ['noise', 'sine'] as OscWaveform[]),
          noiseType: 'pink',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 0,
          semitone: pick(rng, [0, 7]),
          fine: rangeInt(rng, -15, 15),
          unison: false,
          spread: 15,
          level: range(rng, 0.16, 0.38, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.085, 0.24, 3),
          sustain: 0,
          release: range(rng, 0.05, 0.14, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.03, 0.095, 3), sustain: 0, release: 0.04, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.022, 0.075, 3),
          sustain: 0,
          release: 0.025,
          legato: false,
          amount: rangeInt(rng, 5, 15),
          target: 'osc1',
        },
        lfo1: { waveform: 'sine', rate: 3, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'random', rate: 8, sync: false, syncDivision: '1/8', depth: 0.18, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 480, 1650),
          resonance: range(rng, 0.42, 0.74, 2),
          morph: range(rng, 0.1, 0.75, 2),
          env2Amount: rangeInt(rng, 25, 58),
          keytrack: 70,
          drive: rangeInt(rng, 16, 44),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 34 },
          { enabled: true, source: 'random', destination: 'pan', amount: 30 },
        ]),
        master: {
          ringModMix: 0,
          analogDrift: rangeInt(rng, 8, 20),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.86,
          chorusMix: 0.06,
          delayMix: range(rng, 0.06, 0.18, 2),
          delayTime: 0.22,
          delayFeedback: 0.26,
          delaySync: true,
          delaySyncDivision: '1/8D',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'pentatonicMinor',
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: 0.56,
          gateMin: 0.2,
          gateMax: 0.42,
          accentChance: 0.34,
          ratchetChance: 0.1,
          swing: rangeInt(rng, 53, 60),
        }),
      };
    },
  },
  {
    idPrefix: 'prc-wd',
    category: 'Percussion',
    count: 14,
    seedBase: 82101,
    bpmRange: [116, 134],
    adjectives: ['808 Clave', 'Woodblock', 'Hollow Wood', 'Dry Rim', '909 Rim', 'Bamboo', 'Teak', 'Crisp Stick', 'Tight Rim', 'Studio Clave', 'Knock', 'Micro Wood', 'Snap Rim', 'Click Wood'],
    nouns: ['Clave', 'Woodblock', 'Rimshot', 'Block', 'Stick', 'Click'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'square'] as OscWaveform[]),
          noiseType: 'white',
          pulseWidth: rangeInt(rng, 35, 65),
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [0, 1]),
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: 0.9,
        },
        osc2: {
          waveform: pick(rng, ['sine', 'noise'] as OscWaveform[]),
          noiseType: 'white',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 1,
          semitone: pick(rng, [0, 5, 7]),
          fine: rangeInt(rng, -20, 20),
          unison: false,
          spread: 12,
          level: range(rng, 0.35, 0.72, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.022, 0.072, 3),
          sustain: 0,
          release: range(rng, 0.018, 0.055, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.016, 0.05, 3), sustain: 0, release: 0.03, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.01, 0.032, 3),
          sustain: 0,
          release: 0.015,
          legato: false,
          amount: rangeInt(rng, 2, 10),
          target: 'osc1',
        },
        lfo1: { waveform: 'sine', rate: 2, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'random', rate: 10, sync: false, syncDivision: '1/16', depth: 0.2, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 1200, 3800),
          resonance: range(rng, 0.58, 0.86, 2),
          morph: range(rng, 0.85, 1.25, 2),
          env2Amount: rangeInt(rng, 18, 46),
          keytrack: 75,
          drive: rangeInt(rng, 18, 52),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 30 },
          { enabled: true, source: 'random', destination: 'pan', amount: 34 },
        ]),
        master: {
          ringModMix: range(rng, 0.05, 0.28, 2),
          analogDrift: rangeInt(rng, 4, 14),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.86,
          chorusMix: 0,
          delayMix: range(rng, 0.06, 0.22, 2),
          delayTime: 0.2,
          delayFeedback: 0.28,
          delaySync: true,
          delaySyncDivision: pick(rng, ['1/8D', '1/16'] as DelaySyncDivision[]),
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'hirajoshi',
          baseOctaveMidi: 55,
          octaveSpan: 1,
          density: 0.48,
          gateMin: 0.16,
          gateMax: 0.34,
          accentChance: 0.35,
          ratchetChance: 0.12,
        }),
      };
    },
  },
  {
    idPrefix: 'prc-cow',
    category: 'Percussion',
    count: 12,
    seedBase: 82201,
    bpmRange: [118, 136],
    adjectives: ['808 Classic', 'Memphis', 'Phonk', 'Metal', 'Agogo', 'Brass', 'Clang', 'Industrial', 'Ring-Mod', 'Electro', 'High', 'Low'],
    nouns: ['Cowbell', 'Agogo', 'Metal Bell', 'Gong Block', 'Anvil', 'Clang'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: 'square',
          noiseType: 'metallic',
          pulseWidth: rangeInt(rng, 42, 58),
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [0, 1]),
          semitone: 0,
          fine: rangeInt(rng, -15, 15),
          unison: false,
          spread: 10,
          level: 0.84,
        },
        osc2: {
          waveform: 'square',
          noiseType: 'metallic',
          pulseWidth: rangeInt(rng, 40, 60),
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: pick(rng, [0, 1]),
          semitone: pick(rng, [6, 7, 8, 10]),
          fine: rangeInt(rng, -35, 35),
          unison: false,
          spread: 14,
          level: 0.84,
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.09, 0.32, 3),
          sustain: 0,
          release: range(rng, 0.06, 0.18, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.035, 0.12, 3), sustain: 0, release: 0.05, legato: false },
        pitchEnv: { attack: 0.002, decay: 0.015, sustain: 0, release: 0.015, legato: false, amount: rangeInt(rng, 0, 3), target: 'both' },
        lfo1: { waveform: 'sine', rate: 4, sync: false, syncDivision: '1/8', depth: 0.1, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'random', rate: 8, sync: false, syncDivision: '1/8', depth: 0.15, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 1100, 3200),
          resonance: range(rng, 0.38, 0.72, 2),
          morph: range(rng, 0.9, 1.32, 2),
          env2Amount: rangeInt(rng, 14, 42),
          keytrack: 65,
          drive: rangeInt(rng, 22, 58),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 30 },
          { enabled: true, source: 'env2', destination: 'ringMod', amount: 38 },
        ]),
        master: {
          ringModMix: range(rng, 0.44, 0.84, 2),
          analogDrift: rangeInt(rng, 6, 18),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.82,
          chorusMix: range(rng, 0, 0.16, 2),
          delayMix: range(rng, 0.06, 0.2, 2),
          delayTime: 0.22,
          delayFeedback: 0.28,
          delaySync: true,
          delaySyncDivision: '1/8D',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          baseOctaveMidi: 57,
          octaveSpan: 1,
          density: 0.5,
          gateMin: 0.2,
          gateMax: 0.42,
          accentChance: 0.36,
          ratchetChance: 0.08,
        }),
      };
    },
  },
  {
    idPrefix: 'prc-shk',
    category: 'Percussion',
    count: 12,
    seedBase: 82301,
    bpmRange: [114, 130],
    adjectives: ['Analog', '808 Maraca', 'Cabasa', 'Sand', 'Brush', 'Crisp', 'Stereo', 'House', 'Lo-Fi', 'Tambourine', 'Silky', 'Sizzle'],
    nouns: ['Shaker', 'Maraca', 'Cabasa', 'Tambourine', 'Brush', 'Shake'],
    make: (rng) => {
      const isTamb = chance(rng, 0.35);
      const patch: SynthPatch = {
        osc1: {
          waveform: 'noise',
          noiseType: isTamb ? 'metallic' : pick(rng, ['white', 'pink'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: 1,
          semitone: 0,
          fine: 0,
          unison: true,
          spread: rangeInt(rng, 44, 86),
          level: 0.9,
        },
        osc2: {
          waveform: 'noise',
          noiseType: 'white',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 2,
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 30,
          level: range(rng, 0.35, 0.68, 2),
        },
        env1: {
          attack: range(rng, 0.006, 0.024, 3),
          decay: range(rng, 0.04, 0.12, 3),
          sustain: 0,
          release: range(rng, 0.025, 0.07, 3),
          legato: false,
        },
        env2: { attack: 0.006, decay: 0.06, sustain: 0, release: 0.04, legato: false },
        pitchEnv: { attack: 0.002, decay: 0.02, sustain: 0, release: 0.02, legato: false, amount: 0, target: 'both' },
        lfo1: { waveform: 'random', rate: 16, sync: false, syncDivision: '1/16', depth: 0.3, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'sine', rate: 3, sync: false, syncDivision: '1/4', depth: 0.22, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 3600, 9400),
          resonance: range(rng, 0.2, 0.52, 2),
          morph: range(rng, 1.25, 2.05, 2),
          env2Amount: rangeInt(rng, 14, 38),
          keytrack: 15,
          drive: rangeInt(rng, 10, 32),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 34 },
          { enabled: true, source: 'random', destination: 'pan', amount: 42 },
        ]),
        master: {
          ringModMix: isTamb ? range(rng, 0.25, 0.52, 2) : 0,
          analogDrift: 12,
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.82,
          chorusMix: range(rng, 0.06, 0.22, 2),
          delayMix: range(rng, 0.04, 0.14, 2),
          delayTime: 0.18,
          delayFeedback: 0.2,
          delaySync: true,
          delaySyncDivision: '1/16',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'minor',
          rootNote: 0,
          baseOctaveMidi: 60,
          octaveSpan: 0,
          density: 0.88,
          gateMin: 0.18,
          gateMax: 0.4,
          accentChance: 0.34,
          swing: rangeInt(rng, 54, 62),
        }),
      };
    },
  },
  {
    idPrefix: 'prc-tbl',
    category: 'Percussion',
    count: 12,
    seedBase: 82401,
    bpmRange: [108, 128],
    adjectives: ['Tabla', 'Udu Clay', 'Talking', 'Bayan', 'Darbuka', 'Djembe', 'Water Pot', 'Reso Clay', 'Bending', 'Acoustic', 'Ethnic', 'Warm'],
    nouns: ['Tabla', 'Udu', 'Djembe', 'Goblet', 'Pot Drum', 'Skin'],
    make: (rng) => {
      const pitchAmt = pick(rng, [-10, -6, 6, 9, 12, 16]);
      const patch: SynthPatch = {
        osc1: {
          waveform: 'sine',
          noiseType: 'brown',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [-1, 0]),
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 0,
          level: 0.92,
        },
        osc2: {
          waveform: pick(rng, ['sine', 'noise'] as OscWaveform[]),
          noiseType: 'brown',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 0,
          semitone: pick(rng, [0, 7, 12]),
          fine: rangeInt(rng, -18, 18),
          unison: false,
          spread: 14,
          level: range(rng, 0.24, 0.52, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.008, 3),
          decay: range(rng, 0.12, 0.36, 3),
          sustain: 0,
          release: range(rng, 0.08, 0.22, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.04, 0.14, 3), sustain: 0, release: 0.06, legato: false },
        pitchEnv: {
          attack: range(rng, 0.002, 0.018, 3),
          decay: range(rng, 0.04, 0.14, 3),
          sustain: 0,
          release: 0.04,
          legato: false,
          amount: pitchAmt,
          target: 'osc1',
        },
        lfo1: { waveform: 'sine', rate: 5, sync: false, syncDivision: '1/8', depth: 0.12, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'triangle', rate: 2, sync: false, syncDivision: '1/4', depth: 0.15, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 520, 1850),
          resonance: range(rng, 0.48, 0.78, 2),
          morph: range(rng, 0.15, 0.95, 2),
          env2Amount: rangeInt(rng, 28, 62),
          keytrack: 75,
          drive: rangeInt(rng, 14, 42),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 36 },
          { enabled: true, source: 'velocity', destination: 'filterMorph', amount: 22 },
          { enabled: true, source: 'random', destination: 'pan', amount: 28 },
        ]),
        master: {
          ringModMix: range(rng, 0, 0.16, 2),
          analogDrift: rangeInt(rng, 10, 24),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.86,
          chorusMix: 0.08,
          delayMix: range(rng, 0.1, 0.24, 2),
          delayTime: 0.25,
          delayFeedback: 0.3,
          delaySync: true,
          delaySyncDivision: '1/8D',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'phrygian',
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: 0.6,
          gateMin: 0.22,
          gateMax: 0.48,
          accentChance: 0.34,
          ratchetChance: 0.14,
          swing: rangeInt(rng, 52, 58),
        }),
      };
    },
  },
  {
    idPrefix: 'prc-mod',
    category: 'Percussion',
    count: 14,
    seedBase: 82501,
    bpmRange: [120, 138],
    adjectives: ['Buchla', 'West-Coast', 'LPG', 'FM Zap', 'Modular', 'Ring', 'Cyber', 'Laser', 'Ping', 'Vactrol', 'Phase', 'Synare', 'Cosmic', 'Arc'],
    nouns: ['Plink', 'Zap', 'Bongo', 'FM Hit', 'Ping', 'Blip'],
    make: (rng) => {
      const pitchAmt = pick(rng, [-22, -16, -12, 12, 18, 24]);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as OscWaveform[]),
          noiseType: 'metallic',
          pulseWidth: rangeInt(rng, 22, 74),
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [0, 1]),
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 14,
          level: 0.86,
        },
        osc2: {
          waveform: pick(rng, ['sine', 'square', 'noise'] as OscWaveform[]),
          noiseType: 'metallic',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: pick(rng, [0, 1, 2]),
          semitone: pick(rng, [3, 6, 7, 10, 11]),
          fine: rangeInt(rng, -35, 35),
          unison: false,
          spread: 24,
          level: range(rng, 0.55, 0.9, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.045, 0.18, 3),
          sustain: 0,
          release: range(rng, 0.03, 0.12, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.025, 0.1, 3), sustain: 0, release: 0.04, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.018, 0.072, 3),
          sustain: 0,
          release: 0.02,
          legato: false,
          amount: pitchAmt,
          target: pick(rng, ['osc1', 'osc2', 'both']),
        },
        lfo1: { waveform: 'random', rate: 14, sync: false, syncDivision: '1/16', depth: 0.35, fadeIn: 0, retrigger: true },
        lfo2: { waveform: 'sawtooth', rate: 8, sync: false, syncDivision: '1/16', depth: 0.25, fadeIn: 0, retrigger: false },
        filter: {
          type: pick(rng, ['svf', 'ladder'] as FilterType[]),
          cutoff: rangeInt(rng, 700, 3200),
          resonance: range(rng, 0.42, 0.8, 2),
          morph: range(rng, 0.2, 1.35, 2),
          env2Amount: rangeInt(rng, 35, 78),
          keytrack: 65,
          drive: rangeInt(rng, 22, 60),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'env2', destination: 'ringMod', amount: rangeInt(rng, 28, 68) },
          { enabled: true, source: 'random', destination: 'cutoff', amount: rangeInt(rng, 18, 42) },
          { enabled: true, source: 'random', destination: 'pan', amount: 36 },
        ]),
        master: {
          ringModMix: range(rng, 0.38, 0.85, 2),
          analogDrift: rangeInt(rng, 10, 26),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.84,
          chorusMix: range(rng, 0, 0.18, 2),
          delayMix: range(rng, 0.12, 0.3, 2),
          delayTime: 0.2,
          delayFeedback: 0.34,
          delaySync: true,
          delaySyncDivision: pick(rng, ['1/16', '1/8D'] as DelaySyncDivision[]),
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'hirajoshi',
          baseOctaveMidi: 52,
          octaveSpan: 2,
          density: 0.58,
          gateMin: 0.16,
          gateMax: 0.36,
          accentChance: 0.36,
          ratchetChance: 0.18,
          cutoffSpread: 32,
        }),
      };
    },
  },
  {
    idPrefix: 'prc-glt',
    category: 'Percussion',
    count: 12,
    seedBase: 82601,
    bpmRange: [122, 142],
    adjectives: ['Micro', 'IDM', 'Glitch', 'Needle', 'Static', 'Circuit', 'Spark', 'Geiger', 'Data', 'Nano', 'Pulse', 'Click'],
    nouns: ['Tick', 'Pop', 'Glitch', 'Spark', 'Impulse', 'Snap'],
    make: (rng) => {
      const patch: SynthPatch = {
        osc1: {
          waveform: 'noise',
          noiseType: pick(rng, ['metallic', 'white', 'brown'] as NoiseType[]),
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [0, 1, 2]),
          semitone: 0,
          fine: 0,
          unison: false,
          spread: 32,
          level: 0.92,
        },
        osc2: {
          waveform: pick(rng, ['square', 'noise'] as OscWaveform[]),
          noiseType: 'white',
          pulseWidth: rangeInt(rng, 12, 35),
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 2,
          semitone: rangeInt(rng, 0, 11),
          fine: 0,
          unison: false,
          spread: 45,
          level: range(rng, 0.45, 0.8, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.012, 0.045, 3),
          sustain: 0,
          release: range(rng, 0.012, 0.032, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.01, 0.03, 3), sustain: 0, release: 0.02, legato: false },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.01, 0.028, 3),
          sustain: 0,
          release: 0.015,
          legato: false,
          amount: pick(rng, [-24, -18, 18, 24]),
          target: 'both',
        },
        lfo1: { waveform: 'random', rate: 26, sync: false, syncDivision: '1/16', depth: 0.5, fadeIn: 0, retrigger: false },
        lfo2: { waveform: 'square', rate: 18, sync: false, syncDivision: '1/16', depth: 0.4, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 1600, 9500),
          resonance: range(rng, 0.48, 0.85, 2),
          morph: range(rng, 0.9, 2.2, 2),
          env2Amount: rangeInt(rng, 25, 72),
          keytrack: 55,
          drive: rangeInt(rng, 24, 68),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'random', destination: 'cutoff', amount: 46 },
          { enabled: true, source: 'random', destination: 'filterMorph', amount: 38 },
          { enabled: true, source: 'random', destination: 'pan', amount: 52 },
        ]),
        master: {
          ringModMix: range(rng, 0.22, 0.68, 2),
          analogDrift: rangeInt(rng, 14, 34),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.84,
          chorusMix: 0,
          delayMix: range(rng, 0.14, 0.34, 2),
          delayTime: 0.14,
          delayFeedback: 0.38,
          delaySync: true,
          delaySyncDivision: '1/16',
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: 'chromatic',
          baseOctaveMidi: 54,
          octaveSpan: 2,
          density: 0.66,
          gateMin: 0.14,
          gateMax: 0.28,
          accentChance: 0.38,
          ratchetChance: 0.26,
          probMin: 72,
          cutoffSpread: 38,
        }),
      };
    },
  },
  {
    idPrefix: 'prc-mel',
    category: 'Percussion',
    count: 10,
    seedBase: 82701,
    bpmRange: [112, 128],
    adjectives: ['Kalimba', 'Steel', 'Marimba', 'Glass', 'Gamelan', 'Tubular', 'Crystal', 'Bamboo', 'Vibe', 'Reso'],
    nouns: ['Mallet', 'Kalimba', 'Marimba', 'Steel Drum', 'Chime', 'Bell Perc'],
    make: (rng) => {
      const lfoSync: LfoSyncDivision = pick(rng, ['1/4', '1/8']);
      const patch: SynthPatch = {
        osc1: {
          waveform: 'sine',
          noiseType: 'white',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo1',
          octave: pick(rng, [0, 1]),
          semitone: 0,
          fine: 0,
          unison: chance(rng, 0.4),
          spread: 24,
          level: 0.9,
        },
        osc2: {
          waveform: pick(rng, ['sine', 'square'] as OscWaveform[]),
          noiseType: 'metallic',
          pulseWidth: 50,
          pwmDepth: 0,
          pwmSource: 'lfo2',
          octave: 1,
          semitone: pick(rng, [0, 7, 12]),
          fine: rangeInt(rng, -12, 12),
          unison: false,
          spread: 18,
          level: range(rng, 0.34, 0.66, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.14, 0.42, 3),
          sustain: 0,
          release: range(rng, 0.12, 0.34, 3),
          legato: false,
        },
        env2: { attack: 0.002, decay: range(rng, 0.04, 0.14, 3), sustain: 0, release: 0.08, legato: false },
        pitchEnv: { attack: 0.002, decay: 0.015, sustain: 0, release: 0.015, legato: false, amount: rangeInt(rng, 0, 2), target: 'osc1' },
        lfo1: { waveform: 'sine', rate: 5.5, sync: false, syncDivision: lfoSync, depth: 0.18, fadeIn: 0.06, retrigger: false },
        lfo2: { waveform: 'triangle', rate: 1.2, sync: false, syncDivision: '1/2', depth: 0.2, fadeIn: 0, retrigger: false },
        filter: {
          type: 'svf',
          cutoff: rangeInt(rng, 1400, 4400),
          resonance: range(rng, 0.32, 0.66, 2),
          morph: range(rng, 0.1, 0.78, 2),
          env2Amount: rangeInt(rng, 22, 54),
          keytrack: 80,
          drive: rangeInt(rng, 10, 30),
        },
        modMatrix: makeSlots([
          { enabled: true, source: 'velocity', destination: 'cutoff', amount: 34 },
          { enabled: true, source: 'lfo1', destination: 'ampLevel', amount: 14 },
          { enabled: true, source: 'random', destination: 'pan', amount: 26 },
        ]),
        master: {
          ringModMix: range(rng, 0.14, 0.44, 2),
          analogDrift: rangeInt(rng, 8, 20),
          glide: 0,
          glideCurve: 'exp',
          polyMode: 'poly',
          legato: false,
          volume: 0.82,
          chorusMix: range(rng, 0.14, 0.38, 2),
          delayMix: range(rng, 0.18, 0.36, 2),
          delayTime: 0.28,
          delayFeedback: 0.36,
          delaySync: true,
          delaySyncDivision: pick(rng, ['1/8D', '1/8'] as DelaySyncDivision[]),
        },
      };
      return {
        patch,
        pattern: buildDrumPattern({
          rng,
          scale: pick(rng, ['pentatonicMinor', 'hirajoshi', 'major']),
          baseOctaveMidi: 55,
          octaveSpan: 1,
          density: 0.62,
          gateMin: 0.24,
          gateMax: 0.48,
          accentChance: 0.28,
          ratchetChance: 0.08,
        }),
      };
    },
  },
];

function buildFamilyPresets(families: SubFamilyDef[]): Preset[] {
  const out: Preset[] = [];
  const usedNames = new Set<string>();

  for (const fam of families) {
    for (let i = 0; i < fam.count; i++) {
      const rng = mulberry32(fam.seedBase + i * 7919);
      const { patch, pattern } = fam.make(rng, i);
      const adj = fam.adjectives[i % fam.adjectives.length];
      const noun = fam.nouns[Math.floor(i / fam.adjectives.length) % fam.nouns.length];
      let name = `${adj} ${noun}`;
      let suffix = 2;
      while (usedNames.has(name)) {
        name = `${adj} ${noun} ${suffix++}`;
      }
      usedNames.add(name);

      out.push({
        id: `${fam.idPrefix}-${String(i + 1).padStart(2, '0')}`,
        name,
        category: fam.category,
        patch,
        bpm: rangeInt(rng, fam.bpmRange[0], fam.bpmRange[1]),
        pattern,
      });
    }
  }

  return out;
}

export const DRUMS_AND_PERCUSSION_200_CATEGORIES: string[] = ['Drums', 'Percussion'];

export const DRUMS_AND_PERCUSSION_PRESETS_200: Preset[] = [
  ...buildFamilyPresets(DRUM_FAMILIES),
  ...buildFamilyPresets(PERCUSSION_FAMILIES),
];
