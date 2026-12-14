import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Dices,
  Play,
  RotateCcw,
  Save,
  Square,
  Trash2,
} from 'lucide-react';
import { SynthEngine } from './audio/SynthEngine';
import { nativeBridge } from './audio/nativeBridge';
import { generateCoherentPresetName } from './audio/presetNameLibrary';
import {
  DEFAULT_PATTERN,
  FACTORY_PRESETS,
  INIT_PATCH,
  PRESET_CATEGORIES,
} from './audio/presets';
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

const STORAGE_PRESETS_KEY = 'vela_analog_user_presets_v1';
const STORAGE_BANKS_KEY = 'vela_analog_seq_banks_v1';
const STORAGE_SKIN_KEY = 'mathmatrix_skin_v1';

function loadInitialSkin(): SkinId {
  try {
    const raw = localStorage.getItem(STORAGE_SKIN_KEY);
    if (raw === 'latte' || raw === 'obsidian' || raw === 'atelier') {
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
      osc1: { ...raw.patch.osc1, unison: Boolean(raw.patch.osc1?.unison) },
      osc2: { ...raw.patch.osc2, unison: Boolean(raw.patch.osc2?.unison) },
      env1: { ...raw.patch.env1, legato: Boolean(raw.patch.env1?.legato) },
      env2: { ...raw.patch.env2, legato: Boolean(raw.patch.env2?.legato) },
      pitchEnv: { ...raw.patch.pitchEnv, legato: Boolean(raw.patch.pitchEnv?.legato) },
      master: {
        ...raw.patch.master,
        legato: Boolean(raw.patch.master?.legato),
      },
      filter: {
        ...raw.patch.filter,
        type,
        morph,
        resonance,
      },
    },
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
        return parsed;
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
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(FACTORY_PRESETS[0].id);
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

  // Measure Synthesizer deck height so Sequencer & Mod Matrix matches it to the exact pixel
  const synthDeckRef = useRef<HTMLDivElement | null>(null);
  const [synthDeckHeight, setSynthDeckHeight] = useState<number>(0);

  useEffect(() => {
    const el = synthDeckRef.current;
    if (!el || view !== 'synth') return;
    const updateHeight = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 200) setSynthDeckHeight(h);
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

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

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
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

  // Stable memoized patch updaters to minimize child re-renders
  const setOsc1 = useCallback((osc1: SynthPatch['osc1']) => setPatch((p) => ({ ...p, osc1 })), []);
  const setOsc2 = useCallback((osc2: SynthPatch['osc2']) => setPatch((p) => ({ ...p, osc2 })), []);
  const setMaster = useCallback(
    (master: SynthPatch['master']) => setPatch((p) => ({ ...p, master })),
    []
  );
  const setLfo1 = useCallback((lfo1: SynthPatch['lfo1']) => setPatch((p) => ({ ...p, lfo1 })), []);
  const setLfo2 = useCallback((lfo2: SynthPatch['lfo2']) => setPatch((p) => ({ ...p, lfo2 })), []);
  const setFilter = useCallback(
    (filter: SynthPatch['filter']) => setPatch((p) => ({ ...p, filter })),
    []
  );
  const setEnv1 = useCallback((env1: SynthPatch['env1']) => setPatch((p) => ({ ...p, env1 })), []);
  const setEnv2 = useCallback((env2: SynthPatch['env2']) => setPatch((p) => ({ ...p, env2 })), []);
  const setPitchEnv = useCallback(
    (pitchEnv: SynthPatch['pitchEnv']) => setPatch((p) => ({ ...p, pitchEnv })),
    []
  );
  const setModMatrix = useCallback(
    (modMatrix: SynthPatch['modMatrix']) => setPatch((p) => ({ ...p, modMatrix })),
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

  const existingPresetNameSet = useMemo(
    () => new Set(allPresets.map((p) => p.name.toLowerCase())),
    [allPresets]
  );

  const currentPreset = presetById.get(selectedPresetId);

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
    if (selectedCategory === 'USER') return [];
    return numberedFactoryPresets.filter((item) => item.preset.category === selectedCategory);
  }, [numberedFactoryPresets, selectedCategory]);

  const navigablePresets = useMemo(() => {
    if (selectedCategory === 'USER') return userPresets;
    if (selectedCategory === 'ALL') return allPresets;
    return filteredFactoryItems.map((item) => item.preset);
  }, [selectedCategory, userPresets, allPresets, filteredFactoryItems]);

  const handleSelectPreset = (presetId: string) => {
    if (presetId === 'init-patch') {
      setSelectedPresetId('init-patch');
      setPatch(cloneData(INIT_PATCH));
      return;
    }
    const found = presetById.get(presetId);
    if (!found) return;
    setSelectedPresetId(found.id);
    setPatch(cloneData(found.patch));
    if (found.bpm) setBpm(found.bpm);
    if (found.pattern) {
      setBanks((prev) =>
        prev.map((b, i) => (i === activeBank ? cloneData(found.pattern!) : b))
      );
    }
  };

  const handleSelectCategory = (nextCat: string) => {
    setSelectedCategory(nextCat);
    if (nextCat === 'ALL') return;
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
    setSaveName(generateCoherentPresetName(patch, existingPresetNameSet, false));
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
    const nextUser = userPresets.filter((p) => p.id !== currentPreset.id);
    setUserPresets(nextUser);
    if (selectedCategory === 'USER' && nextUser.length === 0) {
      setSelectedCategory('ALL');
    }
    setSelectedPresetId(FACTORY_PRESETS[0].id);
    setPatch(cloneData(FACTORY_PRESETS[0].patch));
    try {
      localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(nextUser));
    } catch {
      // ignore
    }
  };

  const handleResetInit = () => {
    setSelectedPresetId('init-patch');
    setPatch(cloneData(INIT_PATCH));
  };

  const handleCurrentPatternChange = useCallback(
    (nextPattern: SequencerPattern) => {
      setBanks((prev) => prev.map((b, i) => (i === activeBank ? nextPattern : b)));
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
      ? 'bg-[#12100d] text-[#f5ecd9]'
      : skin === 'atelier'
        ? 'bg-[#0e1b2d] text-[#e6f0ff]'
        : 'bg-[#152128] text-[#eaf5fa]';

  return (
    <SkinProvider skin={skin}>
      <div
        data-skin={skin}
        className="studio-desk min-h-screen flex flex-col justify-center p-2 sm:p-3 lg:p-4 transition-colors duration-300"
      >
        {/* Physical Hardware Desktop Synthesizer Unit (Screwless Clean Monoblock Faceplate) */}
        <div className="max-w-[1380px] w-full mx-auto flex items-stretch rounded-xl overflow-hidden hw-unit-shadow">
          {/* Left End-Cap / Side Cheek */}
          <div className="hidden sm:block w-3.5 lg:w-4.5 hw-wood-cheek shrink-0 border-r border-black/70" />

          {/* Central Hardware Faceplate */}
          <div className="hw-chassis flex-1 min-w-0 flex flex-col relative">
            {/* Top Bar: [Probabil Audio (small) · MATHMATRIX (shifted right)] — [2 Tabs] — [Play/Stop CTA] */}
            <header className="hw-header shrink-0 px-4 sm:px-6 h-12 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 sm:gap-5 shrink-0">
                {/* Small Refined Studio Brand Mark on the Left */}
                <span className="inline-flex items-center gap-1.5 text-[10px] sm:text-[10.5px] font-semibold uppercase tracking-[0.18em] hw-text-muted whitespace-nowrap select-none">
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
                  className="hw-brand-plate px-2.5 py-0.5 rounded-[4px] text-xs sm:text-sm font-bold tracking-wider whitespace-nowrap shrink-0 ml-1 sm:ml-2"
                >
                  MATHMATRIX
                </a>
              </div>

              {/* Framed Hardware Mode Selector Buttons */}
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
                      className={`inline-flex items-center gap-2 px-3 sm:px-3.5 py-1 rounded-[5px] text-[11px] sm:text-xs font-semibold tracking-wide transition-all whitespace-nowrap shrink-0 ${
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

            {/* Compact Preset Browser (1,100 Experimental Presets), Save, Init, Tempo & Hardware Skin Strip */}
            <div className="hw-strip shrink-0 px-3 sm:px-5 py-1.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <label htmlFor="preset-category" className="text-[11px] font-semibold hw-text-muted">
                  Bank
                </label>
                <select
                  id="preset-category"
                  value={selectedCategory}
                  onChange={(e) => handleSelectCategory(e.target.value)}
                  className="h-7 max-w-[175px] px-2 rounded hw-glass-screen text-[11px] font-mono hw-screen-text focus:outline-none"
                >
                  <option value="ALL" className={skinOptionBg}>
                    All ({FACTORY_PRESETS.length})
                  </option>
                  {PRESET_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} className={skinOptionBg}>
                      {cat} ({categoryCounts.get(cat) ?? 0})
                    </option>
                  ))}
                  {userPresets.length > 0 && (
                    <option value="USER" className={skinOptionBg}>
                      User ({userPresets.length})
                    </option>
                  )}
                </select>

                <div className="flex items-center gap-1">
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
                    className="h-7 min-w-[200px] sm:min-w-[240px] px-2 rounded hw-glass-screen text-xs font-mono hw-screen-text focus:outline-none"
                  >
                    <option value="init-patch" className={skinOptionBg}>
                      INIT · Clean Patch
                    </option>
                    {filteredFactoryItems.map(({ preset, number }) => (
                      <option key={preset.id} value={preset.id} className={skinOptionBg}>
                        {number} · {preset.name}
                      </option>
                    ))}
                    {userPresets.length > 0 &&
                      (selectedCategory === 'ALL' || selectedCategory === 'USER') && (
                        <optgroup label="User Presets" className={skinOptionBg}>
                          {userPresets.map((p) => (
                            <option key={p.id} value={p.id} className={skinOptionBg}>
                              USR · {p.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    {currentPreset &&
                      selectedCategory !== 'ALL' &&
                      selectedCategory !== 'USER' &&
                      currentPreset.category !== selectedCategory && (
                        <option value={currentPreset.id} className={skinOptionBg}>
                          ★ · {currentPreset.name}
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
                    onClick={handleRandomPreset}
                    title="Random experimental preset"
                    aria-label="Random experimental preset"
                    className="hw-btn inline-flex items-center justify-center h-7 w-7 rounded hover:text-white"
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
                      className="h-7 w-40 px-2 rounded hw-glass-screen text-xs hw-screen-text placeholder:opacity-60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleRollSaveName}
                      title="Generate another coherent 2-word name (10,240 combinations)"
                      aria-label="Generate another preset name"
                      className="hw-btn inline-flex items-center justify-center h-7 w-7 rounded hover:text-white"
                    >
                      <Dices className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="submit"
                      className="hw-btn-green h-7 px-2.5 rounded text-[11px] font-semibold whitespace-nowrap"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSavePrompt(false)}
                      className="hw-btn h-7 px-2 rounded text-[11px]"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={handleOpenSavePrompt}
                    className="hw-btn inline-flex items-center gap-1 h-7 px-2.5 rounded text-[11px] font-medium whitespace-nowrap"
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
                    className="hw-btn inline-flex items-center h-7 px-2 rounded text-xs"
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
                <div className="flex items-center gap-1.5 h-7 px-2.5 rounded hw-glass-screen ml-0.5">
                  <label htmlFor="header-bpm" className="text-[10px] font-medium hw-screen-dim">
                    Tempo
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
                    className="w-10 bg-transparent text-center font-mono tabular-nums text-xs font-semibold hw-screen-text focus:outline-none"
                  />
                  <span className="text-[10px] font-mono hw-screen-dim">BPM</span>
                </div>
              </div>

              {/* 3-Skin Hardware Finish Selector */}
              <div
                className="hw-well flex items-center gap-1 p-0.5 rounded-[6px]"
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
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] text-[10px] font-semibold tracking-wide transition-all whitespace-nowrap ${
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

          {/* Active Workspace Stage — Exact Matched Deck Height Across Both Tabs */}
          <main className="px-3 sm:px-4 py-3 flex flex-col gap-2.5 overflow-y-auto">
            {/* TAB 1: SYNTHESIZER */}
            {view === 'synth' && (
              <div ref={synthDeckRef} className="flex flex-col gap-2.5">
                {/* Row 1 (Upper Synth Deck): OSC 1+2 | Drift Gauge + Ring Mod + FX | LFO 1+2 */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch">
                  <div className="md:col-span-4 flex flex-col gap-2.5">
                    <OscillatorModule
                      title="OSC 1"
                      params={patch.osc1}
                      onChange={setOsc1}
                      accent="blue"
                    />
                    <OscillatorModule
                      title="OSC 2"
                      params={patch.osc2}
                      onChange={setOsc2}
                      accent="blue"
                    />
                  </div>

                  <div className="md:col-span-5 flex flex-col">
                    <DriftAndRingModModule
                      master={patch.master}
                      hostClockLocked={hostClockLocked}
                      engine={engine}
                      onChange={setMaster}
                    />
                  </div>

                  <div className="md:col-span-3 flex flex-col gap-2.5">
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
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-[1.32fr_0.92fr_0.92fr_1.14fr] gap-2.5 items-stretch">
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

            {/* TAB 2: COMBINED SEQUENCER + MOD MATRIX (exact same vertical height as Synthesizer tab) */}
            {view === 'seq-matrix' && (
              <div
                className="flex flex-col gap-2.5"
                style={
                  synthDeckHeight > 0
                    ? { minHeight: `${synthDeckHeight}px`, height: `${synthDeckHeight}px` }
                    : { minHeight: '590px' }
                }
              >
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
          <div className="hidden sm:block w-3.5 lg:w-4.5 hw-wood-cheek shrink-0 border-l border-black/70" />
        </div>
      </div>
    </SkinProvider>
  );
}
