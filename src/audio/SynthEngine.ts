import {
  ASM2_FILTER_PROCESSOR_NAME,
  ASM2_FILTER_WORKLET_CODE,
} from './asm2FilterWorklet';
import {
  lfoDivisionToHz,
  midiToFreq,
  quantizeNoteToScale,
  seqDivisionToStepSeconds,
} from './musicUtils';
import {
  DELAY_DIVISION_BEATS,
  DelaySyncDivision,
  EnvelopeParams,
  FilterParams,
  LfoParams,
  LiveTelemetry,
  OscParams,
  OscWaveform,
  SequencerPattern,
  SynthPatch,
} from './types';
import { nativeBridge } from './nativeBridge';

interface OscBank {
  nodes: OscillatorNode[];
  sideGainL: GainNode | null;
  sideGainR: GainNode | null;
  centerGain: GainNode;
  panners: StereoPannerNode[];
  ratios: number[];
  waveform: OscWaveform;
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
  pendingReleaseTime: number | null;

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
    // True analog RC exponential attack curve (0 -> 1 smoothly)
    const t = activeElapsed / a;
    val = (1 - Math.exp(-3.35 * t)) / (1 - Math.exp(-3.35));
  } else if (activeElapsed < a + d) {
    // C0-continuous analog RC exponential decay curve (hits exact sustain at t=1)
    const t = (activeElapsed - a) / d;
    const expEnd = Math.exp(-5.0);
    const decayNorm = (Math.exp(-5.0 * t) - expEnd) / (1 - expEnd);
    val = s + (1 - s) * decayNorm;
  } else {
    val = s;
  }

  // Smooth 4ms micro fade-in window eliminates sample-0 step click on ultra-fast attacks
  if (activeElapsed < 0.004) {
    val *= activeElapsed / 0.004;
  }

  if (releaseElapsed !== null) {
    const fadeStart = Math.max(0.025, r * 1.45);
    const fadeDur = 0.006; // 6ms micro fade-out to exact 0.0
    if (releaseElapsed >= fadeStart + fadeDur) {
      return 0;
    }
    const releaseFactor = Math.exp((-releaseElapsed / r) * 5.2);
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

  // Pre-allocated ASM-2 AudioWorkletNode pool (eliminates real-time audio glitches!)
  private filterPool: AudioWorkletNode[] = [];

  // Cached analog-imperfect PeriodicWave tables by drift tier (1..3)
  private analogWaves: Record<'sine' | 'sawtooth' | 'square', PeriodicWave[]> | null = null;
  private lastDriftTier = 0;

  // Global Audio Nodes
  private voiceBus: GainNode | null = null;
  private globalNoiseGain: GainNode | null = null;
  private chorusDry: GainNode | null = null;
  private chorusWet: GainNode | null = null;
  private chorusDelayL: DelayNode | null = null;
  private chorusDelayR: DelayNode | null = null;
  private chorusLfo: OscillatorNode | null = null;
  private delayDry: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private workletReady = false;
  private workletLoading = false;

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
    const base: 'sine' | 'sawtooth' | 'square' = waveform === 'supersaw' ? 'sawtooth' : waveform;
    if (driftTier === 0 || !this.analogWaves) {
      osc.type = base;
    } else {
      osc.setPeriodicWave(this.analogWaves[base][driftTier - 1]);
    }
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
    this.lastDriftTier = this.getDriftTier(this.patch.master.analogDrift);

    // Load ASM-2 AudioWorklet & pre-allocate persistent filter pool
    this.loadAsm2Worklet(ctx);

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

    const delayOut = ctx.createGain();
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

  private filterTypeToTopology(type: FilterParams['type']): number {
    if (type === 'svf') return 0;
    if (type === 'ladder') return 1;
    return 2; // dual (SVF -> Ladder)
  }

  public getLiveTelemetry(): LiveTelemetry {
    if (nativeBridge.isNativePlugin()) {
      return nativeBridge.getTelemetry();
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
        for (const o of v.osc1.nodes) this.applyWaveToOsc(o, v.osc1.waveform, nextTier);
        for (const o of v.osc2.nodes) this.applyWaveToOsc(o, v.osc2.waveform, nextTier);
      }
    }

    // Live per-oscillator waveform or 2-voice Unison changes on held voices (smooth click-free crossfade!)
    if (
      prevPatch.osc1.waveform !== newPatch.osc1.waveform ||
      prevPatch.osc1.unison !== newPatch.osc1.unison
    ) {
      for (const v of this.voices) {
        this.rebuildOscBank(v, 1, newPatch.osc1.waveform, newPatch.osc1.unison, newPatch.osc1.spread);
      }
    }
    if (
      prevPatch.osc2.waveform !== newPatch.osc2.waveform ||
      prevPatch.osc2.unison !== newPatch.osc2.unison
    ) {
      for (const v of this.voices) {
        this.rebuildOscBank(v, 2, newPatch.osc2.waveform, newPatch.osc2.unison, newPatch.osc2.spread);
      }
    }

    // Live filter topology change
    if (prevPatch.filter.type !== newPatch.filter.type) {
      const topo = this.filterTypeToTopology(newPatch.filter.type);
      for (const v of this.voices) {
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
    isUnison: boolean,
    spreadPct: number,
    startTime: number,
    baseFreq: number
  ): OscBank {
    const output = ctx.createGain();
    output.gain.setValueAtTime(1, startTime);
    const nodes: OscillatorNode[] = [];
    const panners: StereoPannerNode[] = [];
    const ratios: number[] = [];
    const driftTier = this.getDriftTier(this.patch.master.analogDrift);
    const spreadNorm = Math.max(0, Math.min(1, spreadPct / 100));

    let sideGainL: GainNode | null = null;
    let sideGainR: GainNode | null = null;
    const centerGain = ctx.createGain();

    if (waveform === 'supersaw') {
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
      for (let i = 0; i < 2; i++) {
        const osc = ctx.createOscillator();
        this.applyWaveToOsc(osc, waveform, driftTier);
        osc.frequency.setValueAtTime(baseFreq, startTime);
        if (i === 0) osc.connect(sideGainL);
        else osc.connect(sideGainR);
        osc.start(startTime);
        nodes.push(osc);
        ratios.push(unisonRatios[i]);
      }
    } else {
      const osc = ctx.createOscillator();
      this.applyWaveToOsc(osc, waveform, driftTier);
      osc.frequency.setValueAtTime(baseFreq, startTime);
      centerGain.gain.value = 0.85;
      osc.connect(centerGain);
      centerGain.connect(output);
      osc.start(startTime);
      nodes.push(osc);
      ratios.push(0);
    }

    return { nodes, sideGainL, sideGainR, centerGain, panners, ratios, waveform, isUnison, output };
  }

  private rebuildOscBank(
    voice: ActiveVoice,
    oscIdx: 1 | 2,
    newWaveform: OscWaveform,
    isUnison: boolean,
    spreadPct: number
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
      isUnison,
      spreadPct,
      now,
      bankFreq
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
    for (let i = 0; i < bank.nodes.length; i++) {
      const osc = bank.nodes[i];
      if (cancelExisting) {
        osc.frequency.cancelScheduledValues(time);
      }
      osc.frequency.setValueAtTime(freq, time);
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
    const attackTarget = Math.max(0.001, peakAmp * 1.036);
    const attackTau = Math.max(0.0025, attack1 / 3.35);
    const decayTau = Math.max(0.006, decay1 / 5.0);

    vca.gain.setTargetAtTime(attackTarget, startTime, attackTau);
    vca.gain.setTargetAtTime(sustainLevel, startTime + attack1, decayTau);
  }

  public noteOn(
    midiNote: number,
    velocity = 100,
    options?: {
      time?: number;
      isSeqVoice?: boolean;
      slide?: boolean;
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
    const accent = options?.accent ?? false;
    const cutoffLock = (options?.cutoffLockOffset ?? 0) / 100;
    const globalLegato = this.patch.master.legato;
    const isMono = this.patch.master.polyMode === 'mono';
    const targetFreq = midiToFreq(midiNote);

    // Seamless Glitch-Free Mono / Legato / Slide voice reuse:
    // Reuses the active voice continuously without resetting filter state or causing zero-crossing clicks!
    if ((isMono || globalLegato || slide) && this.voices.length > 0) {
      const liveVoices = this.voices.filter((v) => !v.isStopping);
      const existing =
        liveVoices.find((v) => !v.released || (v.pendingReleaseTime !== null && startTime < v.pendingReleaseTime + 0.2)) ??
        (isMono ? liveVoices[liveVoices.length - 1] : undefined);

      if (existing && (isMono || globalLegato || slide)) {
        const wasStillHeld =
          (!existing.released && existing.pendingReleaseTime === null) ||
          (existing.pendingReleaseTime !== null && startTime <= existing.pendingReleaseTime + 0.015);
        const legatoActive = slide || (wasStillHeld && (globalLegato || isMono));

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

        const skipEnv1 = slide || (legatoActive && this.patch.env1.legato);
        const skipEnv2 = slide || (legatoActive && this.patch.env2.legato);
        const skipPitchEnv = slide || (legatoActive && this.patch.pitchEnv.legato);
        const peakAmp = Math.min(1.25, velNorm * (accent ? 1.25 : 1.0));
        const stepGlideSec = slide ? Math.max(0.065, this.patch.master.glide) : 0;
        const effectiveGlide = Math.max(this.patch.master.glide, stepGlideSec);
        const shouldGlidePitch = effectiveGlide > 0.002;

        // Schedule continuous AudioParam VCA transition at exact startTime (never snaps!)
        if (!skipEnv1) {
          this.triggerVcaEnvelope(existing.vca, existing.declickGain, ctx.currentTime, startTime, peakAmp, false);
        } else {
          safeCancelAndHold(existing.declickGain.gain, startTime);
          existing.declickGain.gain.linearRampToValueAtTime(1, startTime + 0.004);
          safeCancelAndHold(existing.vca.gain, startTime);
          const sustainHold = Math.max(0, peakAmp * Math.max(0.05, this.patch.env1.sustain));
          existing.vca.gain.setTargetAtTime(sustainHold, startTime, 0.018);
        }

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
          existing.pendingReleaseTime = null;
        } else {
          existing.released = false;
          existing.releaseTime = null;
          existing.pendingReleaseTime = null;
          existing.note = midiNote;
          existing.targetFreq = targetFreq;
          existing.stepGlideSec = stepGlideSec;
          if (!shouldGlidePitch) {
            existing.currentFreq = targetFreq;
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

    const stepGlideSec = slide ? Math.max(0.065, this.patch.master.glide) : 0;
    const effectiveGlide = Math.max(this.patch.master.glide, stepGlideSec);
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
      this.patch.osc1.unison,
      this.patch.osc1.spread,
      startTime,
      initOsc1Freq
    );
    const osc2 = this.createOscBank(
      ctx,
      this.patch.osc2.waveform,
      this.patch.osc2.unison,
      this.patch.osc2.spread,
      startTime,
      initOsc2Freq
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
        for (const o of osc1.nodes) o.frequency.setValueAtTime(f1, startTime);
      }
      if (pe.target === 'both' || pe.target === 'osc2') {
        const f2 = Math.max(16, Math.min(18000, initOsc2Freq * initMult));
        for (const o of osc2.nodes) o.frequency.setValueAtTime(f2, startTime);
      }
    }

    const voice: ActiveVoice = {
      id: this.nextVoiceId++,
      note: midiNote,
      heldNotes: [midiNote],
      targetFreq,
      currentFreq: startFreq,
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
      pendingReleaseTime: null,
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
    if (v && !v.released) {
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
      v.pendingReleaseTime = safeReleaseTime;
    } else {
      v.released = true;
      v.releaseTime = safeReleaseTime;
      v.pendingReleaseTime = null;
    }

    // 1. Exponential analog RC release toward exact 0.0 (C0 continuous!)
    const relTau = Math.max(0.006, relSec / 5.2);
    safeCancelAndHold(v.vca.gain, safeReleaseTime);
    v.vca.gain.setTargetAtTime(0, safeReleaseTime, relTau);

    // 2. Guaranteed 8ms linear micro fade-out to exact 0.0 at the end of the exponential tail
    //    so disconnecting/stopping the voice NEVER cuts a non-zero sample (zero digital clicks!)
    const tailSec = Math.max(relTau * 6.5, relSec * 1.65);
    const fadeOutStart = Math.max(v.startTime + 0.006, safeReleaseTime + tailSec);
    const zeroTime = fadeOutStart + 0.008;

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
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of [...this.voices]) {
      this.forceStopVoice(v, now);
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

    // Update subtle shared analog noise floor proportional to active voices & drift
    if (this.globalNoiseGain) {
      const driftNorm = p.master.analogDrift / 100;
      const noiseLvl = this.voices.length > 0 ? driftNorm * driftNorm * 0.016 : 0;
      this.globalNoiseGain.gain.setTargetAtTime(noiseLvl, audioNow, 0.04);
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

    // 2. Process every active voice
    for (let vIdx = 0; vIdx < this.voices.length; vIdx++) {
      const v = this.voices[vIdx];

      // Apply any queued sequencer mono/legato retrigger events at their exact audio clock time
      while (v.scheduledRetriggers.length > 0 && audioNow >= v.scheduledRetriggers[0].time - 0.001) {
        const ev = v.scheduledRetriggers.shift()!;
        v.released = false;
        v.releaseTime = null;
        v.note = ev.note;
        v.targetFreq = ev.targetFreq;
        v.stepGlideSec = ev.stepGlideSec;
        if (ev.snapFreq) v.currentFreq = ev.targetFreq;
        v.velocity = ev.velocity;
        v.cutoffLockOffset = ev.cutoffLockOffset;
        v.accentBoost = ev.accentBoost;
        if (!ev.skipEnv1) v.env1StartTime = ev.time;
        if (!ev.skipEnv2) v.env2StartTime = ev.time;
        if (!ev.skipPitchEnv) v.pitchEnvStartTime = ev.time;
      }

      // Activate scheduled future release once audio clock reaches pendingReleaseTime
      if (v.pendingReleaseTime !== null && audioNow >= v.pendingReleaseTime) {
        v.released = true;
        v.releaseTime = v.pendingReleaseTime;
        v.pendingReleaseTime = null;
      }

      const elapsedVoice = Math.max(0, audioNow - v.startTime);
      const elapsedEnv1 = Math.max(0, audioNow - v.env1StartTime);
      const elapsedEnv2 = Math.max(0, audioNow - v.env2StartTime);
      const elapsedPitch = Math.max(0, audioNow - v.pitchEnvStartTime);
      const releaseElapsed = v.releaseTime !== null ? Math.max(0, audioNow - v.releaseTime) : null;

      // Glide frequency interpolation — ZERO glide when both master Glide and step Slide are 0
      const activeGlideSec = Math.max(p.master.glide, v.stepGlideSec);
      if (activeGlideSec <= 0.002) {
        v.currentFreq = v.targetFreq;
      } else if (Math.abs(v.currentFreq - v.targetFreq) > 0.01) {
        const alpha = 1 - Math.exp(-dt / (activeGlideSec * 0.35 + 0.003));
        v.currentFreq += (v.targetFreq - v.currentFreq) * alpha;
      } else {
        v.currentFreq = v.targetFreq;
      }

      // Evaluate Envelopes (each with 4ms micro fade-in, 6ms micro fade-out, & exact release freeze!)
      const relEnv1At = v.releaseTime !== null ? Math.max(0, v.releaseTime - v.env1StartTime) : undefined;
      const relEnv2At = v.releaseTime !== null ? Math.max(0, v.releaseTime - v.env2StartTime) : undefined;
      const relPitchAt = v.releaseTime !== null ? Math.max(0, v.releaseTime - v.pitchEnvStartTime) : undefined;
      const env1Val = evalAdsrValue(p.env1, elapsedEnv1, releaseElapsed, relEnv1At);
      const env2Val = evalAdsrValue(p.env2, elapsedEnv2, releaseElapsed, relEnv2At);
      const pitchEnvVal = evalAdsrValue(p.pitchEnv, elapsedPitch, releaseElapsed, relPitchAt);

      // Evaluate LFOs for this voice (retrigger + fade-in)
      const fade1 = p.lfo1.fadeIn > 0.01 ? Math.min(1, elapsedVoice / p.lfo1.fadeIn) : 1;
      const fade2 = p.lfo2.fadeIn > 0.01 ? Math.min(1, elapsedVoice / p.lfo2.fadeIn) : 1;

      const phase1 = p.lfo1.retrigger ? (this.lfo1Phase - v.lfo1StartOffset + 1) % 1 : this.lfo1Phase;
      const phase2 = p.lfo2.retrigger ? (this.lfo2Phase - v.lfo2StartOffset + 1) % 1 : this.lfo2Phase;

      const lfo1Val = evalLfoWave(p.lfo1.waveform, phase1, this.lfo1Sh) * p.lfo1.depth * fade1;
      const lfo2Val = evalLfoWave(p.lfo2.waveform, phase2, this.lfo2Sh) * p.lfo2.depth * fade2;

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

      this.updateOscBankPitch(v.osc1, freq1, spread1, effectiveDrift, audioNow);
      this.updateOscBankPitch(v.osc2, freq2, spread2, effectiveDrift, audioNow);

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
    audioNow: number
  ): void {
    const spreadNorm = Math.max(0, Math.min(1, spreadPct / 100));
    const spreadCents = spreadNorm * (bank.isUnison ? 66 : 48);
    // 2-Voice Unison detune smoothly scaled by Spread knob (3¢..40¢) + subtle analog drift
    const unisonCents = 2.5 + spreadNorm * 37.5 + effectiveDrift * 4.2;

    for (let i = 0; i < bank.nodes.length; i++) {
      const osc = bank.nodes[i];
      // Fast 1.2ms de-zipper eliminates audible 60ms pitch swoop on note triggers
      osc.frequency.setTargetAtTime(baseFreq, audioNow, 0.0012);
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

    // Update stereo pan width smoothly with Spread knob for 2-voice Unison & Supersaw
    if (bank.panners.length >= 2) {
      const panWidth =
        bank.waveform === 'supersaw'
          ? (bank.isUnison ? 0.45 + spreadNorm * 0.5 : 0.35 + spreadNorm * 0.4)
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
        if (v.isSeqVoice) {
          v.scheduledRetriggers = [];
          this.releaseVoice(v, now, Math.min(0.15, this.patch.env1.release));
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

    for (let r = 0; r < ratchets; r++) {
      const trigTime = actualTime + r * subDur;
      const isTiedTail = step.tie && r === ratchets - 1;
      const gateLen = isTiedTail ? subDur * 1.08 : subDur * Math.max(0.12, step.gate);

      const voiceId = this.noteOn(finalNote, step.velocity, {
        time: trigTime,
        isSeqVoice: true,
        slide: step.slide && r === 0,
        accent: step.accent,
        cutoffLockOffset: step.cutoffOffset,
      });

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
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
    }
  }
}
