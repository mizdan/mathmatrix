export type OscWaveform = 'sine' | 'sawtooth' | 'square' | 'supersaw' | 'noise';
export type NoiseType = 'white' | 'pink' | 'brown' | 'metallic';
export type PwmSource = 'lfo1' | 'lfo2';
export type GlideCurve = 'linear' | 'exp';

export interface OscParams {
  waveform: OscWaveform;
  noiseType?: NoiseType; // 4 hardware noise flavors when waveform === 'noise' (default 'white')
  pulseWidth?: number; // 5 to 95 (%) — duty cycle when waveform === 'square' (default 50)
  pwmDepth?: number; // 0 to 100 (%) — direct LFO pulse-width modulation depth on square wave (default 0)
  pwmSource?: PwmSource; // Built-in PWM LFO source: 'lfo1' | 'lfo2'
  octave: number; // -2 to +2
  semitone: number; // -12 to +12
  fine: number; // -50 to +50 cents
  unison: boolean; // Per-oscillator 2-voice stereo analog unison
  spread: number; // 0 to 100 (unison/supersaw detune & stereo width)
  level: number; // 0 to 1
}

export interface EnvelopeParams {
  attack: number; // 0.002 to 4.0 seconds
  decay: number; // 0.01 to 5.0 seconds
  sustain: number; // 0 to 1
  release: number; // 0.01 to 6.0 seconds
  legato: boolean; // Skip envelope retrigger during legato note transitions
}

export type PitchEnvTarget = 'both' | 'osc1' | 'osc2';

export interface PitchEnvParams extends EnvelopeParams {
  amount: number; // -24 to +24 semitones
  target: PitchEnvTarget;
}

export type LfoWaveform = 'sine' | 'triangle' | 'sawtooth' | 'square' | 'random';

export type LfoSyncDivision = '1/1' | '1/2' | '1/4' | '1/8' | '1/16' | '1/8T' | '1/16T';

export interface LfoParams {
  waveform: LfoWaveform;
  rate: number; // 0.05 to 30 Hz
  sync: boolean;
  syncDivision: LfoSyncDivision;
  depth: number; // 0 to 1
  fadeIn: number; // 0 to 2.5 seconds
  retrigger: boolean;
}

export type FilterType = 'ladder' | 'svf' | 'dual';

export interface FilterParams {
  type: FilterType;
  cutoff: number; // 20 to 20000 Hz
  resonance: number; // 0 to 1 (ASM-2 SVF res / Ladder emphasis)
  morph: number; // 0 to 3 (SVF continuous morph: 0=LP, 1=BP, 2=HP, 3=Notch)
  env2Amount: number; // -100 to +100 (%)
  keytrack: number; // 0 to 100 (%)
  drive: number; // 0 to 100 (%)
}

export type ModSource =
  | 'none'
  | 'lfo1'
  | 'lfo2'
  | 'env1'
  | 'env2'
  | 'pitchEnv'
  | 'velocity'
  | 'keytrack'
  | 'modWheel'
  | 'drift'
  | 'random';

export type ModDestination =
  | 'none'
  | 'osc1Pitch'
  | 'osc2Pitch'
  | 'bothPitch'
  | 'osc1Pw'
  | 'osc2Pw'
  | 'bothPw'
  | 'osc1Level'
  | 'osc2Level'
  | 'osc1Spread'
  | 'osc2Spread'
  | 'ringMod'
  | 'cutoff'
  | 'resonance'
  | 'filterMorph'
  | 'drive'
  | 'ampLevel'
  | 'lfo1Rate'
  | 'lfo2Rate'
  | 'drift'
  | 'pan';

export interface ModSlot {
  id: number;
  enabled: boolean;
  source: ModSource;
  destination: ModDestination;
  amount: number; // -100 to +100
}

export type DelaySyncDivision = '1/16' | '1/8T' | '1/8' | '1/8D' | '1/4' | '1/4D' | '1/2';

export const DELAY_SYNC_DIVISIONS: readonly DelaySyncDivision[] = [
  '1/16',
  '1/8T',
  '1/8',
  '1/8D',
  '1/4',
  '1/4D',
  '1/2',
];

export const DELAY_DIVISION_BEATS: Record<DelaySyncDivision, number> = {
  '1/16': 0.25,
  '1/8T': 1 / 3,
  '1/8': 0.5,
  '1/8D': 0.75,
  '1/4': 1.0,
  '1/4D': 1.5,
  '1/2': 2.0,
};

export interface MasterParams {
  ringModMix: number; // 0 to 1
  analogDrift: number; // 0 to 100
  glide: number; // 0 to 0.8 seconds
  glideCurve?: GlideCurve; // 'exp' (analog 1V/Oct RC exponential) | 'linear' (constant-rate pitch)
  polyMode: 'poly' | 'mono';
  legato: boolean; // Global legato performance mode
  volume: number; // 0 to 1
  chorusMix: number; // 0 to 1
  delayMix: number; // 0 to 0.75
  delayTime: number; // 0.06 to 0.8 seconds
  delayFeedback: number; // 0 to 0.82
  delaySync?: boolean; // Lock delay time to Host / DAW BPM
  delaySyncDivision?: DelaySyncDivision;
}

export interface SynthPatch {
  osc1: OscParams;
  osc2: OscParams;
  env1: EnvelopeParams;
  env2: EnvelopeParams;
  pitchEnv: PitchEnvParams;
  lfo1: LfoParams;
  lfo2: LfoParams;
  filter: FilterParams;
  modMatrix: ModSlot[]; // Strictly 8 slots
  master: MasterParams;
}

export type SequencerDirection = 'forward' | 'reverse' | 'pendulum' | 'random';
export type SequencerDivision = '1/8' | '1/16' | '1/32' | '1/8T' | '1/16T';
export type ScaleId =
  | 'chromatic'
  | 'minor'
  | 'major'
  | 'dorian'
  | 'phrygian'
  | 'pentatonicMinor'
  | 'harmonicMinor'
  | 'hirajoshi';

export const DEFAULT_STEP_SLIDE_TIME = 0.065; // 65 ms default sequencer slide duration
export const MIN_STEP_SLIDE_TIME = 0.015; // 15 ms snappy minimum
export const MAX_STEP_SLIDE_TIME = 0.3; // 300 ms long acid/portamento slide
export const RANDOM_SLIDE_MIN = DEFAULT_STEP_SLIDE_TIME * 0.5; // 0.0325 s (half of default)
export const RANDOM_SLIDE_MAX = DEFAULT_STEP_SLIDE_TIME; // 0.065 s (default)

export interface StepData {
  active: boolean;
  note: number; // MIDI note 24..84
  velocity: number; // 1..127
  gate: number; // 0.1..1.0
  tie: boolean;
  accent: boolean;
  slide: boolean;
  slideTime?: number; // 0.015..0.30 seconds (default 0.065s) — per-step exponential slide duration
  probability: number; // 0..100
  ratchet: 1 | 2 | 3 | 4;
  cutoffOffset: number; // -50..+50 (%)
}

export interface SequencerPattern {
  steps: StepData[]; // 16 steps
  length: number; // 1..16
  direction: SequencerDirection;
  division: SequencerDivision;
  swing: number; // 50..75
  scale: ScaleId;
  rootNote: number; // 0..11 (C..B)
  transpose: number; // -12..+12
}

export interface Preset {
  id: string;
  name: string;
  category: string;
  patch: SynthPatch;
  bpm?: number;
  pattern?: SequencerPattern;
  isUser?: boolean;
}

export interface LiveTelemetry {
  lfo1Value: number; // -1 to 1
  lfo2Value: number; // -1 to 1
  driftCentsOsc1: number;
  driftCentsOsc2: number;
  driftWarmth: number; // 0 to 1
  activeVoices: number;
  slotOutputs: number[]; // length 8, -1 to 1
  levelL: number; // 0 to ~1.5 stereo left output level
  levelR: number; // 0 to ~1.5 stereo right output level
}

export const MOD_SOURCE_LABELS: Record<ModSource, string> = {
  none: '— Off —',
  lfo1: 'LFO 1',
  lfo2: 'LFO 2',
  env1: 'ENV 1 (Amp)',
  env2: 'ENV 2 (Filter)',
  pitchEnv: 'Pitch ENV',
  velocity: 'Velocity',
  keytrack: 'Keytrack',
  modWheel: 'Mod Wheel',
  drift: 'Analog Drift CV',
  random: 'Note Random',
};

export const MOD_DEST_LABELS: Record<ModDestination, string> = {
  none: '— Off —',
  osc1Pitch: 'OSC 1 Pitch',
  osc2Pitch: 'OSC 2 Pitch',
  bothPitch: 'OSC 1+2 Pitch',
  osc1Pw: 'OSC 1 Pulse Width',
  osc2Pw: 'OSC 2 Pulse Width',
  bothPw: 'OSC 1+2 Pulse Width',
  osc1Level: 'OSC 1 Level',
  osc2Level: 'OSC 2 Level',
  osc1Spread: 'OSC 1 Spread',
  osc2Spread: 'OSC 2 Spread',
  ringMod: 'Ring Mod Mix',
  cutoff: 'Filter Cutoff',
  resonance: 'Filter Resonance',
  filterMorph: 'SVF Filter Morph',
  drive: 'Filter Drive',
  ampLevel: 'Amp Level',
  lfo1Rate: 'LFO 1 Rate',
  lfo2Rate: 'LFO 2 Rate',
  drift: 'Analog Drift',
  pan: 'Stereo Pan',
};
