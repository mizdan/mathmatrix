import {
  DelaySyncDivision,
  FilterType,
  LfoSyncDivision,
  LfoWaveform,
  ModSlot,
  NoiseType,
  OscWaveform,
  RANDOM_SLIDE_MAX,
  RANDOM_SLIDE_MIN,
  ScaleId,
  SequencerDivision,
  SequencerPattern,
  StepData,
  SynthPatch,
} from './types';

export type GeneratedSoundType = 'lead' | 'pad' | 'bass' | 'drum' | 'percussion' | 'arp';

export interface GeneratedSoundResult {
  type: GeneratedSoundType;
  typeLabel: string;
  name: string;
  patch: SynthPatch;
  pattern: SequencerPattern;
  bpm: number;
}

const SOUND_TYPE_LABELS: Record<GeneratedSoundType, string> = {
  lead: 'Lead',
  pad: 'Pad',
  bass: 'Bass',
  drum: 'Drum',
  percussion: 'Perc',
  arp: 'Arp',
};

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

function rf(min: number, max: number, dec = 3): number {
  const v = min + Math.random() * (max - min);
  const f = Math.pow(10, dec);
  return Math.round(v * f) / f;
}

function ri(min: number, max: number): number {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function chance(p: number): boolean {
  return Math.random() < p;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function randomSlideTime(): number {
  return Number((RANDOM_SLIDE_MIN + Math.random() * (RANDOM_SLIDE_MAX - RANDOM_SLIDE_MIN)).toFixed(4));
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

function buildGeneratedPattern(opts: {
  scale: ScaleId;
  rootNote?: number;
  baseOctaveMidi: number;
  octaveSpan: number;
  density: number;
  gateMin: number;
  gateMax: number;
  accentChance: number;
  slideChance: number;
  tieChance?: number;
  ratchetChance?: number;
  probMin?: number;
  cutoffSpread?: number;
  division?: SequencerDivision;
  swing?: number;
  length?: number;
  fixedStepMask?: boolean[];
}): SequencerPattern {
  const intervals = SCALE_INTERVALS[opts.scale];
  const rootNote = opts.rootNote ?? ri(0, 11);
  const length = opts.length ?? 16;
  const division = opts.division ?? '1/16';
  const swing = opts.swing ?? ri(50, 56);

  const steps: StepData[] = Array.from({ length: 16 }, (_, idx) => {
    const active = opts.fixedStepMask
      ? opts.fixedStepMask[idx % opts.fixedStepMask.length]
      : idx === 0
        ? true
        : chance(opts.density);
    const deg = pick(intervals);
    const oct = ri(0, Math.max(0, opts.octaveSpan));
    const note = clamp(opts.baseOctaveMidi + rootNote + deg + oct * 12, 24, 84);
    const accent = active && chance(opts.accentChance);
    const slide = active && idx > 0 && chance(opts.slideChance);
    const tie = active && !slide && chance(opts.tieChance ?? 0);
    const ratchet: 1 | 2 | 3 | 4 =
      active && chance(opts.ratchetChance ?? 0.05) ? pick([2, 2, 3] as const) : 1;
    const probMin = opts.probMin ?? 92;
    const probability = active && idx > 0 && chance(0.18) ? ri(probMin, 98) : 100;
    const spread = opts.cutoffSpread ?? 20;
    const cutoffOffset = active ? ri(-spread, spread) : 0;

    return {
      active,
      note,
      velocity: accent ? ri(112, 127) : ri(76, 108),
      gate: slide ? rf(0.75, 0.94, 2) : rf(opts.gateMin, opts.gateMax, 2),
      tie,
      accent,
      slide,
      slideTime: randomSlideTime(),
      probability,
      ratchet,
      cutoffOffset,
    };
  });

  return {
    steps,
    length,
    direction: 'forward',
    division,
    swing,
    scale: opts.scale,
    rootNote,
    transpose: 0,
  };
}

function generateLead(): Omit<GeneratedSoundResult, 'type' | 'typeLabel'> {
  const flavor = pick(['saw', 'pwm', 'supersaw', 'ring', 'acid'] as const);
  const mono = flavor !== 'supersaw' || chance(0.65);
  const osc1Wave: OscWaveform =
    flavor === 'pwm' ? 'square' : flavor === 'supersaw' ? 'supersaw' : flavor === 'acid' ? pick(['sawtooth', 'square']) : 'sawtooth';
  const osc2Wave: OscWaveform =
    flavor === 'pwm' ? 'square' : flavor === 'ring' ? pick(['sine', 'sawtooth']) : pick(['sawtooth', 'square', 'sine']);
  const filterType: FilterType = flavor === 'acid' ? 'ladder' : pick(['ladder', 'dual', 'svf']);
  const lfo1Sync: LfoSyncDivision = pick(['1/4', '1/8', '1/16']);
  const delayDiv: DelaySyncDivision = pick(['1/8', '1/8D', '1/4']);

  const patch: SynthPatch = {
    osc1: {
      waveform: osc1Wave,
      noiseType: 'white',
      pulseWidth: osc1Wave === 'square' ? ri(22, 74) : 50,
      pwmDepth: osc1Wave === 'square' ? ri(35, 82) : 0,
      pwmSource: 'lfo1',
      octave: pick([0, 0, 1]),
      semitone: 0,
      fine: ri(-6, 6),
      unison: flavor === 'supersaw' || chance(0.5),
      spread: ri(28, 76),
      level: rf(0.75, 0.94, 2),
    },
    osc2: {
      waveform: osc2Wave,
      noiseType: 'white',
      pulseWidth: osc2Wave === 'square' ? ri(24, 72) : 50,
      pwmDepth: osc2Wave === 'square' ? ri(25, 70) : 0,
      pwmSource: 'lfo2',
      octave: pick([-1, 0, 0, 1]),
      semitone: flavor === 'ring' ? pick([5, 7, 12]) : pick([0, 0, 0, 7]),
      fine: ri(-18, 18),
      unison: chance(0.4),
      spread: ri(22, 72),
      level: rf(0.38, 0.78, 2),
    },
    env1: {
      attack: rf(0.002, 0.025, 3),
      decay: rf(0.18, 0.65, 2),
      sustain: rf(0.58, 0.88, 2),
      release: rf(0.14, 0.48, 2),
      legato: mono && chance(0.65),
    },
    env2: {
      attack: rf(0.003, 0.04, 3),
      decay: rf(0.14, 0.55, 2),
      sustain: rf(0.18, 0.55, 2),
      release: rf(0.15, 0.42, 2),
      legato: mono && chance(0.6),
    },
    pitchEnv: {
      attack: 0.002,
      decay: rf(0.02, 0.075, 3),
      sustain: 0,
      release: 0.05,
      legato: false,
      amount: chance(0.35) ? pick([-2, -1, 1, 2, 7, 12]) : 0,
      target: pick(['both', 'osc1', 'osc2']),
    },
    lfo1: {
      waveform: pick(['sine', 'triangle'] as LfoWaveform[]),
      rate: rf(4.2, 7.2, 2),
      sync: false,
      syncDivision: lfo1Sync,
      depth: rf(0.3, 0.65, 2),
      fadeIn: rf(0.12, 0.45, 2),
      retrigger: false,
    },
    lfo2: {
      waveform: pick(['triangle', 'sine', 'random'] as LfoWaveform[]),
      rate: rf(0.3, 2.2, 2),
      sync: chance(0.4),
      syncDivision: pick(['1/2', '1/4', '1/8']),
      depth: rf(0.25, 0.6, 2),
      fadeIn: 0,
      retrigger: false,
    },
    filter: {
      type: filterType,
      cutoff: ri(950, 4800),
      resonance: flavor === 'acid' ? rf(0.42, 0.78, 2) : rf(0.18, 0.52, 2),
      morph: filterType === 'svf' ? rf(0, 0.45, 2) : 0,
      env2Amount: ri(28, 78),
      keytrack: ri(45, 85),
      drive: ri(18, 56),
    },
    modMatrix: makeSlots([
      { enabled: true, source: 'lfo1', destination: 'bothPitch', amount: ri(2, 6) },
      { enabled: true, source: 'velocity', destination: 'cutoff', amount: ri(18, 42) },
      { enabled: true, source: 'modWheel', destination: 'cutoff', amount: ri(35, 65) },
      { enabled: flavor === 'pwm', source: 'lfo2', destination: 'bothPw', amount: ri(16, 42) },
    ]),
    master: {
      ringModMix: flavor === 'ring' ? rf(0.22, 0.55, 2) : 0,
      analogDrift: ri(12, 34),
      glide: mono ? rf(0.02, 0.14, 3) : 0,
      glideCurve: 'exp',
      polyMode: mono ? 'mono' : 'poly',
      legato: mono && chance(0.6),
      volume: 0.78,
      chorusMix: rf(0.14, 0.48, 2),
      delayMix: rf(0.18, 0.36, 2),
      delayTime: rf(0.24, 0.42, 2),
      delayFeedback: rf(0.28, 0.48, 2),
      delaySync: true,
      delaySyncDivision: delayDiv,
    },
  };

  const adjectives = ['Neon', 'Laser', 'Solar', 'Velvet', 'Razor', 'Chrome', 'Apex', 'Hyper'];
  const nouns = ['Lead', 'Solo', 'Scream', 'Hook', 'Beam', 'Synth', 'Flare', 'Voice'];
  return {
    name: `${pick(adjectives)} ${pick(nouns)}`,
    patch,
    bpm: ri(116, 134),
    pattern: buildGeneratedPattern({
      scale: pick(['minor', 'dorian', 'harmonicMinor', 'pentatonicMinor']),
      baseOctaveMidi: 52,
      octaveSpan: 1,
      density: rf(0.55, 0.78, 2),
      gateMin: 0.38,
      gateMax: 0.78,
      accentChance: 0.25,
      slideChance: mono ? 0.28 : 0.12,
      ratchetChance: 0.08,
      cutoffSpread: 22,
    }),
  };
}

function generatePad(): Omit<GeneratedSoundResult, 'type' | 'typeLabel'> {
  const usePwm = chance(0.5);
  const osc1Wave: OscWaveform = usePwm ? 'square' : pick(['supersaw', 'sawtooth', 'sine']);
  const osc2Wave: OscWaveform = usePwm ? pick(['square', 'sawtooth']) : pick(['supersaw', 'sawtooth', 'square', 'noise']);
  const filterType: FilterType = pick(['svf', 'dual', 'ladder']);
  const delayDiv: DelaySyncDivision = pick(['1/4', '1/4D', '1/2']);

  const patch: SynthPatch = {
    osc1: {
      waveform: osc1Wave,
      noiseType: 'pink',
      pulseWidth: osc1Wave === 'square' ? ri(26, 72) : 50,
      pwmDepth: osc1Wave === 'square' ? ri(42, 88) : 0,
      pwmSource: 'lfo1',
      octave: pick([-1, 0, 0]),
      semitone: 0,
      fine: ri(-9, 9),
      unison: true,
      spread: ri(52, 92),
      level: rf(0.68, 0.88, 2),
    },
    osc2: {
      waveform: osc2Wave,
      noiseType: pick(['pink', 'brown'] as NoiseType[]),
      pulseWidth: osc2Wave === 'square' ? ri(24, 74) : 50,
      pwmDepth: osc2Wave === 'square' ? ri(38, 84) : 0,
      pwmSource: 'lfo2',
      octave: pick([0, 1]),
      semitone: pick([0, 0, 7, 12]),
      fine: ri(-16, 16),
      unison: true,
      spread: ri(58, 96),
      level: osc2Wave === 'noise' ? rf(0.12, 0.28, 2) : rf(0.45, 0.78, 2),
    },
    env1: {
      attack: rf(0.28, 1.45, 2),
      decay: rf(0.9, 2.6, 2),
      sustain: rf(0.68, 0.94, 2),
      release: rf(0.95, 2.8, 2),
      legato: false,
    },
    env2: {
      attack: rf(0.35, 1.8, 2),
      decay: rf(1.1, 3.2, 2),
      sustain: rf(0.35, 0.72, 2),
      release: rf(1.0, 2.6, 2),
      legato: false,
    },
    pitchEnv: {
      attack: 0.08,
      decay: 0.4,
      sustain: 0,
      release: 0.3,
      legato: false,
      amount: 0,
      target: 'both',
    },
    lfo1: {
      waveform: pick(['sine', 'triangle'] as LfoWaveform[]),
      rate: rf(0.14, 0.95, 2),
      sync: false,
      syncDivision: '1/1',
      depth: rf(0.42, 0.82, 2),
      fadeIn: rf(0.2, 0.9, 2),
      retrigger: false,
    },
    lfo2: {
      waveform: pick(['triangle', 'sine'] as LfoWaveform[]),
      rate: rf(0.08, 0.55, 2),
      sync: false,
      syncDivision: '1/2',
      depth: rf(0.38, 0.78, 2),
      fadeIn: rf(0.15, 0.7, 2),
      retrigger: false,
    },
    filter: {
      type: filterType,
      cutoff: ri(550, 2600),
      resonance: rf(0.12, 0.42, 2),
      morph: filterType === 'svf' ? rf(0.0, 0.85, 2) : 0,
      env2Amount: ri(18, 52),
      keytrack: ri(30, 68),
      drive: ri(8, 28),
    },
    modMatrix: makeSlots([
      { enabled: true, source: 'lfo1', destination: 'cutoff', amount: ri(18, 42) },
      { enabled: true, source: 'lfo2', destination: filterType === 'svf' ? 'filterMorph' : 'pan', amount: ri(16, 38) },
      { enabled: true, source: 'drift', destination: 'osc2Pitch', amount: ri(2, 6) },
      { enabled: true, source: 'modWheel', destination: 'cutoff', amount: ri(35, 65) },
    ]),
    master: {
      ringModMix: 0,
      analogDrift: ri(28, 62),
      glide: 0,
      glideCurve: 'exp',
      polyMode: 'poly',
      legato: false,
      volume: 0.76,
      chorusMix: rf(0.48, 0.86, 2),
      delayMix: rf(0.24, 0.48, 2),
      delayTime: rf(0.35, 0.62, 2),
      delayFeedback: rf(0.38, 0.62, 2),
      delaySync: true,
      delaySyncDivision: delayDiv,
    },
  };

  const adjectives = ['Astral', 'Velvet', 'Nebula', 'Cloud', 'Aurora', 'Dream', 'Horizon', 'Mist'];
  const nouns = ['Pad', 'Wash', 'Choir', 'Strings', 'Horizon', 'Drift', 'Bloom', 'Swell'];
  return {
    name: `${pick(adjectives)} ${pick(nouns)}`,
    patch,
    bpm: ri(86, 112),
    pattern: buildGeneratedPattern({
      scale: pick(['major', 'minor', 'dorian']),
      baseOctaveMidi: 48,
      octaveSpan: 1,
      density: 0.35,
      gateMin: 0.78,
      gateMax: 0.94,
      accentChance: 0.12,
      slideChance: 0,
      tieChance: 0.3,
      ratchetChance: 0,
      division: '1/8',
      cutoffSpread: 14,
    }),
  };
}

function generateBass(): Omit<GeneratedSoundResult, 'type' | 'typeLabel'> {
  const flavor = pick(['acid', 'sub', 'reese', 'funk', 'pwm'] as const);
  const osc1Wave: OscWaveform =
    flavor === 'sub' ? 'sine' : flavor === 'pwm' ? 'square' : flavor === 'reese' ? 'supersaw' : pick(['sawtooth', 'square']);
  const osc2Wave: OscWaveform =
    flavor === 'sub' ? 'square' : flavor === 'pwm' ? 'square' : flavor === 'reese' ? 'sawtooth' : pick(['square', 'sawtooth', 'sine']);

  const patch: SynthPatch = {
    osc1: {
      waveform: osc1Wave,
      noiseType: 'brown',
      pulseWidth: osc1Wave === 'square' ? ri(20, 68) : 50,
      pwmDepth: flavor === 'pwm' ? ri(35, 76) : 0,
      pwmSource: 'lfo1',
      octave: pick([-2, -1]),
      semitone: 0,
      fine: ri(-5, 5),
      unison: flavor === 'reese',
      spread: flavor === 'reese' ? ri(42, 76) : ri(10, 26),
      level: rf(0.84, 0.98, 2),
    },
    osc2: {
      waveform: osc2Wave,
      noiseType: 'brown',
      pulseWidth: osc2Wave === 'square' ? ri(22, 66) : 50,
      pwmDepth: flavor === 'pwm' && osc2Wave === 'square' ? ri(25, 65) : 0,
      pwmSource: 'lfo2',
      octave: flavor === 'sub' ? -2 : pick([-2, -1, 0]),
      semitone: 0,
      fine: flavor === 'reese' ? ri(-22, 22) : ri(-9, 9),
      unison: flavor === 'reese',
      spread: flavor === 'reese' ? ri(36, 72) : 14,
      level: rf(0.42, 0.82, 2),
    },
    env1: {
      attack: rf(0.002, 0.009, 3),
      decay: rf(0.12, 0.48, 2),
      sustain: flavor === 'funk' ? rf(0.12, 0.35, 2) : rf(0.35, 0.72, 2),
      release: rf(0.04, 0.18, 2),
      legato: flavor === 'acid',
    },
    env2: {
      attack: rf(0.002, 0.012, 3),
      decay: rf(0.09, 0.38, 2),
      sustain: rf(0.02, 0.24, 2),
      release: rf(0.06, 0.18, 2),
      legato: flavor === 'acid',
    },
    pitchEnv: {
      attack: 0.002,
      decay: rf(0.018, 0.055, 3),
      sustain: 0,
      release: 0.03,
      legato: false,
      amount: flavor === 'sub' || chance(0.3) ? ri(4, 12) : 0,
      target: 'both',
    },
    lfo1: {
      waveform: pick(['sine', 'triangle', 'sawtooth'] as LfoWaveform[]),
      rate: rf(0.6, 3.8, 2),
      sync: chance(0.5),
      syncDivision: pick(['1/4', '1/8', '1/2']),
      depth: rf(0.28, 0.62, 2),
      fadeIn: 0,
      retrigger: true,
    },
    lfo2: {
      waveform: 'triangle',
      rate: rf(0.25, 1.5, 2),
      sync: false,
      syncDivision: '1/2',
      depth: rf(0.2, 0.45, 2),
      fadeIn: 0,
      retrigger: false,
    },
    filter: {
      type: flavor === 'reese' ? 'dual' : 'ladder',
      cutoff: flavor === 'sub' ? ri(160, 480) : ri(220, 980),
      resonance: flavor === 'acid' ? rf(0.55, 0.84, 2) : rf(0.16, 0.48, 2),
      morph: 0,
      env2Amount: flavor === 'sub' ? ri(22, 48) : ri(45, 86),
      keytrack: ri(25, 65),
      drive: ri(28, 68),
    },
    modMatrix: makeSlots([
      { enabled: true, source: 'velocity', destination: 'cutoff', amount: ri(22, 48) },
      { enabled: true, source: 'modWheel', destination: 'resonance', amount: ri(20, 48) },
      { enabled: flavor === 'reese', source: 'lfo1', destination: 'cutoff', amount: ri(16, 36) },
    ]),
    master: {
      ringModMix: 0,
      analogDrift: ri(8, 24),
      glide: flavor === 'acid' || flavor === 'reese' ? rf(0.02, 0.08, 3) : 0,
      glideCurve: 'exp',
      polyMode: 'mono',
      legato: flavor === 'acid',
      volume: 0.84,
      chorusMix: flavor === 'reese' ? rf(0.32, 0.62, 2) : rf(0.0, 0.14, 2),
      delayMix: flavor === 'acid' ? rf(0.08, 0.22, 2) : 0,
      delayTime: 0.25,
      delayFeedback: 0.3,
      delaySync: true,
      delaySyncDivision: '1/8D',
    },
  };

  const adjectives = ['Acid', 'Sub', 'Deep', 'Moog', 'Turbo', 'Reese', 'Funk', 'Iron'];
  const nouns = ['Bass', 'Growl', 'Pulse', 'Throb', 'Low', 'Drive', 'Sub', 'Roller'];
  return {
    name: `${pick(adjectives)} ${pick(nouns)}`,
    patch,
    bpm: ri(118, 134),
    pattern: buildGeneratedPattern({
      scale: pick(['minor', 'phrygian', 'pentatonicMinor']),
      baseOctaveMidi: 36,
      octaveSpan: 1,
      density: rf(0.62, 0.84, 2),
      gateMin: 0.32,
      gateMax: 0.68,
      accentChance: 0.3,
      slideChance: flavor === 'acid' ? 0.34 : 0.14,
      ratchetChance: 0.06,
      cutoffSpread: 28,
    }),
  };
}

function generateDrum(): Omit<GeneratedSoundResult, 'type' | 'typeLabel'> {
  const kind = pick(['kick808', 'kick909', 'snare', 'clap', 'hihat', 'tom'] as const);

  if (kind === 'kick808' || kind === 'kick909') {
    const is808 = kind === 'kick808';
    const patch: SynthPatch = {
      osc1: {
        waveform: 'sine',
        noiseType: 'brown',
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
        waveform: is808 ? 'sine' : 'noise',
        noiseType: is808 ? 'brown' : pick(['white', 'brown'] as NoiseType[]),
        pulseWidth: 50,
        pwmDepth: 0,
        pwmSource: 'lfo2',
        octave: is808 ? -1 : 0,
        semitone: 0,
        fine: 0,
        unison: false,
        spread: 0,
        level: is808 ? rf(0.12, 0.28, 2) : rf(0.18, 0.38, 2),
      },
      env1: {
        attack: 0.002,
        decay: is808 ? rf(0.28, 0.68, 2) : rf(0.12, 0.28, 2),
        sustain: 0,
        release: is808 ? rf(0.12, 0.35, 2) : rf(0.05, 0.14, 2),
        legato: false,
      },
      env2: {
        attack: 0.002,
        decay: rf(0.018, 0.065, 3),
        sustain: 0,
        release: 0.04,
        legato: false,
      },
      pitchEnv: {
        attack: 0.002,
        decay: is808 ? rf(0.032, 0.085, 3) : rf(0.022, 0.055, 3),
        sustain: 0,
        release: 0.03,
        legato: false,
        amount: ri(18, 24),
        target: 'osc1',
      },
      lfo1: { waveform: 'sine', rate: 1, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
      lfo2: { waveform: 'sine', rate: 1, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
      filter: {
        type: 'ladder',
        cutoff: is808 ? ri(140, 360) : ri(240, 680),
        resonance: rf(0.08, 0.28, 2),
        morph: 0,
        env2Amount: is808 ? ri(28, 56) : ri(55, 88),
        keytrack: 15,
        drive: is808 ? ri(35, 76) : ri(42, 82),
      },
      modMatrix: makeSlots([
        { enabled: true, source: 'env2', destination: 'osc2Level', amount: is808 ? 0 : 75 },
        { enabled: true, source: 'velocity', destination: 'drive', amount: 30 },
      ]),
      master: {
        ringModMix: 0,
        analogDrift: ri(2, 8),
        glide: 0,
        glideCurve: 'exp',
        polyMode: 'mono',
        legato: false,
        volume: 0.9,
        chorusMix: 0,
        delayMix: 0,
        delayTime: 0.25,
        delayFeedback: 0.2,
        delaySync: true,
        delaySyncDivision: '1/8',
      },
    };
    return {
      name: is808 ? pick(['808 Sub Kick', 'Boom Analog Kick', 'Deep Tape Kick']) : pick(['909 Punch Kick', 'Techno Stomp Kick', 'Drive Club Kick']),
      patch,
      bpm: ri(120, 136),
      pattern: buildGeneratedPattern({
        scale: 'minor',
        rootNote: 0,
        baseOctaveMidi: 36,
        octaveSpan: 0,
        density: 0.25,
        gateMin: 0.28,
        gateMax: 0.45,
        accentChance: 0.4,
        slideChance: 0,
        ratchetChance: 0.04,
        fixedStepMask: [true, false, false, false, true, false, false, false, true, false, false, false, true, false, chance(0.4), false],
      }),
    };
  }

  if (kind === 'snare' || kind === 'clap') {
    const isClap = kind === 'clap';
    const patch: SynthPatch = {
      osc1: {
        waveform: isClap ? 'noise' : 'sine',
        noiseType: 'white',
        pulseWidth: 50,
        pwmDepth: 0,
        pwmSource: 'lfo1',
        octave: isClap ? 0 : -1,
        semitone: 0,
        fine: 0,
        unison: isClap,
        spread: isClap ? 58 : 0,
        level: isClap ? 0.88 : rf(0.62, 0.85, 2),
      },
      osc2: {
        waveform: 'noise',
        noiseType: pick(['white', 'pink'] as NoiseType[]),
        pulseWidth: 50,
        pwmDepth: 0,
        pwmSource: 'lfo2',
        octave: 0,
        semitone: 0,
        fine: 0,
        unison: true,
        spread: ri(45, 80),
        level: rf(0.75, 0.96, 2),
      },
      env1: {
        attack: isClap ? rf(0.002, 0.007, 3) : 0.002,
        decay: isClap ? rf(0.12, 0.26, 2) : rf(0.11, 0.24, 2),
        sustain: 0,
        release: rf(0.06, 0.16, 2),
        legato: false,
      },
      env2: {
        attack: 0.002,
        decay: rf(0.06, 0.15, 2),
        sustain: 0,
        release: 0.08,
        legato: false,
      },
      pitchEnv: {
        attack: 0.002,
        decay: rf(0.02, 0.055, 3),
        sustain: 0,
        release: 0.03,
        legato: false,
        amount: isClap ? 0 : ri(10, 18),
        target: 'osc1',
      },
      lfo1: {
        waveform: 'square',
        rate: isClap ? rf(22, 30, 1) : 14,
        sync: false,
        syncDivision: '1/16',
        depth: isClap ? 0.55 : 0,
        fadeIn: 0,
        retrigger: true,
      },
      lfo2: { waveform: 'random', rate: 12, sync: false, syncDivision: '1/16', depth: 0.35, fadeIn: 0, retrigger: false },
      filter: {
        type: 'svf',
        cutoff: isClap ? ri(1100, 2400) : ri(850, 2600),
        resonance: isClap ? rf(0.32, 0.58, 2) : rf(0.16, 0.42, 2),
        morph: isClap ? rf(0.95, 1.35, 2) : rf(0.35, 1.05, 2),
        env2Amount: ri(24, 58),
        keytrack: 15,
        drive: ri(28, 64),
      },
      modMatrix: makeSlots([
        { enabled: true, source: 'velocity', destination: 'cutoff', amount: 36 },
        { enabled: isClap, source: 'lfo1', destination: 'ampLevel', amount: 28 },
      ]),
      master: {
        ringModMix: 0,
        analogDrift: ri(6, 18),
        glide: 0,
        glideCurve: 'exp',
        polyMode: 'poly',
        legato: false,
        volume: 0.86,
        chorusMix: isClap ? rf(0.22, 0.52, 2) : rf(0.0, 0.14, 2),
        delayMix: rf(0.0, 0.12, 2),
        delayTime: 0.18,
        delayFeedback: 0.22,
        delaySync: true,
        delaySyncDivision: '1/16',
      },
    };
    return {
      name: isClap ? pick(['Analog Clap', '808 Hand Clap', 'Studio Snap Clap']) : pick(['Analog Snare', '909 Crack Snare', 'Electro Snare']),
      patch,
      bpm: ri(118, 134),
      pattern: buildGeneratedPattern({
        scale: 'minor',
        rootNote: 2,
        baseOctaveMidi: 48,
        octaveSpan: 0,
        density: 0.25,
        gateMin: 0.22,
        gateMax: 0.4,
        accentChance: 0.35,
        slideChance: 0,
        fixedStepMask: [false, false, false, false, true, false, false, false, false, false, false, false, true, false, false, chance(0.35)],
      }),
    };
  }

  if (kind === 'hihat') {
    const openHat = chance(0.35);
    const patch: SynthPatch = {
      osc1: {
        waveform: 'noise',
        noiseType: 'metallic',
        pulseWidth: 50,
        pwmDepth: 0,
        pwmSource: 'lfo1',
        octave: 1,
        semitone: ri(0, 7),
        fine: ri(-20, 20),
        unison: true,
        spread: ri(40, 82),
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
        spread: 25,
        level: rf(0.55, 0.85, 2),
      },
      env1: {
        attack: 0.002,
        decay: openHat ? rf(0.18, 0.42, 2) : rf(0.024, 0.068, 3),
        sustain: 0,
        release: openHat ? rf(0.12, 0.26, 2) : rf(0.02, 0.05, 3),
        legato: false,
      },
      env2: { attack: 0.002, decay: 0.04, sustain: 0, release: 0.04, legato: false },
      pitchEnv: { attack: 0.002, decay: 0.02, sustain: 0, release: 0.02, legato: false, amount: 0, target: 'both' },
      lfo1: { waveform: 'random', rate: 18, sync: false, syncDivision: '1/16', depth: 0.2, fadeIn: 0, retrigger: false },
      lfo2: { waveform: 'sine', rate: 4, sync: false, syncDivision: '1/8', depth: 0.15, fadeIn: 0, retrigger: false },
      filter: {
        type: 'svf',
        cutoff: ri(5200, 11500),
        resonance: rf(0.22, 0.56, 2),
        morph: rf(1.88, 2.25, 2),
        env2Amount: ri(10, 32),
        keytrack: 20,
        drive: ri(16, 46),
      },
      modMatrix: makeSlots([
        { enabled: true, source: 'velocity', destination: 'cutoff', amount: 28 },
        { enabled: true, source: 'random', destination: 'pan', amount: 24 },
      ]),
      master: {
        ringModMix: rf(0.35, 0.72, 2),
        analogDrift: ri(10, 28),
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
      name: openHat ? pick(['909 Open Hat', 'Metallic Open Hat', 'Sizzle Hat']) : pick(['808 Closed Hat', 'Crisp Tick Hat', 'Metal Hi-Hat']),
      patch,
      bpm: ri(120, 134),
      pattern: buildGeneratedPattern({
        scale: 'minor',
        baseOctaveMidi: 60,
        octaveSpan: 0,
        density: openHat ? 0.35 : 0.82,
        gateMin: 0.2,
        gateMax: 0.45,
        accentChance: 0.32,
        slideChance: 0,
        ratchetChance: openHat ? 0 : 0.14,
      }),
    };
  }

  // Analog Tom
  const patch: SynthPatch = {
    osc1: {
      waveform: 'sine',
      noiseType: 'brown',
      pulseWidth: 50,
      pwmDepth: 0,
      pwmSource: 'lfo1',
      octave: -1,
      semitone: 0,
      fine: 0,
      unison: false,
      spread: 0,
      level: 0.94,
    },
    osc2: {
      waveform: 'noise',
      noiseType: 'pink',
      pulseWidth: 50,
      pwmDepth: 0,
      pwmSource: 'lfo2',
      octave: 0,
      semitone: 0,
      fine: 0,
      unison: false,
      spread: 0,
      level: rf(0.14, 0.32, 2),
    },
    env1: { attack: 0.002, decay: rf(0.16, 0.38, 2), sustain: 0, release: rf(0.08, 0.2, 2), legato: false },
    env2: { attack: 0.002, decay: rf(0.05, 0.14, 2), sustain: 0, release: 0.06, legato: false },
    pitchEnv: { attack: 0.002, decay: rf(0.045, 0.12, 3), sustain: 0, release: 0.04, legato: false, amount: ri(10, 19), target: 'osc1' },
    lfo1: { waveform: 'sine', rate: 2, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
    lfo2: { waveform: 'sine', rate: 2, sync: false, syncDivision: '1/4', depth: 0, fadeIn: 0, retrigger: false },
    filter: { type: 'ladder', cutoff: ri(420, 1300), resonance: rf(0.28, 0.56, 2), morph: 0, env2Amount: ri(35, 68), keytrack: 55, drive: ri(22, 52) },
    modMatrix: makeSlots([
      { enabled: true, source: 'velocity', destination: 'cutoff', amount: 34 },
      { enabled: true, source: 'random', destination: 'pan', amount: 26 },
    ]),
    master: {
      ringModMix: 0,
      analogDrift: ri(6, 18),
      glide: 0,
      glideCurve: 'exp',
      polyMode: 'poly',
      legato: false,
      volume: 0.86,
      chorusMix: 0.08,
      delayMix: 0.08,
      delayTime: 0.24,
      delayFeedback: 0.24,
      delaySync: true,
      delaySyncDivision: '1/8',
    },
  };
  return {
    name: pick(['Analog Tom', 'Simmons Floor Tom', 'Electro Tom']),
    patch,
    bpm: ri(118, 132),
    pattern: buildGeneratedPattern({
      scale: 'pentatonicMinor',
      baseOctaveMidi: 43,
      octaveSpan: 1,
      density: 0.5,
      gateMin: 0.25,
      gateMax: 0.48,
      accentChance: 0.3,
      slideChance: 0,
      ratchetChance: 0.08,
    }),
  };
}

function generatePercussion(): Omit<GeneratedSoundResult, 'type' | 'typeLabel'> {
  const kind = pick(['woodblock', 'cowbell', 'shaker', 'bongo', 'fmPerc'] as const);

  if (kind === 'shaker') {
    const patch: SynthPatch = {
      osc1: {
        waveform: 'noise',
        noiseType: pick(['white', 'pink'] as NoiseType[]),
        pulseWidth: 50,
        pwmDepth: 0,
        pwmSource: 'lfo1',
        octave: 1,
        semitone: 0,
        fine: 0,
        unison: true,
        spread: ri(42, 78),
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
        spread: 25,
        level: rf(0.3, 0.6, 2),
      },
      env1: { attack: rf(0.008, 0.024, 3), decay: rf(0.045, 0.11, 3), sustain: 0, release: 0.04, legato: false },
      env2: { attack: 0.006, decay: 0.06, sustain: 0, release: 0.04, legato: false },
      pitchEnv: { attack: 0.002, decay: 0.02, sustain: 0, release: 0.02, legato: false, amount: 0, target: 'both' },
      lfo1: { waveform: 'random', rate: 14, sync: false, syncDivision: '1/16', depth: 0.3, fadeIn: 0, retrigger: false },
      lfo2: { waveform: 'sine', rate: 2, sync: false, syncDivision: '1/4', depth: 0.2, fadeIn: 0, retrigger: false },
      filter: { type: 'svf', cutoff: ri(3800, 8600), resonance: rf(0.24, 0.52, 2), morph: rf(1.25, 1.95, 2), env2Amount: ri(18, 42), keytrack: 15, drive: 14 },
      modMatrix: makeSlots([
        { enabled: true, source: 'velocity', destination: 'cutoff', amount: 34 },
        { enabled: true, source: 'random', destination: 'pan', amount: 38 },
      ]),
      master: {
        ringModMix: 0,
        analogDrift: 12,
        glide: 0,
        glideCurve: 'exp',
        polyMode: 'poly',
        legato: false,
        volume: 0.82,
        chorusMix: 0.12,
        delayMix: 0.1,
        delayTime: 0.18,
        delayFeedback: 0.22,
        delaySync: true,
        delaySyncDivision: '1/16',
      },
    };
    return {
      name: pick(['Analog Shaker', 'Cabasa Groove', 'Maraca Pulse']),
      patch,
      bpm: ri(116, 130),
      pattern: buildGeneratedPattern({
        scale: 'minor',
        baseOctaveMidi: 60,
        octaveSpan: 0,
        density: 0.86,
        gateMin: 0.2,
        gateMax: 0.45,
        accentChance: 0.32,
        slideChance: 0,
        swing: ri(54, 62),
      }),
    };
  }

  const isMetal = kind === 'cowbell' || kind === 'fmPerc';
  const patch: SynthPatch = {
    osc1: {
      waveform: kind === 'bongo' ? 'sine' : isMetal ? 'square' : pick(['sine', 'square']),
      noiseType: 'metallic',
      pulseWidth: ri(35, 65),
      pwmDepth: 0,
      pwmSource: 'lfo1',
      octave: kind === 'bongo' ? 0 : pick([0, 1]),
      semitone: 0,
      fine: 0,
      unison: false,
      spread: 12,
      level: 0.86,
    },
    osc2: {
      waveform: kind === 'fmPerc' ? 'noise' : isMetal ? 'square' : 'sine',
      noiseType: 'metallic',
      pulseWidth: ri(30, 62),
      pwmDepth: 0,
      pwmSource: 'lfo2',
      octave: pick([0, 1]),
      semitone: kind === 'cowbell' ? 7 : pick([5, 7, 10, 12]),
      fine: ri(-28, 28),
      unison: false,
      spread: 20,
      level: rf(0.55, 0.88, 2),
    },
    env1: {
      attack: 0.002,
      decay: kind === 'woodblock' ? rf(0.025, 0.075, 3) : rf(0.065, 0.19, 3),
      sustain: 0,
      release: rf(0.03, 0.12, 3),
      legato: false,
    },
    env2: {
      attack: 0.002,
      decay: rf(0.025, 0.095, 3),
      sustain: 0,
      release: 0.04,
      legato: false,
    },
    pitchEnv: {
      attack: 0.002,
      decay: rf(0.015, 0.055, 3),
      sustain: 0,
      release: 0.02,
      legato: false,
      amount: kind === 'bongo' ? ri(8, 16) : kind === 'fmPerc' ? pick([-14, -9, 12, 18]) : ri(2, 7),
      target: pick(['osc1', 'both']),
    },
    lfo1: { waveform: 'random', rate: 10, sync: false, syncDivision: '1/16', depth: 0.25, fadeIn: 0, retrigger: false },
    lfo2: { waveform: 'sine', rate: 3.5, sync: false, syncDivision: '1/8', depth: 0.2, fadeIn: 0, retrigger: false },
    filter: {
      type: 'svf',
      cutoff: kind === 'bongo' ? ri(550, 1400) : ri(1100, 3800),
      resonance: kind === 'woodblock' || kind === 'bongo' ? rf(0.56, 0.82, 2) : rf(0.32, 0.65, 2),
      morph: kind === 'bongo' ? rf(0.15, 0.65, 2) : rf(0.85, 1.35, 2),
      env2Amount: ri(24, 62),
      keytrack: 65,
      drive: ri(18, 52),
    },
    modMatrix: makeSlots([
      { enabled: true, source: 'velocity', destination: 'cutoff', amount: 36 },
      { enabled: true, source: 'random', destination: 'pan', amount: 34 },
      { enabled: isMetal, source: 'env2', destination: 'ringMod', amount: 42 },
    ]),
    master: {
      ringModMix: isMetal ? rf(0.42, 0.82, 2) : rf(0.08, 0.3, 2),
      analogDrift: ri(8, 22),
      glide: 0,
      glideCurve: 'exp',
      polyMode: 'poly',
      legato: false,
      volume: 0.84,
      chorusMix: rf(0.0, 0.18, 2),
      delayMix: rf(0.08, 0.24, 2),
      delayTime: 0.22,
      delayFeedback: 0.3,
      delaySync: true,
      delaySyncDivision: pick(['1/8D', '1/16']),
    },
  };

  const namesByKind: Record<string, string[]> = {
    woodblock: ['Woodblock Clave', 'Resonant Rim', 'Hollow Clave'],
    cowbell: ['808 Cowbell', 'Metallic Bell', 'Ring-Mod Agogo'],
    bongo: ['Analog Bongo', 'Reso Conga', 'LPG Hand Drum'],
    fmPerc: ['Modular FM Perc', 'Metal Zap Hit', 'West-Coast Plink'],
  };
  return {
    name: pick(namesByKind[kind]),
    patch,
    bpm: ri(118, 134),
    pattern: buildGeneratedPattern({
      scale: pick(['hirajoshi', 'pentatonicMinor', 'dorian']),
      baseOctaveMidi: 52,
      octaveSpan: 1,
      density: rf(0.52, 0.76, 2),
      gateMin: 0.18,
      gateMax: 0.42,
      accentChance: 0.34,
      slideChance: 0,
      ratchetChance: 0.16,
      cutoffSpread: 26,
      swing: ri(52, 60),
    }),
  };
}

function generateArp(): Omit<GeneratedSoundResult, 'type' | 'typeLabel'> {
  const usePwm = chance(0.45);
  const osc1Wave: OscWaveform = usePwm ? 'square' : pick(['sawtooth', 'supersaw', 'square']);
  const osc2Wave: OscWaveform = usePwm ? 'square' : pick(['sawtooth', 'square', 'sine']);
  const filterType: FilterType = pick(['ladder', 'svf', 'dual']);

  const patch: SynthPatch = {
    osc1: {
      waveform: osc1Wave,
      noiseType: 'white',
      pulseWidth: osc1Wave === 'square' ? ri(22, 74) : 50,
      pwmDepth: osc1Wave === 'square' ? ri(35, 78) : 0,
      pwmSource: 'lfo1',
      octave: pick([0, 0, 1]),
      semitone: 0,
      fine: ri(-6, 6),
      unison: chance(0.55),
      spread: ri(28, 72),
      level: rf(0.76, 0.92, 2),
    },
    osc2: {
      waveform: osc2Wave,
      noiseType: 'white',
      pulseWidth: osc2Wave === 'square' ? ri(24, 70) : 50,
      pwmDepth: osc2Wave === 'square' ? ri(25, 68) : 0,
      pwmSource: 'lfo2',
      octave: pick([-1, 0, 1]),
      semitone: pick([0, 0, 7, 12]),
      fine: ri(-14, 14),
      unison: chance(0.35),
      spread: ri(22, 60),
      level: rf(0.38, 0.72, 2),
    },
    env1: {
      attack: rf(0.002, 0.012, 3),
      decay: rf(0.11, 0.34, 2),
      sustain: rf(0.04, 0.25, 2),
      release: rf(0.1, 0.32, 2),
      legato: false,
    },
    env2: {
      attack: 0.002,
      decay: rf(0.08, 0.28, 2),
      sustain: rf(0.02, 0.16, 2),
      release: rf(0.08, 0.24, 2),
      legato: false,
    },
    pitchEnv: { attack: 0.002, decay: 0.03, sustain: 0, release: 0.03, legato: false, amount: 0, target: 'both' },
    lfo1: {
      waveform: pick(['sine', 'triangle'] as LfoWaveform[]),
      rate: rf(0.4, 3.2, 2),
      sync: true,
      syncDivision: pick(['1/4', '1/2', '1/8']),
      depth: rf(0.35, 0.7, 2),
      fadeIn: 0,
      retrigger: false,
    },
    lfo2: {
      waveform: 'triangle',
      rate: rf(0.2, 1.4, 2),
      sync: false,
      syncDivision: '1/2',
      depth: rf(0.25, 0.55, 2),
      fadeIn: 0,
      retrigger: false,
    },
    filter: {
      type: filterType,
      cutoff: ri(450, 1900),
      resonance: rf(0.22, 0.56, 2),
      morph: filterType === 'svf' ? rf(0, 0.5, 2) : 0,
      env2Amount: ri(45, 86),
      keytrack: ri(40, 78),
      drive: ri(16, 42),
    },
    modMatrix: makeSlots([
      { enabled: true, source: 'lfo1', destination: 'cutoff', amount: ri(16, 36) },
      { enabled: true, source: 'velocity', destination: 'cutoff', amount: ri(24, 48) },
      { enabled: true, source: 'lfo2', destination: 'pan', amount: ri(18, 40) },
    ]),
    master: {
      ringModMix: 0,
      analogDrift: ri(14, 32),
      glide: 0,
      glideCurve: 'exp',
      polyMode: 'poly',
      legato: false,
      volume: 0.8,
      chorusMix: rf(0.22, 0.55, 2),
      delayMix: rf(0.24, 0.46, 2),
      delayTime: 0.25,
      delayFeedback: rf(0.34, 0.56, 2),
      delaySync: true,
      delaySyncDivision: pick(['1/8D', '1/8', '1/16']),
    },
  };

  const adjectives = ['Crystal', 'Pulse', 'Kinetic', 'Neon', 'Glass', 'Prism', 'Cascade', 'Star'];
  const nouns = ['Arp', 'Pluck', 'Sequence', 'Matrix', 'Spark', 'Run', 'Wave', 'Cycle'];
  return {
    name: `${pick(adjectives)} ${pick(nouns)}`,
    patch,
    bpm: ri(120, 136),
    pattern: buildGeneratedPattern({
      scale: pick(['minor', 'major', 'dorian', 'hirajoshi', 'pentatonicMinor']),
      baseOctaveMidi: 48,
      octaveSpan: 2,
      density: rf(0.78, 0.96, 2),
      gateMin: 0.28,
      gateMax: 0.58,
      accentChance: 0.25,
      slideChance: 0.08,
      ratchetChance: 0.1,
      cutoffSpread: 24,
    }),
  };
}

const ALL_GENERATED_TYPES: readonly GeneratedSoundType[] = [
  'lead',
  'pad',
  'bass',
  'drum',
  'percussion',
  'arp',
];

let lastGeneratedType: GeneratedSoundType | null = null;

export function generateRandomSound(forcedType?: GeneratedSoundType): GeneratedSoundResult {
  let type = forcedType;
  if (!type) {
    const pool = ALL_GENERATED_TYPES.filter((t) => t !== lastGeneratedType);
    type = pick(pool);
  }
  lastGeneratedType = type;

  let core: Omit<GeneratedSoundResult, 'type' | 'typeLabel'>;
  switch (type) {
    case 'lead':
      core = generateLead();
      break;
    case 'pad':
      core = generatePad();
      break;
    case 'bass':
      core = generateBass();
      break;
    case 'drum':
      core = generateDrum();
      break;
    case 'percussion':
      core = generatePercussion();
      break;
    case 'arp':
      core = generateArp();
      break;
  }

  return {
    type,
    typeLabel: SOUND_TYPE_LABELS[type],
    ...core,
  };
}
