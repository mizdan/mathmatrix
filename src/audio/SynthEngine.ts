import {
  ASM2_FILTER_PROCESSOR_NAME,
  ASM2_FILTER_WORKLET_CODE,
} from './asm2FilterWorklet';
import {
  PWM_OSC_PROCESSOR_NAME,
  PWM_OSC_WORKLET_CODE,
} from './pwmOscWorklet';
import {
  lfoDivisionToHz,
  midiToFreq,
  quantizeNoteToScale,
  seqDivisionToStepSeconds,
} from './musicUtils';
import {
  DEFAULT_STEP_SLIDE_TIME,
  DELAY_DIVISION_BEATS,
  DelaySyncDivision,
  EnvelopeParams,
  FilterParams,
  LfoParams,
  LiveTelemetry,
  MAX_STEP_SLIDE_TIME,
  MIN_STEP_SLIDE_TIME,
  NoiseType,
  OscParams,
  OscWaveform,
  SequencerPattern,
  SynthPatch,
} from './types';
import { nativeBridge } from './nativeBridge';

interface OscBank {
  nodes: OscillatorNode[];
  noiseNodes: AudioBufferSourceNode[];
  pwmNode: AudioWorkletNode | null;
  lastPwStep: number;
  sideGainL: GainNode | null;
  sideGainR: GainNode | null;
  centerGain: GainNode;
  panners: StereoPannerNode[];
  ratios: number[];
  waveform: OscWaveform;
  noiseType: NoiseType;
  isUnison: boolean;
  output: GainNode;
}

interface ScheduledVoiceRetrigger {
  time: number;
  note: number;
  targetFreq: number;
  velocity: number;
  cutoffLockOffset: number;
  accentBoost: number;
  skipEnv1: boolean;
  skipEnv2: boolean;
  skipPitchEnv: boolean;
  snapFreq: boolean;
  stepGlideSec: number;
}

interface ActiveVoice {
  id: number;
  note: number;
  heldNotes: number[];
  targetFreq: number;
  currentFreq: number;
  glideStartPitch: number;
  glideTargetPitch: number;
  glideProgress: number;
  stepGlideSec: number;
  velocity: number; // 0..1
  randomVal: number; // -1..1 per-note random for Mod Matrix
  startTime: number;
  env1StartTime: number;
  env2StartTime: number;
  pitchEnvStartTime: number;
  releaseTime: number | null;
  released: boolean;
  isSeqVoice: boolean;
  scheduledRetriggers: ScheduledVoiceRetrigger[];
  scheduledReleases: number[];
  pendingReleaseTime: number | null;
  fadeOutStartTime: number;

  // Per-voice vintage component tolerance (slop)
  slopOsc1Cents: number;
  slopOsc2Cents: number;
  slopCutoffOct: number;
  slopPan: number;

  // Drift random-walk phases (independent per voice & osc)
  driftPhase1A: number;
  driftPhase1B: number;
  driftPhase2A: number;
  driftPhase2B: number;
  driftWalk1: number;
  driftWalk2: number;

  // Per-voice LFO retrigger offsets
  lfo1StartOffset: number;
  lfo2StartOffset: number;

  // Step P-lock cutoff offset (-0.5..+0.5)
  cutoffLockOffset: number;
  accentBoost: number;

  // Web Audio nodes (pooled ASM-2 filter + zero per-voice WaveShapers)
  osc1: OscBank;
  osc2: OscBank;
  osc1Gain: GainNode;
  osc2Gain: GainNode;
  ringModMult: GainNode;
  ringModGain: GainNode;
  asm2Filter: AudioWorkletNode | null;
  fallbackFilter: BiquadFilterNode | null;
  vca: GainNode;
  declickGain: GainNode;
  modAmpGain: GainNode;
  panner: StereoPannerNode;
  disposeAfterTime: number;
  isStopping?: boolean;
  stopTimeout?: number;
}

// 5-oscillator JP-style supersaw using only 3 shared GainNodes & 2 StereoPanners
const SUPERSAW_RATIOS = [-1.0, -0.44, 0, 0.44, 1.0];

/**
 * Generates analog-imperfect PeriodicWave tables for vintage waveform irregularity.
 * Pre-built once at AudioContext startup (zero runtime FFT or GC during playback!).
 * As drift tier increases (1..3), waveforms pick up subtle even harmonics, phase
 * dispersion, duty-cycle skew, and capacitor droop like discrete analog VCO cores.
 */
function buildAnalogPeriodicWave(
  ctx: AudioContext,
  baseWave: 'sine' | 'sawtooth' | 'square',
  driftNorm: number
): PeriodicWave {
  const harmonics = 32;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);

  if (baseWave === 'sine') {
    imag[1] = 1.0;
    // Subtle 2nd, 3rd, and 4th harmonic warmth & phase bend from imperfect sine shaper
    imag[2] = driftNorm * 0.095;
    real[2] = driftNorm * 0.045;
    imag[3] = driftNorm * 0.058;
    real[3] = -driftNorm * 0.032;
    imag[4] = driftNorm * 0.025;
    imag[5] = driftNorm * 0.015;
  } else if (baseWave === 'sawtooth') {
    for (let n = 1; n < harmonics; n++) {
      // Base sawtooth: 1/n with subtle analog capacitor droop & harmonic phase skew
      const amp = (1 / n) * (1 - driftNorm * 0.14 * Math.min(1, n / 20));
      const skew = driftNorm * (0.22 * Math.sin(n * 1.37) + 0.11 * (n % 2 === 0 ? 1 : -0.4));
      const phase = driftNorm * 0.18 * Math.sin(n * 0.73);
      imag[n] = amp * (1 + skew) * Math.cos(phase);
      real[n] = amp * Math.sin(phase) + (n === 2 ? driftNorm * 0.08 : 0);
    }
  } else {
    // Square wave with subtle thermal pulse-width asymmetry (introduces living even harmonics)
    const duty = 0.5 + driftNorm * 0.065; // drifts off exact 50% duty cycle
    for (let n = 1; n < harmonics; n++) {
      const amp = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
      const droop = 1 - driftNorm * 0.12 * Math.min(1, n / 22);
      const phase = driftNorm * 0.16 * Math.cos(n * 0.91);
      imag[n] = amp * droop * Math.cos(phase);
      real[n] = amp * droop * Math.sin(phase);
    }
  }

  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function buildPulsePeriodicWave(ctx: AudioContext, duty: number): PeriodicWave {
  const harmonics = 32;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);
  const d = Math.max(0.05, Math.min(0.95, duty));
  for (let n = 1; n < harmonics; n++) {
    imag[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * d);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

// Safe AudioParam cancel-and-hold helper (guarantees glitch-free C0 continuity across browsers)
function safeCancelAndHold(param: AudioParam, time: number): void {
  try {
    if (typeof param.cancelAndHoldAtTime === 'function') {
      param.cancelAndHoldAtTime(time);
    } else {
      param.cancelScheduledValues(time);
      param.setValueAtTime(param.value, time);
    }
  } catch {
    try {
      param.cancelScheduledValues(time);
    } catch {
      // ignore
    }
  }
}

function evalAdsrValue(
  env: EnvelopeParams,
  elapsed: number,
  releaseElapsed: number | null,
  elapsedAtRelease?: number
): number {
  const a = Math.max(0.004, env.attack);
  const d = Math.max(0.008, env.decay);
  const s = Math.max(0, Math.min(1, env.sustain));
  const r = Math.max(0.008, env.release);

  // Freeze envelope phase at release moment so releasing mid-attack/mid-decay never jumps
  const activeElapsed =
    releaseElapsed !== null && elapsedAtRelease !== undefined
      ? Math.max(0, elapsedAtRelease)
      : Math.max(0, elapsed);

  let val = 0;
  if (activeElapsed < a) {
    // Gentle analog RC exponential attack curve (k=1.675, half steepness; 0 -> 1 smoothly)
    const t = activeElapsed / a;
    val = (1 - Math.exp(-1.675 * t)) / (1 - Math.exp(-1.675));
  } else if (activeElapsed < a + d) {
    // C0-continuous analog RC exponential decay curve (k=2.5, half steepness; hits exact sustain at t=1)
    const t = (activeElapsed - a) / d;
    const expEnd = Math.exp(-2.5);
    const decayNorm = (Math.exp(-2.5 * t) - expEnd) / (1 - expEnd);
    val = s + (1 - s) * decayNorm;
  } else {
    val = s;
  }

  // Smooth 4ms micro fade-in window eliminates sample-0 step click on ultra-fast attacks
  if (activeElapsed < 0.004) {
    val *= activeElapsed / 0.004;
  }

  if (releaseElapsed !== null) {
    const fadeStart = Math.max(0.03, r * 2.4);
    const fadeDur = 0.006; // 6ms micro fade-out to exact 0.0
    if (releaseElapsed >= fadeStart + fadeDur) {
      return 0;
    }
    const releaseFactor = Math.exp((-releaseElapsed / r) * 2.6);
    val *= releaseFactor;
    if (releaseElapsed > fadeStart) {
      const fadeOut = 1 - (releaseElapsed - fadeStart) / fadeDur;
      val *= Math.max(0, fadeOut);
    }
  }
  return Math.max(0, Math.min(1, val));
}

function evalLfoWave(
  waveform: LfoParams['waveform'],
  phase: number,
  shValue: number
): number {
  const p = ((phase % 1) + 1) % 1;
  switch (waveform) {
    case 'sine':
      return Math.sin(p * Math.PI * 2);
    case 'triangle':
      return p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4;
    case 'sawtooth':
      return 1 - p * 2;
    case 'square':
      return p < 0.5 ? 1 : -1;
    case 'random':
      return shValue;
    default:
      return 0;
  }
}

export class SynthEngine {
  private ctx: AudioContext | null = null;
  private patch: SynthPatch;
  private voices: ActiveVoice[] = [];
  private nextVoiceId = 1;
  private maxPolyphony = 6;

  // Pre-allocated AudioWorkletNode pools (eliminates real-time audio glitches!)
  private filterPool: AudioWorkletNode[] = [];
  private pwmOscPool: AudioWorkletNode[] = [];

  // Cached analog-imperfect PeriodicWave tables by drift tier (1..3) + fallback PWM pulse tables
  private analogWaves: Record<'sine' | 'sawtooth' | 'square', PeriodicWave[]> | null = null;
  private pwmFallbackWaves: PeriodicWave[] | null = null;
  private noiseBuffers: Record<NoiseType, AudioBuffer> | null = null;
  private lastDriftTier = 0;

  // Global Audio Nodes
  private voiceBus: GainNode | null = null;
  private globalNoiseGain: GainNode | null = null;
  private chorusDry: GainNode | null = null;
  private chorusWet: GainNode | null = null;
  private chorusOut: GainNode | null = null;
  private chorusDelayL: DelayNode | null = null;
  private chorusDelayR: DelayNode | null = null;
  private chorusLfo: OscillatorNode | null = null;
  private delayDry: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private delayOut: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFilter: BiquadFilterNode | null = null;
  private delayFeedback: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private meterBufL = new Float32Array(256);
  private meterBufR = new Float32Array(256);
  private workletReady = false;
  private workletLoading = false;
  private pwmWorkletReady = false;
  private pwmWorkletLoading = false;

  // Performance controls
  private pitchBend = 0; // -1..+1 (±2 semitones)
  private modWheel = 0; // 0..1
  private lastMonoFreq: number | null = null;

  // LFO & Drift continuous clocks + cached active mod slots
  private modInterval: number | null = null;
  private idleTickSkip = 0;
  private lastTickTime = 0;
  private lfo1Phase = 0;
  private lfo2Phase = 0;
  private lfo1Sh = 0;
  private lfo2Sh = 0;
  private activeModIndices: number[] = [];
  private slotActivityBuf = [0, 0, 0, 0, 0, 0, 0, 0];

  // Live telemetry (read by Meters without React re-renders)
  private telemetry: LiveTelemetry = {
    lfo1Value: 0,
    lfo2Value: 0,
    driftCentsOsc1: 0,
    driftCentsOsc2: 0,
    driftWarmth: 0,
    activeVoices: 0,
    slotOutputs: [0, 0, 0, 0, 0, 0, 0, 0],
    levelL: 0,
    levelR: 0,
  };

  // Sequencer Scheduler State
  private seqRunning = false;
  private seqTimer: number | null = null;
  private seqBpm = 120;
  private seqPattern: SequencerPattern | null = null;
  private seqNextStepTime = 0;
  private seqStepCursor = 0;
  private seqPendulumDir = 1;
  private seqStepCount = 0;
  private seqCurrentStep = -1;
  private seqLastHeldVoiceId: number | null = null;
  private onSeqStepCallback: ((stepIndex: number) => void) | null = null;

  constructor(initialPatch: SynthPatch) {
    this.patch = initialPatch;
    this.rebuildActiveModCache();
  }

  private rebuildActiveModCache(): void {
    const indices: number[] = [];
    for (let i = 0; i < this.patch.modMatrix.length; i++) {
      const s = this.patch.modMatrix[i];
      if (s.enabled && s.source !== 'none' && s.destination !== 'none' && s.amount !== 0) {
        indices.push(i);
      }
    }
    this.activeModIndices = indices;
  }

  private getDriftTier(driftPct: number): number {
    if (driftPct < 10) return 0; // Pure digital waveform
    if (driftPct < 38) return 1; // Subtle warm analog
    if (driftPct < 72) return 2; // Vintage circuit drift
    return 3; // Heavily aged tape/VCO drift
  }

  private applyWaveToOsc(osc: OscillatorNode, waveform: OscWaveform, driftTier: number): void {
    if (waveform === 'noise') return;
    const base: 'sine' | 'sawtooth' | 'square' = waveform === 'supersaw' ? 'sawtooth' : waveform;
    if (driftTier === 0 || !this.analogWaves) {
      osc.type = base;
    } else {
      osc.setPeriodicWave(this.analogWaves[base][driftTier - 1]);
    }
  }

  private buildNoiseBuffers(ctx: AudioContext): Record<NoiseType, AudioBuffer> {
    const sr = ctx.sampleRate;
    const len = sr * 4; // 4 seconds seamless stereo loop

    // 1. White Noise (crisp full-spectrum studio noise)
    const whiteBuf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = whiteBuf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * 0.68;
      }
    }

    // 2. Pink Noise (Paul Kellet -3dB/oct warm analog filter)
    const pinkBuf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = pinkBuf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
        b6 = w * 0.115926;
        d[i] = Math.max(-1, Math.min(1, p * 0.145));
      }
    }

    // 3. Brown / Red Noise (-6dB/oct deep seismic rumble, DC-stabilized)
    const brownBuf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = brownBuf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.032 * w) / 1.032;
        d[i] = Math.max(-1, Math.min(1, last * 3.1));
      }
    }

    // 4. Metallic Noise (15-bit hardware LFSR XOR digital shift-register noise, pitched via playbackRate)
    const metalBuf = ctx.createBuffer(2, len, sr);
    const stepSamples = Math.max(2, Math.round(sr / 3520)); // Calibrated to A4 = 440Hz * 8x shift clock
    for (let ch = 0; ch < 2; ch++) {
      const d = metalBuf.getChannelData(ch);
      let lfsr = ch === 0 ? 0x5a3d : 0x71c9;
      let hold = 0;
      let prev = 0;
      for (let i = 0; i < len; i++) {
        if (i % stepSamples === 0) {
          const bit = ((lfsr >> 0) ^ (lfsr >> 1) ^ (lfsr >> 6)) & 1;
          lfsr = ((lfsr >> 1) | (bit << 14)) & 0x7fff;
          if (lfsr === 0) lfsr = 0x5a3d;
          // Crisp pitched XOR pulse + subtle harmonic edge
          hold = (lfsr & 1 ? 1 : -1) * 0.62 + (((lfsr >> 3) & 1) ? 0.18 : -0.18);
        }
        // Subtle 1-pole anti-harsh smoothing
        prev += (hold - prev) * 0.62;
        d[i] = prev;
      }
    }

    return { white: whiteBuf, pink: pinkBuf, brown: brownBuf, metallic: metalBuf };
  }

  private computeNoisePlaybackRate(noiseType: NoiseType, baseFreq: number, detuneCents = 0): number {
    const detMult = Math.pow(2, detuneCents / 1200);
    if (noiseType === 'metallic') {
      // Full musical keyboard pitch tracking for metallic LFSR noise
      return Math.max(0.06, Math.min(10, (baseFreq / 440) * detMult));
    }
    // Gentle tonal clock-rate scaling for White / Pink / Brown noise (responds subtly to octave/pitch/spread)
    const gentleTrack = Math.pow(Math.max(20, baseFreq) / 261.63, 0.2);
    return Math.max(0.28, Math.min(3.5, gentleTrack * detMult));
  }

  public initAudio(): AudioContext {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    // 'playback' latencyHint uses a larger hardware audio buffer to eliminate browser crackles/dropouts
    const ctx = new AudioCtx({ latencyHint: 'playback' });
    this.ctx = ctx;

    // Pre-build 3 tiers of analog-irregular PeriodicWaves once (zero runtime allocation!)
    this.analogWaves = {
      sine: [
        buildAnalogPeriodicWave(ctx, 'sine', 0.32),
        buildAnalogPeriodicWave(ctx, 'sine', 0.68),
        buildAnalogPeriodicWave(ctx, 'sine', 1.0),
      ],
      sawtooth: [
        buildAnalogPeriodicWave(ctx, 'sawtooth', 0.32),
        buildAnalogPeriodicWave(ctx, 'sawtooth', 0.68),
        buildAnalogPeriodicWave(ctx, 'sawtooth', 1.0),
      ],
      square: [
        buildAnalogPeriodicWave(ctx, 'square', 0.32),
        buildAnalogPeriodicWave(ctx, 'square', 0.68),
        buildAnalogPeriodicWave(ctx, 'square', 1.0),
      ],
    };
    this.pwmFallbackWaves = Array.from({ length: 33 }, (_, i) =>
      buildPulsePeriodicWave(ctx, 0.05 + (i / 32) * 0.9)
    );
    this.noiseBuffers = this.buildNoiseBuffers(ctx);
    this.lastDriftTier = this.getDriftTier(this.patch.master.analogDrift);

    // Load ASM-2 Filter & PolyBLEP PWM Oscillator AudioWorklets & pre-allocate persistent pools
    this.loadAsm2Worklet(ctx);
    this.loadPwmOscWorklet(ctx);

    // Voice summing bus
    this.voiceBus = ctx.createGain();
    this.voiceBus.gain.value = 0.58;

    // Single shared analog warmth noise generator
    const bufLen = ctx.sampleRate * 2;
    const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.08) * 0.35;
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;
    this.globalNoiseGain = ctx.createGain();
    this.globalNoiseGain.gain.value = 0;
    noiseSrc.connect(this.globalNoiseGain);
    this.globalNoiseGain.connect(this.voiceBus);
    noiseSrc.start();

    // Stereo Chorus (Juno-inspired dual modulated delay)
    this.chorusDry = ctx.createGain();
    this.chorusWet = ctx.createGain();
    this.chorusDelayL = ctx.createDelay(0.08);
    this.chorusDelayR = ctx.createDelay(0.08);
    this.chorusDelayL.delayTime.value = 0.015;
    this.chorusDelayR.delayTime.value = 0.021;

    const chorusPanL = ctx.createStereoPanner();
    const chorusPanR = ctx.createStereoPanner();
    chorusPanL.pan.value = -0.8;
    chorusPanR.pan.value = 0.8;

    this.chorusLfo = ctx.createOscillator();
    this.chorusLfo.type = 'sine';
    this.chorusLfo.frequency.value = 0.55;
    const chorusDepthL = ctx.createGain();
    const chorusDepthR = ctx.createGain();
    chorusDepthL.gain.value = 0.0038;
    chorusDepthR.gain.value = -0.0038;
    this.chorusLfo.connect(chorusDepthL);
    this.chorusLfo.connect(chorusDepthR);
    chorusDepthL.connect(this.chorusDelayL.delayTime);
    chorusDepthR.connect(this.chorusDelayR.delayTime);
    this.chorusLfo.start();

    const chorusOut = ctx.createGain();
    this.chorusOut = chorusOut;
    this.voiceBus.connect(this.chorusDry);
    this.chorusDry.connect(chorusOut);

    this.voiceBus.connect(this.chorusDelayL);
    this.voiceBus.connect(this.chorusDelayR);
    this.chorusDelayL.connect(chorusPanL);
    this.chorusDelayR.connect(chorusPanR);
    chorusPanL.connect(this.chorusWet);
    chorusPanR.connect(this.chorusWet);
    this.chorusWet.connect(chorusOut);

    // Warm Tape-Filtered Delay
    this.delayDry = ctx.createGain();
    this.delayWet = ctx.createGain();
    this.delayNode = ctx.createDelay(1.5);
    this.delayFeedback = ctx.createGain();
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 3600;
    this.delayFilter = delayFilter;

    const delayOut = ctx.createGain();
    this.delayOut = delayOut;
    chorusOut.connect(this.delayDry);
    this.delayDry.connect(delayOut);

    chorusOut.connect(this.delayNode);
    this.delayNode.connect(delayFilter);
    delayFilter.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayNode);
    delayFilter.connect(this.delayWet);
    this.delayWet.connect(delayOut);

    // Master Volume -> Soft Limiter -> Destination
    this.masterGain = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4.5;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.12;

    delayOut.connect(this.masterGain);
    this.masterGain.connect(limiter);
    limiter.connect(ctx.destination);

    // Stereo L/R Output Metering Tap (zero-latency sidechain, never alters audio path)
    const meterSplitter = ctx.createChannelSplitter(2);
    this.analyserL = ctx.createAnalyser();
    this.analyserR = ctx.createAnalyser();
    this.analyserL.fftSize = 256;
    this.analyserR.fftSize = 256;
    limiter.connect(meterSplitter);
    meterSplitter.connect(this.analyserL, 0);
    meterSplitter.connect(this.analyserR, 1);

    this.applyMasterEffects();
    this.startModulationLoop();

    return ctx;
  }

  private loadAsm2Worklet(ctx: AudioContext): void {
    if (this.workletReady || this.workletLoading || !ctx.audioWorklet) return;
    this.workletLoading = true;
    try {
      const blob = new Blob([ASM2_FILTER_WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      ctx.audioWorklet
        .addModule(url)
        .then(() => {
          this.workletReady = true;
          this.workletLoading = false;
          URL.revokeObjectURL(url);
          // Pre-allocate pool of AudioWorkletNodes once so noteOn NEVER constructs one!
          for (let i = 0; i < this.maxPolyphony + 2; i++) {
            const node = new AudioWorkletNode(ctx, ASM2_FILTER_PROCESSOR_NAME, {
              numberOfInputs: 1,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            });
            this.filterPool.push(node);
          }
        })
        .catch(() => {
          this.workletLoading = false;
          URL.revokeObjectURL(url);
        });
    } catch {
      this.workletLoading = false;
    }
  }

  private acquireAsm2Filter(cutoff: number): AudioWorkletNode | null {
    if (!this.workletReady || !this.ctx) return null;
    const node = this.filterPool.pop();
    if (node) {
      node.port.postMessage({ type: 'reset', cutoff });
      return node;
    }
    // Safety fallback if pool temporarily depleted
    return new AudioWorkletNode(this.ctx, ASM2_FILTER_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
  }

  private releaseAsm2Filter(node: AudioWorkletNode | null): void {
    if (!node) return;
    try {
      node.disconnect();
      // Reset internal filter & DC-blocker state immediately while disconnected in pool
      node.port.postMessage({ type: 'reset' });
    } catch {
      // ignore
    }
    if (this.filterPool.length < this.maxPolyphony + 2) {
      this.filterPool.push(node);
    }
  }

  private loadPwmOscWorklet(ctx: AudioContext): void {
    if (this.pwmWorkletReady || this.pwmWorkletLoading || !ctx.audioWorklet) return;
    this.pwmWorkletLoading = true;
    try {
      const blob = new Blob([PWM_OSC_WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      ctx.audioWorklet
        .addModule(url)
        .then(() => {
          this.pwmWorkletReady = true;
          this.pwmWorkletLoading = false;
          URL.revokeObjectURL(url);
          const poolSize = this.maxPolyphony * 2 + 4;
          for (let i = 0; i < poolSize; i++) {
            const node = new AudioWorkletNode(ctx, PWM_OSC_PROCESSOR_NAME, {
              numberOfInputs: 0,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            });
            this.pwmOscPool.push(node);
          }
        })
        .catch(() => {
          this.pwmWorkletLoading = false;
          URL.revokeObjectURL(url);
        });
    } catch {
      this.pwmWorkletLoading = false;
    }
  }

  private acquirePwmOsc(pw: number, unisonCents: number, panWidth: number): AudioWorkletNode | null {
    if (!this.pwmWorkletReady || !this.ctx) return null;
    const node = this.pwmOscPool.pop();
    if (node) {
      node.port.postMessage({ type: 'reset', pw, unisonCents, panWidth });
      return node;
    }
    const created = new AudioWorkletNode(this.ctx, PWM_OSC_PROCESSOR_NAME, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    created.port.postMessage({ type: 'reset', pw, unisonCents, panWidth });
    return created;
  }

  private releasePwmOsc(node: AudioWorkletNode | null): void {
    if (!node) return;
    try {
      node.disconnect();
    } catch {
      // ignore
    }
    const maxPool = this.maxPolyphony * 2 + 4;
    if (this.pwmOscPool.length < maxPool) {
      this.pwmOscPool.push(node);
    }
  }

  private filterTypeToTopology(type: FilterParams['type']): number {
    if (type === 'svf') return 0;
    if (type === 'ladder') return 1;
    return 2; // dual (SVF -> Ladder)
  }

  public getLiveTelemetry(): LiveTelemetry {
    if (nativeBridge.isNativePlugin()) {
      return nativeBridge.getTelemetry();
    }
    if (this.ctx && this.ctx.state === 'running' && this.analyserL && this.analyserR) {
      this.analyserL.getFloatTimeDomainData(this.meterBufL);
      this.analyserR.getFloatTimeDomainData(this.meterBufR);
      let sumL = 0;
      let sumR = 0;
      let peakL = 0;
      let peakR = 0;
      const len = this.meterBufL.length;
      for (let i = 0; i < len; i++) {
        const sL = this.meterBufL[i];
        const sR = this.meterBufR[i];
        sumL += sL * sL;
        sumR += sR * sR;
        const aL = sL < 0 ? -sL : sL;
        const aR = sR < 0 ? -sR : sR;
        if (aL > peakL) peakL = aL;
        if (aR > peakR) peakR = aR;
      }
      const rmsL = Math.sqrt(sumL / len);
      const rmsR = Math.sqrt(sumR / len);
      const lvlL = Math.min(1.5, rmsL * 0.92 + peakL * 0.35);
      const lvlR = Math.min(1.5, rmsR * 0.92 + peakR * 0.35);
      this.telemetry.levelL = lvlL < 0.0005 ? 0 : lvlL;
      this.telemetry.levelR = lvlR < 0.0005 ? 0 : lvlR;
    } else {
      this.telemetry.levelL = 0;
      this.telemetry.levelR = 0;
    }
    return this.telemetry;
  }

  public updatePatch(newPatch: SynthPatch): void {
    const prevPatch = this.patch;
    this.patch = newPatch;
    this.rebuildActiveModCache();

    if (nativeBridge.isNativePlugin()) {
      nativeBridge.sendPatch(newPatch);
      return;
    }

    if (!this.ctx) return;

    // Update analog-irregular PeriodicWaves on held voices when drift tier changes
    const nextTier = this.getDriftTier(newPatch.master.analogDrift);
    if (nextTier !== this.lastDriftTier) {
      this.lastDriftTier = nextTier;
      for (const v of this.voices) {
        if (v.isStopping) continue;
        for (const o of v.osc1.nodes) this.applyWaveToOsc(o, v.osc1.waveform, nextTier);
        for (const o of v.osc2.nodes) this.applyWaveToOsc(o, v.osc2.waveform, nextTier);
      }
    }

    // Live per-oscillator waveform, noise flavor, or 2-voice Unison changes on held voices (smooth click-free crossfade!)
    const prevNoise1 = prevPatch.osc1.noiseType ?? 'white';
    const nextNoise1 = newPatch.osc1.noiseType ?? 'white';
    if (
      prevPatch.osc1.waveform !== newPatch.osc1.waveform ||
      prevPatch.osc1.unison !== newPatch.osc1.unison ||
      (newPatch.osc1.waveform === 'noise' && prevNoise1 !== nextNoise1)
    ) {
      for (const v of this.voices) {
        if (v.isStopping) continue;
        this.rebuildOscBank(
          v,
          1,
          newPatch.osc1.waveform,
          nextNoise1,
          newPatch.osc1.unison,
          newPatch.osc1.spread,
          newPatch.osc1.pulseWidth ?? 50
        );
      }
    }
    const prevNoise2 = prevPatch.osc2.noiseType ?? 'white';
    const nextNoise2 = newPatch.osc2.noiseType ?? 'white';
    if (
      prevPatch.osc2.waveform !== newPatch.osc2.waveform ||
      prevPatch.osc2.unison !== newPatch.osc2.unison ||
      (newPatch.osc2.waveform === 'noise' && prevNoise2 !== nextNoise2)
    ) {
      for (const v of this.voices) {
        if (v.isStopping) continue;
        this.rebuildOscBank(
          v,
          2,
          newPatch.osc2.waveform,
          nextNoise2,
          newPatch.osc2.unison,
          newPatch.osc2.spread,
          newPatch.osc2.pulseWidth ?? 50
        );
      }
    }

    // Live filter topology change
    if (prevPatch.filter.type !== newPatch.filter.type) {
      const topo = this.filterTypeToTopology(newPatch.filter.type);
      for (const v of this.voices) {
        if (v.isStopping) continue;
        if (v.asm2Filter) {
          const topoParam = v.asm2Filter.parameters.get('topology');
          if (topoParam) topoParam.value = topo;
        } else if (v.fallbackFilter) {
          this.configureFallbackFilter(v.fallbackFilter, newPatch.filter);
        }
      }
    }

    this.applyMasterEffects();
  }

  private applyMasterEffects(): void {
    if (
      !this.ctx ||
      !this.masterGain ||
      !this.chorusDry ||
      !this.chorusWet ||
      !this.delayDry ||
      !this.delayWet ||
      !this.delayNode ||
      !this.delayFeedback
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const m = this.patch.master;

    this.masterGain.gain.setTargetAtTime(m.volume * 0.85, now, 0.02);
    this.chorusDry.gain.setTargetAtTime(1 - m.chorusMix * 0.35, now, 0.025);
    this.chorusWet.gain.setTargetAtTime(m.chorusMix * 0.65, now, 0.025);

    this.delayDry.gain.setTargetAtTime(1, now, 0.025);
    this.delayWet.gain.setTargetAtTime(m.delayMix, now, 0.025);
    let targetDelayTime = m.delayTime;
    if (m.delaySync) {
      const div: DelaySyncDivision = m.delaySyncDivision ?? '1/8D';
      const beats = DELAY_DIVISION_BEATS[div] ?? 0.75;
      targetDelayTime = (60 / Math.max(40, this.seqBpm)) * beats;
    }
    this.delayNode.delayTime.setTargetAtTime(
      Math.max(0.04, Math.min(1.45, targetDelayTime)),
      now,
      0.045
    );
    this.delayFeedback.gain.setTargetAtTime(Math.max(0, Math.min(0.84, m.delayFeedback)), now, 0.025);
  }

  public setPitchBend(value: number): void {
    this.pitchBend = Math.max(-1, Math.min(1, value));
  }

  public setModWheel(value: number): void {
    this.modWheel = Math.max(0, Math.min(1, value));
  }

  private createOscBank(
    ctx: AudioContext,
    waveform: OscWaveform,
    noiseType: NoiseType,
    isUnison: boolean,
    spreadPct: number,
    startTime: number,
    baseFreq: number,
    pulseWidthPct = 50
  ): OscBank {
    const output = ctx.createGain();
    output.gain.setValueAtTime(1, startTime);
    const nodes: OscillatorNode[] = [];
    const noiseNodes: AudioBufferSourceNode[] = [];
    const panners: StereoPannerNode[] = [];
    const ratios: number[] = [];
    const driftNorm = Math.max(0, Math.min(1.35, this.patch.master.analogDrift / 100));
    const driftTier = this.getDriftTier(this.patch.master.analogDrift);
    const spreadNorm = Math.max(0, Math.min(1, spreadPct / 100));
    const initPw = Math.max(0.05, Math.min(0.95, pulseWidthPct / 100));

    let pwmNode: AudioWorkletNode | null = null;
    let lastPwStep = -1;
    let sideGainL: GainNode | null = null;
    let sideGainR: GainNode | null = null;
    const centerGain = ctx.createGain();

    if (waveform === 'square' && this.pwmWorkletReady) {
      const unisonCents = 2.5 + spreadNorm * 37.5 + driftNorm * 4.2;
      const panWidth = 0.14 + spreadNorm * 0.74;
      pwmNode = this.acquirePwmOsc(initPw, unisonCents, panWidth);
      if (pwmNode) {
        const pFreq = pwmNode.parameters.get('frequency');
        const pPw = pwmNode.parameters.get('pulseWidth');
        const pUni = pwmNode.parameters.get('unison');
        const pDet = pwmNode.parameters.get('unisonCents');
        const pPan = pwmNode.parameters.get('panWidth');
        const pDrift = pwmNode.parameters.get('drift');
        if (pFreq) {
          pFreq.cancelScheduledValues(ctx.currentTime);
          pFreq.setValueAtTime(baseFreq, startTime);
        }
        if (pPw) pPw.value = initPw;
        if (pUni) pUni.value = isUnison ? 1 : 0;
        if (pDet) pDet.value = unisonCents;
        if (pPan) pPan.value = panWidth;
        if (pDrift) pDrift.value = driftNorm;
        pwmNode.connect(output);
      }
    }

    if (pwmNode) {
      // Handled completely by pooled stereo PolyBLEP PWM worklet
    } else if (waveform === 'noise' && this.noiseBuffers) {
      const buf = this.noiseBuffers[noiseType] ?? this.noiseBuffers.white;
      if (isUnison) {
        const panWidth = 0.22 + spreadNorm * 0.72;
        sideGainL = ctx.createGain();
        sideGainL.gain.value = 0.72;
        const panL = ctx.createStereoPanner();
        panL.pan.value = -panWidth;
        sideGainL.connect(panL);
        panL.connect(output);

        sideGainR = ctx.createGain();
        sideGainR.gain.value = 0.72;
        const panR = ctx.createStereoPanner();
        panR.pan.value = panWidth;
        sideGainR.connect(panR);
        panR.connect(output);

        centerGain.gain.value = 0;
        panners.push(panL, panR);

        const unisonRatios = [-1, 1];
        for (let i = 0; i < 2; i++) {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const rate = this.computeNoisePlaybackRate(noiseType, baseFreq, unisonRatios[i] * (4 + spreadNorm * 40));
          src.playbackRate.setValueAtTime(rate, startTime);
          if (i === 0) src.connect(sideGainL);
          else src.connect(sideGainR);
          src.start(startTime, Math.random() * 3.5);
          noiseNodes.push(src);
          ratios.push(unisonRatios[i]);
        }
      } else {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.playbackRate.setValueAtTime(this.computeNoisePlaybackRate(noiseType, baseFreq, 0), startTime);
        centerGain.gain.value = 0.92;
        src.connect(centerGain);
        centerGain.connect(output);
        src.start(startTime, Math.random() * 3.5);
        noiseNodes.push(src);
        ratios.push(0);
      }
    } else if (waveform === 'supersaw') {
      // Ultra-lean 5-oscillator supersaw using only 3 GainNodes + 2 StereoPanners
      const panWidth = isUnison ? 0.45 + spreadNorm * 0.5 : 0.35 + spreadNorm * 0.4;
      sideGainL = ctx.createGain();
      sideGainL.gain.value = isUnison ? 0.34 : 0.3;
      const panL = ctx.createStereoPanner();
      panL.pan.value = -panWidth;
      sideGainL.connect(panL);
      panL.connect(output);

      sideGainR = ctx.createGain();
      sideGainR.gain.value = isUnison ? 0.34 : 0.3;
      const panR = ctx.createStereoPanner();
      panR.pan.value = panWidth;
      sideGainR.connect(panR);
      panR.connect(output);

      centerGain.gain.value = 0.5;
      centerGain.connect(output);
      panners.push(panL, panR);

      for (let i = 0; i < SUPERSAW_RATIOS.length; i++) {
        const osc = ctx.createOscillator();
        this.applyWaveToOsc(osc, waveform, driftTier);
        osc.frequency.setValueAtTime(baseFreq, startTime);
        if (i < 2) osc.connect(sideGainL);
        else if (i > 2) osc.connect(sideGainR);
        else osc.connect(centerGain);
        osc.start(startTime);
        nodes.push(osc);
        ratios.push(SUPERSAW_RATIOS[i]);
      }
    } else if (isUnison) {
      // Dedicated 2-voice stereo analog Unison (Left + Right detuned pair controlled by Spread)
      const panWidth = 0.14 + spreadNorm * 0.74;
      sideGainL = ctx.createGain();
      sideGainL.gain.value = 0.62;
      const panL = ctx.createStereoPanner();
      panL.pan.value = -panWidth;
      sideGainL.connect(panL);
      panL.connect(output);

      sideGainR = ctx.createGain();
      sideGainR.gain.value = 0.62;
      const panR = ctx.createStereoPanner();
      panR.pan.value = panWidth;
      sideGainR.connect(panR);
      panR.connect(output);

      centerGain.gain.value = 0;
      panners.push(panL, panR);

      const unisonRatios = [-1, 1];
      const pwStep = Math.max(0, Math.min(32, Math.round(((initPw - 0.05) / 0.9) * 32)));
      for (let i = 0; i < 2; i++) {
        const osc = ctx.createOscillator();
        if (waveform === 'square' && this.pwmFallbackWaves && Math.abs(initPw - 0.5) > 0.01) {
          osc.setPeriodicWave(this.pwmFallbackWaves[pwStep]);
          lastPwStep = pwStep;
        } else {
          this.applyWaveToOsc(osc, waveform, driftTier);
        }
        osc.frequency.setValueAtTime(baseFreq, startTime);
        if (i === 0) osc.connect(sideGainL);
        else osc.connect(sideGainR);
        osc.start(startTime);
        nodes.push(osc);
        ratios.push(unisonRatios[i]);
      }
    } else {
      const osc = ctx.createOscillator();
      const pwStep = Math.max(0, Math.min(32, Math.round(((initPw - 0.05) / 0.9) * 32)));
      if (waveform === 'square' && this.pwmFallbackWaves && Math.abs(initPw - 0.5) > 0.01) {
        osc.setPeriodicWave(this.pwmFallbackWaves[pwStep]);
        lastPwStep = pwStep;
      } else {
        this.applyWaveToOsc(osc, waveform, driftTier);
      }
      osc.frequency.setValueAtTime(baseFreq, startTime);
      centerGain.gain.value = 0.85;
      osc.connect(centerGain);
      centerGain.connect(output);
      osc.start(startTime);
      nodes.push(osc);
      ratios.push(0);
    }

    return {
      nodes,
      noiseNodes,
      pwmNode,
      lastPwStep,
      sideGainL,
      sideGainR,
      centerGain,
      panners,
      ratios,
      waveform,
      noiseType,
      isUnison,
      output,
    };
  }

  private rebuildOscBank(
    voice: ActiveVoice,
    oscIdx: 1 | 2,
    newWaveform: OscWaveform,
    newNoiseType: NoiseType,
    isUnison: boolean,
    spreadPct: number,
    pulseWidthPct = 50
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const oldBank = oscIdx === 1 ? voice.osc1 : voice.osc2;

    // Click-free 14ms linear crossfade out on old oscillator bank
    safeCancelAndHold(oldBank.output.gain, now);
    oldBank.output.gain.linearRampToValueAtTime(0.0001, now + 0.014);
    window.setTimeout(() => {
      for (const o of oldBank.nodes) {
        try {
          o.stop();
          o.disconnect();
        } catch {
          // ignore
        }
      }
      for (const n of oldBank.noiseNodes) {
        try {
          n.stop();
          n.disconnect();
        } catch {
          // ignore
        }
      }
      if (oldBank.pwmNode) {
        this.releasePwmOsc(oldBank.pwmNode);
        oldBank.pwmNode = null;
      }
      try {
        oldBank.sideGainL?.disconnect();
        oldBank.sideGainR?.disconnect();
        oldBank.centerGain.disconnect();
        for (const p of oldBank.panners) p.disconnect();
        oldBank.output.disconnect();
      } catch {
        // ignore
      }
    }, 36);

    // Click-free 14ms fade in on new oscillator bank at exact transposed oscillator pitch
    const oscParams = oscIdx === 1 ? this.patch.osc1 : this.patch.osc2;
    const slopCents =
      (oscIdx === 1 ? voice.slopOsc1Cents : voice.slopOsc2Cents) *
      (this.patch.master.analogDrift / 100);
    const bankFreq = this.computeBaseOscFreq(voice.currentFreq, oscParams, slopCents);
    const newBank = this.createOscBank(
      this.ctx,
      newWaveform,
      newNoiseType,
      isUnison,
      spreadPct,
      now,
      bankFreq,
      pulseWidthPct
    );
    newBank.output.gain.setValueAtTime(0.0001, now);
    newBank.output.gain.linearRampToValueAtTime(1, now + 0.014);

    if (oscIdx === 1) {
      newBank.output.connect(voice.osc1Gain);
      newBank.output.connect(voice.ringModMult);
      voice.osc1 = newBank;
    } else {
      newBank.output.connect(voice.osc2Gain);
      newBank.output.connect(voice.ringModMult.gain);
      voice.osc2 = newBank;
    }
  }

  private computeBaseOscFreq(noteFreq: number, osc: OscParams, extraCents = 0): number {
    const semis =
      osc.octave * 12 +
      osc.semitone +
      this.pitchBend * 2 +
      (osc.fine + extraCents) / 100;
    return Math.max(16, Math.min(18000, noteFreq * Math.pow(2, semis / 12)));
  }

  private snapBankFrequency(
    bank: OscBank,
    freq: number,
    time: number,
    cancelExisting: boolean
  ): void {
    if (bank.pwmNode) {
      const pFreq = bank.pwmNode.parameters.get('frequency');
      if (pFreq) {
        if (cancelExisting) {
          pFreq.cancelScheduledValues(time);
        }
        pFreq.setValueAtTime(freq, time);
      }
    }
    for (let i = 0; i < bank.nodes.length; i++) {
      const osc = bank.nodes[i];
      if (cancelExisting) {
        osc.frequency.cancelScheduledValues(time);
      }
      osc.frequency.setValueAtTime(freq, time);
    }
    for (let i = 0; i < bank.noiseNodes.length; i++) {
      const src = bank.noiseNodes[i];
      if (cancelExisting) {
        src.playbackRate.cancelScheduledValues(time);
      }
      src.playbackRate.setValueAtTime(
        this.computeNoisePlaybackRate(bank.noiseType, freq, 0),
        time
      );
    }
  }

  private configureFallbackFilter(filter: BiquadFilterNode, params: FilterParams): void {
    if (params.type === 'svf') {
      if (params.morph < 0.5) filter.type = 'lowpass';
      else if (params.morph < 1.5) filter.type = 'bandpass';
      else if (params.morph < 2.5) filter.type = 'highpass';
      else filter.type = 'notch';
    } else {
      filter.type = 'lowpass';
    }
  }

  private triggerVcaEnvelope(
    vca: GainNode,
    declickGain: GainNode,
    ctxNow: number,
    startTime: number,
    peakAmp: number,
    isFreshVoice: boolean
  ): void {
    const e1 = this.patch.env1;
    const attack1 = Math.max(0.004, e1.attack);
    const decay1 = Math.max(0.008, e1.decay);
    const sustainLevel = Math.max(0, peakAmp * e1.sustain);

    // True analog RC exponential attack & decay + 4ms click-free micro fade-in:
    // Starts at exact 0.0 (never 1.0 before lookahead startTime!) and is guaranteed C0 continuous.
    if (isFreshVoice) {
      vca.gain.setValueAtTime(0, ctxNow);
      vca.gain.setValueAtTime(0, startTime);
      declickGain.gain.setValueAtTime(0, ctxNow);
      declickGain.gain.setValueAtTime(0, startTime);
      declickGain.gain.linearRampToValueAtTime(1, startTime + 0.004);
    } else {
      safeCancelAndHold(vca.gain, startTime);
      safeCancelAndHold(declickGain.gain, startTime);
      declickGain.gain.linearRampToValueAtTime(1, startTime + 0.004);
    }
    // Half-steepness RC exponential curvature: k_A = 1.675, k_D = 2.5
    // Calibrated targets ensure exact peakAmp at t=attack1 and exact sustainLevel at t=attack1+decay1
    const attackTarget = Math.max(0.001, peakAmp * 1.2305); // 1 / (1 - e^-1.675)
    const attackTau = Math.max(0.002, attack1 / 1.675);
    const decayTau = Math.max(0.0025, decay1 / 2.5);
    const decayUndershoot = sustainLevel - Math.max(0, peakAmp - sustainLevel) * 0.089425; // e^-2.5 / (1 - e^-2.5)
    const decayEndTime = startTime + attack1 + decay1;

    vca.gain.setTargetAtTime(attackTarget, startTime, attackTau);
    vca.gain.setTargetAtTime(decayUndershoot, startTime + attack1, decayTau);
    if (isFreshVoice) {
      vca.gain.setValueAtTime(sustainLevel, decayEndTime);
    } else {
      vca.gain.setTargetAtTime(sustainLevel, decayEndTime, 0.004);
    }
  }

  public noteOn(
    midiNote: number,
    velocity = 100,
    options?: {
      time?: number;
      isSeqVoice?: boolean;
      slide?: boolean;
      slideTime?: number;
      accent?: boolean;
      cutoffLockOffset?: number;
    }
  ): number {
    if (nativeBridge.isNativePlugin()) {
      nativeBridge.sendNoteOn(midiNote, velocity);
      return 0;
    }
    const ctx = this.initAudio();
    const startTime = Math.max(ctx.currentTime, options?.time ?? ctx.currentTime);
    const velNorm = Math.max(0.05, Math.min(1, velocity / 127));
    const isSeq = options?.isSeqVoice ?? false;
    const slide = options?.slide ?? false;
    const rawSlideTime = options?.slideTime ?? DEFAULT_STEP_SLIDE_TIME;
    const clampedSlideTime = Math.max(MIN_STEP_SLIDE_TIME, Math.min(MAX_STEP_SLIDE_TIME, rawSlideTime));
    const accent = options?.accent ?? false;
    const cutoffLock = (options?.cutoffLockOffset ?? 0) / 100;
    const globalLegato = this.patch.master.legato;
    const isMono = this.patch.master.polyMode === 'mono';
    const targetFreq = midiToFreq(midiNote);

    // Seamless Glitch-Free Mono / Legato / Slide voice reuse:
    // Reuses the active voice continuously without resetting filter state or causing zero-crossing clicks!
    if ((isMono || globalLegato || slide) && this.voices.length > 0) {
      const liveVoices = this.voices.filter((v) => !v.isStopping);
      const isVoiceAliveAt = (v: ActiveVoice): boolean => {
        if (!v.released) return true;
        if (v.scheduledRetriggers.length > 0) return true;
        const lastRel =
          v.scheduledReleases.length > 0
            ? v.scheduledReleases[v.scheduledReleases.length - 1]
            : v.pendingReleaseTime;
        return lastRel !== null && startTime < lastRel + 0.2;
      };

      let existing: ActiveVoice | undefined;
      if (isSeq && this.seqLastHeldVoiceId !== null) {
        existing = liveVoices.find((v) => v.id === this.seqLastHeldVoiceId);
      }
      if (!existing) {
        const pool = isMono
          ? liveVoices
          : liveVoices.filter((v) => (isSeq ? v.isSeqVoice : !v.isSeqVoice));
        for (let i = pool.length - 1; i >= 0; i--) {
          if (isVoiceAliveAt(pool[i])) {
            existing = pool[i];
            break;
          }
        }
        if (!existing && isMono) {
          existing = liveVoices[liveVoices.length - 1];
        }
      }

      if (existing && (isMono || globalLegato || slide)) {
        const lastScheduledTrig =
          existing.scheduledRetriggers.length > 0
            ? existing.scheduledRetriggers[existing.scheduledRetriggers.length - 1].time
            : existing.startTime;
        const lastScheduledRel =
          existing.scheduledReleases.length > 0
            ? existing.scheduledReleases[existing.scheduledReleases.length - 1]
            : existing.pendingReleaseTime;
        const hasPendingTrigAfterRel =
          existing.scheduledRetriggers.length > 0 &&
          (lastScheduledRel === null || lastScheduledTrig >= lastScheduledRel);
        const wasStillHeld =
          ((!existing.released || hasPendingTrigAfterRel) &&
            (lastScheduledRel === null || lastScheduledTrig >= lastScheduledRel)) ||
          (lastScheduledRel !== null && startTime <= lastScheduledRel + 0.004);
        const legatoActive = wasStillHeld && (slide || globalLegato || isMono);

        // Cancel pending disposal timeout so reused voice stays alive cleanly
        if (existing.stopTimeout) {
          clearTimeout(existing.stopTimeout);
          existing.stopTimeout = undefined;
        }

        // If extra voices linger after switching from Poly -> Mono, fade them out gently
        if (isMono && this.voices.length > 1) {
          for (const v of [...this.voices]) {
            if (v.id !== existing.id) {
              this.forceStopVoice(v, startTime);
            }
          }
        }

        if (!existing.heldNotes.includes(midiNote)) {
          existing.heldNotes.push(midiNote);
        }

        const skipEnv1 = wasStillHeld && (slide || (legatoActive && this.patch.env1.legato));
        const skipEnv2 = wasStillHeld && (slide || (legatoActive && this.patch.env2.legato));
        const skipPitchEnv = wasStillHeld && (slide || (legatoActive && this.patch.pitchEnv.legato));
        const peakAmp = Math.min(1.25, velNorm * (accent ? 1.25 : 1.0));
        const stepGlideSec = slide ? clampedSlideTime : 0;
        const effectiveGlide = stepGlideSec > 0 ? stepGlideSec : this.patch.master.glide;
        const shouldGlidePitch = effectiveGlide > 0.002;

        // Cancel any previously scheduled future releases that fall at or after this new event
        const hadFutureReleaseAtOrAfter =
          lastScheduledRel !== null && lastScheduledRel >= startTime - 0.004;
        existing.scheduledReleases = existing.scheduledReleases.filter(
          (t) => t < startTime - 0.004
        );
        if (existing.pendingReleaseTime !== null && existing.pendingReleaseTime >= startTime - 0.004) {
          existing.pendingReleaseTime = null;
        }

        // Schedule continuous AudioParam VCA transition at exact startTime (never snaps, NEVER bleeds!)
        if (!skipEnv1) {
          this.triggerVcaEnvelope(existing.vca, existing.declickGain, ctx.currentTime, startTime, peakAmp, false);
          existing.fadeOutStartTime = Number.POSITIVE_INFINITY;
        } else if (hadFutureReleaseAtOrAfter) {
          // A future release was previously scheduled at or right before startTime; cancel only that release
          // and continue decaying naturally to exact sustain (0.0 when sustain === 0 — ZERO floor bleed!).
          if (startTime < existing.fadeOutStartTime) {
            safeCancelAndHold(existing.declickGain.gain, startTime);
            existing.fadeOutStartTime = Number.POSITIVE_INFINITY;
          }
          safeCancelAndHold(existing.vca.gain, startTime);
          const exactSustain = Math.max(0, peakAmp * this.patch.env1.sustain);
          const decayTau = Math.max(0.0025, Math.max(0.008, this.patch.env1.decay) / 2.5);
          existing.vca.gain.setTargetAtTime(exactSustain, startTime, decayTau);
        }
        // Else (tied / already held with no pending release): leave existing vca & declickGain untouched
        // so short-decay envelopes stay at exact 0.0 with zero bleed!

        const isFutureSchedule = startTime > ctx.currentTime + 0.008;

        // When Glide is 0 (and not a Slide step), snap oscillator frequency at exact startTime
        // so there is ZERO pitch glide or latency before the next modulation tick!
        if (!shouldGlidePitch) {
          const driftNorm = this.patch.master.analogDrift / 100;
          const pe = this.patch.pitchEnv;
          const applyFastPe = !skipPitchEnv && Math.abs(pe.amount) > 0.05 && pe.attack <= 0.008;
          const peMult = applyFastPe ? Math.pow(2, pe.amount / 12) : 1;
          const f1 =
            this.computeBaseOscFreq(targetFreq, this.patch.osc1, existing.slopOsc1Cents * driftNorm) *
            (pe.target === 'both' || pe.target === 'osc1' ? peMult : 1);
          const f2 =
            this.computeBaseOscFreq(targetFreq, this.patch.osc2, existing.slopOsc2Cents * driftNorm) *
            (pe.target === 'both' || pe.target === 'osc2' ? peMult : 1);
          this.snapBankFrequency(existing.osc1, Math.max(16, Math.min(18000, f1)), startTime, !isFutureSchedule);
          this.snapBankFrequency(existing.osc2, Math.max(16, Math.min(18000, f2)), startTime, !isFutureSchedule);
        }

        if (isFutureSchedule) {
          // Queue JS modulation state change so currently playing step isn't overwritten prematurely!
          existing.scheduledRetriggers.push({
            time: startTime,
            note: midiNote,
            targetFreq,
            velocity: velNorm,
            cutoffLockOffset: cutoffLock,
            accentBoost: accent ? 0.35 : 0,
            skipEnv1,
            skipEnv2,
            skipPitchEnv,
            snapFreq: !shouldGlidePitch,
            stepGlideSec,
          });
        } else {
          existing.released = false;
          existing.releaseTime = null;
          existing.pendingReleaseTime = null;
          existing.note = midiNote;
          existing.targetFreq = targetFreq;
          existing.stepGlideSec = stepGlideSec;
          if (!shouldGlidePitch) {
            existing.currentFreq = targetFreq;
            const pLog = Math.log2(Math.max(16, targetFreq));
            existing.glideStartPitch = pLog;
            existing.glideTargetPitch = pLog;
            existing.glideProgress = 1;
          } else {
            existing.glideStartPitch = Math.log2(Math.max(16, existing.currentFreq));
            existing.glideTargetPitch = Math.log2(Math.max(16, targetFreq));
            existing.glideProgress = 0;
          }
          existing.velocity = velNorm;
          existing.cutoffLockOffset = cutoffLock;
          existing.accentBoost = accent ? 0.35 : 0;
          if (!skipEnv1) existing.env1StartTime = startTime;
          if (!skipEnv2) existing.env2StartTime = startTime;
          if (!skipPitchEnv) existing.pitchEnvStartTime = startTime;
        }

        this.lastMonoFreq = targetFreq;
        return existing.id;
      }
    }

    // Voice stealing if exceeding polyphony (ignore voices already in 8ms fade-out)
    const activeVoices = this.voices.filter((v) => !v.isStopping);
    if (activeVoices.length >= this.maxPolyphony) {
      const oldest = activeVoices.find((v) => v.released) ?? activeVoices[0];
      if (oldest) {
        this.forceStopVoice(oldest, startTime);
      }
    }

    const stepGlideSec = slide ? clampedSlideTime : 0;
    const effectiveGlide = stepGlideSec > 0 ? stepGlideSec : this.patch.master.glide;
    const shouldGlide = effectiveGlide > 0.002;
    const startFreq = shouldGlide && this.lastMonoFreq ? this.lastMonoFreq : targetFreq;
    this.lastMonoFreq = targetFreq;

    // Pre-compute vintage component tolerance so sample 0 starts on exact target pitch (zero micro-glide!)
    const slopOsc1Cents = (Math.random() * 2 - 1) * 13;
    const slopOsc2Cents = (Math.random() * 2 - 1) * 13;
    const driftNorm = this.patch.master.analogDrift / 100;
    const initOsc1Freq = this.computeBaseOscFreq(startFreq, this.patch.osc1, slopOsc1Cents * driftNorm);
    const initOsc2Freq = this.computeBaseOscFreq(startFreq, this.patch.osc2, slopOsc2Cents * driftNorm);

    // Build voice graph (ZERO WaveShaperNodes, pooled AudioWorkletNode!)
    const osc1 = this.createOscBank(
      ctx,
      this.patch.osc1.waveform,
      this.patch.osc1.noiseType ?? 'white',
      this.patch.osc1.unison,
      this.patch.osc1.spread,
      startTime,
      initOsc1Freq,
      this.patch.osc1.pulseWidth ?? 50
    );
    const osc2 = this.createOscBank(
      ctx,
      this.patch.osc2.waveform,
      this.patch.osc2.noiseType ?? 'white',
      this.patch.osc2.unison,
      this.patch.osc2.spread,
      startTime,
      initOsc2Freq,
      this.patch.osc2.pulseWidth ?? 50
    );

    const osc1Gain = ctx.createGain();
    const osc2Gain = ctx.createGain();
    osc1Gain.gain.setValueAtTime(this.patch.osc1.level * 0.5, startTime);
    osc2Gain.gain.setValueAtTime(this.patch.osc2.level * 0.5, startTime);

    osc1.output.connect(osc1Gain);
    osc2.output.connect(osc2Gain);

    // True 4-Quadrant Ring Modulation: OSC 1 * OSC 2
    const ringModMult = ctx.createGain();
    ringModMult.gain.setValueAtTime(0, startTime);
    const ringModGain = ctx.createGain();
    ringModGain.gain.setValueAtTime(this.patch.master.ringModMix * 0.9, startTime);

    osc1.output.connect(ringModMult);
    osc2.output.connect(ringModMult.gain);
    ringModMult.connect(ringModGain);

    // Borrow pre-allocated ASM-2 Filter + Analog Drift Wave-Irregularity Worklet from pool
    const asm2Filter = this.acquireAsm2Filter(this.patch.filter.cutoff);
    let fallbackFilter: BiquadFilterNode | null = null;
    let filterOutNode: AudioNode;

    if (asm2Filter) {
      const pCut = asm2Filter.parameters.get('cutoff');
      const pRes = asm2Filter.parameters.get('resonance');
      const pMorph = asm2Filter.parameters.get('morph');
      const pTopo = asm2Filter.parameters.get('topology');
      const pDrv = asm2Filter.parameters.get('drive');
      const pDrift = asm2Filter.parameters.get('drift');
      if (pCut) pCut.value = this.patch.filter.cutoff;
      if (pRes) pRes.value = this.patch.filter.resonance;
      if (pMorph) pMorph.value = this.patch.filter.morph;
      if (pTopo) pTopo.value = this.filterTypeToTopology(this.patch.filter.type);
      if (pDrv) pDrv.value = this.patch.filter.drive / 100;
      if (pDrift) pDrift.value = this.patch.master.analogDrift / 100;

      osc1Gain.connect(asm2Filter);
      osc2Gain.connect(asm2Filter);
      ringModGain.connect(asm2Filter);
      filterOutNode = asm2Filter;
    } else {
      fallbackFilter = ctx.createBiquadFilter();
      this.configureFallbackFilter(fallbackFilter, this.patch.filter);
      fallbackFilter.frequency.setValueAtTime(this.patch.filter.cutoff, startTime);
      fallbackFilter.Q.setValueAtTime(0.5 + this.patch.filter.resonance * 14, startTime);
      osc1Gain.connect(fallbackFilter);
      osc2Gain.connect(fallbackFilter);
      ringModGain.connect(fallbackFilter);
      filterOutNode = fallbackFilter;
    }

    // VCA (ENV 1) + Dedicated Micro-Declick Gate + Mod Amp Gain + Stereo Panner
    const vca = ctx.createGain();
    const declickGain = ctx.createGain();
    const peakAmp = Math.min(1.25, velNorm * (accent ? 1.25 : 1.0));
    this.triggerVcaEnvelope(vca, declickGain, ctx.currentTime, startTime, peakAmp, true);

    const modAmpGain = ctx.createGain();
    modAmpGain.gain.setValueAtTime(1, startTime);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(0, startTime);

    filterOutNode.connect(vca);
    vca.connect(declickGain);
    declickGain.connect(modAmpGain);
    modAmpGain.connect(panner);
    panner.connect(this.voiceBus!);

    // Set immediate initial pitch envelope frequency if attack is very fast
    const pe = this.patch.pitchEnv;
    if (Math.abs(pe.amount) > 0.05 && pe.attack <= 0.008) {
      const initMult = Math.pow(2, pe.amount / 12);
      if (pe.target === 'both' || pe.target === 'osc1') {
        const f1 = Math.max(16, Math.min(18000, initOsc1Freq * initMult));
        this.snapBankFrequency(osc1, f1, startTime, false);
      }
      if (pe.target === 'both' || pe.target === 'osc2') {
        const f2 = Math.max(16, Math.min(18000, initOsc2Freq * initMult));
        this.snapBankFrequency(osc2, f2, startTime, false);
      }
    }

    const startPitchLog = Math.log2(Math.max(16, startFreq));
    const targetPitchLog = Math.log2(Math.max(16, targetFreq));
    const voice: ActiveVoice = {
      id: this.nextVoiceId++,
      note: midiNote,
      heldNotes: [midiNote],
      targetFreq,
      currentFreq: startFreq,
      glideStartPitch: startPitchLog,
      glideTargetPitch: targetPitchLog,
      glideProgress: shouldGlide && Math.abs(startFreq - targetFreq) > 0.05 ? 0 : 1,
      stepGlideSec,
      velocity: velNorm,
      randomVal: Math.random() * 2 - 1,
      startTime,
      env1StartTime: startTime,
      env2StartTime: startTime,
      pitchEnvStartTime: startTime,
      releaseTime: null,
      released: false,
      isSeqVoice: isSeq,
      scheduledRetriggers: [],
      scheduledReleases: [],
      pendingReleaseTime: null,
      fadeOutStartTime: Number.POSITIVE_INFINITY,
      slopOsc1Cents,
      slopOsc2Cents,
      slopCutoffOct: (Math.random() * 2 - 1) * 0.22,
      slopPan: (Math.random() * 2 - 1) * 0.22,
      driftPhase1A: Math.random() * Math.PI * 2,
      driftPhase1B: Math.random() * Math.PI * 2,
      driftPhase2A: Math.random() * Math.PI * 2,
      driftPhase2B: Math.random() * Math.PI * 2,
      driftWalk1: (Math.random() * 2 - 1) * 0.4,
      driftWalk2: (Math.random() * 2 - 1) * 0.4,
      lfo1StartOffset: this.lfo1Phase,
      lfo2StartOffset: this.lfo2Phase,
      cutoffLockOffset: cutoffLock,
      accentBoost: accent ? 0.35 : 0,
      osc1,
      osc2,
      osc1Gain,
      osc2Gain,
      ringModMult,
      ringModGain,
      asm2Filter,
      fallbackFilter,
      vca,
      declickGain,
      modAmpGain,
      panner,
      disposeAfterTime: 0,
    };

    this.voices.push(voice);
    return voice.id;
  }

  public noteOff(midiNote: number, time?: number, onlySeq = false): void {
    if (nativeBridge.isNativePlugin()) {
      nativeBridge.sendNoteOff(midiNote);
      return;
    }
    if (!this.ctx) return;
    const now = time ?? this.ctx.currentTime;
    const rel = Math.max(0.012, this.patch.env1.release);

    for (const v of this.voices) {
      if (v.released || (onlySeq && !v.isSeqVoice)) continue;
      const idx = v.heldNotes.indexOf(midiNote);
      if (idx !== -1) {
        v.heldNotes.splice(idx, 1);
        if (v.heldNotes.length > 0) {
          // Return to previously held legato note (snap instantly if Glide is 0!)
          const prevNote = v.heldNotes[v.heldNotes.length - 1];
          const prevFreq = midiToFreq(prevNote);
          v.note = prevNote;
          v.targetFreq = prevFreq;
          v.stepGlideSec = 0;
          if (this.patch.master.glide <= 0.002) {
            v.currentFreq = prevFreq;
            const pLog = Math.log2(Math.max(16, prevFreq));
            v.glideStartPitch = pLog;
            v.glideTargetPitch = pLog;
            v.glideProgress = 1;
            const driftNorm = this.patch.master.analogDrift / 100;
            this.snapBankFrequency(
              v.osc1,
              this.computeBaseOscFreq(prevFreq, this.patch.osc1, v.slopOsc1Cents * driftNorm),
              now,
              true
            );
            this.snapBankFrequency(
              v.osc2,
              this.computeBaseOscFreq(prevFreq, this.patch.osc2, v.slopOsc2Cents * driftNorm),
              now,
              true
            );
          } else {
            v.glideStartPitch = Math.log2(Math.max(16, v.currentFreq));
            v.glideTargetPitch = Math.log2(Math.max(16, prevFreq));
            v.glideProgress = 0;
          }
          this.lastMonoFreq = prevFreq;
          continue;
        }
        this.releaseVoice(v, now, rel);
      } else if (v.note === midiNote) {
        this.releaseVoice(v, now, rel);
      }
    }
  }

  public releaseVoiceById(voiceId: number, time?: number): void {
    if (!this.ctx) return;
    const now = time ?? this.ctx.currentTime;
    const rel = Math.max(0.012, this.patch.env1.release);
    const v = this.voices.find((voice) => voice.id === voiceId);
    if (!v || v.isStopping) return;
    const hasQueuedTrigger = v.scheduledRetriggers.some((r) => r.time <= now + 0.002);
    if (!v.released || hasQueuedTrigger) {
      v.heldNotes = [];
      this.releaseVoice(v, now, rel);
    }
  }

  private scheduleVoiceDisposal(v: ActiveVoice): void {
    if (v.stopTimeout) {
      clearTimeout(v.stopTimeout);
      v.stopTimeout = undefined;
    }
    const audioNow = this.ctx?.currentTime ?? 0;
    const delayMs = Math.max(25, (v.disposeAfterTime - audioNow) * 1000);
    v.stopTimeout = window.setTimeout(() => {
      v.stopTimeout = undefined;
      const now = this.ctx?.currentTime ?? 0;
      const stillEnding =
        v.released || (v.pendingReleaseTime !== null && now >= v.pendingReleaseTime);
      if (!stillEnding) return;
      // Guarantee audio clock has strictly passed exact-zero fade-out before disconnecting!
      if (this.ctx && now < v.disposeAfterTime) {
        this.scheduleVoiceDisposal(v);
        return;
      }
      this.disposeVoice(v);
    }, delayMs);
  }

  private releaseVoice(v: ActiveVoice, releaseTime: number, relSec: number): void {
    if (v.stopTimeout) {
      clearTimeout(v.stopTimeout);
      v.stopTimeout = undefined;
    }
    const audioNow = this.ctx?.currentTime ?? 0;
    const safeReleaseTime = Math.max(audioNow, releaseTime);
    const isFutureRelease = safeReleaseTime > audioNow + 0.008;

    if (isFutureRelease) {
      v.scheduledReleases.push(safeReleaseTime);
      v.scheduledReleases.sort((a, b) => a - b);
      v.pendingReleaseTime = v.scheduledReleases[v.scheduledReleases.length - 1];
    } else {
      v.released = true;
      v.releaseTime = safeReleaseTime;
      v.pendingReleaseTime = null;
      v.scheduledReleases = [];
    }

    // 1. Exponential analog RC release toward exact 0.0 (k=2.6, half steepness; C0 continuous!)
    const relTau = Math.max(0.003, relSec / 2.6);
    safeCancelAndHold(v.vca.gain, safeReleaseTime);
    v.vca.gain.setTargetAtTime(0, safeReleaseTime, relTau);

    // 2. Guaranteed 8ms linear micro fade-out to exact 0.0 at the end of the exponential tail
    //    so disconnecting/stopping the voice NEVER cuts a non-zero sample (zero digital clicks!)
    const tailSec = Math.max(relTau * 6.2, relSec * 2.4);
    const fadeOutStart = Math.max(v.startTime + 0.006, safeReleaseTime + tailSec);
    const zeroTime = fadeOutStart + 0.008;
    v.fadeOutStartTime = fadeOutStart;

    if (typeof v.declickGain.gain.cancelAndHoldAtTime === 'function') {
      v.declickGain.gain.cancelAndHoldAtTime(fadeOutStart);
    } else {
      v.declickGain.gain.cancelScheduledValues(fadeOutStart);
      v.declickGain.gain.setValueAtTime(1, fadeOutStart);
    }
    v.declickGain.gain.linearRampToValueAtTime(0, zeroTime);

    // 3. Only dispose after at least 40ms of exact mathematical silence
    v.disposeAfterTime = zeroTime + 0.04;
    this.scheduleVoiceDisposal(v);
  }

  private forceStopVoice(v: ActiveVoice, atTime: number): void {
    if (v.stopTimeout) {
      clearTimeout(v.stopTimeout);
      v.stopTimeout = undefined;
    }
    const audioNow = this.ctx?.currentTime ?? 0;
    const safeAt = Math.max(audioNow, atTime);
    const fadeDur = 0.008; // 8ms smooth micro fade-out to exact 0.0

    v.released = true;
    v.isStopping = true;
    v.releaseTime = safeAt;
    v.pendingReleaseTime = null;
    v.scheduledRetriggers = [];
    v.scheduledReleases = [];
    v.fadeOutStartTime = safeAt;

    safeCancelAndHold(v.declickGain.gain, safeAt);
    v.declickGain.gain.linearRampToValueAtTime(0, safeAt + fadeDur);
    safeCancelAndHold(v.vca.gain, safeAt);
    v.vca.gain.setTargetAtTime(0, safeAt, 0.005);

    v.disposeAfterTime = safeAt + fadeDur + 0.035;
    this.scheduleVoiceDisposal(v);
  }

  private disposeVoice(v: ActiveVoice): void {
    const idx = this.voices.indexOf(v);
    if (idx !== -1) {
      this.voices.splice(idx, 1);
    }
    const stopBank = (bank: OscBank) => {
      for (const o of bank.nodes) {
        try {
          o.stop();
          o.disconnect();
        } catch {
          // already stopped
        }
      }
      for (const n of bank.noiseNodes) {
        try {
          n.stop();
          n.disconnect();
        } catch {
          // already stopped
        }
      }
      if (bank.pwmNode) {
        this.releasePwmOsc(bank.pwmNode);
        bank.pwmNode = null;
      }
      try {
        bank.sideGainL?.disconnect();
        bank.sideGainR?.disconnect();
        bank.centerGain.disconnect();
        for (const p of bank.panners) p.disconnect();
        bank.output.disconnect();
      } catch {
        // ignore
      }
    };
    stopBank(v.osc1);
    stopBank(v.osc2);
    try {
      v.osc1Gain.disconnect();
      v.osc2Gain.disconnect();
      v.panner.disconnect();
      v.vca.disconnect();
      v.declickGain.disconnect();
      v.modAmpGain.disconnect();
      v.fallbackFilter?.disconnect();
      v.ringModMult.disconnect();
      v.ringModGain.disconnect();
    } catch {
      // ignore
    }
    // Return pooled ASM-2 filter node cleanly instead of discarding it!
    this.releaseAsm2Filter(v.asm2Filter);
    v.asm2Filter = null;
  }

  public allNotesOff(): void {
    this.seqLastHeldVoiceId = null;
    this.lastMonoFreq = null;
    if (nativeBridge.isNativePlugin()) {
      nativeBridge.sendAllNotesOff();
      return;
    }
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of [...this.voices]) {
      v.heldNotes = [];
      this.forceStopVoice(v, now);
    }
    if (this.globalNoiseGain) {
      safeCancelAndHold(this.globalNoiseGain.gain, now);
      this.globalNoiseGain.gain.linearRampToValueAtTime(0, now + 0.006);
    }
  }

  /**
   * Click-free full voice & delay-tail flush when switching presets so no hanging notes,
   * tied sequencer voices, or lingering delay echoes bleed from the previous preset.
   */
  public flushForPresetChange(): void {
    this.allNotesOff();
    if (nativeBridge.isNativePlugin() || !this.ctx) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Fade out and swap the delay line cleanly in 8ms so old preset echoes stop immediately
    if (
      this.chorusOut &&
      this.delayOut &&
      this.delayNode &&
      this.delayFilter &&
      this.delayFeedback &&
      this.delayWet
    ) {
      const oldDelay = this.delayNode;
      const oldFilter = this.delayFilter;
      const oldFeedback = this.delayFeedback;
      const oldWet = this.delayWet;

      safeCancelAndHold(oldFeedback.gain, now);
      oldFeedback.gain.linearRampToValueAtTime(0, now + 0.006);
      safeCancelAndHold(oldWet.gain, now);
      oldWet.gain.linearRampToValueAtTime(0, now + 0.008);

      window.setTimeout(() => {
        try {
          this.chorusOut?.disconnect(oldDelay);
        } catch {
          // ignore
        }
        try {
          oldDelay.disconnect();
          oldFilter.disconnect();
          oldFeedback.disconnect();
          oldWet.disconnect();
        } catch {
          // ignore
        }
      }, 35);

      const newDelay = ctx.createDelay(1.5);
      const newFilter = ctx.createBiquadFilter();
      newFilter.type = 'lowpass';
      newFilter.frequency.value = 3600;
      const newFeedback = ctx.createGain();
      const newWet = ctx.createGain();
      newFeedback.gain.setValueAtTime(0, now);
      newWet.gain.setValueAtTime(0, now);

      this.chorusOut.connect(newDelay);
      newDelay.connect(newFilter);
      newFilter.connect(newFeedback);
      newFeedback.connect(newDelay);
      newFilter.connect(newWet);
      newWet.connect(this.delayOut);

      this.delayNode = newDelay;
      this.delayFilter = newFilter;
      this.delayFeedback = newFeedback;
      this.delayWet = newWet;
    }
  }

  // ==================== REAL-TIME MODULATION & ANALOG DRIFT LOOP ====================

  private startModulationLoop(): void {
    if (this.modInterval !== null) return;
    this.lastTickTime = performance.now();
    this.modInterval = window.setInterval(() => this.tickModulation(), 25); // 40 Hz ultra-light smooth control rate
  }

  private tickModulation(): void {
    if (!this.ctx) return;

    // Throttle idle ticks aggressively when no voices are playing
    if (this.voices.length === 0) {
      this.idleTickSkip = (this.idleTickSkip + 1) % 3;
      if (this.idleTickSkip !== 0) return;
    }

    const nowMs = performance.now();
    const dt = Math.min(0.08, Math.max(0.001, (nowMs - this.lastTickTime) / 1000));
    this.lastTickTime = nowMs;
    const audioNow = this.ctx.currentTime;
    const p = this.patch;

    // If no voices exist, keep shared analog noise floor strictly at 0.0
    if (this.globalNoiseGain && this.voices.length === 0) {
      this.globalNoiseGain.gain.setTargetAtTime(0, audioNow, 0.02);
    }

    // 1. Evaluate global LFO rates (using pre-filtered activeModIndices)
    let lfo1RateMod = 0;
    let lfo2RateMod = 0;
    const prevLfo1 = this.telemetry.lfo1Value;
    const prevLfo2 = this.telemetry.lfo2Value;

    for (let k = 0; k < this.activeModIndices.length; k++) {
      const slot = p.modMatrix[this.activeModIndices[k]];
      if (slot.destination !== 'lfo1Rate' && slot.destination !== 'lfo2Rate') continue;
      const amt = slot.amount / 100;
      let globalSrc = 0;
      if (slot.source === 'lfo1') globalSrc = prevLfo1;
      else if (slot.source === 'lfo2') globalSrc = prevLfo2;
      else if (slot.source === 'modWheel') globalSrc = this.modWheel;

      if (slot.destination === 'lfo1Rate') lfo1RateMod += globalSrc * amt;
      if (slot.destination === 'lfo2Rate') lfo2RateMod += globalSrc * amt;
    }

    const baseLfo1Hz = p.lfo1.sync ? lfoDivisionToHz(p.lfo1.syncDivision, this.seqBpm) : p.lfo1.rate;
    const baseLfo2Hz = p.lfo2.sync ? lfoDivisionToHz(p.lfo2.syncDivision, this.seqBpm) : p.lfo2.rate;

    const lfo1Hz = Math.max(0.03, Math.min(45, baseLfo1Hz * Math.pow(2, lfo1RateMod * 2.5)));
    const lfo2Hz = Math.max(0.03, Math.min(45, baseLfo2Hz * Math.pow(2, lfo2RateMod * 2.5)));

    const prevP1 = this.lfo1Phase;
    const prevP2 = this.lfo2Phase;
    this.lfo1Phase = (this.lfo1Phase + lfo1Hz * dt) % 1;
    this.lfo2Phase = (this.lfo2Phase + lfo2Hz * dt) % 1;

    if (this.lfo1Phase < prevP1) this.lfo1Sh = Math.random() * 2 - 1;
    if (this.lfo2Phase < prevP2) this.lfo2Sh = Math.random() * 2 - 1;

    const globalLfo1 = evalLfoWave(p.lfo1.waveform, this.lfo1Phase, this.lfo1Sh) * p.lfo1.depth;
    const globalLfo2 = evalLfoWave(p.lfo2.waveform, this.lfo2Phase, this.lfo2Sh) * p.lfo2.depth;

    this.telemetry.lfo1Value = globalLfo1;
    this.telemetry.lfo2Value = globalLfo2;
    this.telemetry.activeVoices = this.voices.length;
    this.telemetry.driftWarmth = p.master.analogDrift / 100;

    if (this.voices.length === 0) {
      const t = audioNow;
      const d = p.master.analogDrift / 100;
      this.telemetry.driftCentsOsc1 =
        (Math.sin(t * 0.71) * 0.65 + Math.sin(t * 1.93) * 0.35) * d * 24;
      this.telemetry.driftCentsOsc2 =
        (Math.sin(t * 0.57 + 1.8) * 0.65 + Math.sin(t * 1.49 + 0.7) * 0.35) * d * 24;
      for (let i = 0; i < 8; i++) this.telemetry.slotOutputs[i] = 0;
      return;
    }

    const slotActivitySum = this.slotActivityBuf;
    for (let i = 0; i < 8; i++) slotActivitySum[i] = 0;
    let displayDrift1 = 0;
    let displayDrift2 = 0;
    let maxAudibleEnv1 = 0;

    // 2. Process every active voice
    for (let vIdx = 0; vIdx < this.voices.length; vIdx++) {
      const v = this.voices[vIdx];

      // Apply queued sequencer retriggers AND releases in strict chronological order
      while (true) {
        const nextRetrig =
          v.scheduledRetriggers.length > 0 && audioNow >= v.scheduledRetriggers[0].time - 0.001
            ? v.scheduledRetriggers[0].time
            : Number.POSITIVE_INFINITY;
        const nextRel =
          v.scheduledReleases.length > 0 && audioNow >= v.scheduledReleases[0]
            ? v.scheduledReleases[0]
            : Number.POSITIVE_INFINITY;

        if (!Number.isFinite(nextRetrig) && !Number.isFinite(nextRel)) break;

        if (nextRel < nextRetrig) {
          const relTime = v.scheduledReleases.shift()!;
          v.released = true;
          v.releaseTime = relTime;
          v.pendingReleaseTime =
            v.scheduledReleases.length > 0
              ? v.scheduledReleases[v.scheduledReleases.length - 1]
              : null;
        } else {
          const ev = v.scheduledRetriggers.shift()!;
          v.released = false;
          v.releaseTime = null;
          v.note = ev.note;
          v.targetFreq = ev.targetFreq;
          v.stepGlideSec = ev.stepGlideSec;
          if (ev.snapFreq) {
            v.currentFreq = ev.targetFreq;
            const pLog = Math.log2(Math.max(16, ev.targetFreq));
            v.glideStartPitch = pLog;
            v.glideTargetPitch = pLog;
            v.glideProgress = 1;
          } else {
            v.glideStartPitch = Math.log2(Math.max(16, v.currentFreq));
            v.glideTargetPitch = Math.log2(Math.max(16, ev.targetFreq));
            v.glideProgress = 0;
          }
          v.velocity = ev.velocity;
          v.cutoffLockOffset = ev.cutoffLockOffset;
          v.accentBoost = ev.accentBoost;
          if (!ev.skipEnv1) v.env1StartTime = ev.time;
          if (!ev.skipEnv2) v.env2StartTime = ev.time;
          if (!ev.skipPitchEnv) v.pitchEnvStartTime = ev.time;
        }
      }

      const elapsedVoice = Math.max(0, audioNow - v.startTime);
      const elapsedEnv1 = Math.max(0, audioNow - v.env1StartTime);
      const elapsedEnv2 = Math.max(0, audioNow - v.env2StartTime);
      const elapsedPitch = Math.max(0, audioNow - v.pitchEnvStartTime);
      const releaseElapsed = v.releaseTime !== null ? Math.max(0, audioNow - v.releaseTime) : null;

      // Always-Exponential 1V/Oct Analog RC Pitch Glide & Sequencer Slide
      const activeGlideSec = v.stepGlideSec > 0 ? v.stepGlideSec : p.master.glide;
      let isGliding = false;
      if (activeGlideSec <= 0.002 || v.glideProgress >= 1) {
        v.currentFreq = v.targetFreq;
        v.glideProgress = 1;
      } else {
        v.glideProgress = Math.min(1, v.glideProgress + dt / activeGlideSec);
        const u = v.glideProgress;
        const shaped = (1 - Math.exp(-4.5 * u)) / (1 - Math.exp(-4.5));
        const pitch = v.glideStartPitch + (v.glideTargetPitch - v.glideStartPitch) * shaped;
        v.currentFreq = Math.pow(2, pitch);
        isGliding = u < 1;
      }

      // Evaluate Envelopes (each with 4ms micro fade-in, 6ms micro fade-out, & exact release freeze!)
      const relEnv1At = v.releaseTime !== null ? Math.max(0, v.releaseTime - v.env1StartTime) : undefined;
      const relEnv2At = v.releaseTime !== null ? Math.max(0, v.releaseTime - v.env2StartTime) : undefined;
      const relPitchAt = v.releaseTime !== null ? Math.max(0, v.releaseTime - v.pitchEnvStartTime) : undefined;
      const env1Val = evalAdsrValue(p.env1, elapsedEnv1, releaseElapsed, relEnv1At);
      const env2Val = evalAdsrValue(p.env2, elapsedEnv2, releaseElapsed, relEnv2At);
      const pitchEnvVal = evalAdsrValue(p.pitchEnv, elapsedPitch, releaseElapsed, relPitchAt);
      if (env1Val > maxAudibleEnv1) maxAudibleEnv1 = env1Val;

      // Evaluate LFOs for this voice (retrigger + fade-in)
      const fade1 = p.lfo1.fadeIn > 0.01 ? Math.min(1, elapsedVoice / p.lfo1.fadeIn) : 1;
      const fade2 = p.lfo2.fadeIn > 0.01 ? Math.min(1, elapsedVoice / p.lfo2.fadeIn) : 1;

      const phase1 = p.lfo1.retrigger ? (this.lfo1Phase - v.lfo1StartOffset + 1) % 1 : this.lfo1Phase;
      const phase2 = p.lfo2.retrigger ? (this.lfo2Phase - v.lfo2StartOffset + 1) % 1 : this.lfo2Phase;

      const rawLfo1 = evalLfoWave(p.lfo1.waveform, phase1, this.lfo1Sh) * fade1;
      const rawLfo2 = evalLfoWave(p.lfo2.waveform, phase2, this.lfo2Sh) * fade2;
      const lfo1Val = rawLfo1 * p.lfo1.depth;
      const lfo2Val = rawLfo2 * p.lfo2.depth;

      // Update Organic Brownian + Thermal Drift Walk per oscillator
      v.driftPhase1A += dt * 0.43;
      v.driftPhase1B += dt * 1.19;
      v.driftPhase2A += dt * 0.37;
      v.driftPhase2B += dt * 1.31;

      v.driftWalk1 += (-v.driftWalk1 * 0.45 + (Math.random() * 2 - 1) * 1.15) * dt;
      v.driftWalk2 += (-v.driftWalk2 * 0.45 + (Math.random() * 2 - 1) * 1.15) * dt;
      v.driftWalk1 = Math.max(-1, Math.min(1, v.driftWalk1));
      v.driftWalk2 = Math.max(-1, Math.min(1, v.driftWalk2));

      const rawDriftOsc1 =
        Math.sin(v.driftPhase1A) * 0.45 + Math.sin(v.driftPhase1B) * 0.25 + v.driftWalk1 * 0.45;
      const rawDriftOsc2 =
        Math.sin(v.driftPhase2A) * 0.45 + Math.sin(v.driftPhase2B) * 0.25 + v.driftWalk2 * 0.45;
      const driftCvSource = (rawDriftOsc1 + rawDriftOsc2) * 0.5;

      const keytrackVal = (v.note - 60) / 36;

      // Accumulate 8-Slot Mod Matrix destinations
      let modOsc1Pitch = 0;
      let modOsc2Pitch = 0;
      let modOsc1Pw = 0;
      let modOsc2Pw = 0;
      let modOsc1Level = 0;
      let modOsc2Level = 0;
      let modOsc1Spread = 0;
      let modOsc2Spread = 0;
      let modRingMod = 0;
      let modCutoffOct = 0;
      let modResonance = 0;
      let modFilterMorph = 0;
      let modDrive = 0;
      let modAmp = 0;
      let modDrift = 0;
      let modPan = 0;

      for (let k = 0; k < this.activeModIndices.length; k++) {
        const i = this.activeModIndices[k];
        const slot = p.modMatrix[i];

        let srcVal = 0;
        switch (slot.source) {
          case 'lfo1':
            srcVal = lfo1Val;
            break;
          case 'lfo2':
            srcVal = lfo2Val;
            break;
          case 'env1':
            srcVal = env1Val;
            break;
          case 'env2':
            srcVal = env2Val;
            break;
          case 'pitchEnv':
            srcVal = pitchEnvVal;
            break;
          case 'velocity':
            srcVal = v.velocity;
            break;
          case 'keytrack':
            srcVal = keytrackVal;
            break;
          case 'modWheel':
            srcVal = this.modWheel;
            break;
          case 'drift':
            srcVal = driftCvSource;
            break;
          case 'random':
            srcVal = v.randomVal;
            break;
        }

        const amt = slot.amount / 100;
        const out = srcVal * amt;
        if (vIdx === this.voices.length - 1) {
          slotActivitySum[i] = Math.max(-1, Math.min(1, out));
        }

        switch (slot.destination) {
          case 'osc1Pitch':
            modOsc1Pitch += out * 12;
            break;
          case 'osc2Pitch':
            modOsc2Pitch += out * 12;
            break;
          case 'bothPitch':
            modOsc1Pitch += out * 12;
            modOsc2Pitch += out * 12;
            break;
          case 'osc1Pw':
            modOsc1Pw += out * 45;
            break;
          case 'osc2Pw':
            modOsc2Pw += out * 45;
            break;
          case 'bothPw':
            modOsc1Pw += out * 45;
            modOsc2Pw += out * 45;
            break;
          case 'osc1Level':
            modOsc1Level += out;
            break;
          case 'osc2Level':
            modOsc2Level += out;
            break;
          case 'osc1Spread':
            modOsc1Spread += out * 100;
            break;
          case 'osc2Spread':
            modOsc2Spread += out * 100;
            break;
          case 'ringMod':
            modRingMod += out;
            break;
          case 'cutoff':
            modCutoffOct += out * 4.5;
            break;
          case 'resonance':
            modResonance += out * 0.85;
            break;
          case 'filterMorph':
            modFilterMorph += out * 3.0;
            break;
          case 'drive':
            modDrive += out * 60;
            break;
          case 'ampLevel':
            modAmp += out;
            break;
          case 'drift':
            modDrift += out * 100;
            break;
          case 'pan':
            modPan += out;
            break;
        }
      }

      // Effective Analog Drift (0..1.35) — modulates BOTH pitch AND waveform irregularity
      const effectiveDrift = Math.max(0, Math.min(1.35, (p.master.analogDrift + modDrift) / 100));

      const driftCents1 = (rawDriftOsc1 * 21 + v.slopOsc1Cents) * effectiveDrift;
      const driftCents2 = (rawDriftOsc2 * 21 + v.slopOsc2Cents) * effectiveDrift;

      if (vIdx === this.voices.length - 1) {
        displayDrift1 = driftCents1;
        displayDrift2 = driftCents2;
      }

      const pitchEnvSemis1 =
        p.pitchEnv.target === 'both' || p.pitchEnv.target === 'osc1'
          ? pitchEnvVal * p.pitchEnv.amount
          : 0;
      const pitchEnvSemis2 =
        p.pitchEnv.target === 'both' || p.pitchEnv.target === 'osc2'
          ? pitchEnvVal * p.pitchEnv.amount
          : 0;

      const bendSemis = this.pitchBend * 2;
      const osc1Semis =
        p.osc1.octave * 12 +
        p.osc1.semitone +
        bendSemis +
        pitchEnvSemis1 +
        modOsc1Pitch +
        (p.osc1.fine + driftCents1) / 100;

      const osc2Semis =
        p.osc2.octave * 12 +
        p.osc2.semitone +
        bendSemis +
        pitchEnvSemis2 +
        modOsc2Pitch +
        (p.osc2.fine + driftCents2) / 100;

      const freq1 = Math.max(16, Math.min(18000, v.currentFreq * Math.pow(2, osc1Semis / 12)));
      const freq2 = Math.max(16, Math.min(18000, v.currentFreq * Math.pow(2, osc2Semis / 12)));

      const spread1 = Math.max(0, Math.min(100, p.osc1.spread + modOsc1Spread));
      const spread2 = Math.max(0, Math.min(100, p.osc2.spread + modOsc2Spread));

      // Square Wave Pulse Width Modulation (Direct LFO PWM Depth + Mod Matrix PW routing)
      const pwmSrc1 = (p.osc1.pwmSource ?? 'lfo1') === 'lfo2' ? rawLfo2 : rawLfo1;
      const pwmSrc2 = (p.osc2.pwmSource ?? 'lfo2') === 'lfo1' ? rawLfo1 : rawLfo2;
      const pw1Pct =
        (p.osc1.pulseWidth ?? 50) +
        pwmSrc1 * ((p.osc1.pwmDepth ?? 0) * 0.44) +
        modOsc1Pw;
      const pw2Pct =
        (p.osc2.pulseWidth ?? 50) +
        pwmSrc2 * ((p.osc2.pwmDepth ?? 0) * 0.44) +
        modOsc2Pw;
      const effPw1 = Math.max(0.05, Math.min(0.95, pw1Pct / 100));
      const effPw2 = Math.max(0.05, Math.min(0.95, pw2Pct / 100));

      this.updateOscBankPitch(v.osc1, freq1, spread1, effectiveDrift, audioNow, effPw1, isGliding);
      this.updateOscBankPitch(v.osc2, freq2, spread2, effectiveDrift, audioNow, effPw2, isGliding);

      const o1Lvl = Math.max(0, Math.min(1.2, p.osc1.level + modOsc1Level)) * 0.5;
      const o2Lvl = Math.max(0, Math.min(1.2, p.osc2.level + modOsc2Level)) * 0.5;
      const rmLvl = Math.max(0, Math.min(1.2, p.master.ringModMix + modRingMod)) * 0.9;

      v.osc1Gain.gain.setTargetAtTime(o1Lvl, audioNow, 0.018);
      v.osc2Gain.gain.setTargetAtTime(o2Lvl, audioNow, 0.018);
      v.ringModGain.gain.setTargetAtTime(rmLvl, audioNow, 0.018);

      // Update Filter Cutoff, Resonance, Morph, Drive & Waveform Drift (direct k-rate write -> zero AudioParam queue bloat!)
      const env2Oct = env2Val * (p.filter.env2Amount / 100) * 5.2;
      const keytrackOct = ((v.note - 60) / 12) * (p.filter.keytrack / 100);
      const driftCutoffOct = (v.slopCutoffOct + rawDriftOsc1 * 0.14) * effectiveDrift;
      const lockOct = v.cutoffLockOffset * 4.0;
      const accentOct = v.accentBoost * 2.2 * env2Val;

      const totalOctaves =
        env2Oct + keytrackOct + driftCutoffOct + lockOct + accentOct + modCutoffOct;
      const finalCutoff = Math.max(
        20,
        Math.min(20000, p.filter.cutoff * Math.pow(2, totalOctaves))
      );

      const finalRes = Math.max(
        0,
        Math.min(1, p.filter.resonance + modResonance + (v.accentBoost > 0 ? 0.14 : 0))
      );

      const finalMorph = Math.max(0, Math.min(3, p.filter.morph + modFilterMorph));
      const finalDrive = Math.max(0, Math.min(100, p.filter.drive + modDrive));

      if (v.asm2Filter) {
        const pCut = v.asm2Filter.parameters.get('cutoff');
        const pRes = v.asm2Filter.parameters.get('resonance');
        const pMorph = v.asm2Filter.parameters.get('morph');
        const pDrv = v.asm2Filter.parameters.get('drive');
        const pDrift = v.asm2Filter.parameters.get('drift');
        if (pCut) pCut.value = finalCutoff;
        if (pRes) pRes.value = finalRes;
        if (pMorph) pMorph.value = finalMorph;
        if (pDrv) pDrv.value = finalDrive / 100;
        if (pDrift) pDrift.value = effectiveDrift;
      } else if (v.fallbackFilter) {
        v.fallbackFilter.frequency.setTargetAtTime(finalCutoff, audioNow, 0.018);
        v.fallbackFilter.Q.setTargetAtTime(0.5 + finalRes * 15, audioNow, 0.02);
      }

      const driftAmpFluct = 1 + rawDriftOsc2 * 0.045 * effectiveDrift;
      const finalModAmp = Math.max(0, Math.min(1.5, (1 + modAmp * 0.85) * driftAmpFluct));
      v.modAmpGain.gain.setTargetAtTime(finalModAmp, audioNow, 0.018);

      const finalPan = Math.max(-1, Math.min(1, modPan + v.slopPan * effectiveDrift));
      v.panner.pan.setTargetAtTime(finalPan, audioNow, 0.02);
    }

    // Gate analog noise floor strictly by audible voice envelope level (ZERO bleed when envelopes decay to 0!)
    if (this.globalNoiseGain) {
      const driftNorm = p.master.analogDrift / 100;
      const noiseLvl =
        maxAudibleEnv1 > 0.002
          ? driftNorm * driftNorm * 0.014 * Math.min(1, maxAudibleEnv1 * 2.5)
          : 0;
      this.globalNoiseGain.gain.setTargetAtTime(noiseLvl, audioNow, 0.02);
    }

    this.telemetry.driftCentsOsc1 = displayDrift1;
    this.telemetry.driftCentsOsc2 = displayDrift2;
    for (let i = 0; i < 8; i++) {
      this.telemetry.slotOutputs[i] = slotActivitySum[i];
    }
  }

  private updateOscBankPitch(
    bank: OscBank,
    baseFreq: number,
    spreadPct: number,
    effectiveDrift: number,
    audioNow: number,
    pulseWidth = 0.5,
    isGliding = false
  ): void {
    const spreadNorm = Math.max(0, Math.min(1, spreadPct / 100));
    const spreadCents = spreadNorm * (bank.isUnison ? 66 : 48);
    // 2-Voice Unison detune smoothly scaled by Spread knob (3¢..40¢) + subtle analog drift
    const unisonCents = 2.5 + spreadNorm * 37.5 + effectiveDrift * 4.2;
    const freqTau = isGliding ? 0.009 : 0.0012;

    if (bank.pwmNode) {
      const pFreq = bank.pwmNode.parameters.get('frequency');
      const pPw = bank.pwmNode.parameters.get('pulseWidth');
      const pDet = bank.pwmNode.parameters.get('unisonCents');
      const pPan = bank.pwmNode.parameters.get('panWidth');
      const pDrift = bank.pwmNode.parameters.get('drift');
      if (pFreq) pFreq.setTargetAtTime(baseFreq, audioNow, freqTau);
      if (pPw) pPw.value = Math.max(0.05, Math.min(0.95, pulseWidth));
      if (pDet) pDet.value = unisonCents;
      if (pPan) pPan.value = 0.14 + spreadNorm * 0.74;
      if (pDrift) pDrift.value = effectiveDrift;
      return;
    }

    // Fallback PeriodicWave PWM when PWM AudioWorklet hasn't initialized yet
    if (bank.waveform === 'square' && this.pwmFallbackWaves && bank.nodes.length > 0) {
      const pwStep = Math.max(0, Math.min(32, Math.round(((pulseWidth - 0.05) / 0.9) * 32)));
      if (pwStep !== bank.lastPwStep) {
        bank.lastPwStep = pwStep;
        const wave = this.pwmFallbackWaves[pwStep];
        for (let i = 0; i < bank.nodes.length; i++) {
          bank.nodes[i].setPeriodicWave(wave);
        }
      }
    }

    for (let i = 0; i < bank.nodes.length; i++) {
      const osc = bank.nodes[i];
      // Fast 1.2ms de-zipper on hits, silky 9ms interpolation during pitch glide
      osc.frequency.setTargetAtTime(baseFreq, audioNow, freqTau);
      if (bank.waveform === 'supersaw') {
        const voiceDriftOffset = (i - 2) * effectiveDrift * 2.4;
        const det = bank.ratios[i] * spreadCents + voiceDriftOffset;
        osc.detune.setTargetAtTime(det, audioNow, 0.006);
      } else if (bank.isUnison) {
        const det = bank.ratios[i] * unisonCents;
        osc.detune.setTargetAtTime(det, audioNow, 0.006);
      } else {
        osc.detune.setTargetAtTime(0, audioNow, 0.006);
      }
    }

    for (let i = 0; i < bank.noiseNodes.length; i++) {
      const src = bank.noiseNodes[i];
      const det = bank.isUnison ? bank.ratios[i] * (4 + spreadNorm * 40) : 0;
      const targetRate = this.computeNoisePlaybackRate(bank.noiseType, baseFreq, det);
      src.playbackRate.setTargetAtTime(targetRate, audioNow, 0.004);
    }

    // Update stereo pan width smoothly with Spread knob for 2-voice Unison, Supersaw & Stereo Noise
    if (bank.panners.length >= 2) {
      const panWidth =
        bank.waveform === 'supersaw'
          ? (bank.isUnison ? 0.45 + spreadNorm * 0.5 : 0.35 + spreadNorm * 0.4)
          : bank.waveform === 'noise'
          ? 0.22 + spreadNorm * 0.72
          : 0.14 + spreadNorm * 0.74;
      bank.panners[0].pan.setTargetAtTime(-panWidth, audioNow, 0.03);
      bank.panners[1].pan.setTargetAtTime(panWidth, audioNow, 0.03);
    }

    if (bank.waveform === 'supersaw' && bank.sideGainL && bank.sideGainR) {
      const sideGain = (bank.isUnison ? 0.28 : 0.24) * (0.45 + spreadNorm * 0.8);
      bank.sideGainL.gain.setTargetAtTime(sideGain, audioNow, 0.03);
      bank.sideGainR.gain.setTargetAtTime(sideGain, audioNow, 0.03);
    }
  }

  // ==================== ADVANCED 16-STEP SEQUENCER SCHEDULER ====================

  public setSequencerData(
    bpm: number,
    pattern: SequencerPattern,
    onStep?: (stepIndex: number) => void
  ): void {
    const nextBpm = Math.max(40, Math.min(240, bpm));
    const bpmChanged = nextBpm !== this.seqBpm;
    this.seqBpm = nextBpm;
    this.seqPattern = pattern;
    if (onStep) {
      this.onSeqStepCallback = onStep;
    }
    if (bpmChanged && this.patch.master.delaySync) {
      this.applyMasterEffects();
    }
  }

  public startSequencer(): void {
    const ctx = this.initAudio();
    if (this.seqRunning) return;

    this.seqRunning = true;
    this.seqStepCursor = 0;
    this.seqPendulumDir = 1;
    this.seqStepCount = 0;
    this.seqLastHeldVoiceId = null;
    this.seqNextStepTime = ctx.currentTime + 0.04;

    if (this.seqPattern && this.seqPattern.direction === 'reverse') {
      this.seqStepCursor = Math.max(0, this.seqPattern.length - 1);
    }

    this.seqTimer = window.setInterval(() => this.schedulerLoop(), 22);
  }

  public stopSequencer(): void {
    this.seqRunning = false;
    if (this.seqTimer !== null) {
      clearInterval(this.seqTimer);
      this.seqTimer = null;
    }
    this.seqCurrentStep = -1;
    this.seqLastHeldVoiceId = null;
    if (this.onSeqStepCallback) {
      this.onSeqStepCallback(-1);
    }
    if (this.ctx) {
      const now = this.ctx.currentTime;
      for (const v of [...this.voices]) {
        if (v.isSeqVoice && !v.isStopping) {
          v.scheduledRetriggers = [];
          v.scheduledReleases = [];
          v.heldNotes = [];
          if (v.startTime > now) {
            // Cancel lookahead voice that hasn't even started sounding yet
            this.forceStopVoice(v, now);
          } else {
            this.releaseVoice(v, now, Math.min(0.15, this.patch.env1.release));
          }
        }
      }
    }
  }

  public isSequencerRunning(): boolean {
    return this.seqRunning;
  }

  private schedulerLoop(): void {
    if (!this.ctx || !this.seqRunning || !this.seqPattern) return;
    const lookaheadSec = 0.075;

    while (this.seqNextStepTime < this.ctx.currentTime + lookaheadSec) {
      const stepIdx = this.seqStepCursor;
      this.scheduleStep(stepIdx, this.seqNextStepTime, this.seqPattern);
      this.advanceSequencerCursor(this.seqPattern);
    }
  }

  private scheduleStep(stepIdx: number, stepTime: number, pattern: SequencerPattern): void {
    const step = pattern.steps[stepIdx];
    const baseStepDur = seqDivisionToStepSeconds(pattern.division, this.seqBpm);

    const swingRatio = (pattern.swing - 50) / 50;
    const isOdd = this.seqStepCount % 2 === 1;
    const actualTime = isOdd ? stepTime + baseStepDur * swingRatio * 0.65 : stepTime;

    const delayMs = Math.max(0, (actualTime - (this.ctx?.currentTime ?? 0)) * 1000);
    window.setTimeout(() => {
      if (this.seqRunning) {
        this.seqCurrentStep = stepIdx;
        if (this.onSeqStepCallback) this.onSeqStepCallback(stepIdx);
      }
    }, delayMs);

    if (!step || !step.active) {
      if (this.seqLastHeldVoiceId !== null) {
        this.releaseVoiceById(this.seqLastHeldVoiceId, actualTime);
        this.seqLastHeldVoiceId = null;
      }
      return;
    }

    if (step.probability < 100 && Math.random() * 100 > step.probability) {
      if (this.seqLastHeldVoiceId !== null) {
        this.releaseVoiceById(this.seqLastHeldVoiceId, actualTime);
        this.seqLastHeldVoiceId = null;
      }
      return;
    }

    const transposed = step.note + pattern.transpose;
    const finalNote = quantizeNoteToScale(transposed, pattern.rootNote, pattern.scale);

    const ratchets = step.ratchet || 1;
    const subDur = baseStepDur / ratchets;
    const rel = Math.max(0.012, this.patch.env1.release);

    // Look ahead to the next deterministic step: if it has Slide enabled, hold this step seamlessly
    // into the slide step (true TB-303 legato slide without prematurely cutting off or bleeding!).
    const nextStepIdx = this.peekNextStepIndex(pattern);
    const nextStep = nextStepIdx >= 0 ? pattern.steps[nextStepIdx] : undefined;
    const nextStepSlides = Boolean(
      nextStep && nextStep.active && nextStep.slide && nextStep.probability >= 100
    );

    const prevHeldId = this.seqLastHeldVoiceId;
    this.seqLastHeldVoiceId = null;

    for (let r = 0; r < ratchets; r++) {
      const trigTime = actualTime + r * subDur;
      const isTiedTail = (step.tie || nextStepSlides) && r === ratchets - 1;
      const gateLen = isTiedTail ? subDur * 1.08 : subDur * Math.min(0.96, Math.max(0.12, step.gate));

      // Temporarily restore prevHeldId during r === 0 so noteOn can seamlessly reuse it for Slide/Legato/Mono
      if (r === 0) {
        this.seqLastHeldVoiceId = prevHeldId;
      }
      const voiceId = this.noteOn(finalNote, step.velocity, {
        time: trigTime,
        isSeqVoice: true,
        slide: step.slide && r === 0,
        slideTime: step.slideTime ?? DEFAULT_STEP_SLIDE_TIME,
        accent: step.accent,
        cutoffLockOffset: step.cutoffOffset,
      });

      // Guarantee any previously tied sequencer voice that was NOT reused (e.g. Poly mode non-slide step)
      // receives an exact note-off at this step's trigger time so it NEVER hangs!
      if (r === 0 && prevHeldId !== null && prevHeldId !== voiceId) {
        this.releaseVoiceById(prevHeldId, trigTime);
      }

      if (!isTiedTail) {
        // Schedule sample-accurate release directly in Web Audio (no delayed setTimeout jitter!)
        const offTime = trigTime + gateLen;
        const v = this.voices.find((voice) => voice.id === voiceId);
        if (v) {
          this.releaseVoice(v, offTime, rel);
        }
        this.seqLastHeldVoiceId = null;
      } else {
        this.seqLastHeldVoiceId = voiceId;
      }
    }
  }

  private peekNextStepIndex(pattern: SequencerPattern): number {
    const len = Math.max(1, Math.min(16, pattern.length));
    if (len === 1) return 0;
    switch (pattern.direction) {
      case 'forward':
        return (this.seqStepCursor + 1) % len;
      case 'reverse':
        return (this.seqStepCursor - 1 + len) % len;
      case 'pendulum': {
        let next = this.seqStepCursor + this.seqPendulumDir;
        if (next >= len) next = len - 2;
        else if (next < 0) next = 1;
        return Math.max(0, Math.min(len - 1, next));
      }
      default:
        return -1;
    }
  }

  private advanceSequencerCursor(pattern: SequencerPattern): void {
    const len = Math.max(1, Math.min(16, pattern.length));
    const stepDur = seqDivisionToStepSeconds(pattern.division, this.seqBpm);
    this.seqNextStepTime += stepDur;
    this.seqStepCount++;

    if (len === 1) {
      this.seqStepCursor = 0;
      return;
    }

    switch (pattern.direction) {
      case 'forward':
        this.seqStepCursor = (this.seqStepCursor + 1) % len;
        break;
      case 'reverse':
        this.seqStepCursor = (this.seqStepCursor - 1 + len) % len;
        break;
      case 'pendulum': {
        let next = this.seqStepCursor + this.seqPendulumDir;
        if (next >= len) {
          this.seqPendulumDir = -1;
          next = len - 2;
        } else if (next < 0) {
          this.seqPendulumDir = 1;
          next = 1;
        }
        this.seqStepCursor = Math.max(0, Math.min(len - 1, next));
        break;
      }
      case 'random':
        this.seqStepCursor = Math.floor(Math.random() * len);
        break;
    }
  }

  public dispose(): void {
    this.stopSequencer();
    this.allNotesOff();
    if (this.modInterval !== null) {
      clearInterval(this.modInterval);
      this.modInterval = null;
    }
    this.filterPool = [];
    this.pwmOscPool = [];
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
    }
  }
}
