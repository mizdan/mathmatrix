import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Dices,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import { SynthEngine } from './audio/SynthEngine';
import { nativeBridge } from './audio/nativeBridge';
import { generateCoherentPresetName } from './audio/presetNameLibrary';
import {
  applyRandomSlideTimesToPattern,
  DEFAULT_PATTERN,
  FACTORY_PRESETS,
  INIT_PATCH,
  PRESET_CATEGORIES,
} from './audio/presets';
import { generateRandomSound } from './audio/soundGenerator';
import { Preset, SequencerPattern, SynthPatch } from './audio/types';
import { DriftAndRingModModule } from './components/DriftAndRingModModule';
import { EnvelopeModule, PitchEnvelopeModule } from './components/EnvelopeModule';
import { FilterModule } from './components/FilterModule';
import { LfoModule } from './components/LfoModule';
import { ModMatrixModule } from './components/ModMatrixModule';
import { OscillatorModule } from './components/OscillatorModule';
import { SequencerModule } from './components/SequencerModule';
import { SKIN_LIST, SKIN_THEMES, SkinId, SkinProvider } from './components/SkinContext';

type ViewSection = 'synth' | 'seq-matrix';

// Locked iPad Landscape hardware faceplate geometry (1140×830 = 1.3735:1 — authentic iPad landscape)
const DESIGN_W = 1140;
const DESIGN_H = 830;

const STORAGE_PRESETS_KEY = 'vela_analog_user_presets_v1';
const STORAGE_FAVORITES_KEY = 'mathmatrix_favorite_presets_v1';
const STORAGE_BANKS_KEY = 'vela_analog_seq_banks_v1';
const STORAGE_SKIN_KEY = 'mathmatrix_skin_v1';

function loadFavoriteIds(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function loadInitialSkin(): SkinId {
  try {
    const raw = localStorage.getItem(STORAGE_SKIN_KEY);
    if (raw === 'latte' || raw === 'obsidian' || raw === 'atelier' || raw === 'crimson') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'latte';
}

const NAV_TABS: Array<{ id: ViewSection; label: string }> = [
  { id: 'synth', label: 'Synthesizer' },
  { id: 'seq-matrix', label: 'Sequencer & Mod Matrix' },
];

// Background QWERTY musical keyboard mapping (no visual keyboard UI)
const QWERTY_TO_SEMITONE: Record<string, number> = {
  a: 0,
  w: 1,
  s: 2,
  e: 3,
  d: 4,
  f: 5,
  t: 6,
  g: 7,
  y: 8,
  h: 9,
  u: 10,
  j: 11,
  k: 12,
  o: 13,
  l: 14,
  p: 15,
};

function cloneData<T>(obj: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(obj);
  }
  return JSON.parse(JSON.stringify(obj)) as T;
}

function migrateLegacyPreset(raw: Preset): Preset {
  const f = raw.patch?.filter as unknown as Record<string, unknown> | undefined;
  if (!f) return raw;
  const oldType = String(f.type ?? 'ladder');
  let type: 'ladder' | 'svf' | 'dual' = 'ladder';
  let morph = typeof f.morph === 'number' ? f.morph : 0;
  if (oldType === 'svf' || oldType === 'ladder' || oldType === 'dual') {
    type = oldType;
  } else if (oldType === 'lowpass12') {
    type = 'svf';
    morph = 0;
  } else if (oldType === 'bandpass') {
    type = 'svf';
    morph = 1;
  } else if (oldType === 'highpass') {
    type = 'svf';
    morph = 2;
  }
  const rawRes = typeof f.resonance === 'number' ? f.resonance : 0.3;
  const resonance = rawRes > 1 ? Math.min(1, rawRes / 16) : Math.max(0, rawRes);
  return {
    ...raw,
    patch: {
      ...raw.patch,
      osc1: {
        ...raw.patch.osc1,
        unison: Boolean(raw.patch.osc1?.unison),
        noiseType: raw.patch.osc1?.noiseType ?? 'white',
        pulseWidth: typeof raw.patch.osc1?.pulseWidth === 'number' ? raw.patch.osc1.pulseWidth : 50,
        pwmDepth: typeof raw.patch.osc1?.pwmDepth === 'number' ? raw.patch.osc1.pwmDepth : 0,
        pwmSource: raw.patch.osc1?.pwmSource ?? 'lfo1',
      },
      osc2: {
        ...raw.patch.osc2,
        unison: Boolean(raw.patch.osc2?.unison),
        noiseType: raw.patch.osc2?.noiseType ?? 'white',
        pulseWidth: typeof raw.patch.osc2?.pulseWidth === 'number' ? raw.patch.osc2.pulseWidth : 50,
        pwmDepth: typeof raw.patch.osc2?.pwmDepth === 'number' ? raw.patch.osc2.pwmDepth : 0,
        pwmSource: raw.patch.osc2?.pwmSource ?? 'lfo2',
      },
      env1: { ...raw.patch.env1, legato: Boolean(raw.patch.env1?.legato) },
      env2: { ...raw.patch.env2, legato: Boolean(raw.patch.env2?.legato) },
      pitchEnv: { ...raw.patch.pitchEnv, legato: Boolean(raw.patch.pitchEnv?.legato) },
      master: {
        ...raw.patch.master,
        legato: Boolean(raw.patch.master?.legato),
        glideCurve: 'exp',
      },
      filter: {
        ...raw.patch.filter,
        type,
        morph,
        resonance,
      },
    },
    pattern: raw.pattern
      ? applyRandomSlideTimesToPattern(raw.pattern, raw.id || raw.name || 'user-preset', true)
      : undefined,
  };
}

function loadUserPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(migrateLegacyPreset) : [];
  } catch {
    return [];
  }
}

function loadInitialBanks(): SequencerPattern[] {
  try {
    const raw = localStorage.getItem(STORAGE_BANKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === 4) {
        return parsed.map((pat, idx) =>
          applyRandomSlideTimesToPattern(pat, `saved-bank-${idx}`, true)
        );
      }
    }
  } catch {
    // fallback
  }
  return [
    cloneData(FACTORY_PRESETS[0].pattern || DEFAULT_PATTERN),
    cloneData(FACTORY_PRESETS[1].pattern || DEFAULT_PATTERN),
    cloneData(FACTORY_PRESETS[2].pattern || DEFAULT_PATTERN),
    cloneData(FACTORY_PRESETS[3].pattern || DEFAULT_PATTERN),
  ];
}

export default function App() {
  const [skin, setSkin] = useState<SkinId>(() => loadInitialSkin());
  const [userPresets, setUserPresets] = useState<Preset[]>(() => loadUserPresets());
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadFavoriteIds());
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(FACTORY_PRESETS[0].id);
  const [generatedPresetLabel, setGeneratedPresetLabel] = useState<string | null>(null);
  const [patch, setPatch] = useState<SynthPatch>(() => cloneData(FACTORY_PRESETS[0].patch));
  const [view, setView] = useState<ViewSection>('synth');

  // Persist chosen hardware skin
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SKIN_KEY, skin);
    } catch {
      // ignore
    }
  }, [skin]);

  // Persist favorite preset IDs
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_FAVORITES_KEY, JSON.stringify(favoriteIds));
    } catch {
      // ignore
    }
  }, [favoriteIds]);

  // Sequencer state (4 banks A-D) & DAW / Host Sync
  const [bpm, setBpm] = useState<number>(FACTORY_PRESETS[0].bpm ?? 118);
  const [seqHostSync, setSeqHostSync] = useState<boolean>(false);
  const [hostClockLocked, setHostClockLocked] = useState<boolean>(false);
  const [banks, setBanks] = useState<SequencerPattern[]>(() => loadInitialBanks());
  const [activeBank, setActiveBank] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentStep, setCurrentStep] = useState<number>(-1);

  const seqHostSyncRef = useRef<boolean>(seqHostSync);
  seqHostSyncRef.current = seqHostSync;
  const delaySyncRef = useRef<boolean>(Boolean(patch.master.delaySync));
  delaySyncRef.current = Boolean(patch.master.delaySync);
  const bpmRef = useRef<number>(bpm);
  bpmRef.current = bpm;
  const banksRef = useRef<SequencerPattern[]>(banks);
  banksRef.current = banks;
  const activeBankRef = useRef<number>(activeBank);
  activeBankRef.current = activeBank;

  const baseOctaveRef = useRef<number>(3);
  const pressedKeysRef = useRef<Map<string, number>>(new Map());
  const viewRef = useRef<ViewSection>(view);
  viewRef.current = view;

  // Proportional locked iPad aspect-ratio scaling (identical across VST3, AU, iPad, and Browser)
  const isNative = nativeBridge.isNativePlugin();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [uiScale, setUiScale] = useState<number>(() => {
    if (typeof window === 'undefined') return 1;
    const pad = isNative ? 0 : 16;
    return Math.max(0.25, Math.min((window.innerWidth - pad) / DESIGN_W, (window.innerHeight - pad) / DESIGN_H));
  });

  useEffect(() => {
    const el = viewportRef.current;
    const pad = isNative ? 0 : 16;
    const recalc = () => {
      const w = el ? el.clientWidth : window.innerWidth;
      const h = el ? el.clientHeight : window.innerHeight;
      if (w > 0 && h > 0) {
        const nextScale = Math.max(0.25, Math.min((w - pad) / DESIGN_W, (h - pad) / DESIGN_H));
        setUiScale((prev) => (Math.abs(prev - nextScale) > 0.0005 ? nextScale : prev));
      }
    };
    recalc();
    const ro = el ? new ResizeObserver(recalc) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', recalc);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', recalc);
    };
  }, [isNative]);

  // Preset Save UI state
  const [showSavePrompt, setShowSavePrompt] = useState<boolean>(false);
  const [saveName, setSaveName] = useState<string>('');

  const engineRef = useRef<SynthEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new SynthEngine(patch);
  }
  const engine = engineRef.current;

  useEffect(() => {
    engine.updatePatch(patch);
  }, [engine, patch]);

  useEffect(() => {
    if (nativeBridge.isNativePlugin()) {
      nativeBridge.sendSequencer(bpm, banks[activeBank], seqHostSync);
      return;
    }
    engine.setSequencerData(bpm, banks[activeBank], (stepIdx) => {
      // Avoid unnecessary React tree re-renders while on the Synthesizer tab!
      if (viewRef.current === 'seq-matrix' || stepIdx === -1) {
        setCurrentStep(stepIdx);
      }
    });
  }, [engine, bpm, banks, activeBank, seqHostSync]);

  // Debounce localStorage bank writes (prevents synchronous JSON serialization during drag painting!)
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_BANKS_KEY, JSON.stringify(banks));
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(id);
  }, [banks]);

  // Prime AudioContext & ASM-2 AudioWorklet on first user gesture (skipped inside native VST3/AU/AUv3)
  useEffect(() => {
    if (nativeBridge.isNativePlugin()) {
      nativeBridge.sendPatch(patch);
      nativeBridge.sendSequencer(bpmRef.current, banksRef.current[activeBankRef.current], seqHostSyncRef.current);
      const unbind = nativeBridge.bindListeners({
        onHostTempo: (hostBpm, locked) => {
          setHostClockLocked(locked);
          if ((seqHostSyncRef.current || delaySyncRef.current) && hostBpm !== bpmRef.current) {
            setBpm(Math.max(40, Math.min(240, Math.round(hostBpm))));
          }
        },
        onHostTransport: (playing) => {
          if (seqHostSyncRef.current) {
            setIsPlaying(playing);
            if (!playing) setCurrentStep(-1);
          }
        },
        onHostStep: (stepIdx) => {
          if (viewRef.current === 'seq-matrix' || stepIdx === -1) {
            setCurrentStep(stepIdx);
          }
        },
        onHostState: (state) => {
          if (state.patch) setPatch(cloneData(state.patch));
          if (typeof state.bpm === 'number') setBpm(state.bpm);
          if (typeof state.seqHostSync === 'boolean') setSeqHostSync(state.seqHostSync);
          if (state.pattern) {
            setBanks((prev) =>
              prev.map((b, i) => (i === activeBankRef.current ? cloneData(state.pattern!) : b))
            );
          }
        },
      });
      return unbind;
    }

    const prime = () => {
      engine.initAudio();
      window.removeEventListener('pointerdown', prime);
      window.removeEventListener('keydown', prime);
    };
    window.addEventListener('pointerdown', prime, { passive: true });
    window.addEventListener('keydown', prime, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', prime);
      window.removeEventListener('keydown', prime);
      engine.dispose();
    };
  }, [engine]);

  const handleTogglePlay = useCallback(() => {
    if (nativeBridge.isNativePlugin()) {
      setIsPlaying((prev) => {
        const next = !prev;
        nativeBridge.sendTransport(next);
        if (!next) setCurrentStep(-1);
        return next;
      });
      return;
    }
    if (engine.isSequencerRunning()) {
      engine.stopSequencer();
      setIsPlaying(false);
      setCurrentStep(-1);
    } else {
      engine.setSequencerData(bpm, banks[activeBank], (stepIdx) => {
        if (viewRef.current === 'seq-matrix' || stepIdx === -1) {
          setCurrentStep(stepIdx);
        }
      });
      engine.startSequencer();
      setIsPlaying(true);
    }
  }, [engine, bpm, banks, activeBank]);

  // Background QWERTY note trigger + Spacebar play/stop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.code === 'Space') {
        if (target?.tagName === 'BUTTON') return;
        e.preventDefault();
        handleTogglePlay();
        return;
      }

      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        baseOctaveRef.current = Math.max(1, baseOctaveRef.current - 1);
        return;
      }
      if (key === 'x') {
        baseOctaveRef.current = Math.min(5, baseOctaveRef.current + 1);
        return;
      }
      if (key in QWERTY_TO_SEMITONE && !pressedKeysRef.current.has(key)) {
        const midi = (baseOctaveRef.current + 1) * 12 + QWERTY_TO_SEMITONE[key];
        pressedKeysRef.current.set(key, midi);
        engine.noteOn(midi, 104);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const midi = pressedKeysRef.current.get(key);
      if (midi !== undefined) {
        pressedKeysRef.current.delete(key);
        engine.noteOff(midi);
      }
    };

    const releaseAllQwerty = () => {
      if (pressedKeysRef.current.size === 0) return;
      for (const midi of pressedKeysRef.current.values()) {
        engine.noteOff(midi);
      }
      pressedKeysRef.current.clear();
    };

    const onVisibilityChange = () => {
      if (document.hidden) releaseAllQwerty();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllQwerty);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAllQwerty);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [engine, handleTogglePlay]);

  // Web MIDI Note/CC + Real DAW / Host MIDI Clock (0xF8) & Transport (0xFA/0xFB/0xFC) Receiver
  useEffect(() => {
    const clockTimes: number[] = [];
    let lockTimeout: number | null = null;

    const markHostClockActive = () => {
      setHostClockLocked(true);
      if (lockTimeout !== null) window.clearTimeout(lockTimeout);
      lockTimeout = window.setTimeout(() => {
        setHostClockLocked(false);
        clockTimes.length = 0;
      }, 1500);
    };

    const startFromHost = () => {
      engine.setSequencerData(bpmRef.current, banksRef.current[activeBankRef.current], (stepIdx) => {
        if (viewRef.current === 'seq-matrix' || stepIdx === -1) {
          setCurrentStep(stepIdx);
        }
      });
      if (!engine.isSequencerRunning()) {
        engine.startSequencer();
      }
      setIsPlaying(true);
    };

    const stopFromHost = () => {
      if (engine.isSequencerRunning()) {
        engine.stopSequencer();
      }
      setIsPlaying(false);
      setCurrentStep(-1);
    };

    // Host WebView / DAW postMessage bridge (for VST3 / AU WebView hosts)
    const onHostMessage = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; bpm?: number; playing?: boolean } | null;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'HOST_TEMPO' && typeof msg.bpm === 'number') {
        if (seqHostSyncRef.current || delaySyncRef.current) {
          const clamped = Math.max(40, Math.min(240, Math.round(msg.bpm)));
          setBpm(clamped);
          markHostClockActive();
        }
      } else if (msg.type === 'HOST_TRANSPORT' && typeof msg.playing === 'boolean') {
        if (seqHostSyncRef.current) {
          markHostClockActive();
          if (msg.playing) startFromHost();
          else stopFromHost();
        }
      }
    };
    window.addEventListener('message', onHostMessage);

    let activeAccess: MIDIAccess | null = null;
    if (typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator) {
      (navigator as Navigator & { requestMIDIAccess: () => Promise<MIDIAccess> })
        .requestMIDIAccess()
        .then((access) => {
          activeAccess = access;
          const bindInputs = () => {
            access.inputs.forEach((input) => {
              input.onmidimessage = (ev: MIDIMessageEvent) => {
                const data = ev.data;
                if (!data || data.length < 1) return;
                const rawStatus = data[0];

                // MIDI System Realtime Clock & Transport (1-byte messages)
                if (rawStatus === 0xf8) {
                  if (seqHostSyncRef.current || delaySyncRef.current) {
                    const now = performance.now();
                    clockTimes.push(now);
                    if (clockTimes.length > 25) clockTimes.shift();
                    if (clockTimes.length >= 12) {
                      const elapsed = clockTimes[clockTimes.length - 1] - clockTimes[0];
                      const pulses = clockTimes.length - 1;
                      const avgPulseMs = elapsed / pulses;
                      const measuredBpm = Math.round(60000 / (avgPulseMs * 24));
                      if (measuredBpm >= 40 && measuredBpm <= 240 && measuredBpm !== bpmRef.current) {
                        setBpm(measuredBpm);
                      }
                    }
                    markHostClockActive();
                  }
                  return;
                }
                if (rawStatus === 0xfa || rawStatus === 0xfb) {
                  if (seqHostSyncRef.current) {
                    markHostClockActive();
                    startFromHost();
                  }
                  return;
                }
                if (rawStatus === 0xfc) {
                  if (seqHostSyncRef.current) {
                    stopFromHost();
                  }
                  return;
                }

                if (data.length < 2) return;
                const status = rawStatus & 0xf0;
                const d1 = data[1];
                const d2 = data[2] ?? 0;
                if (status === 0x90 && d2 > 0) {
                  engine.noteOn(d1, d2);
                } else if (status === 0x80 || (status === 0x90 && d2 === 0)) {
                  engine.noteOff(d1);
                } else if (status === 0xb0 && d1 === 1) {
                  engine.setModWheel(d2 / 127);
                } else if (status === 0xe0) {
                  const bend = (((d2 << 7) | d1) - 8192) / 8192;
                  engine.setPitchBend(bend);
                }
              };
            });
          };
          bindInputs();
          access.onstatechange = bindInputs;
        })
        .catch(() => {
          // ignore if MIDI unavailable
        });
    }

    return () => {
      window.removeEventListener('message', onHostMessage);
      if (lockTimeout !== null) window.clearTimeout(lockTimeout);
      if (activeAccess) {
        activeAccess.inputs.forEach((inp) => {
          inp.onmidimessage = null;
        });
      }
    };
  }, [engine]);

  // Stable functional patch updaters — 100% immune to stale closures when moving multiple knobs/buttons rapidly
  const setOsc1 = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['osc1']>>>(
    (next) => setPatch((p) => ({ ...p, osc1: typeof next === 'function' ? next(p.osc1) : next })),
    []
  );
  const setOsc2 = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['osc2']>>>(
    (next) => setPatch((p) => ({ ...p, osc2: typeof next === 'function' ? next(p.osc2) : next })),
    []
  );
  const setMaster = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['master']>>>(
    (next) => setPatch((p) => ({ ...p, master: typeof next === 'function' ? next(p.master) : next })),
    []
  );
  const setLfo1 = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['lfo1']>>>(
    (next) => setPatch((p) => ({ ...p, lfo1: typeof next === 'function' ? next(p.lfo1) : next })),
    []
  );
  const setLfo2 = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['lfo2']>>>(
    (next) => setPatch((p) => ({ ...p, lfo2: typeof next === 'function' ? next(p.lfo2) : next })),
    []
  );
  const setFilter = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['filter']>>>(
    (next) => setPatch((p) => ({ ...p, filter: typeof next === 'function' ? next(p.filter) : next })),
    []
  );
  const setEnv1 = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['env1']>>>(
    (next) => setPatch((p) => ({ ...p, env1: typeof next === 'function' ? next(p.env1) : next })),
    []
  );
  const setEnv2 = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['env2']>>>(
    (next) => setPatch((p) => ({ ...p, env2: typeof next === 'function' ? next(p.env2) : next })),
    []
  );
  const setPitchEnv = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['pitchEnv']>>>(
    (next) =>
      setPatch((p) => ({ ...p, pitchEnv: typeof next === 'function' ? next(p.pitchEnv) : next })),
    []
  );
  const setModMatrix = useCallback<React.Dispatch<React.SetStateAction<SynthPatch['modMatrix']>>>(
    (next) =>
      setPatch((p) => ({ ...p, modMatrix: typeof next === 'function' ? next(p.modMatrix) : next })),
    []
  );

  const allPresets = useMemo(
    () => [...FACTORY_PRESETS, ...userPresets],
    [userPresets]
  );

  const presetById = useMemo(() => {
    const map = new Map<string, Preset>();
    for (const p of allPresets) map.set(p.id, p);
    return map;
  }, [allPresets]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const favoritePresets = useMemo(() => {
    const list: Preset[] = [];
    for (const id of favoriteIds) {
      const p = presetById.get(id);
      if (p) list.push(p);
    }
    return list;
  }, [favoriteIds, presetById]);

  const existingPresetNameSet = useMemo(
    () => new Set(allPresets.map((p) => p.name.toLowerCase())),
    [allPresets]
  );

  const currentPreset = presetById.get(selectedPresetId);
  const isCurrentFavorite = Boolean(currentPreset && favoriteSet.has(currentPreset.id));

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of FACTORY_PRESETS) {
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    }
    return counts;
  }, []);

  const numberedFactoryPresets = useMemo(() => {
    return FACTORY_PRESETS.map((preset, idx) => ({
      preset,
      number: String(idx + 1).padStart(4, '0'),
    }));
  }, []);

  const filteredFactoryItems = useMemo(() => {
    if (selectedCategory === 'ALL') return numberedFactoryPresets;
    if (selectedCategory === 'USER' || selectedCategory === 'FAVORITES') return [];
    return numberedFactoryPresets.filter((item) => item.preset.category === selectedCategory);
  }, [numberedFactoryPresets, selectedCategory]);

  const navigablePresets = useMemo(() => {
    if (selectedCategory === 'FAVORITES') return favoritePresets;
    if (selectedCategory === 'USER') return userPresets;
    if (selectedCategory === 'ALL') return allPresets;
    return filteredFactoryItems.map((item) => item.preset);
  }, [selectedCategory, favoritePresets, userPresets, allPresets, filteredFactoryItems]);

  const silenceAllNotes = () => {
    pressedKeysRef.current.clear();
    engine.flushForPresetChange();
  };

  const handleSelectPreset = (presetId: string) => {
    if (presetId === '__generated__') return;
    if (presetId === 'init-patch') {
      silenceAllNotes();
      setGeneratedPresetLabel(null);
      setSelectedPresetId('init-patch');
      setPatch(cloneData(INIT_PATCH));
      return;
    }
    const found = presetById.get(presetId);
    if (!found) return;
    silenceAllNotes();
    setGeneratedPresetLabel(null);
    setSelectedPresetId(found.id);
    setPatch(cloneData(found.patch));
    if (found.bpm) setBpm(found.bpm);
    if (found.pattern) {
      setBanks((prev) =>
        prev.map((b, i) => (i === activeBank ? cloneData(found.pattern!) : b))
      );
    }
  };

  const handleGenerateSound = () => {
    silenceAllNotes();
    const generated = generateRandomSound();
    setPatch(cloneData(generated.patch));
    setBpm(generated.bpm);
    setBanks((prev) =>
      prev.map((b, i) => (i === activeBank ? cloneData(generated.pattern) : b))
    );
    setGeneratedPresetLabel(`${generated.typeLabel} · ${generated.name}`);
    setSelectedPresetId('__generated__');
  };

  const handleSelectCategory = (nextCat: string) => {
    setSelectedCategory(nextCat);
    if (nextCat === 'ALL') return;
    if (nextCat === 'FAVORITES') {
      if (favoritePresets.length > 0 && !favoriteSet.has(selectedPresetId)) {
        handleSelectPreset(favoritePresets[0].id);
      }
      return;
    }
    if (nextCat === 'USER') {
      if (userPresets.length > 0 && !currentPreset?.isUser) {
        handleSelectPreset(userPresets[0].id);
      }
      return;
    }
    const firstInCat = FACTORY_PRESETS.find((p) => p.category === nextCat);
    if (firstInCat && currentPreset?.category !== nextCat) {
      handleSelectPreset(firstInCat.id);
    }
  };

  const handleToggleFavoriteCurrent = () => {
    if (!currentPreset) return;
    const id = currentPreset.id;
    setFavoriteIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev]
    );
  };

  const handleToggleFavoritesBank = () => {
    if (selectedCategory === 'FAVORITES') {
      setSelectedCategory('ALL');
    } else {
      handleSelectCategory('FAVORITES');
    }
  };

  const handleStepPreset = (delta: -1 | 1) => {
    const list = navigablePresets.length > 0 ? navigablePresets : allPresets;
    if (list.length === 0) return;
    const currentIdx = list.findIndex((p) => p.id === selectedPresetId);
    const nextIdx =
      currentIdx === -1
        ? delta > 0
          ? 0
          : list.length - 1
        : (currentIdx + delta + list.length) % list.length;
    handleSelectPreset(list[nextIdx].id);
  };

  const handleRandomPreset = () => {
    const list = navigablePresets.length > 0 ? navigablePresets : allPresets;
    if (list.length === 0) return;
    if (list.length === 1) {
      handleSelectPreset(list[0].id);
      return;
    }
    let idx = Math.floor(Math.random() * list.length);
    if (list[idx].id === selectedPresetId) {
      idx = (idx + 1) % list.length;
    }
    handleSelectPreset(list[idx].id);
  };

  const handleOpenSavePrompt = () => {
    setSaveName(
      generatedPresetLabel
        ? generatedPresetLabel.replace(/^[^·]+·\s*/, '')
        : generateCoherentPresetName(patch, existingPresetNameSet, false)
    );
    setShowSavePrompt(true);
  };

  const handleRollSaveName = () => {
    setSaveName(generateCoherentPresetName(patch, existingPresetNameSet, true));
  };

  const handleSaveUserPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed =
      saveName.trim() || generateCoherentPresetName(patch, existingPresetNameSet, false);
    const newPreset: Preset = {
      id: `user-${Date.now()}`,
      name: trimmed,
      category: 'User',
      patch: cloneData(patch),
      bpm,
      pattern: cloneData(banks[activeBank]),
      isUser: true,
    };
    const nextUser = [...userPresets, newPreset];
    setUserPresets(nextUser);
    setGeneratedPresetLabel(null);
    setSelectedPresetId(newPreset.id);
    setSaveName('');
    setShowSavePrompt(false);
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(nextUser));
    } catch {
      // ignore
    }
  };

  const handleDeleteUserPreset = () => {
    if (!currentPreset?.isUser) return;
    const deletedId = currentPreset.id;
    const nextUser = userPresets.filter((p) => p.id !== deletedId);
    setUserPresets(nextUser);
    setFavoriteIds((prev) => prev.filter((id) => id !== deletedId));
    if (selectedCategory === 'USER' && nextUser.length === 0) {
      setSelectedCategory('ALL');
    }
    silenceAllNotes();
    setSelectedPresetId(FACTORY_PRESETS[0].id);
    setPatch(cloneData(FACTORY_PRESETS[0].patch));
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(nextUser));
    } catch {
      // ignore
    }
  };

  const handleResetInit = () => {
    silenceAllNotes();
    setSelectedPresetId('init-patch');
    setPatch(cloneData(INIT_PATCH));
  };

  const handleCurrentPatternChange = useCallback<
    React.Dispatch<React.SetStateAction<SequencerPattern>>
  >(
    (nextPattern) => {
      setBanks((prev) =>
        prev.map((b, i) =>
          i === activeBank ? (typeof nextPattern === 'function' ? nextPattern(b) : nextPattern) : b
        )
      );
    },
    [activeBank]
  );

  const handleCopyPatternToNextBank = useCallback(() => {
    const target = (activeBank + 1) % 4;
    setBanks((prev) =>
      prev.map((b, i) => (i === target ? cloneData(prev[activeBank]) : b))
    );
    setActiveBank(target);
  }, [activeBank]);

  const skinOptionBg =
    skin === 'obsidian'
      ? 'bg-[#140e10] text-[#f5e4e6]'
      : skin === 'crimson'
        ? 'bg-[#2a070b] text-[#ffffff]'
        : skin === 'atelier'
          ? 'bg-[#0e1b2d] text-[#e6f0ff]'
          : 'bg-[#152128] text-[#eaf5fa]';

  return (
    <SkinProvider skin={skin}>
      <div
        ref={viewportRef}
        data-skin={skin}
        className="studio-desk fixed inset-0 overflow-hidden flex items-center justify-center transition-colors duration-300"
      >
        {/* Locked iPad Landscape Hardware Unit (1140×780 scaled proportionally to fit VST3 / AU / iPad / Browser) */}
        <div
          style={{
            width: DESIGN_W,
            height: DESIGN_H,
            transform: `scale(${uiScale})`,
            transformOrigin: 'center center',
            flexShrink: 0,
          }}
          className={`flex items-stretch overflow-hidden ${isNative ? '' : 'rounded-xl hw-unit-shadow'}`}
        >
          {/* Left End-Cap / Side Cheek */}
          <div className="w-3.5 hw-wood-cheek shrink-0 border-r border-black/70" />

          {/* Central Hardware Faceplate */}
          <div className="hw-chassis flex-1 min-w-0 flex flex-col relative">
            {/* Top Bar: [Probabil Audio (small) · MATHMATRIX (shifted right)] — [2 Tabs] — [Play/Stop CTA] */}
            <header className="hw-header shrink-0 px-4 h-11 flex items-center justify-between gap-3">
              <div className="flex items-center gap-4 shrink-0">
                {/* Small Refined Studio Brand Mark on the Left */}
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.18em] hw-text-muted whitespace-nowrap select-none">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: SKIN_THEMES[skin].swatchAccent }}
                  />
                  Probabil Audio
                </span>

                {/* Engraved Instrument Nameplate shifted to the right */}
                <a
                  href="#synth"
                  onClick={(e) => {
                    e.preventDefault();
                    setView('synth');
                  }}
                  className="hw-brand-plate px-2.5 py-0.5 rounded-[4px] text-sm font-bold tracking-wider whitespace-nowrap shrink-0 ml-2"
                >
                  MATHMATRIX
                </a>
              </div>

              {/* Framed Hardware Mode Selector Buttons + Generate Sound Action */}
              <div className="flex items-center gap-2 shrink-0">
                <nav
                  aria-label="Workspace mode"
                  className="hw-well flex items-center gap-1 p-1 rounded-[7px]"
                >
                  {NAV_TABS.map((item) => {
                    const isActive = view === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setView(item.id)}
                        className={`inline-flex items-center gap-2 px-3.5 py-1 rounded-[5px] text-xs font-semibold tracking-wide transition-all whitespace-nowrap shrink-0 ${
                          isActive ? 'hw-btn-blue' : 'hw-btn hover:text-white'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full transition-all ${
                            isActive
                              ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.95)]'
                              : 'bg-black/45 shadow-[inset_0_1px_1px_rgba(0,0,0,0.75)]'
                          }`}
                        />
                        {item.label}
                      </button>
                    );
                  })}
                </nav>

                <button
                  type="button"
                  onClick={handleGenerateSound}
                  title="Generate a random Lead, Pad, Bass, Drum, Percussion or Arp sound"
                  className="hw-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] text-xs font-semibold tracking-wide transition-all whitespace-nowrap shrink-0 hover:text-white"
                >
                  <Sparkles
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: SKIN_THEMES[skin].swatchAccent }}
                  />
                  Generate Sound
                </button>
              </div>

              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded transition-all whitespace-nowrap shrink-0 ${
                    isPlaying ? 'hw-btn-green' : 'hw-btn-blue'
                  }`}
                >
                  {isPlaying ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      Stop
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      Play Seq
                    </>
                  )}
                </button>
              </div>
            </header>

            {/* Compact Preset Browser (3,500 Presets + User + Favorites), Save, Init, Tempo & 4-Skin Selector Strip */}
            <div className="hw-strip shrink-0 px-3 py-1.5 flex items-center justify-between gap-1.5 flex-nowrap">
              <div className="flex items-center gap-1 flex-nowrap min-w-0">
                <label htmlFor="preset-category" className="text-[10.5px] font-semibold hw-text-muted shrink-0">
                  Bank
                </label>
                <select
                  id="preset-category"
                  value={selectedCategory}
                  onChange={(e) => handleSelectCategory(e.target.value)}
                  className="h-7 w-[134px] px-1.5 rounded hw-glass-screen text-[10.5px] font-mono hw-screen-text focus:outline-none shrink-0"
                >
                  <option value="ALL" className={skinOptionBg}>
                    All ({FACTORY_PRESETS.length})
                  </option>
                  <option value="FAVORITES" className={skinOptionBg}>
                    ★ Favorites ({favoritePresets.length})
                  </option>
                  <option value="USER" className={skinOptionBg}>
                    User ({userPresets.length})
                  </option>
                  {PRESET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className={skinOptionBg}>
                      {cat} ({categoryCounts.get(cat) ?? 0})
                    </option>
                  ))}
                </select>

                {/* One-click Favorites Bank Quick Filter */}
                <button
                  type="button"
                  onClick={handleToggleFavoritesBank}
                  aria-pressed={selectedCategory === 'FAVORITES'}
                  title={
                    selectedCategory === 'FAVORITES'
                      ? 'Showing Favorites bank — click to show All presets'
                      : `Jump straight to Favorites bank (${favoritePresets.length})`
                  }
                  className={`inline-flex items-center gap-1 h-7 px-1.5 rounded text-[10px] font-mono font-semibold transition-all whitespace-nowrap shrink-0 ${
                    selectedCategory === 'FAVORITES' ? 'hw-btn-green' : 'hw-btn'
                  }`}
                >
                  <Star
                    className={`w-3 h-3 ${
                      selectedCategory === 'FAVORITES' || favoritePresets.length > 0
                        ? 'fill-current text-amber-300'
                        : 'opacity-75'
                    }`}
                  />
                  <span>{favoritePresets.length}</span>
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleStepPreset(-1)}
                    title="Previous preset"
                    aria-label="Previous preset"
                    className="hw-btn inline-flex items-center justify-center h-7 w-6 rounded hover:text-white"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <select
                    id="preset-select"
                    aria-label="Preset"
                    value={selectedPresetId}
                    onChange={(e) => handleSelectPreset(e.target.value)}
                    className="h-7 w-[184px] px-1.5 rounded hw-glass-screen text-[11px] font-mono hw-screen-text focus:outline-none"
                  >
                    <option value="init-patch" className={skinOptionBg}>
                      INIT · Clean Patch
                    </option>
                    {selectedPresetId === '__generated__' && generatedPresetLabel && (
                      <option value="__generated__" className={skinOptionBg}>
                        ✦ GEN · {generatedPresetLabel}
                      </option>
                    )}
                    {selectedCategory === 'FAVORITES' &&
                      (favoritePresets.length > 0 ? (
                        favoritePresets.map((p) => (
                          <option key={p.id} value={p.id} className={skinOptionBg}>
                            ★ {p.isUser ? 'USR · ' : ''}
                            {p.name}
                          </option>
                        ))
                      ) : (
                        <option disabled value="__empty_fav__" className={skinOptionBg}>
                          No favorites yet — click ☆
                        </option>
                      ))}
                    {selectedCategory === 'USER' &&
                      (userPresets.length > 0 ? (
                        userPresets.map((p) => (
                          <option key={p.id} value={p.id} className={skinOptionBg}>
                            {favoriteSet.has(p.id) ? '★ ' : ''}USR · {p.name}
                          </option>
                        ))
                      ) : (
                        <option disabled value="__empty_usr__" className={skinOptionBg}>
                          No user presets — click Save
                        </option>
                      ))}
                    {filteredFactoryItems.map(({ preset, number }) => (
                      <option key={preset.id} value={preset.id} className={skinOptionBg}>
                        {favoriteSet.has(preset.id) ? '★ ' : ''}
                        {number} · {preset.name}
                      </option>
                    ))}
                    {userPresets.length > 0 && selectedCategory === 'ALL' && (
                      <optgroup label="User Presets" className={skinOptionBg}>
                        {userPresets.map((p) => (
                          <option key={p.id} value={p.id} className={skinOptionBg}>
                            {favoriteSet.has(p.id) ? '★ ' : ''}USR · {p.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {currentPreset &&
                      selectedCategory !== 'ALL' &&
                      selectedCategory !== 'USER' &&
                      selectedCategory !== 'FAVORITES' &&
                      currentPreset.category !== selectedCategory && (
                        <option value={currentPreset.id} className={skinOptionBg}>
                          • {currentPreset.name}
                        </option>
                      )}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleStepPreset(1)}
                    title="Next preset"
                    aria-label="Next preset"
                    className="hw-btn inline-flex items-center justify-center h-7 w-6 rounded hover:text-white"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleFavoriteCurrent}
                    disabled={!currentPreset}
                    aria-pressed={isCurrentFavorite}
                    title={
                      !currentPreset
                        ? 'Save or select a preset to add it to Favorites'
                        : isCurrentFavorite
                          ? 'Remove from Favorites'
                          : 'Add current sound to Favorites'
                    }
                    aria-label={isCurrentFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                    className={`inline-flex items-center justify-center h-7 w-7 rounded transition-all ${
                      !currentPreset
                        ? 'hw-btn opacity-45 cursor-not-allowed'
                        : isCurrentFavorite
                          ? 'hw-btn-blue'
                          : 'hw-btn hover:text-white'
                    }`}
                  >
                    <Star
                      className={`w-3.5 h-3.5 transition-transform ${
                        isCurrentFavorite ? 'fill-amber-300 text-amber-300 scale-110' : ''
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={handleRandomPreset}
                    title="Random preset from active bank"
                    aria-label="Random preset"
                    className="hw-btn inline-flex items-center justify-center h-7 w-6 rounded hover:text-white"
                  >
                    <Dices className="w-3.5 h-3.5" />
                  </button>
                </div>

                {showSavePrompt ? (
                  <form onSubmit={handleSaveUserPreset} className="flex items-center gap-1">
                    <input
                      type="text"
                      autoFocus
                      placeholder="Two-word preset name..."
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="h-7 w-36 px-2 rounded hw-glass-screen text-xs hw-screen-text placeholder:opacity-60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleRollSaveName}
                      title="Generate another coherent 2-word name (10,240 combinations)"
                      aria-label="Generate another preset name"
                      className="hw-btn inline-flex items-center justify-center h-7 w-6 rounded hover:text-white"
                    >
                      <Dices className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="submit"
                      className="hw-btn-green h-7 px-2 rounded text-[11px] font-semibold whitespace-nowrap"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSavePrompt(false)}
                      className="hw-btn h-7 px-1.5 rounded text-[11px]"
                    >
                      ×
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={handleOpenSavePrompt}
                    className="hw-btn inline-flex items-center gap-1 h-7 px-2 rounded text-[11px] font-medium whitespace-nowrap"
                  >
                    <Save className="w-3 h-3" />
                    Save
                  </button>
                )}

                {currentPreset?.isUser && (
                  <button
                    type="button"
                    onClick={handleDeleteUserPreset}
                    title="Delete user preset"
                    className="hw-btn inline-flex items-center h-7 px-1.5 rounded text-xs"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleResetInit}
                  className="hw-btn inline-flex items-center gap-1 h-7 px-2 rounded text-[11px] whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Init
                </button>

                {/* Tempo (BPM) positioned directly to the right of Init */}
                <div className="flex items-center gap-1 h-7 px-2 rounded hw-glass-screen">
                  <label htmlFor="header-bpm" className="text-[10px] font-medium hw-screen-dim">
                    BPM
                  </label>
                  <input
                    id="header-bpm"
                    type="number"
                    min={40}
                    max={240}
                    value={bpm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (!Number.isNaN(v)) setBpm(Math.max(40, Math.min(240, v)));
                    }}
                    className="w-9 bg-transparent text-center font-mono tabular-nums text-xs font-semibold hw-screen-text focus:outline-none"
                  />
                </div>
              </div>

              {/* 4-Skin Hardware Finish Selector */}
              <div
                className="hw-well flex items-center gap-0.5 p-0.5 rounded-[6px] shrink-0"
                role="group"
                aria-label="Hardware skin"
              >
                {SKIN_LIST.map((skinId) => {
                  const theme = SKIN_THEMES[skinId];
                  const active = skin === skinId;
                  return (
                    <button
                      key={skinId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSkin(skinId)}
                      title={`Switch finish to ${theme.name}`}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-[9.5px] font-semibold tracking-wide transition-all whitespace-nowrap ${
                        active ? 'hw-btn-blue' : 'hw-btn opacity-85 hover:opacity-100'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-black/40 shrink-0 shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)]"
                        style={{
                          background: `linear-gradient(135deg, ${theme.swatchPrimary} 48%, ${theme.swatchAccent} 52%)`,
                        }}
                      />
                      <span>{theme.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

          {/* Active Workspace Stage — Locked iPad Geometry (Exact Matched Deck Height Across Both Tabs) */}
          <main className="flex-1 min-h-0 px-3 py-2.5 flex flex-col overflow-hidden">
            {/* TAB 1: SYNTHESIZER */}
            {view === 'synth' && (
              <div className="flex-1 min-h-0 flex flex-col gap-2.5">
                {/* Row 1 (Upper Synth Deck): OSC 1+2 | Drift Gauge + Ring Mod + FX | LFO 1+2 */}
                <div className="flex-[1.52] min-h-0 grid grid-cols-[3.68fr_4.04fr_2.28fr] gap-2.5 items-stretch">
                  <div className="flex flex-col gap-2 min-h-0">
                    <OscillatorModule
                      title="OSC 1"
                      params={patch.osc1}
                      onChange={setOsc1}
                      accent="blue"
                      defaultPwmSource="lfo1"
                    />
                    <OscillatorModule
                      title="OSC 2"
                      params={patch.osc2}
                      onChange={setOsc2}
                      accent="blue"
                      defaultPwmSource="lfo2"
                    />
                  </div>

                  <div className="flex flex-col min-h-0">
                    <DriftAndRingModModule
                      master={patch.master}
                      hostClockLocked={hostClockLocked}
                      engine={engine}
                      onChange={setMaster}
                    />
                  </div>

                  <div className="flex flex-col gap-2 min-h-0">
                    <LfoModule
                      title="LFO 1"
                      lfoIndex={1}
                      params={patch.lfo1}
                      engine={engine}
                      onChange={setLfo1}
                    />
                    <LfoModule
                      title="LFO 2"
                      lfoIndex={2}
                      params={patch.lfo2}
                      engine={engine}
                      onChange={setLfo2}
                    />
                  </div>
                </div>

                {/* Row 2 (Lower Synth Deck): ASM-2 Filter | ENV 1 | ENV 2 | Pitch ENV */}
                <div className="flex-1 min-h-0 grid grid-cols-[1.16fr_0.93fr_0.93fr_1.18fr] gap-2.5 items-stretch">
                  <FilterModule params={patch.filter} onChange={setFilter} />
                  <EnvelopeModule
                    title="ENV 1"
                    subtitle="Amp"
                    params={patch.env1}
                    onChange={setEnv1}
                    accent="blue"
                  />
                  <EnvelopeModule
                    title="ENV 2"
                    subtitle="Filter"
                    params={patch.env2}
                    onChange={setEnv2}
                    accent="green"
                  />
                  <PitchEnvelopeModule params={patch.pitchEnv} onChange={setPitchEnv} />
                </div>
              </div>
            )}

            {/* TAB 2: COMBINED SEQUENCER + MOD MATRIX (exact same locked height as Synthesizer tab) */}
            {view === 'seq-matrix' && (
              <div className="flex-1 min-h-0 flex flex-col gap-2.5">
                <SequencerModule
                  bpm={bpm}
                  onBpmChange={setBpm}
                  isPlaying={isPlaying}
                  onTogglePlay={handleTogglePlay}
                  hostSync={seqHostSync}
                  onHostSyncChange={setSeqHostSync}
                  hostClockLocked={hostClockLocked}
                  currentStep={currentStep}
                  activeBank={activeBank}
                  onBankChange={setActiveBank}
                  pattern={banks[activeBank]}
                  onPatternChange={handleCurrentPatternChange}
                  onCopyPatternToNextBank={handleCopyPatternToNextBank}
                />
                <ModMatrixModule
                  slots={patch.modMatrix}
                  engine={engine}
                  onChange={setModMatrix}
                />
              </div>
            )}
          </main>
        </div>

          {/* Right End-Cap / Side Cheek */}
          <div className="w-3.5 hw-wood-cheek shrink-0 border-l border-black/70" />
        </div>
      </div>
    </SkinProvider>
  );
}
