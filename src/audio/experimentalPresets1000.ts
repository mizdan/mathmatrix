import {
  FilterType,
  LfoSyncDivision,
  LfoWaveform,
  ModDestination,
  ModSlot,
  ModSource,
  OscWaveform,
  PitchEnvTarget,
  Preset,
  ScaleId,
  SequencerDirection,
  SequencerDivision,
  SequencerPattern,
  StepData,
  SynthPatch,
} from './types';

// Deterministic Mulberry32 PRNG so all 1,000 experimental presets are reproducible and instant to construct
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const roundTo = (v: number, digits = 3) => {
  const m = Math.pow(10, digits);
  return Math.round(v * m) / m;
};
const pick = <T,>(rng: Rng, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
const range = (rng: Rng, min: number, max: number, digits = 3) =>
  roundTo(min + rng() * (max - min), digits);
const rangeInt = (rng: Rng, min: number, max: number) =>
  Math.floor(min + rng() * (max - min + 1));
const expRange = (rng: Rng, min: number, max: number, digits = 1) => {
  const val = min * Math.pow(max / min, rng());
  return roundTo(val, digits);
};
const chance = (rng: Rng, p: number) => rng() < p;

const ALL_WAVES: readonly OscWaveform[] = ['sine', 'sawtooth', 'square', 'supersaw'];
const LFO_WAVES: readonly LfoWaveform[] = ['sine', 'triangle', 'sawtooth', 'square', 'random'];
const LFO_DIVS: readonly LfoSyncDivision[] = ['1/1', '1/2', '1/4', '1/8', '1/16', '1/8T', '1/16T'];
const FILTER_TYPES: readonly FilterType[] = ['ladder', 'svf', 'dual'];
const PITCH_TARGETS: readonly PitchEnvTarget[] = ['both', 'osc1', 'osc2'];
const SEQ_DIRS: readonly SequencerDirection[] = ['forward', 'reverse', 'pendulum', 'random'];
const SEQ_DIVS: readonly SequencerDivision[] = ['1/8', '1/16', '1/32', '1/8T', '1/16T'];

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

function buildModMatrix(
  entries: Array<{ source: ModSource; destination: ModDestination; amount: number }>
): ModSlot[] {
  return Array.from({ length: 8 }, (_, idx) => {
    const entry = entries[idx];
    if (!entry) {
      return {
        id: idx + 1,
        enabled: false,
        source: 'none',
        destination: 'none',
        amount: 0,
      };
    }
    return {
      id: idx + 1,
      enabled: true,
      source: entry.source,
      destination: entry.destination,
      amount: clamp(Math.round(entry.amount), -100, 100),
    };
  });
}

interface PatternSpec {
  rng: Rng;
  scale: ScaleId;
  rootNote?: number;
  baseOctaveMidi: number; // e.g. 36, 48, 60
  octaveSpan: number; // 1 or 2
  density: number; // 0.25..0.95
  length?: number;
  direction?: SequencerDirection;
  division?: SequencerDivision;
  swing?: number;
  gateMin: number;
  gateMax: number;
  accentChance: number;
  tieChance?: number;
  slideChance?: number; // Strictly 0 unless acid/glide patch!
  probMin?: number;
  ratchetChance?: number;
  cutoffSpread?: number;
}

function buildPattern(spec: PatternSpec): SequencerPattern {
  const { rng, scale, baseOctaveMidi, octaveSpan, density } = spec;
  const intervals = SCALE_INTERVALS[scale];
  const rootNote = spec.rootNote ?? rangeInt(rng, 0, 11);
  const length = spec.length ?? pick(rng, [8, 12, 14, 15, 16, 16, 16]);
  const direction = spec.direction ?? 'forward';
  const division = spec.division ?? '1/16';
  const swing = spec.swing ?? rangeInt(rng, 50, 58);

  const steps: StepData[] = Array.from({ length: 16 }, (_, idx) => {
    const active = idx === 0 ? true : chance(rng, density);
    const interval = pick(rng, intervals);
    const octOffset = rangeInt(rng, 0, octaveSpan) * 12;
    const note = clamp(baseOctaveMidi + rootNote + interval + octOffset, 24, 84);
    const accent = active && chance(rng, spec.accentChance);
    const tie = active && idx > 0 && chance(rng, spec.tieChance ?? 0);
    const slide = active && chance(rng, spec.slideChance ?? 0);
    const ratchet: 1 | 2 | 3 | 4 =
      active && chance(rng, spec.ratchetChance ?? 0)
        ? pick(rng, [2, 2, 3, 4] as const)
        : 1;
    const probMin = spec.probMin ?? 100;
    const probability = probMin < 100 && idx > 0 ? rangeInt(rng, probMin, 100) : 100;
    const spread = spec.cutoffSpread ?? 24;
    const cutoffOffset = active ? rangeInt(rng, -spread, spread) : 0;

    return {
      active,
      note,
      velocity: accent ? rangeInt(rng, 112, 127) : rangeInt(rng, 68, 110),
      gate: roundTo(range(rng, spec.gateMin, spec.gateMax, 2), 2),
      tie,
      accent,
      slide,
      probability,
      ratchet,
      cutoffOffset,
    };
  });

  return {
    steps,
    length,
    direction,
    division,
    swing,
    scale,
    rootNote,
    transpose: 0,
  };
}

interface FamilyDefinition {
  idPrefix: string;
  category: string;
  adjectives: readonly [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  nouns: readonly [string, string, string, string, string];
  build: (rng: Rng, variationIdx: number) => {
    patch: SynthPatch;
    bpm: number;
    pattern: SequencerPattern;
  };
}

// 20 experimental families × 50 curated variations = 1,000 unique experimental presets
// Zero name overlap with the first 100 hand-crafted presets in experimentalPresets.ts
const FAMILIES: readonly FamilyDefinition[] = [
  // 1. Ring-Mod Bells & Gongs (50)
  {
    idPrefix: 'rmb',
    category: 'Ring-Mod Metallurgy',
    adjectives: [
      'Cobalt',
      'Mercury',
      'Bismuth',
      'Obsidian',
      'Iridium',
      'Pewter',
      'Brass-Arc',
      'Tempered',
      'Cinder',
      'Sputtered',
    ],
    nouns: ['Carillon', 'Singing Plate', 'Bell Tower', 'Gong Matrix', 'Tine Array'],
    build: (rng, idx) => {
      const ratioSemis = pick(rng, [4, 6, 7, 10, 11, 13, 14, 17, 19, -5, -7]);
      const fType = pick(rng, ['svf', 'dual', 'ladder'] as const);
      const isLongGong = idx % 3 === 0;
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -8, 8),
          unison: chance(rng, 0.45),
          spread: rangeInt(rng, 18, 65),
          level: range(rng, 0.22, 0.55, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'sawtooth', 'square'] as const),
          octave: pick(rng, [0, 1, 1, 2] as const),
          semitone: ratioSemis,
          fine: rangeInt(rng, -42, 42),
          unison: chance(rng, 0.4),
          spread: rangeInt(rng, 20, 72),
          level: range(rng, 0.15, 0.45, 2),
        },
        env1: {
          attack: isLongGong ? range(rng, 0.015, 0.22, 3) : range(rng, 0.002, 0.018, 3),
          decay: isLongGong ? range(rng, 1.4, 3.8, 2) : range(rng, 0.35, 1.6, 2),
          sustain: isLongGong ? range(rng, 0.08, 0.32, 2) : range(rng, 0.0, 0.15, 2),
          release: isLongGong ? range(rng, 1.5, 4.2, 2) : range(rng, 0.55, 2.2, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.002, 0.04, 3),
          decay: range(rng, 0.25, 2.1, 2),
          sustain: range(rng, 0.05, 0.35, 2),
          release: range(rng, 0.4, 2.0, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.018, 0.14, 3),
          sustain: 0,
          release: 0.08,
          legato: false,
          amount: chance(rng, 0.7) ? pick(rng, [-12, -5, 3, 7, 12, 19]) : 0,
          target: pick(rng, ['osc2', 'osc2', 'osc1'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle', 'random'] as const),
          rate: expRange(rng, 0.25, 16, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.35, 0.85, 2),
          fadeIn: range(rng, 0, 0.8, 2),
          retrigger: chance(rng, 0.4),
        },
        lfo2: {
          waveform: pick(rng, ['triangle', 'sine', 'sawtooth'] as const),
          rate: expRange(rng, 0.12, 5.5, 2),
          sync: chance(rng, 0.3),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.3, 0.8, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 680, 7600, 0),
          resonance: range(rng, 0.18, 0.72, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 2.2, 2),
          env2Amount: rangeInt(rng, 20, 78),
          keytrack: rangeInt(rng, 45, 95),
          drive: rangeInt(rng, 12, 65),
        },
        modMatrix: buildModMatrix([
          { source: 'env2', destination: 'ringMod', amount: rangeInt(rng, 25, 75) },
          { source: 'lfo1', destination: 'osc2Pitch', amount: rangeInt(rng, -28, 34) },
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 25, 65) },
          { source: 'drift', destination: 'osc2Pitch', amount: rangeInt(rng, 12, 42) },
          {
            source: 'lfo2',
            destination: fType === 'ladder' ? 'pan' : 'filterMorph',
            amount: rangeInt(rng, -55, 55),
          },
        ]),
        master: {
          ringModMix: range(rng, 0.58, 0.96, 2),
          analogDrift: rangeInt(rng, 16, 62),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.18, 0.58, 2),
          delayMix: range(rng, 0.22, 0.54, 2),
          delayTime: range(rng, 0.22, 0.58, 2),
          delayFeedback: range(rng, 0.35, 0.68, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 82, 126),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['hirajoshi', 'pentatonicMinor', 'dorian', 'harmonicMinor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.38, 0.68, 2),
          division: pick(rng, ['1/8', '1/16', '1/8T'] as const),
          gateMin: 0.35,
          gateMax: 0.85,
          accentChance: 0.28,
          probMin: 72,
          ratchetChance: 0.12,
        }),
      };
    },
  },

  // 2. Spectral SVF Formants (50)
  {
    idPrefix: 'svf',
    category: 'SVF Morph & Formants',
    adjectives: [
      'Aerosol',
      'Overtone',
      'Glottal',
      'Ceramic',
      'Nasal',
      'Pharyngeal',
      'Silica',
      'Choral',
      'Prism',
      'Vitrified',
    ],
    nouns: ['Formant', 'Vowel Loom', 'Notch Choir', 'Bandpass Organ', 'Resonator'],
    build: (rng) => {
      const fType = pick(rng, ['svf', 'svf', 'dual'] as const);
      const morphBase = range(rng, 0.45, 2.85, 2);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sawtooth', 'supersaw', 'square'] as const),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: 0,
          fine: rangeInt(rng, -12, 12),
          unison: chance(rng, 0.55),
          spread: rangeInt(rng, 24, 78),
          level: range(rng, 0.65, 0.9, 2),
        },
        osc2: {
          waveform: pick(rng, ['square', 'sawtooth', 'supersaw'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: pick(rng, [0, 0, 7, 12, -5]),
          fine: rangeInt(rng, -18, 18),
          unison: chance(rng, 0.45),
          spread: rangeInt(rng, 18, 70),
          level: range(rng, 0.42, 0.78, 2),
        },
        env1: {
          attack: range(rng, 0.015, 0.65, 3),
          decay: range(rng, 0.45, 2.2, 2),
          sustain: range(rng, 0.45, 0.88, 2),
          release: range(rng, 0.4, 2.1, 2),
          legato: chance(rng, 0.35),
        },
        env2: {
          attack: range(rng, 0.02, 0.85, 3),
          decay: range(rng, 0.35, 2.4, 2),
          sustain: range(rng, 0.25, 0.65, 2),
          release: range(rng, 0.4, 1.8, 2),
          legato: chance(rng, 0.35),
        },
        pitchEnv: {
          attack: 0.01,
          decay: 0.14,
          sustain: 0,
          release: 0.1,
          legato: false,
          amount: chance(rng, 0.3) ? pick(rng, [-2, 2, 5]) : 0,
          target: 'both',
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle', 'sawtooth'] as const),
          rate: expRange(rng, 0.15, 7.5, 2),
          sync: chance(rng, 0.45),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.55, 0.95, 2),
          fadeIn: range(rng, 0, 0.5, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['triangle', 'random', 'sine'] as const),
          rate: expRange(rng, 0.12, 4.8, 2),
          sync: chance(rng, 0.35),
          syncDivision: pick(rng, ['1/2', '1/4', '1/8'] as const),
          depth: range(rng, 0.45, 0.9, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 420, 4600, 0),
          resonance: range(rng, 0.42, 0.86, 2),
          morph: morphBase,
          env2Amount: rangeInt(rng, -55, 72),
          keytrack: rangeInt(rng, 35, 90),
          drive: rangeInt(rng, 18, 68),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'filterMorph', amount: rangeInt(rng, 38, 92) },
          { source: 'env2', destination: 'filterMorph', amount: rangeInt(rng, -65, 65) },
          { source: 'lfo2', destination: 'cutoff', amount: rangeInt(rng, -45, 55) },
          { source: 'velocity', destination: 'resonance', amount: rangeInt(rng, 15, 48) },
          { source: 'drift', destination: 'pan', amount: rangeInt(rng, 20, 62) },
        ]),
        master: {
          ringModMix: chance(rng, 0.35) ? range(rng, 0.08, 0.36, 2) : 0,
          analogDrift: rangeInt(rng, 18, 56),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.25, 0.72, 2),
          delayMix: range(rng, 0.18, 0.48, 2),
          delayTime: range(rng, 0.2, 0.54, 2),
          delayFeedback: range(rng, 0.32, 0.62, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 88, 128),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['dorian', 'phrygian', 'minor', 'harmonicMinor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.45, 0.75, 2),
          gateMin: 0.45,
          gateMax: 0.92,
          accentChance: 0.25,
          tieChance: 0.15,
        }),
      };
    },
  },

  // 3. Chaotic LFO Attractors (50)
  {
    idPrefix: 'cha',
    category: 'Chaos & Cross-Mod',
    adjectives: [
      'Rossler',
      'Markov',
      'Henon',
      'Duffing',
      'Lyapunov',
      'Ergodic',
      'Stochastic',
      'Entropic',
      'Bifurcated',
      'Aperiodic',
    ],
    nouns: ['Attractor', 'Telemetry', 'Orbit', 'Modem', 'Feedback Loop'],
    build: (rng) => {
      const fType = pick(rng, FILTER_TYPES);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-1, 0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -24, 24),
          unison: chance(rng, 0.4),
          spread: rangeInt(rng, 15, 85),
          level: range(rng, 0.55, 0.88, 2),
        },
        osc2: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-1, 0, 1] as const),
          semitone: pick(rng, [0, 3, 6, 7, 11, -6]),
          fine: rangeInt(rng, -38, 38),
          unison: chance(rng, 0.4),
          spread: rangeInt(rng, 15, 85),
          level: range(rng, 0.38, 0.82, 2),
        },
        env1: {
          attack: range(rng, 0.004, 0.18, 3),
          decay: range(rng, 0.2, 1.4, 2),
          sustain: range(rng, 0.25, 0.78, 2),
          release: range(rng, 0.25, 1.4, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.005, 0.25, 3),
          decay: range(rng, 0.15, 1.2, 2),
          sustain: range(rng, 0.15, 0.55, 2),
          release: range(rng, 0.2, 1.1, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.004,
          decay: range(rng, 0.04, 0.38, 2),
          sustain: 0,
          release: 0.12,
          legato: false,
          amount: rangeInt(rng, -12, 14),
          target: pick(rng, PITCH_TARGETS),
        },
        lfo1: {
          waveform: pick(rng, ['random', 'square', 'sawtooth', 'triangle'] as const),
          rate: expRange(rng, 2.2, 26, 2),
          sync: false,
          syncDivision: '1/16',
          depth: range(rng, 0.65, 1.0, 2),
          fadeIn: 0,
          retrigger: chance(rng, 0.5),
        },
        lfo2: {
          waveform: pick(rng, ['random', 'sine', 'sawtooth', 'square'] as const),
          rate: expRange(rng, 0.4, 18, 2),
          sync: false,
          syncDivision: '1/8T',
          depth: range(rng, 0.65, 1.0, 2),
          fadeIn: 0,
          retrigger: chance(rng, 0.35),
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 320, 4800, 0),
          resonance: range(rng, 0.35, 0.84, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 2.9, 2),
          env2Amount: rangeInt(rng, -50, 68),
          keytrack: rangeInt(rng, 20, 80),
          drive: rangeInt(rng, 22, 82),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'lfo2Rate', amount: rangeInt(rng, 45, 98) },
          { source: 'lfo2', destination: 'lfo1Rate', amount: rangeInt(rng, -92, 92) },
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, -75, 82) },
          { source: 'lfo2', destination: 'osc2Pitch', amount: rangeInt(rng, -48, 52) },
          { source: 'random', destination: 'pan', amount: rangeInt(rng, 40, 90) },
          { source: 'lfo1', destination: 'ringMod', amount: rangeInt(rng, 20, 72) },
        ]),
        master: {
          ringModMix: range(rng, 0.14, 0.65, 2),
          analogDrift: rangeInt(rng, 30, 88),
          glide: 0,
          polyMode: pick(rng, ['poly', 'mono'] as const),
          legato: false,
          volume: 0.74,
          chorusMix: range(rng, 0.12, 0.55, 2),
          delayMix: range(rng, 0.22, 0.56, 2),
          delayTime: range(rng, 0.11, 0.48, 2),
          delayFeedback: range(rng, 0.38, 0.72, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 102, 152),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['chromatic', 'phrygian', 'hirajoshi', 'minor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.5, 0.85, 2),
          direction: pick(rng, SEQ_DIRS),
          division: pick(rng, ['1/16', '1/16T', '1/8T'] as const),
          gateMin: 0.18,
          gateMax: 0.65,
          accentChance: 0.35,
          probMin: 60,
          ratchetChance: 0.25,
          cutoffSpread: 42,
        }),
      };
    },
  },

  // 4. Lo-Fi Tape & Drift Ghosts (50)
  {
    idPrefix: 'lof',
    category: 'Tape Decay & Micro-Drift',
    adjectives: [
      'Ferric',
      'Celluloid',
      'Sepia',
      'Demagnetized',
      'Moth-Eaten',
      'Acetate',
      'Sun-Warped',
      'Dust-Veiled',
      'Tarnished',
      'Spool-Worn',
    ],
    nouns: ['Tape Choir', 'Memory Organ', 'Ghost Strings', 'VHS Keys', 'Reel Pad'],
    build: (rng) => {
      const fType = pick(rng, ['ladder', 'ladder', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sawtooth', 'square', 'supersaw', 'sine'] as const),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: 0,
          fine: rangeInt(rng, -14, 14),
          unison: chance(rng, 0.65),
          spread: rangeInt(rng, 26, 74),
          level: range(rng, 0.62, 0.88, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'sawtooth', 'square'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: pick(rng, [0, 0, 0, 7, 12]),
          fine: rangeInt(rng, -22, 22),
          unison: chance(rng, 0.55),
          spread: rangeInt(rng, 24, 72),
          level: range(rng, 0.35, 0.72, 2),
        },
        env1: {
          attack: range(rng, 0.04, 0.95, 3),
          decay: range(rng, 0.8, 3.2, 2),
          sustain: range(rng, 0.52, 0.9, 2),
          release: range(rng, 0.75, 3.4, 2),
          legato: chance(rng, 0.4),
        },
        env2: {
          attack: range(rng, 0.05, 1.1, 3),
          decay: range(rng, 0.6, 2.8, 2),
          sustain: range(rng, 0.25, 0.68, 2),
          release: range(rng, 0.6, 2.6, 2),
          legato: chance(rng, 0.4),
        },
        pitchEnv: {
          attack: range(rng, 0.015, 0.18, 3),
          decay: range(rng, 0.12, 0.65, 2),
          sustain: 0,
          release: 0.25,
          legato: false,
          amount: pick(rng, [-2, -1, 0, 1, 2]),
          target: pick(rng, ['both', 'osc2'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle'] as const),
          rate: expRange(rng, 0.18, 3.4, 2),
          sync: false,
          syncDivision: '1/2',
          depth: range(rng, 0.45, 0.9, 2),
          fadeIn: range(rng, 0.05, 0.7, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['random', 'triangle', 'sine'] as const),
          rate: expRange(rng, 0.08, 1.8, 2),
          sync: false,
          syncDivision: '1/1',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 450, 2900, 0),
          resonance: range(rng, 0.12, 0.52, 2),
          morph: fType === 'dual' ? range(rng, 0, 0.8, 2) : 0,
          env2Amount: rangeInt(rng, 12, 54),
          keytrack: rangeInt(rng, 25, 65),
          drive: rangeInt(rng, 25, 72),
        },
        modMatrix: buildModMatrix([
          { source: 'drift', destination: 'bothPitch', amount: rangeInt(rng, 22, 68) },
          { source: 'drift', destination: 'cutoff', amount: rangeInt(rng, -42, 42) },
          { source: 'lfo1', destination: 'bothPitch', amount: rangeInt(rng, 10, 32) },
          { source: 'lfo2', destination: 'ampLevel', amount: rangeInt(rng, 14, 42) },
          { source: 'lfo2', destination: 'pan', amount: rangeInt(rng, 18, 52) },
        ]),
        master: {
          ringModMix: chance(rng, 0.2) ? range(rng, 0.04, 0.16, 2) : 0,
          analogDrift: rangeInt(rng, 68, 100),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.78,
          chorusMix: range(rng, 0.32, 0.78, 2),
          delayMix: range(rng, 0.24, 0.56, 2),
          delayTime: range(rng, 0.28, 0.64, 2),
          delayFeedback: range(rng, 0.35, 0.68, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 66, 98),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'dorian', 'major', 'pentatonicMinor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.35, 0.62, 2),
          division: '1/8',
          swing: rangeInt(rng, 52, 62),
          gateMin: 0.65,
          gateMax: 1.0,
          accentChance: 0.15,
          tieChance: 0.25,
          probMin: 78,
        }),
      };
    },
  },

  // 5. West-Coast Perc & Zaps (50)
  {
    idPrefix: 'wcp',
    category: 'Kinetic Perc & Zaps',
    adjectives: [
      'Buchla',
      'Serge',
      'Bongo',
      'Taut',
      'Snap-Coil',
      'Rubberized',
      'Ballistic',
      'Ceramic-Rim',
      'Impulse',
      'Kinetic',
    ],
    nouns: ['Lowpass Bong', 'Laser Tom', 'Wood Ping', 'Electro Snare', 'Spring Kick'],
    build: (rng, idx) => {
      const isSubKick = idx % 5 === 4;
      const patch: SynthPatch = {
        osc1: {
          waveform: isSubKick ? 'sine' : pick(rng, ['sine', 'square', 'sawtooth'] as const),
          octave: isSubKick ? -2 : pick(rng, [-1, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -12, 12),
          unison: false,
          spread: rangeInt(rng, 8, 36),
          level: range(rng, 0.72, 0.96, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as const),
          octave: isSubKick ? -1 : pick(rng, [0, 1, 2] as const),
          semitone: isSubKick ? 0 : pick(rng, [5, 7, 10, 11, 13, 19]),
          fine: rangeInt(rng, -35, 35),
          unison: chance(rng, 0.2),
          spread: rangeInt(rng, 10, 48),
          level: isSubKick ? range(rng, 0.15, 0.35, 2) : range(rng, 0.28, 0.65, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.007, 3),
          decay: isSubKick ? range(rng, 0.16, 0.45, 2) : range(rng, 0.06, 0.38, 2),
          sustain: 0,
          release: range(rng, 0.05, 0.32, 2),
          legato: false,
        },
        env2: {
          attack: 0.002,
          decay: range(rng, 0.04, 0.28, 3),
          sustain: 0,
          release: range(rng, 0.05, 0.22, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.015, 0.16, 3),
          sustain: 0,
          release: 0.04,
          legato: false,
          amount: isSubKick ? rangeInt(rng, 14, 24) : pick(rng, [-24, -18, -12, 12, 18, 24]),
          target: isSubKick ? 'both' : pick(rng, PITCH_TARGETS),
        },
        lfo1: {
          waveform: pick(rng, ['random', 'square', 'sine'] as const),
          rate: expRange(rng, 6, 28, 2),
          sync: false,
          syncDivision: '1/16',
          depth: range(rng, 0.4, 0.95, 2),
          fadeIn: 0,
          retrigger: true,
        },
        lfo2: {
          waveform: 'random',
          rate: expRange(rng, 1.5, 16, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.35, 0.85, 2),
          fadeIn: 0,
          retrigger: true,
        },
        filter: {
          type: pick(rng, ['ladder', 'svf', 'dual'] as const),
          cutoff: isSubKick ? expRange(rng, 140, 520, 0) : expRange(rng, 380, 3800, 0),
          resonance: range(rng, 0.32, 0.85, 2),
          morph: isSubKick ? 0 : range(rng, 0, 1.6, 2),
          env2Amount: rangeInt(rng, 45, 98),
          keytrack: rangeInt(rng, 15, 70),
          drive: rangeInt(rng, 25, 88),
        },
        modMatrix: buildModMatrix([
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 35, 85) },
          { source: 'pitchEnv', destination: 'ringMod', amount: rangeInt(rng, 25, 80) },
          { source: 'random', destination: 'osc2Pitch', amount: rangeInt(rng, -35, 35) },
          { source: 'random', destination: 'pan', amount: rangeInt(rng, 25, 78) },
          { source: 'env2', destination: 'drive', amount: rangeInt(rng, 20, 68) },
        ]),
        master: {
          ringModMix: isSubKick ? range(rng, 0, 0.14, 2) : range(rng, 0.22, 0.78, 2),
          analogDrift: rangeInt(rng, 12, 48),
          glide: 0,
          polyMode: isSubKick ? 'mono' : 'poly',
          legato: false,
          volume: 0.8,
          chorusMix: range(rng, 0, 0.25, 2),
          delayMix: range(rng, 0.12, 0.42, 2),
          delayTime: range(rng, 0.08, 0.32, 2),
          delayFeedback: range(rng, 0.24, 0.58, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 110, 148),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['pentatonicMinor', 'chromatic', 'hirajoshi'] as const),
          baseOctaveMidi: isSubKick ? 36 : 48,
          octaveSpan: 1,
          density: range(rng, 0.5, 0.82, 2),
          gateMin: 0.15,
          gateMax: 0.42,
          accentChance: 0.4,
          ratchetChance: 0.25,
          probMin: 75,
        }),
      };
    },
  },

  // 6. Deep Space Drones (50)
  {
    idPrefix: 'dsd',
    category: 'Alien Drones & Textures',
    adjectives: [
      'Kuiper',
      'Nebular',
      'Oort',
      'Magnetar',
      'Cryogenic',
      'Tidal',
      'Heliosphere',
      'Benthic',
      'Exosphere',
      'Sub-Zero',
    ],
    nouns: ['Monolith', 'Horizon', 'Cavern Wash', 'Gravity Well', 'Void Hum'],
    build: (rng) => {
      const fType = pick(rng, ['dual', 'svf', 'ladder'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['supersaw', 'sawtooth', 'sine', 'square'] as const),
          octave: pick(rng, [-2, -1, -1] as const),
          semitone: 0,
          fine: rangeInt(rng, -15, 15),
          unison: true,
          spread: rangeInt(rng, 45, 96),
          level: range(rng, 0.65, 0.9, 2),
        },
        osc2: {
          waveform: pick(rng, ['supersaw', 'sine', 'sawtooth'] as const),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: pick(rng, [0, 5, 7, 12, -5, -7]),
          fine: rangeInt(rng, -24, 24),
          unison: true,
          spread: rangeInt(rng, 45, 98),
          level: range(rng, 0.55, 0.85, 2),
        },
        env1: {
          attack: range(rng, 0.9, 3.6, 2),
          decay: range(rng, 1.5, 4.5, 2),
          sustain: range(rng, 0.72, 1.0, 2),
          release: range(rng, 2.2, 5.8, 2),
          legato: true,
        },
        env2: {
          attack: range(rng, 1.0, 3.8, 2),
          decay: range(rng, 1.8, 4.8, 2),
          sustain: range(rng, 0.4, 0.85, 2),
          release: range(rng, 2.0, 5.5, 2),
          legato: true,
        },
        pitchEnv: {
          attack: range(rng, 0.4, 2.2, 2),
          decay: range(rng, 1.0, 3.5, 2),
          sustain: 0,
          release: 1.5,
          legato: true,
          amount: chance(rng, 0.4) ? pick(rng, [-3, -1, 1, 2]) : 0,
          target: pick(rng, ['osc2', 'both'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle'] as const),
          rate: expRange(rng, 0.05, 0.45, 3),
          sync: false,
          syncDivision: '1/1',
          depth: range(rng, 0.55, 0.95, 2),
          fadeIn: range(rng, 0.4, 2.2, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['triangle', 'sine', 'random'] as const),
          rate: expRange(rng, 0.06, 0.65, 3),
          sync: false,
          syncDivision: '1/1',
          depth: range(rng, 0.5, 0.9, 2),
          fadeIn: range(rng, 0.2, 1.8, 2),
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 260, 2400, 0),
          resonance: range(rng, 0.25, 0.74, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0.2, 2.4, 2),
          env2Amount: rangeInt(rng, 15, 62),
          keytrack: rangeInt(rng, 20, 65),
          drive: rangeInt(rng, 15, 58),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, 28, 72) },
          {
            source: 'lfo2',
            destination: fType === 'ladder' ? 'osc1Spread' : 'filterMorph',
            amount: rangeInt(rng, -68, 78),
          },
          { source: 'drift', destination: 'osc2Pitch', amount: rangeInt(rng, 18, 52) },
          { source: 'lfo1', destination: 'pan', amount: rangeInt(rng, 25, 68) },
          { source: 'lfo2', destination: 'ringMod', amount: rangeInt(rng, 15, 52) },
        ]),
        master: {
          ringModMix: range(rng, 0.08, 0.42, 2),
          analogDrift: rangeInt(rng, 42, 92),
          glide: 0,
          polyMode: 'poly',
          legato: true,
          volume: 0.74,
          chorusMix: range(rng, 0.45, 0.92, 2),
          delayMix: range(rng, 0.32, 0.68, 2),
          delayTime: range(rng, 0.36, 0.76, 2),
          delayFeedback: range(rng, 0.48, 0.76, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 58, 86),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'dorian', 'phrygian', 'hirajoshi'] as const),
          baseOctaveMidi: 36,
          octaveSpan: 1,
          length: pick(rng, [8, 12, 16] as const),
          density: range(rng, 0.25, 0.42, 2),
          division: '1/8',
          gateMin: 0.85,
          gateMax: 1.0,
          accentChance: 0.1,
          tieChance: 0.45,
        }),
      };
    },
  },

  // 7. Hyper-Unison Shards (50)
  {
    idPrefix: 'hus',
    category: 'Hyper-Unison Shards',
    adjectives: [
      'Prismatic',
      'Shattered',
      'Jagged',
      'Crystalline',
      'Glacial',
      'Refractive',
      'Splintered',
      'Titanium',
      'Beveled',
      'Diamond',
    ],
    nouns: ['Swarm', 'Saw Wall', 'Shard Stab', 'Prism Stack', 'Ice Cluster'],
    build: (rng) => {
      const fType = pick(rng, ['dual', 'ladder', 'svf'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['supersaw', 'supersaw', 'sawtooth'] as const),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: 0,
          fine: rangeInt(rng, -18, 18),
          unison: true,
          spread: rangeInt(rng, 58, 100),
          level: range(rng, 0.7, 0.92, 2),
        },
        osc2: {
          waveform: pick(rng, ['supersaw', 'sawtooth', 'square'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: pick(rng, [0, 6, 7, 10, 12, -5]),
          fine: rangeInt(rng, -34, 34),
          unison: true,
          spread: rangeInt(rng, 55, 100),
          level: range(rng, 0.58, 0.88, 2),
        },
        env1: {
          attack: range(rng, 0.004, 0.16, 3),
          decay: range(rng, 0.35, 1.8, 2),
          sustain: range(rng, 0.32, 0.82, 2),
          release: range(rng, 0.35, 1.9, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.005, 0.18, 3),
          decay: range(rng, 0.25, 1.5, 2),
          sustain: range(rng, 0.18, 0.58, 2),
          release: range(rng, 0.3, 1.4, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.003,
          decay: range(rng, 0.03, 0.22, 3),
          sustain: 0,
          release: 0.08,
          legato: false,
          amount: chance(rng, 0.45) ? pick(rng, [-7, -3, 2, 5, 12]) : 0,
          target: pick(rng, ['osc2', 'both'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['triangle', 'sine', 'sawtooth'] as const),
          rate: expRange(rng, 0.25, 6.5, 2),
          sync: chance(rng, 0.4),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.45, 0.88, 2),
          fadeIn: 0,
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['sine', 'random'] as const),
          rate: expRange(rng, 0.15, 4.2, 2),
          sync: false,
          syncDivision: '1/4',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 750, 6800, 0),
          resonance: range(rng, 0.18, 0.64, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 1.8, 2),
          env2Amount: rangeInt(rng, 22, 74),
          keytrack: rangeInt(rng, 45, 88),
          drive: rangeInt(rng, 18, 65),
        },
        modMatrix: buildModMatrix([
          { source: 'env2', destination: 'osc1Spread', amount: rangeInt(rng, -55, 68) },
          { source: 'lfo1', destination: 'osc2Spread', amount: rangeInt(rng, 35, 82) },
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 25, 68) },
          { source: 'lfo2', destination: 'pan', amount: rangeInt(rng, 20, 62) },
          { source: 'drift', destination: 'osc2Pitch', amount: rangeInt(rng, 12, 38) },
        ]),
        master: {
          ringModMix: chance(rng, 0.35) ? range(rng, 0.08, 0.32, 2) : 0,
          analogDrift: rangeInt(rng, 22, 65),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.72,
          chorusMix: range(rng, 0.32, 0.82, 2),
          delayMix: range(rng, 0.18, 0.48, 2),
          delayTime: range(rng, 0.18, 0.48, 2),
          delayFeedback: range(rng, 0.3, 0.62, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 108, 142),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'harmonicMinor', 'dorian', 'phrygian'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.48, 0.78, 2),
          gateMin: 0.32,
          gateMax: 0.78,
          accentChance: 0.3,
        }),
      };
    },
  },

  // 8. Industrial Acid Machines (50)
  {
    idPrefix: 'ind',
    category: 'Industrial & Acid Seqs',
    adjectives: [
      'Caustic',
      'Slag',
      'Foundry',
      'Piston',
      'Smelter',
      'Riveted',
      'Sulfuric',
      'Grit-Drive',
      'Ironclad',
      'Turbine',
    ],
    nouns: ['Acid Engine', '303 Grinder', 'Bass Forge', 'Squelch Rig', 'Factory Riff'],
    build: (rng, idx) => {
      const useAcidGlide = idx % 3 === 0;
      const fType = pick(rng, ['ladder', 'ladder', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sawtooth', 'square'] as const),
          octave: pick(rng, [-2, -1, -1] as const),
          semitone: 0,
          fine: rangeInt(rng, -8, 8),
          unison: chance(rng, 0.35),
          spread: rangeInt(rng, 12, 46),
          level: range(rng, 0.8, 0.98, 2),
        },
        osc2: {
          waveform: pick(rng, ['square', 'sawtooth', 'supersaw'] as const),
          octave: pick(rng, [-2, -1, 0] as const),
          semitone: pick(rng, [0, 0, 7, 12, -12, 6]),
          fine: rangeInt(rng, -18, 18),
          unison: chance(rng, 0.3),
          spread: rangeInt(rng, 14, 52),
          level: range(rng, 0.32, 0.78, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.008, 3),
          decay: range(rng, 0.14, 0.62, 2),
          sustain: range(rng, 0.18, 0.65, 2),
          release: range(rng, 0.06, 0.28, 2),
          legato: useAcidGlide,
        },
        env2: {
          attack: range(rng, 0.002, 0.012, 3),
          decay: range(rng, 0.08, 0.45, 2),
          sustain: range(rng, 0.04, 0.25, 2),
          release: range(rng, 0.08, 0.3, 2),
          legato: useAcidGlide,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.02, 0.09, 3),
          sustain: 0,
          release: 0.05,
          legato: false,
          amount: chance(rng, 0.45) ? pick(rng, [-12, 7, 12]) : 0,
          target: pick(rng, ['osc2', 'both'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['sawtooth', 'square', 'triangle'] as const),
          rate: expRange(rng, 0.5, 12, 2),
          sync: true,
          syncDivision: pick(rng, ['1/4', '1/8', '1/16', '1/8T'] as const),
          depth: range(rng, 0.4, 0.9, 2),
          fadeIn: 0,
          retrigger: chance(rng, 0.5),
        },
        lfo2: {
          waveform: pick(rng, ['random', 'sawtooth'] as const),
          rate: expRange(rng, 0.4, 8, 2),
          sync: true,
          syncDivision: pick(rng, ['1/2', '1/4', '1/8'] as const),
          depth: range(rng, 0.35, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 160, 1200, 0),
          resonance: range(rng, 0.52, 0.91, 2),
          morph: fType === 'dual' ? range(rng, 0, 0.9, 2) : 0,
          env2Amount: rangeInt(rng, 52, 98),
          keytrack: rangeInt(rng, 25, 72),
          drive: rangeInt(rng, 45, 98),
        },
        modMatrix: buildModMatrix([
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 35, 85) },
          { source: 'velocity', destination: 'drive', amount: rangeInt(rng, 25, 72) },
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, -45, 62) },
          { source: 'env2', destination: 'resonance', amount: rangeInt(rng, 18, 52) },
          { source: 'lfo2', destination: 'ringMod', amount: rangeInt(rng, 15, 58) },
        ]),
        master: {
          ringModMix: chance(rng, 0.5) ? range(rng, 0.12, 0.48, 2) : 0,
          analogDrift: rangeInt(rng, 18, 54),
          glide: useAcidGlide ? range(rng, 0.04, 0.14, 2) : 0,
          polyMode: 'mono',
          legato: useAcidGlide,
          volume: 0.78,
          chorusMix: range(rng, 0, 0.28, 2),
          delayMix: range(rng, 0.1, 0.36, 2),
          delayTime: range(rng, 0.12, 0.36, 2),
          delayFeedback: range(rng, 0.25, 0.58, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 122, 154),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['phrygian', 'minor', 'chromatic', 'harmonicMinor'] as const),
          baseOctaveMidi: 36,
          octaveSpan: 1,
          density: range(rng, 0.62, 0.92, 2),
          gateMin: 0.25,
          gateMax: 0.72,
          accentChance: 0.42,
          slideChance: useAcidGlide ? 0.22 : 0,
          ratchetChance: 0.18,
          cutoffSpread: 38,
        }),
      };
    },
  },

  // 9. Generative Krell Plucks (50)
  {
    idPrefix: 'krl',
    category: 'Generative & Krell Plucks',
    adjectives: [
      'Algorave',
      'Markovian',
      'Botanical',
      'Nocturne',
      'Glass-Seed',
      'Origami',
      'Loom-Spun',
      'Pendular',
      'Bamboo',
      'Fractal',
    ],
    nouns: ['Krell Harp', 'Kalimba', 'Koto Engine', 'Marimba', 'Wind Pluck'],
    build: (rng) => {
      const fType = pick(rng, ['svf', 'ladder', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'sawtooth', 'square'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -10, 10),
          unison: chance(rng, 0.35),
          spread: rangeInt(rng, 18, 62),
          level: range(rng, 0.65, 0.9, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as const),
          octave: pick(rng, [0, 1, 1] as const),
          semitone: pick(rng, [0, 7, 12, 5, 19, -5]),
          fine: rangeInt(rng, -18, 18),
          unison: chance(rng, 0.3),
          spread: rangeInt(rng, 15, 58),
          level: range(rng, 0.28, 0.68, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.025, 3),
          decay: range(rng, 0.14, 0.95, 2),
          sustain: range(rng, 0.0, 0.12, 2),
          release: range(rng, 0.22, 1.4, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.002, 0.02, 3),
          decay: range(rng, 0.08, 0.68, 2),
          sustain: range(rng, 0.0, 0.18, 2),
          release: range(rng, 0.18, 0.95, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.015, 0.08, 3),
          sustain: 0,
          release: 0.04,
          legato: false,
          amount: chance(rng, 0.5) ? pick(rng, [-5, 3, 7, 12]) : 0,
          target: pick(rng, ['osc2', 'osc1'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['random', 'triangle', 'sine'] as const),
          rate: expRange(rng, 0.3, 9.5, 2),
          sync: chance(rng, 0.4),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.45, 0.9, 2),
          fadeIn: 0,
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['random', 'sine'] as const),
          rate: expRange(rng, 0.15, 5.5, 2),
          sync: false,
          syncDivision: '1/4',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 520, 4200, 0),
          resonance: range(rng, 0.22, 0.72, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 1.5, 2),
          env2Amount: rangeInt(rng, 32, 84),
          keytrack: rangeInt(rng, 50, 98),
          drive: rangeInt(rng, 10, 48),
        },
        modMatrix: buildModMatrix([
          { source: 'random', destination: 'cutoff', amount: rangeInt(rng, -58, 68) },
          { source: 'random', destination: 'pan', amount: rangeInt(rng, 45, 95) },
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 25, 68) },
          { source: 'lfo1', destination: 'ringMod', amount: rangeInt(rng, 15, 55) },
          { source: 'keytrack', destination: 'resonance', amount: rangeInt(rng, 12, 45) },
        ]),
        master: {
          ringModMix: range(rng, 0.08, 0.44, 2),
          analogDrift: rangeInt(rng, 18, 56),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.78,
          chorusMix: range(rng, 0.18, 0.56, 2),
          delayMix: range(rng, 0.28, 0.62, 2),
          delayTime: range(rng, 0.18, 0.58, 2),
          delayFeedback: range(rng, 0.4, 0.74, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 92, 138),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['hirajoshi', 'pentatonicMinor', 'dorian', 'major'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          length: pick(rng, [9, 11, 13, 15, 16] as const),
          density: range(rng, 0.45, 0.78, 2),
          direction: pick(rng, ['pendulum', 'random', 'forward'] as const),
          division: pick(rng, ['1/16', '1/8T', '1/16T'] as const),
          gateMin: 0.22,
          gateMax: 0.58,
          accentChance: 0.28,
          probMin: 55,
          ratchetChance: 0.22,
        }),
      };
    },
  },

  // 10. Sci-Fi & Cinema FX (50)
  {
    idPrefix: 'sfx',
    category: 'Cinema & Sci-Fi FX',
    adjectives: [
      'Tachyon',
      'Cryo-Lock',
      'Orbital',
      'Telemetry',
      'Hyperspace',
      'Subspace',
      'Ion-Thruster',
      'Exo-Suit',
      'Warp-Core',
      'Hologram',
    ],
    nouns: ['Ignition', 'Beacon', 'Transponder', 'Anomaly', 'Decompression'],
    build: (rng, idx) => {
      const fType = pick(rng, ['svf', 'dual', 'ladder'] as const);
      const isRiser = idx % 2 === 0;
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-2, -1, 0, 1] as const),
          semitone: rangeInt(rng, -7, 7),
          fine: rangeInt(rng, -40, 40),
          unison: chance(rng, 0.55),
          spread: rangeInt(rng, 30, 95),
          level: range(rng, 0.45, 0.85, 2),
        },
        osc2: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-1, 0, 1, 2] as const),
          semitone: pick(rng, [-11, -6, 6, 11, 13, 18]),
          fine: rangeInt(rng, -45, 45),
          unison: chance(rng, 0.5),
          spread: rangeInt(rng, 30, 95),
          level: range(rng, 0.35, 0.78, 2),
        },
        env1: {
          attack: isRiser ? range(rng, 0.25, 2.2, 2) : range(rng, 0.005, 0.14, 3),
          decay: range(rng, 0.6, 3.2, 2),
          sustain: range(rng, 0.25, 0.85, 2),
          release: range(rng, 0.8, 3.6, 2),
          legato: false,
        },
        env2: {
          attack: isRiser ? range(rng, 0.3, 2.5, 2) : range(rng, 0.005, 0.2, 3),
          decay: range(rng, 0.4, 2.8, 2),
          sustain: range(rng, 0.15, 0.65, 2),
          release: range(rng, 0.6, 2.8, 2),
          legato: false,
        },
        pitchEnv: {
          attack: isRiser ? range(rng, 0.3, 2.2, 2) : 0.004,
          decay: range(rng, 0.25, 2.4, 2),
          sustain: 0,
          release: range(rng, 0.2, 1.5, 2),
          legato: false,
          amount: pick(rng, [-24, -18, -12, 12, 18, 24]),
          target: pick(rng, PITCH_TARGETS),
        },
        lfo1: {
          waveform: pick(rng, LFO_WAVES),
          rate: expRange(rng, 0.35, 28, 2),
          sync: false,
          syncDivision: '1/16',
          depth: range(rng, 0.65, 1.0, 2),
          fadeIn: range(rng, 0, 1.2, 2),
          retrigger: chance(rng, 0.5),
        },
        lfo2: {
          waveform: pick(rng, LFO_WAVES),
          rate: expRange(rng, 0.15, 14, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.55, 0.95, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 300, 5200, 0),
          resonance: range(rng, 0.48, 0.92, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0.2, 2.9, 2),
          env2Amount: rangeInt(rng, -85, 88),
          keytrack: rangeInt(rng, 10, 70),
          drive: rangeInt(rng, 25, 88),
        },
        modMatrix: buildModMatrix([
          { source: 'env2', destination: 'lfo1Rate', amount: rangeInt(rng, -88, 92) },
          { source: 'lfo1', destination: 'bothPitch', amount: rangeInt(rng, -62, 62) },
          { source: 'lfo2', destination: 'filterMorph', amount: rangeInt(rng, -85, 85) },
          { source: 'pitchEnv', destination: 'ringMod', amount: rangeInt(rng, 30, 88) },
          { source: 'lfo1', destination: 'pan', amount: rangeInt(rng, 35, 85) },
        ]),
        master: {
          ringModMix: range(rng, 0.28, 0.88, 2),
          analogDrift: rangeInt(rng, 28, 86),
          glide: 0,
          polyMode: pick(rng, ['poly', 'mono'] as const),
          legato: false,
          volume: 0.74,
          chorusMix: range(rng, 0.25, 0.78, 2),
          delayMix: range(rng, 0.3, 0.68, 2),
          delayTime: range(rng, 0.14, 0.68, 2),
          delayFeedback: range(rng, 0.45, 0.76, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 78, 128),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['chromatic', 'phrygian', 'hirajoshi'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.25, 0.55, 2),
          division: pick(rng, ['1/8', '1/16'] as const),
          gateMin: 0.5,
          gateMax: 0.98,
          accentChance: 0.3,
          probMin: 68,
        }),
      };
    },
  },

  // 11. FM Cross-Mod Leads (50)
  {
    idPrefix: 'fmx',
    category: 'FM Cross-Mod Leads',
    adjectives: [
      'Sideband',
      'Bessel',
      'Carrier',
      'Phase-Locked',
      'Nyquist',
      'Vector',
      'Plasma',
      'Arc-Welded',
      'Laser-Cut',
      'Harmonic',
    ],
    nouns: ['Cross-Lead', 'Audio-Rate Solo', 'Index Blade', 'Mod Synth', 'Sine Razor'],
    build: (rng) => {
      const fType = pick(rng, ['ladder', 'svf', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'sawtooth', 'square'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -8, 8),
          unison: chance(rng, 0.45),
          spread: rangeInt(rng, 16, 58),
          level: range(rng, 0.68, 0.92, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as const),
          octave: pick(rng, [0, 1, 2] as const),
          semitone: pick(rng, [0, 7, 12, 5, 19, -5]),
          fine: rangeInt(rng, -15, 15),
          unison: chance(rng, 0.35),
          spread: rangeInt(rng, 14, 54),
          level: range(rng, 0.35, 0.72, 2),
        },
        env1: {
          attack: range(rng, 0.004, 0.06, 3),
          decay: range(rng, 0.28, 1.2, 2),
          sustain: range(rng, 0.58, 0.92, 2),
          release: range(rng, 0.18, 0.85, 2),
          legato: chance(rng, 0.4),
        },
        env2: {
          attack: range(rng, 0.004, 0.09, 3),
          decay: range(rng, 0.18, 0.95, 2),
          sustain: range(rng, 0.22, 0.65, 2),
          release: range(rng, 0.2, 0.75, 2),
          legato: chance(rng, 0.4),
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.025, 0.14, 3),
          sustain: 0,
          release: 0.06,
          legato: false,
          amount: chance(rng, 0.55) ? pick(rng, [-7, 5, 7, 12]) : 0,
          target: pick(rng, ['osc2', 'osc1'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle', 'square'] as const),
          rate: expRange(rng, 14, 30, 1), // Audio-rate FM buzz!
          sync: false,
          syncDivision: '1/16',
          depth: range(rng, 0.55, 1.0, 2),
          fadeIn: range(rng, 0, 0.35, 2),
          retrigger: true,
        },
        lfo2: {
          waveform: 'sine',
          rate: expRange(rng, 3.8, 7.2, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.35, 0.75, 2),
          fadeIn: range(rng, 0.15, 0.65, 2),
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 900, 8200, 0),
          resonance: range(rng, 0.22, 0.68, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 1.4, 2),
          env2Amount: rangeInt(rng, 28, 76),
          keytrack: rangeInt(rng, 55, 95),
          drive: rangeInt(rng, 22, 74),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'osc1Pitch', amount: rangeInt(rng, 22, 65) },
          { source: 'env2', destination: 'lfo1Rate', amount: rangeInt(rng, -55, 65) },
          { source: 'lfo2', destination: 'bothPitch', amount: rangeInt(rng, 8, 22) },
          { source: 'modWheel', destination: 'ringMod', amount: rangeInt(rng, 35, 85) },
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 25, 65) },
        ]),
        master: {
          ringModMix: range(rng, 0.24, 0.68, 2),
          analogDrift: rangeInt(rng, 14, 46),
          glide: 0,
          polyMode: pick(rng, ['mono', 'poly'] as const),
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.15, 0.52, 2),
          delayMix: range(rng, 0.2, 0.48, 2),
          delayTime: range(rng, 0.18, 0.46, 2),
          delayFeedback: range(rng, 0.3, 0.6, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 110, 144),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['harmonicMinor', 'phrygian', 'dorian', 'minor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.52, 0.8, 2),
          gateMin: 0.32,
          gateMax: 0.76,
          accentChance: 0.32,
        }),
      };
    },
  },

  // 12. Microtonal Cluster Chords (50)
  {
    idPrefix: 'mtc',
    category: 'Microtonal Cluster Chords',
    adjectives: [
      'Bohlen',
      'Quartertone',
      'Just-Intoned',
      'Xenakis',
      'Partch',
      'Tritone',
      'Spectralist',
      'Pythagorean',
      'Septimal',
      'Undecimal',
    ],
    nouns: ['Cluster', 'Chord Slab', 'Interval Cloud', 'Dyad Organ', 'Micro-Choir'],
    build: (rng) => {
      const fType = pick(rng, ['svf', 'dual', 'ladder'] as const);
      const weirdInterval = pick(rng, [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, -5, -6]);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['supersaw', 'sawtooth', 'square', 'sine'] as const),
          octave: pick(rng, [0, 0, -1] as const),
          semitone: 0,
          fine: rangeInt(rng, -48, 48),
          unison: true,
          spread: rangeInt(rng, 32, 88),
          level: range(rng, 0.62, 0.86, 2),
        },
        osc2: {
          waveform: pick(rng, ['supersaw', 'sawtooth', 'sine', 'square'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: weirdInterval,
          fine: rangeInt(rng, -49, 49),
          unison: chance(rng, 0.75),
          spread: rangeInt(rng, 28, 92),
          level: range(rng, 0.58, 0.86, 2),
        },
        env1: {
          attack: range(rng, 0.04, 0.85, 3),
          decay: range(rng, 0.65, 2.8, 2),
          sustain: range(rng, 0.5, 0.88, 2),
          release: range(rng, 0.75, 3.2, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.06, 0.95, 3),
          decay: range(rng, 0.5, 2.4, 2),
          sustain: range(rng, 0.28, 0.68, 2),
          release: range(rng, 0.6, 2.4, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.02,
          decay: 0.25,
          sustain: 0,
          release: 0.2,
          legato: false,
          amount: chance(rng, 0.35) ? pick(rng, [-3, -1, 1, 3]) : 0,
          target: 'osc2',
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle'] as const),
          rate: expRange(rng, 0.1, 2.6, 2),
          sync: false,
          syncDivision: '1/2',
          depth: range(rng, 0.45, 0.88, 2),
          fadeIn: range(rng, 0.1, 0.9, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['triangle', 'random', 'sine'] as const),
          rate: expRange(rng, 0.08, 1.8, 2),
          sync: false,
          syncDivision: '1/1',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 580, 4400, 0),
          resonance: range(rng, 0.22, 0.66, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 2.1, 2),
          env2Amount: rangeInt(rng, 18, 64),
          keytrack: rangeInt(rng, 40, 88),
          drive: rangeInt(rng, 14, 52),
        },
        modMatrix: buildModMatrix([
          { source: 'keytrack', destination: 'osc2Pitch', amount: rangeInt(rng, -24, 24) },
          { source: 'drift', destination: 'osc1Pitch', amount: rangeInt(rng, 14, 42) },
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, 22, 62) },
          { source: 'lfo2', destination: 'pan', amount: rangeInt(rng, 22, 68) },
          {
            source: 'env2',
            destination: fType === 'ladder' ? 'osc2Spread' : 'filterMorph',
            amount: rangeInt(rng, -55, 65),
          },
        ]),
        master: {
          ringModMix: chance(rng, 0.3) ? range(rng, 0.06, 0.28, 2) : 0,
          analogDrift: rangeInt(rng, 32, 78),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.74,
          chorusMix: range(rng, 0.35, 0.84, 2),
          delayMix: range(rng, 0.24, 0.58, 2),
          delayTime: range(rng, 0.24, 0.62, 2),
          delayFeedback: range(rng, 0.36, 0.68, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 78, 114),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['chromatic', 'hirajoshi', 'phrygian', 'dorian'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.35, 0.62, 2),
          division: '1/8',
          gateMin: 0.6,
          gateMax: 0.98,
          accentChance: 0.2,
          tieChance: 0.2,
        }),
      };
    },
  },

  // 13. Self-Osc Resonant Pings (50)
  {
    idPrefix: 'png',
    category: 'Self-Osc Resonant Pings',
    adjectives: [
      'Sonar',
      'Liquid-Q',
      'Submarine',
      'Hydrophone',
      'Cavity',
      'Quartz-Q',
      'Dewdrop',
      'Bathyscaphe',
      'Whistling',
      'Acoustic',
    ],
    nouns: ['Filter Ping', 'Resonance Drop', 'ASM-2 Whistle', 'Q-Bell', 'Pulse Ring'],
    build: (rng) => {
      const fType = pick(rng, ['svf', 'ladder', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sine', 'square', 'sawtooth'] as const),
          octave: pick(rng, [-1, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -8, 8),
          unison: false,
          spread: rangeInt(rng, 10, 40),
          level: range(rng, 0.32, 0.68, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'square'] as const),
          octave: pick(rng, [0, 1] as const),
          semitone: pick(rng, [0, 7, 12, 5]),
          fine: rangeInt(rng, -12, 12),
          unison: false,
          spread: 15,
          level: range(rng, 0.14, 0.42, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.012, 3),
          decay: range(rng, 0.18, 1.35, 2),
          sustain: range(rng, 0.0, 0.14, 2),
          release: range(rng, 0.32, 1.85, 2),
          legato: false,
        },
        env2: {
          attack: 0.002,
          decay: range(rng, 0.05, 0.62, 2),
          sustain: range(rng, 0.0, 0.18, 2),
          release: range(rng, 0.25, 1.4, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.02, 0.14, 3),
          sustain: 0,
          release: 0.06,
          legato: false,
          amount: chance(rng, 0.45) ? pick(rng, [-12, -5, 5, 12]) : 0,
          target: 'both',
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle', 'random'] as const),
          rate: expRange(rng, 0.25, 9.0, 2),
          sync: chance(rng, 0.35),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.4, 0.88, 2),
          fadeIn: 0,
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['random', 'sine'] as const),
          rate: expRange(rng, 0.2, 6.0, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.35, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 480, 3800, 0),
          resonance: range(rng, 0.74, 0.94, 2), // High-Q self-oscillation edge
          morph: fType === 'ladder' ? 0 : range(rng, 0, 1.35, 2),
          env2Amount: rangeInt(rng, 25, 88),
          keytrack: rangeInt(rng, 75, 100), // Tracks keyboard like a melodic filter ping!
          drive: rangeInt(rng, 16, 62),
        },
        modMatrix: buildModMatrix([
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 25, 72) },
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, -42, 48) },
          { source: 'random', destination: 'pan', amount: rangeInt(rng, 30, 84) },
          { source: 'env1', destination: 'resonance', amount: rangeInt(rng, 10, 36) },
        ]),
        master: {
          ringModMix: chance(rng, 0.3) ? range(rng, 0.08, 0.34, 2) : 0,
          analogDrift: rangeInt(rng, 12, 45),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.74,
          chorusMix: range(rng, 0.16, 0.54, 2),
          delayMix: range(rng, 0.28, 0.64, 2),
          delayTime: range(rng, 0.16, 0.54, 2),
          delayFeedback: range(rng, 0.42, 0.74, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 96, 136),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['pentatonicMinor', 'hirajoshi', 'dorian', 'minor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.38, 0.68, 2),
          division: pick(rng, ['1/16', '1/8T'] as const),
          gateMin: 0.2,
          gateMax: 0.55,
          accentChance: 0.35,
          probMin: 70,
          ratchetChance: 0.18,
        }),
      };
    },
  },

  // 14. Sub-Harmonic Bass Labs (50)
  {
    idPrefix: 'sub',
    category: 'Sub-Harmonic Bass Labs',
    adjectives: [
      'Tectonic',
      'Mantle',
      'Baritone',
      'Lithosphere',
      'Diesel',
      'Sub-Octave',
      'Pressure',
      'Trench',
      'Monolithic',
      'Seismic',
    ],
    nouns: ['Sub-Bass', 'Growl Lab', 'Reese Engine', 'Pulse Reactor', 'Bottom End'],
    build: (rng) => {
      const fType = pick(rng, ['ladder', 'ladder', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sawtooth', 'square', 'sine', 'supersaw'] as const),
          octave: -2,
          semitone: 0,
          fine: rangeInt(rng, -10, 10),
          unison: chance(rng, 0.55),
          spread: rangeInt(rng, 14, 62),
          level: range(rng, 0.82, 0.98, 2),
        },
        osc2: {
          waveform: pick(rng, ['square', 'sawtooth', 'sine'] as const),
          octave: pick(rng, [-2, -1] as const),
          semitone: pick(rng, [0, 0, 0, 7, 12, -5]),
          fine: rangeInt(rng, -24, 24),
          unison: chance(rng, 0.45),
          spread: rangeInt(rng, 16, 68),
          level: range(rng, 0.45, 0.85, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.02, 3),
          decay: range(rng, 0.22, 1.1, 2),
          sustain: range(rng, 0.48, 0.92, 2),
          release: range(rng, 0.08, 0.42, 2),
          legato: chance(rng, 0.3),
        },
        env2: {
          attack: range(rng, 0.002, 0.04, 3),
          decay: range(rng, 0.14, 0.85, 2),
          sustain: range(rng, 0.12, 0.48, 2),
          release: range(rng, 0.1, 0.4, 2),
          legato: chance(rng, 0.3),
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.018, 0.075, 3),
          sustain: 0,
          release: 0.04,
          legato: false,
          amount: chance(rng, 0.5) ? pick(rng, [7, 12, 19]) : 0,
          target: 'both',
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle', 'sawtooth'] as const),
          rate: expRange(rng, 0.25, 8.0, 2),
          sync: chance(rng, 0.65),
          syncDivision: pick(rng, ['1/2', '1/4', '1/8', '1/8T'] as const),
          depth: range(rng, 0.45, 0.9, 2),
          fadeIn: 0,
          retrigger: chance(rng, 0.5),
        },
        lfo2: {
          waveform: 'triangle',
          rate: expRange(rng, 0.12, 3.2, 2),
          sync: false,
          syncDivision: '1/2',
          depth: range(rng, 0.35, 0.8, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 140, 980, 0),
          resonance: range(rng, 0.24, 0.72, 2),
          morph: fType === 'dual' ? range(rng, 0, 0.6, 2) : 0,
          env2Amount: rangeInt(rng, 35, 88),
          keytrack: rangeInt(rng, 20, 62),
          drive: rangeInt(rng, 35, 92),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, 22, 68) },
          { source: 'velocity', destination: 'drive', amount: rangeInt(rng, 20, 62) },
          { source: 'env2', destination: 'ringMod', amount: rangeInt(rng, 15, 55) },
          { source: 'lfo2', destination: 'osc2Spread', amount: rangeInt(rng, 20, 65) },
        ]),
        master: {
          ringModMix: chance(rng, 0.45) ? range(rng, 0.12, 0.42, 2) : 0,
          analogDrift: rangeInt(rng, 16, 48),
          glide: 0,
          polyMode: 'mono',
          legato: false,
          volume: 0.8,
          chorusMix: range(rng, 0, 0.35, 2),
          delayMix: range(rng, 0, 0.22, 2),
          delayTime: range(rng, 0.16, 0.38, 2),
          delayFeedback: range(rng, 0.18, 0.42, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 100, 142),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'phrygian', 'dorian'] as const),
          baseOctaveMidi: 36,
          octaveSpan: 1,
          density: range(rng, 0.5, 0.82, 2),
          gateMin: 0.35,
          gateMax: 0.82,
          accentChance: 0.35,
        }),
      };
    },
  },

  // 15. Polyrhythmic Glitch Arps (50)
  {
    idPrefix: 'pga',
    category: 'Polyrhythmic Glitch Arps',
    adjectives: [
      'Euclidean',
      'Ratcheted',
      'Stuttered',
      'Polymetric',
      'Clock-Div',
      'Micro-Step',
      'Syncopated',
      'Bit-Spun',
      'Tumbling',
      'Metric',
    ],
    nouns: ['Glitch Arp', 'Sequence Matrix', 'Poly-Runner', 'Pulse Weaver', 'Step Engine'],
    build: (rng) => {
      const fType = pick(rng, FILTER_TYPES);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['square', 'sawtooth', 'supersaw'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -12, 12),
          unison: chance(rng, 0.4),
          spread: rangeInt(rng, 18, 65),
          level: range(rng, 0.68, 0.9, 2),
        },
        osc2: {
          waveform: pick(rng, ['sawtooth', 'square', 'sine'] as const),
          octave: pick(rng, [-1, 0, 1] as const),
          semitone: pick(rng, [0, 7, 12, 5, -5]),
          fine: rangeInt(rng, -16, 16),
          unison: chance(rng, 0.35),
          spread: rangeInt(rng, 16, 62),
          level: range(rng, 0.38, 0.76, 2),
        },
        env1: {
          attack: 0.002,
          decay: range(rng, 0.09, 0.36, 2),
          sustain: range(rng, 0.04, 0.28, 2),
          release: range(rng, 0.08, 0.38, 2),
          legato: false,
        },
        env2: {
          attack: 0.002,
          decay: range(rng, 0.06, 0.32, 2),
          sustain: range(rng, 0.0, 0.2, 2),
          release: range(rng, 0.08, 0.32, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.018, 0.08, 3),
          sustain: 0,
          release: 0.04,
          legato: false,
          amount: chance(rng, 0.4) ? pick(rng, [-12, 7, 12]) : 0,
          target: pick(rng, ['osc2', 'both'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['square', 'random', 'sawtooth'] as const),
          rate: expRange(rng, 1.5, 16, 2),
          sync: true,
          syncDivision: pick(rng, ['1/8T', '1/16', '1/16T'] as const),
          depth: range(rng, 0.5, 0.95, 2),
          fadeIn: 0,
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, ['random', 'triangle'] as const),
          rate: expRange(rng, 0.5, 9, 2),
          sync: true,
          syncDivision: pick(rng, ['1/4', '1/8', '1/8T'] as const),
          depth: range(rng, 0.45, 0.9, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 420, 3200, 0),
          resonance: range(rng, 0.28, 0.78, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 2.2, 2),
          env2Amount: rangeInt(rng, 38, 88),
          keytrack: rangeInt(rng, 45, 90),
          drive: rangeInt(rng, 18, 66),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, -52, 68) },
          { source: 'random', destination: 'pan', amount: rangeInt(rng, 42, 92) },
          { source: 'lfo2', destination: 'filterMorph', amount: rangeInt(rng, -68, 72) },
          { source: 'velocity', destination: 'resonance', amount: rangeInt(rng, 18, 52) },
          { source: 'lfo1', destination: 'osc2Level', amount: rangeInt(rng, -65, 65) },
        ]),
        master: {
          ringModMix: range(rng, 0.08, 0.42, 2),
          analogDrift: rangeInt(rng, 15, 48),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.12, 0.48, 2),
          delayMix: range(rng, 0.24, 0.56, 2),
          delayTime: range(rng, 0.14, 0.44, 2),
          delayFeedback: range(rng, 0.36, 0.68, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 114, 156),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'dorian', 'hirajoshi', 'pentatonicMinor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          length: pick(rng, [7, 9, 11, 13, 15] as const), // Polyrhythmic odd lengths!
          density: range(rng, 0.65, 0.92, 2),
          direction: pick(rng, SEQ_DIRS),
          division: pick(rng, ['1/16', '1/16T', '1/8T'] as const),
          swing: rangeInt(rng, 50, 60),
          gateMin: 0.15,
          gateMax: 0.45,
          accentChance: 0.35,
          probMin: 68,
          ratchetChance: 0.38,
          cutoffSpread: 40,
        }),
      };
    },
  },

  // 16. Crystalline Ambient Pads (50)
  {
    idPrefix: 'cap',
    category: 'Crystalline Ambient Pads',
    adjectives: [
      'Alabaster',
      'Celestial',
      'Frost-Lit',
      'Boreal',
      'Opalescent',
      'Silken',
      'Luminous',
      'Halcyon',
      'Misty',
      'Translucent',
    ],
    nouns: ['Glass Pad', 'Aurora Wash', 'Silk Choir', 'Halo Drift', 'Mist Canopy'],
    build: (rng) => {
      const fType = pick(rng, ['svf', 'dual', 'ladder'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['supersaw', 'sine', 'sawtooth'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -10, 10),
          unison: true,
          spread: rangeInt(rng, 42, 92),
          level: range(rng, 0.62, 0.86, 2),
        },
        osc2: {
          waveform: pick(rng, ['sine', 'supersaw', 'square'] as const),
          octave: pick(rng, [0, 1, 1] as const),
          semitone: pick(rng, [0, 7, 12, 5, 14]),
          fine: rangeInt(rng, -16, 16),
          unison: true,
          spread: rangeInt(rng, 45, 95),
          level: range(rng, 0.45, 0.78, 2),
        },
        env1: {
          attack: range(rng, 0.55, 2.8, 2),
          decay: range(rng, 1.2, 3.8, 2),
          sustain: range(rng, 0.68, 0.96, 2),
          release: range(rng, 1.8, 5.2, 2),
          legato: true,
        },
        env2: {
          attack: range(rng, 0.65, 3.0, 2),
          decay: range(rng, 1.4, 4.2, 2),
          sustain: range(rng, 0.38, 0.78, 2),
          release: range(rng, 1.6, 4.5, 2),
          legato: true,
        },
        pitchEnv: {
          attack: 0.25,
          decay: 0.9,
          sustain: 0,
          release: 0.6,
          legato: true,
          amount: 0,
          target: 'both',
        },
        lfo1: {
          waveform: 'sine',
          rate: expRange(rng, 0.08, 0.95, 2),
          sync: false,
          syncDivision: '1/1',
          depth: range(rng, 0.45, 0.85, 2),
          fadeIn: range(rng, 0.3, 1.6, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: 'triangle',
          rate: expRange(rng, 0.06, 0.65, 2),
          sync: false,
          syncDivision: '1/1',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: range(rng, 0.2, 1.2, 2),
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 720, 5200, 0),
          resonance: range(rng, 0.16, 0.54, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 1.65, 2),
          env2Amount: rangeInt(rng, 18, 58),
          keytrack: rangeInt(rng, 45, 88),
          drive: rangeInt(rng, 8, 36),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'cutoff', amount: rangeInt(rng, 22, 58) },
          {
            source: 'lfo2',
            destination: fType === 'ladder' ? 'osc2Spread' : 'filterMorph',
            amount: rangeInt(rng, -55, 62),
          },
          { source: 'lfo1', destination: 'pan', amount: rangeInt(rng, 24, 64) },
          { source: 'drift', destination: 'bothPitch', amount: rangeInt(rng, 12, 34) },
          { source: 'env2', destination: 'osc2Level', amount: rangeInt(rng, 18, 52) },
        ]),
        master: {
          ringModMix: chance(rng, 0.28) ? range(rng, 0.04, 0.2, 2) : 0,
          analogDrift: rangeInt(rng, 24, 62),
          glide: 0,
          polyMode: 'poly',
          legato: true,
          volume: 0.74,
          chorusMix: range(rng, 0.48, 0.94, 2),
          delayMix: range(rng, 0.34, 0.66, 2),
          delayTime: range(rng, 0.32, 0.72, 2),
          delayFeedback: range(rng, 0.44, 0.74, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 64, 96),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['major', 'dorian', 'pentatonicMinor', 'minor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.28, 0.5, 2),
          division: '1/8',
          gateMin: 0.8,
          gateMax: 1.0,
          accentChance: 0.1,
          tieChance: 0.35,
        }),
      };
    },
  },

  // 17. Bipolar Pitch Sculptures (50)
  {
    idPrefix: 'bps',
    category: 'Bipolar Pitch Sculptures',
    adjectives: [
      'Parabola',
      'Elastic',
      'Slingshot',
      'Doppler',
      'Gyroscopic',
      'Arc-Bend',
      'Helical',
      'Pendulum',
      'Gravity',
      'Hyperbolic',
    ],
    nouns: ['Pitch Arc', 'Dive Synth', 'Swoop Lead', 'Contour Voice', 'Trajectory'],
    build: (rng) => {
      const fType = pick(rng, FILTER_TYPES);
      const pitchAmt = pick(rng, [-24, -19, -12, -7, -5, 5, 7, 12, 19, 24]);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: 0,
          fine: rangeInt(rng, -12, 12),
          unison: chance(rng, 0.45),
          spread: rangeInt(rng, 20, 72),
          level: range(rng, 0.68, 0.92, 2),
        },
        osc2: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: pick(rng, [0, 7, 12, -5]),
          fine: rangeInt(rng, -20, 20),
          unison: chance(rng, 0.4),
          spread: rangeInt(rng, 20, 72),
          level: range(rng, 0.42, 0.8, 2),
        },
        env1: {
          attack: range(rng, 0.005, 0.22, 3),
          decay: range(rng, 0.3, 1.8, 2),
          sustain: range(rng, 0.35, 0.82, 2),
          release: range(rng, 0.3, 1.6, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.008, 0.28, 3),
          decay: range(rng, 0.25, 1.5, 2),
          sustain: range(rng, 0.2, 0.62, 2),
          release: range(rng, 0.25, 1.2, 2),
          legato: false,
        },
        pitchEnv: {
          attack: range(rng, 0.004, 0.42, 3),
          decay: range(rng, 0.12, 1.4, 2),
          sustain: range(rng, 0.0, 0.25, 2),
          release: range(rng, 0.15, 0.9, 2),
          legato: false,
          amount: pitchAmt,
          target: pick(rng, ['osc1', 'osc2', 'both'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['sine', 'triangle', 'sawtooth'] as const),
          rate: expRange(rng, 0.3, 8.5, 2),
          sync: chance(rng, 0.35),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.45, 0.9, 2),
          fadeIn: 0,
          retrigger: chance(rng, 0.5),
        },
        lfo2: {
          waveform: pick(rng, ['triangle', 'random'] as const),
          rate: expRange(rng, 0.2, 5.2, 2),
          sync: false,
          syncDivision: '1/4',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 460, 4200, 0),
          resonance: range(rng, 0.26, 0.76, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 2.2, 2),
          env2Amount: rangeInt(rng, -55, 78),
          keytrack: rangeInt(rng, 35, 85),
          drive: rangeInt(rng, 18, 68),
        },
        modMatrix: buildModMatrix([
          { source: 'pitchEnv', destination: 'cutoff', amount: rangeInt(rng, -68, 78) },
          { source: 'pitchEnv', destination: 'pan', amount: rangeInt(rng, -65, 65) },
          { source: 'pitchEnv', destination: 'ringMod', amount: rangeInt(rng, 20, 72) },
          { source: 'lfo1', destination: 'osc2Pitch', amount: rangeInt(rng, -28, 32) },
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 22, 65) },
        ]),
        master: {
          ringModMix: range(rng, 0.1, 0.48, 2),
          analogDrift: rangeInt(rng, 20, 62),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.2, 0.62, 2),
          delayMix: range(rng, 0.22, 0.54, 2),
          delayTime: range(rng, 0.2, 0.54, 2),
          delayFeedback: range(rng, 0.34, 0.66, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 92, 134),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'dorian', 'phrygian', 'hirajoshi'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.42, 0.72, 2),
          gateMin: 0.35,
          gateMax: 0.8,
          accentChance: 0.3,
        }),
      };
    },
  },

  // 18. Circuit-Bent Keys (50)
  {
    idPrefix: 'cbk',
    category: 'Circuit-Bent Keys',
    adjectives: [
      'Toy-Chip',
      'Soldered',
      'Shorted',
      'Starved-V',
      'Clock-Bent',
      'Casio-Mod',
      'Jumper',
      'Glitch-Pin',
      'Capacitor',
      'Breadboard',
    ],
    nouns: ['Electric Piano', 'Clavinet', 'Organet', 'Toy Synth', 'Reed Box'],
    build: (rng) => {
      const fType = pick(rng, ['svf', 'ladder', 'dual'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['square', 'sine', 'sawtooth'] as const),
          octave: pick(rng, [0, 0, 1] as const),
          semitone: 0,
          fine: rangeInt(rng, -22, 22),
          unison: chance(rng, 0.4),
          spread: rangeInt(rng, 16, 60),
          level: range(rng, 0.65, 0.9, 2),
        },
        osc2: {
          waveform: pick(rng, ['square', 'sawtooth', 'sine'] as const),
          octave: pick(rng, [0, 1, -1] as const),
          semitone: pick(rng, [0, 7, 12, 2, -2, 11]),
          fine: rangeInt(rng, -35, 35),
          unison: chance(rng, 0.3),
          spread: rangeInt(rng, 14, 55),
          level: range(rng, 0.35, 0.75, 2),
        },
        env1: {
          attack: range(rng, 0.002, 0.025, 3),
          decay: range(rng, 0.22, 1.4, 2),
          sustain: range(rng, 0.12, 0.52, 2),
          release: range(rng, 0.18, 1.1, 2),
          legato: false,
        },
        env2: {
          attack: range(rng, 0.002, 0.03, 3),
          decay: range(rng, 0.14, 0.95, 2),
          sustain: range(rng, 0.08, 0.4, 2),
          release: range(rng, 0.15, 0.85, 2),
          legato: false,
        },
        pitchEnv: {
          attack: 0.002,
          decay: range(rng, 0.015, 0.09, 3),
          sustain: 0,
          release: 0.05,
          legato: false,
          amount: chance(rng, 0.5) ? pick(rng, [-7, -3, 2, 7, 12]) : 0,
          target: pick(rng, ['osc1', 'osc2'] as const),
        },
        lfo1: {
          waveform: pick(rng, ['square', 'random', 'sawtooth'] as const),
          rate: expRange(rng, 3.5, 22, 2),
          sync: false,
          syncDivision: '1/16',
          depth: range(rng, 0.45, 0.92, 2),
          fadeIn: range(rng, 0, 0.4, 2),
          retrigger: chance(rng, 0.5),
        },
        lfo2: {
          waveform: pick(rng, ['random', 'square', 'triangle'] as const),
          rate: expRange(rng, 0.4, 9.5, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.4, 0.85, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 680, 5600, 0),
          resonance: range(rng, 0.25, 0.74, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 2.4, 2),
          env2Amount: rangeInt(rng, 22, 76),
          keytrack: rangeInt(rng, 45, 92),
          drive: rangeInt(rng, 24, 78),
        },
        modMatrix: buildModMatrix([
          { source: 'drift', destination: 'bothPitch', amount: rangeInt(rng, 20, 58) },
          { source: 'lfo1', destination: 'ringMod', amount: rangeInt(rng, 18, 65) },
          { source: 'random', destination: 'osc2Pitch', amount: rangeInt(rng, -24, 24) },
          { source: 'velocity', destination: 'drive', amount: rangeInt(rng, 22, 68) },
          { source: 'lfo2', destination: 'cutoff', amount: rangeInt(rng, -42, 48) },
        ]),
        master: {
          ringModMix: range(rng, 0.14, 0.52, 2),
          analogDrift: rangeInt(rng, 45, 94),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.18, 0.58, 2),
          delayMix: range(rng, 0.18, 0.48, 2),
          delayTime: range(rng, 0.14, 0.44, 2),
          delayFeedback: range(rng, 0.28, 0.6, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 96, 134),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['major', 'dorian', 'minor', 'pentatonicMinor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.48, 0.76, 2),
          swing: rangeInt(rng, 52, 62),
          gateMin: 0.28,
          gateMax: 0.68,
          accentChance: 0.3,
        }),
      };
    },
  },

  // 19. Cybernetic Brass & Reeds (50)
  {
    idPrefix: 'cbr',
    category: 'Cybernetic Brass & Reeds',
    adjectives: [
      'Blade-Run',
      'Chrome',
      'Neon-Valve',
      'Bionic',
      'Cyborg',
      'Oxidized',
      'Brass-Core',
      'Hydraulic',
      'Synth-Horn',
      'Pneumatic',
    ],
    nouns: ['Horn Section', 'Brass Swell', 'Reed Lead', 'Oboe Matrix', 'Fanfare'],
    build: (rng) => {
      const fType = pick(rng, ['ladder', 'dual', 'svf'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ['sawtooth', 'supersaw', 'square'] as const),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: 0,
          fine: rangeInt(rng, -10, 10),
          unison: true,
          spread: rangeInt(rng, 24, 72),
          level: range(rng, 0.72, 0.94, 2),
        },
        osc2: {
          waveform: pick(rng, ['sawtooth', 'square', 'supersaw'] as const),
          octave: pick(rng, [-1, 0, 0] as const),
          semitone: pick(rng, [0, 0, 7, 12, -12]),
          fine: rangeInt(rng, -16, 16),
          unison: chance(rng, 0.65),
          spread: rangeInt(rng, 22, 68),
          level: range(rng, 0.52, 0.84, 2),
        },
        env1: {
          attack: range(rng, 0.035, 0.28, 3),
          decay: range(rng, 0.45, 1.8, 2),
          sustain: range(rng, 0.65, 0.95, 2),
          release: range(rng, 0.28, 1.35, 2),
          legato: chance(rng, 0.4),
        },
        env2: {
          attack: range(rng, 0.045, 0.42, 3),
          decay: range(rng, 0.35, 1.6, 2),
          sustain: range(rng, 0.35, 0.75, 2),
          release: range(rng, 0.25, 1.1, 2),
          legato: chance(rng, 0.4),
        },
        pitchEnv: {
          attack: range(rng, 0.02, 0.14, 3),
          decay: range(rng, 0.08, 0.32, 2),
          sustain: 0,
          release: 0.1,
          legato: false,
          amount: pick(rng, [-2, -1, 0, 1, 2]),
          target: 'both',
        },
        lfo1: {
          waveform: 'sine',
          rate: expRange(rng, 3.8, 7.2, 2),
          sync: false,
          syncDivision: '1/8',
          depth: range(rng, 0.38, 0.78, 2),
          fadeIn: range(rng, 0.25, 0.95, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: 'triangle',
          rate: expRange(rng, 0.18, 2.4, 2),
          sync: false,
          syncDivision: '1/2',
          depth: range(rng, 0.35, 0.75, 2),
          fadeIn: 0,
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 360, 2200, 0),
          resonance: range(rng, 0.2, 0.62, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0, 1.15, 2),
          env2Amount: rangeInt(rng, 42, 88),
          keytrack: rangeInt(rng, 45, 85),
          drive: rangeInt(rng, 25, 74),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'bothPitch', amount: rangeInt(rng, 10, 26) },
          { source: 'velocity', destination: 'cutoff', amount: rangeInt(rng, 30, 74) },
          { source: 'drift', destination: 'osc2Pitch', amount: rangeInt(rng, 15, 42) },
          { source: 'env2', destination: 'drive', amount: rangeInt(rng, 18, 55) },
          { source: 'lfo2', destination: 'pan', amount: rangeInt(rng, 16, 48) },
        ]),
        master: {
          ringModMix: chance(rng, 0.3) ? range(rng, 0.05, 0.22, 2) : 0,
          analogDrift: rangeInt(rng, 26, 68),
          glide: 0,
          polyMode: 'poly',
          legato: false,
          volume: 0.76,
          chorusMix: range(rng, 0.24, 0.68, 2),
          delayMix: range(rng, 0.2, 0.5, 2),
          delayTime: range(rng, 0.24, 0.56, 2),
          delayFeedback: range(rng, 0.32, 0.62, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 84, 122),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['minor', 'dorian', 'harmonicMinor', 'major'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 1,
          density: range(rng, 0.4, 0.68, 2),
          division: '1/8',
          gateMin: 0.55,
          gateMax: 0.92,
          accentChance: 0.32,
          tieChance: 0.2,
        }),
      };
    },
  },

  // 20. Quantum Swells & Textures (50)
  {
    idPrefix: 'qst',
    category: 'Quantum Swells & Textures',
    adjectives: [
      'Planck',
      'Entangled',
      'Bose-Wave',
      'Photon',
      'Superposed',
      'Lattice',
      'Fermion',
      'Quasar',
      'Isotope',
      'Chiral',
    ],
    nouns: ['Texture', 'Wavefunction', 'Field Swell', 'Cloud Engine', 'Harmonic Drift'],
    build: (rng) => {
      const fType = pick(rng, ['dual', 'svf', 'ladder'] as const);
      const patch: SynthPatch = {
        osc1: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-1, 0, 1] as const),
          semitone: pick(rng, [0, 0, 5, 7]),
          fine: rangeInt(rng, -24, 24),
          unison: true,
          spread: rangeInt(rng, 38, 96),
          level: range(rng, 0.52, 0.86, 2),
        },
        osc2: {
          waveform: pick(rng, ALL_WAVES),
          octave: pick(rng, [-1, 0, 1] as const),
          semitone: pick(rng, [0, 3, 6, 7, 10, 12]),
          fine: rangeInt(rng, -32, 32),
          unison: true,
          spread: rangeInt(rng, 42, 98),
          level: range(rng, 0.45, 0.82, 2),
        },
        env1: {
          attack: range(rng, 0.35, 2.8, 2),
          decay: range(rng, 1.0, 4.0, 2),
          sustain: range(rng, 0.55, 0.92, 2),
          release: range(rng, 1.5, 5.4, 2),
          legato: chance(rng, 0.6),
        },
        env2: {
          attack: range(rng, 0.4, 3.0, 2),
          decay: range(rng, 1.2, 4.2, 2),
          sustain: range(rng, 0.32, 0.78, 2),
          release: range(rng, 1.4, 4.8, 2),
          legato: chance(rng, 0.6),
        },
        pitchEnv: {
          attack: range(rng, 0.15, 1.4, 2),
          decay: range(rng, 0.5, 2.4, 2),
          sustain: 0,
          release: 0.8,
          legato: false,
          amount: chance(rng, 0.5) ? pick(rng, [-7, -2, 2, 5, 7]) : 0,
          target: pick(rng, PITCH_TARGETS),
        },
        lfo1: {
          waveform: pick(rng, LFO_WAVES),
          rate: expRange(rng, 0.12, 8.5, 2),
          sync: chance(rng, 0.3),
          syncDivision: pick(rng, LFO_DIVS),
          depth: range(rng, 0.5, 0.95, 2),
          fadeIn: range(rng, 0.15, 1.6, 2),
          retrigger: false,
        },
        lfo2: {
          waveform: pick(rng, LFO_WAVES),
          rate: expRange(rng, 0.08, 4.5, 2),
          sync: false,
          syncDivision: '1/2',
          depth: range(rng, 0.45, 0.92, 2),
          fadeIn: range(rng, 0.1, 1.2, 2),
          retrigger: false,
        },
        filter: {
          type: fType,
          cutoff: expRange(rng, 420, 4800, 0),
          resonance: range(rng, 0.28, 0.8, 2),
          morph: fType === 'ladder' ? 0 : range(rng, 0.15, 2.85, 2),
          env2Amount: rangeInt(rng, -58, 72),
          keytrack: rangeInt(rng, 35, 88),
          drive: rangeInt(rng, 16, 68),
        },
        modMatrix: buildModMatrix([
          { source: 'lfo1', destination: 'filterMorph', amount: rangeInt(rng, -78, 84) },
          { source: 'lfo2', destination: 'lfo1Rate', amount: rangeInt(rng, -62, 68) },
          { source: 'drift', destination: 'cutoff', amount: rangeInt(rng, -48, 52) },
          { source: 'lfo1', destination: 'ringMod', amount: rangeInt(rng, 15, 58) },
          { source: 'lfo2', destination: 'pan', amount: rangeInt(rng, 28, 78) },
          { source: 'env2', destination: 'osc1Spread', amount: rangeInt(rng, -55, 65) },
        ]),
        master: {
          ringModMix: range(rng, 0.12, 0.56, 2),
          analogDrift: rangeInt(rng, 35, 88),
          glide: 0,
          polyMode: 'poly',
          legato: true,
          volume: 0.74,
          chorusMix: range(rng, 0.4, 0.9, 2),
          delayMix: range(rng, 0.32, 0.68, 2),
          delayTime: range(rng, 0.28, 0.74, 2),
          delayFeedback: range(rng, 0.44, 0.76, 2),
        },
      };
      return {
        patch,
        bpm: rangeInt(rng, 70, 112),
        pattern: buildPattern({
          rng,
          scale: pick(rng, ['hirajoshi', 'dorian', 'phrygian', 'minor', 'pentatonicMinor'] as const),
          baseOctaveMidi: 48,
          octaveSpan: 2,
          density: range(rng, 0.3, 0.58, 2),
          division: pick(rng, ['1/8', '1/8T'] as const),
          gateMin: 0.68,
          gateMax: 1.0,
          accentChance: 0.18,
          tieChance: 0.3,
          probMin: 72,
        }),
      };
    },
  },
];

function generate1000ExperimentalPresets(): Preset[] {
  const result: Preset[] = [];

  FAMILIES.forEach((family, familyIdx) => {
    for (let a = 0; a < family.adjectives.length; a++) {
      for (let n = 0; n < family.nouns.length; n++) {
        const variationIdx = a * family.nouns.length + n; // 0..49
        const seed = 0x51a7c300 + familyIdx * 1009 + variationIdx * 7919;
        const rng = createRng(seed);
        const { patch, bpm, pattern } = family.build(rng, variationIdx);
        const id = `exp2-${family.idPrefix}-${String(variationIdx + 1).padStart(2, '0')}`;
        const name = `${family.adjectives[a]} ${family.nouns[n]}`;
        result.push({
          id,
          name,
          category: family.category,
          patch,
          bpm,
          pattern,
        });
      }
    }
  });

  return result;
}

export const EXPERIMENTAL_PRESETS_1000: Preset[] = generate1000ExperimentalPresets();

export const EXPERIMENTAL_1000_CATEGORIES: string[] = Array.from(
  new Set(FAMILIES.map((f) => f.category))
);
