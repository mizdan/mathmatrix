import { LiveTelemetry, SequencerPattern, SynthPatch } from './types';

interface JuceNativeBackend {
  emitEvent?: (eventId: string, payload: unknown) => void;
  addEventListener?: (eventId: string, fn: (payload: unknown) => void) => number;
  removeEventListener?: (token: number) => void;
}

declare global {
  interface Window {
    __JUCE__?: {
      backend?: JuceNativeBackend;
      initialisationData?: Record<string, unknown>;
    };
  }
}

export interface HostStateEvent {
  patch?: SynthPatch;
  pattern?: SequencerPattern;
  bpm?: number;
  seqHostSync?: boolean;
}

export interface HostTelemetryEvent {
  lfo1Value: number;
  lfo2Value: number;
  driftCentsOsc1: number;
  driftCentsOsc2: number;
  driftWarmth: number;
  activeVoices: number;
  slotOutputs: number[];
  levelL?: number;
  levelR?: number;
  bpm?: number;
  hostPlaying?: boolean;
  hostClockLocked?: boolean;
  currentStep?: number;
}

/**
 * Native JUCE 8 WebView Bridge (VST3 / macOS AudioUnit / iPad AUv3).
 * When running inside the native plugin shell (window.__JUCE__), audio DSP runs
 * natively in C++20 and the browser Web Audio engine stays dormant (zero double CPU).
 * When running in a regular web browser, all methods are safe no-ops.
 */
class NativePluginBridge {
  private readonly nativeHost: boolean;
  private latestTelemetry: LiveTelemetry = {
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
  private listenersBound = false;
  private onHostTempoCb: ((bpm: number, locked: boolean) => void) | null = null;
  private onHostTransportCb: ((playing: boolean) => void) | null = null;
  private onHostStepCb: ((step: number) => void) | null = null;
  private onHostStateCb: ((state: HostStateEvent) => void) | null = null;

  constructor() {
    this.nativeHost =
      typeof window !== 'undefined' &&
      Boolean(window.__JUCE__ && window.__JUCE__.backend);
  }

  public isNativePlugin(): boolean {
    return this.nativeHost;
  }

  public getTelemetry(): LiveTelemetry {
    return this.latestTelemetry;
  }

  public bindListeners(callbacks: {
    onHostTempo?: (bpm: number, locked: boolean) => void;
    onHostTransport?: (playing: boolean) => void;
    onHostStep?: (step: number) => void;
    onHostState?: (state: HostStateEvent) => void;
  }): () => void {
    this.onHostTempoCb = callbacks.onHostTempo ?? null;
    this.onHostTransportCb = callbacks.onHostTransport ?? null;
    this.onHostStepCb = callbacks.onHostStep ?? null;
    this.onHostStateCb = callbacks.onHostState ?? null;

    if (!this.nativeHost || this.listenersBound) {
      return () => {
        this.onHostTempoCb = null;
        this.onHostTransportCb = null;
        this.onHostStepCb = null;
        this.onHostStateCb = null;
      };
    }

    const backend = window.__JUCE__?.backend;
    if (!backend?.addEventListener) return () => {};

    this.listenersBound = true;
    const t1 = backend.addEventListener('mathmatrix_telemetry', (raw) => {
      const data = raw as HostTelemetryEvent | null;
      if (!data) return;
      this.latestTelemetry.lfo1Value = data.lfo1Value ?? 0;
      this.latestTelemetry.lfo2Value = data.lfo2Value ?? 0;
      this.latestTelemetry.driftCentsOsc1 = data.driftCentsOsc1 ?? 0;
      this.latestTelemetry.driftCentsOsc2 = data.driftCentsOsc2 ?? 0;
      this.latestTelemetry.driftWarmth = data.driftWarmth ?? 0;
      this.latestTelemetry.activeVoices = data.activeVoices ?? 0;
      if (Array.isArray(data.slotOutputs)) {
        for (let i = 0; i < 8; i++) {
          this.latestTelemetry.slotOutputs[i] = data.slotOutputs[i] ?? 0;
        }
      }
      this.latestTelemetry.levelL = typeof data.levelL === 'number' ? data.levelL : 0;
      this.latestTelemetry.levelR = typeof data.levelR === 'number' ? data.levelR : 0;
      if (typeof data.bpm === 'number' && this.onHostTempoCb) {
        this.onHostTempoCb(data.bpm, Boolean(data.hostClockLocked));
      }
      if (typeof data.hostPlaying === 'boolean' && this.onHostTransportCb) {
        this.onHostTransportCb(data.hostPlaying);
      }
      if (typeof data.currentStep === 'number' && this.onHostStepCb) {
        this.onHostStepCb(data.currentStep);
      }
    });

    const t2 = backend.addEventListener('mathmatrix_state', (raw) => {
      const state = raw as HostStateEvent | null;
      if (state && this.onHostStateCb) {
        this.onHostStateCb(state);
      }
    });

    this.emit('uiReady', {});

    return () => {
      this.listenersBound = false;
      if (backend.removeEventListener) {
        backend.removeEventListener(t1);
        backend.removeEventListener(t2);
      }
    };
  }

  private emit(eventId: string, payload: unknown): void {
    if (!this.nativeHost) return;
    try {
      window.__JUCE__?.backend?.emitEvent?.(eventId, payload);
    } catch {
      // ignore if host temporarily unavailable
    }
  }

  public sendPatch(patch: SynthPatch): void {
    this.emit('setPatch', patch);
  }

  public sendSequencer(bpm: number, pattern: SequencerPattern, hostSync: boolean): void {
    this.emit('setSequencer', { bpm, pattern, hostSync });
  }

  public sendTransport(playing: boolean): void {
    this.emit('setTransport', { playing });
  }

  public sendNoteOn(midiNote: number, velocity: number): void {
    this.emit('noteOn', { note: midiNote, velocity });
  }

  public sendNoteOff(midiNote: number): void {
    this.emit('noteOff', { note: midiNote });
  }

  public sendAllNotesOff(): void {
    this.emit('allNotesOff', {});
  }
}

export const nativeBridge = new NativePluginBridge();
