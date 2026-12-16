import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Dices,
  Play,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import {
  generateEuclidean,
  midiToNoteName,
  NOTE_NAMES,
  quantizeNoteToScale,
  SCALES,
} from '../audio/musicUtils';
import {
  DEFAULT_STEP_SLIDE_TIME,
  MAX_STEP_SLIDE_TIME,
  MIN_STEP_SLIDE_TIME,
  RANDOM_SLIDE_MAX,
  RANDOM_SLIDE_MIN,
  ScaleId,
  SequencerDirection,
  SequencerDivision,
  SequencerPattern,
  StepData,
} from '../audio/types';
import { useSkin } from './SkinContext';

interface SequencerModuleProps {
  bpm: number;
  onBpmChange: (bpm: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  hostSync: boolean;
  onHostSyncChange: (enabled: boolean) => void;
  hostClockLocked: boolean;
  currentStep: number;
  activeBank: number; // 0..3 (A..D)
  onBankChange: (bank: number) => void;
  pattern: SequencerPattern;
  onPatternChange: React.Dispatch<React.SetStateAction<SequencerPattern>>;
  onCopyPatternToNextBank: () => void;
}

type EditLane = 'note' | 'velocity' | 'gate' | 'slide' | 'probability' | 'ratchet' | 'cutoff';

const LANES: { id: EditLane; label: string }[] = [
  { id: 'note', label: 'Note' },
  { id: 'velocity', label: 'Velocity' },
  { id: 'gate', label: 'Gate' },
  { id: 'slide', label: 'Slide' },
  { id: 'probability', label: 'Prob' },
  { id: 'ratchet', label: 'Ratchet' },
  { id: 'cutoff', label: 'Filter P-Lock' },
];

const DIRECTIONS: { id: SequencerDirection; label: string }[] = [
  { id: 'forward', label: 'Forward →' },
  { id: 'reverse', label: 'Reverse ←' },
  { id: 'pendulum', label: 'Pendulum ↔' },
  { id: 'random', label: 'Random ⤮' },
];

const DIVISIONS: SequencerDivision[] = ['1/8', '1/16', '1/32', '1/8T', '1/16T'];
const BANKS = ['A', 'B', 'C', 'D'];

export const SequencerModule: React.FC<SequencerModuleProps> = React.memo(
  ({
    bpm,
    onBpmChange,
    isPlaying,
    onTogglePlay,
    hostSync,
    onHostSyncChange,
    hostClockLocked,
    currentStep,
    activeBank,
    onBankChange,
    pattern,
    onPatternChange,
    onCopyPatternToNextBank,
  }) => {
    const skin = useSkin();
    const [lane, setLane] = useState<EditLane>('note');
    const [selectedStep, setSelectedStep] = useState<number>(0);
    const [euclidPulses, setEuclidPulses] = useState<number>(7);
    const tapTimesRef = useRef<number[]>([]);
    const isPaintingRef = useRef(false);

    const updatePattern = (patch: Partial<SequencerPattern>) => {
      onPatternChange((prev) => ({ ...prev, ...patch }));
    };

    const updateStep = (idx: number, patch: Partial<StepData>) => {
      onPatternChange((prev) => ({
        ...prev,
        steps: prev.steps.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
      }));
    };

    const handleTapTempo = () => {
      const now = performance.now();
      const taps = tapTimesRef.current.filter((t) => now - t < 2400);
      taps.push(now);
      tapTimesRef.current = taps.slice(-5);
      if (taps.length >= 2) {
        let total = 0;
        for (let i = 1; i < taps.length; i++) {
          total += taps[i] - taps[i - 1];
        }
        const avgMs = total / (taps.length - 1);
        const nextBpm = Math.round(60000 / avgMs);
        if (nextBpm >= 40 && nextBpm <= 240) {
          onBpmChange(nextBpm);
        }
      }
    };

    const shiftSteps = (dir: -1 | 1) => {
      const len = pattern.length;
      const activeSlice = pattern.steps.slice(0, len);
      const shifted = activeSlice.map((_, i) => activeSlice[(i - dir + len) % len]);
      const nextSteps = [...shifted, ...pattern.steps.slice(len)];
      onPatternChange({ ...pattern, steps: nextSteps });
    };

    const applyEuclidean = (pulses: number) => {
      setEuclidPulses(pulses);
      const hits = generateEuclidean(pattern.length, pulses);
      const nextSteps = pattern.steps.map((s, i) =>
        i < pattern.length ? { ...s, active: hits[i] } : s
      );
      onPatternChange({ ...pattern, steps: nextSteps });
    };

    const randomizePattern = () => {
      const baseOctave = 36 + pattern.rootNote;
      const nextSteps: StepData[] = pattern.steps.map((step, i) => {
        if (i >= pattern.length) return step;
        const active = i === 0 ? true : Math.random() < 0.68;
        const rawNote = baseOctave + Math.floor(Math.random() * 25);
        const qNote = quantizeNoteToScale(rawNote, pattern.rootNote, pattern.scale);
        const accent = active && Math.random() < 0.24;
        const slide = active && Math.random() < 0.18;
        const ratchetRoll = Math.random();
        const ratchet: 1 | 2 | 3 | 4 =
          active && ratchetRoll < 0.08 ? 3 : active && ratchetRoll < 0.18 ? 2 : 1;
        const slideTime = Number(
          (RANDOM_SLIDE_MIN + Math.random() * (RANDOM_SLIDE_MAX - RANDOM_SLIDE_MIN)).toFixed(4)
        );
        return {
          active,
          note: qNote,
          velocity: accent
            ? 116 + Math.floor(Math.random() * 11)
            : 78 + Math.floor(Math.random() * 34),
          gate: slide ? 0.9 : 0.4 + Math.random() * 0.45,
          tie: false,
          accent,
          slide,
          slideTime,
          probability: Math.random() < 0.2 ? 75 : 100,
          ratchet,
          cutoffOffset: accent ? 18 : Math.round((Math.random() * 2 - 1) * 16),
        };
      });
      onPatternChange({ ...pattern, steps: nextSteps });
    };

    const clearPattern = () => {
      const nextSteps = pattern.steps.map((s) => ({
        ...s,
        active: false,
        accent: false,
        slide: false,
        slideTime: DEFAULT_STEP_SLIDE_TIME,
        tie: false,
        ratchet: 1 as const,
        cutoffOffset: 0,
        probability: 100,
      }));
      onPatternChange({ ...pattern, steps: nextSteps });
    };

    const handleBarInteraction = (
      idx: number,
      e: React.PointerEvent<HTMLDivElement>,
      isInitialClick: boolean
    ) => {
      if (!isInitialClick && !isPaintingRef.current) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const normY = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
      setSelectedStep(idx);

      if (lane === 'note') {
        const raw = 36 + Math.round(normY * 36);
        const quantized = quantizeNoteToScale(raw, pattern.rootNote, pattern.scale);
        updateStep(idx, { note: quantized, active: true });
      } else if (lane === 'velocity') {
        updateStep(idx, { velocity: Math.max(15, Math.round(normY * 127)) });
      } else if (lane === 'gate') {
        updateStep(idx, { gate: Number((0.1 + normY * 0.9).toFixed(2)) });
      } else if (lane === 'slide') {
        const slideSec =
          MIN_STEP_SLIDE_TIME + normY * (MAX_STEP_SLIDE_TIME - MIN_STEP_SLIDE_TIME);
        updateStep(idx, { slideTime: Number(slideSec.toFixed(3)) });
      } else if (lane === 'probability') {
        updateStep(idx, { probability: Math.round(normY * 20) * 5 });
      } else if (lane === 'ratchet') {
        const r = Math.min(4, Math.max(1, Math.ceil(normY * 4))) as 1 | 2 | 3 | 4;
        updateStep(idx, { ratchet: r });
      } else if (lane === 'cutoff') {
        updateStep(idx, { cutoffOffset: Math.round((normY * 2 - 1) * 50) });
      }
    };

    const getBarMetrics = (step: StepData) => {
      switch (lane) {
        case 'note': {
          const pct = Math.max(6, Math.min(100, ((step.note - 36) / 36) * 100));
          return { pct, label: midiToNoteName(step.note + pattern.transpose), bipolar: false };
        }
        case 'velocity':
          return { pct: (step.velocity / 127) * 100, label: `${step.velocity}`, bipolar: false };
        case 'gate':
          return {
            pct: step.tie ? 100 : step.gate * 100,
            label: step.tie ? 'TIE' : `${Math.round(step.gate * 100)}%`,
            bipolar: false,
          };
        case 'slide': {
          const st = step.slideTime ?? DEFAULT_STEP_SLIDE_TIME;
          const pct = Math.max(
            5,
            Math.min(100, ((st - MIN_STEP_SLIDE_TIME) / (MAX_STEP_SLIDE_TIME - MIN_STEP_SLIDE_TIME)) * 100)
          );
          return { pct, label: `${Math.round(st * 1000)}m`, bipolar: false };
        }
        case 'probability':
          return { pct: step.probability, label: `${step.probability}%`, bipolar: false };
        case 'ratchet':
          return { pct: (step.ratchet / 4) * 100, label: `${step.ratchet}×`, bipolar: false };
        case 'cutoff':
          return {
            pct: 50 + step.cutoffOffset,
            label: `${step.cutoffOffset > 0 ? '+' : ''}${step.cutoffOffset}`,
            bipolar: true,
          };
      }
    };

    const insp = pattern.steps[selectedStep] || pattern.steps[0];

    return (
      <section
        className="synth-panel p-2.5 flex-1 min-h-0 flex flex-col justify-between gap-2 no-select"
        onPointerUp={() => {
          isPaintingRef.current = false;
        }}
        onPointerLeave={() => {
          isPaintingRef.current = false;
        }}
      >
        {/* Row 1: Compact Transport, Clock, Scale & Pattern Banks */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b hw-divider pb-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="hw-led shrink-0"
              style={{
                backgroundColor: isPlaying ? skin.ledHex.green : skin.ledOffHex,
                boxShadow: isPlaying
                  ? `0 0 7px ${skin.ledHex.green}bf, inset 0 1px 1px rgba(255,255,255,0.65)`
                  : undefined,
              }}
            />
            <button
              type="button"
              onClick={onTogglePlay}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold transition-all whitespace-nowrap ${
                isPlaying ? 'hw-btn-green' : 'hw-btn-blue'
              }`}
            >
              {isPlaying ? (
                <Square className="w-3 h-3 fill-current" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              {isPlaying ? 'Stop' : 'Play'}
            </button>

            <button
              type="button"
              onClick={() => onHostSyncChange(!hostSync)}
              aria-pressed={hostSync}
              title={
                hostSync
                  ? hostClockLocked
                    ? 'Synced to external DAW / Host MIDI Clock & Transport'
                    : 'Host Sync armed: listening for DAW MIDI Clock (0xF8) & Host Transport'
                  : 'Enable Sync to Host / DAW MIDI Clock & Transport'
              }
              className={`inline-flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold rounded whitespace-nowrap transition-all ${
                hostSync ? 'hw-btn-green' : 'hw-btn'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hostSync && hostClockLocked
                    ? 'bg-white shadow-[0_0_5px_rgba(255,255,255,0.9)]'
                    : hostSync
                      ? 'bg-white/75'
                      : 'bg-black/45'
                }`}
              />
              {hostSync && hostClockLocked ? 'DAW Lock' : 'Host Sync'}
            </button>

            <button
              type="button"
              onClick={handleTapTempo}
              className="hw-btn px-2 py-1 text-[10px] font-medium rounded whitespace-nowrap"
              title="Tap repeatedly to set tempo"
            >
              Tap ({bpm})
            </button>

            {/* Swing */}
            <div className="flex items-center gap-1.5 synth-subpanel px-2 py-0.5">
              <span className="text-[10px] font-medium hw-text-muted">Swing</span>
              <input
                type="range"
                aria-label="Swing"
                min={50}
                max={75}
                value={pattern.swing}
                onChange={(e) => updatePattern({ swing: Number(e.target.value) })}
                className="hw-slider hw-slider-blue w-14"
              />
              <span className="font-mono tabular-nums text-[10px] font-semibold hw-text w-6 text-right">
                {pattern.swing}%
              </span>
            </div>

            {/* Division & Direction */}
            <select
              aria-label="Rhythmic division"
              value={pattern.division}
              onChange={(e) => updatePattern({ division: e.target.value as SequencerDivision })}
              className="h-6 px-1.5 rounded hw-glass-screen font-mono text-[10px] hw-screen-text focus:outline-none"
            >
              {DIVISIONS.map((d) => (
                <option key={d} value={d} className="bg-[#151a22] text-[#eaf5fa]">
                  {d}
                </option>
              ))}
            </select>

            <select
              aria-label="Sequencer direction"
              value={pattern.direction}
              onChange={(e) => updatePattern({ direction: e.target.value as SequencerDirection })}
              className="h-6 px-1.5 rounded hw-glass-screen text-[10px] text-[#eef4f8] focus:outline-none"
            >
              {DIRECTIONS.map((dir) => (
                <option key={dir.id} value={dir.id} className="bg-[#151a22] text-[#eaf5fa]">
                  {dir.label}
                </option>
              ))}
            </select>

            {/* Steps Length 1-16 */}
            <div className="flex items-center gap-1.5 synth-subpanel px-2 py-0.5">
              <span className="text-[10px] font-medium hw-text-muted">Steps</span>
              <input
                type="range"
                aria-label="Step length"
                min={1}
                max={16}
                value={pattern.length}
                onChange={(e) => updatePattern({ length: Number(e.target.value) })}
                className="hw-slider hw-slider-green w-14"
              />
              <span className="font-mono tabular-nums text-[10px] font-bold hw-text-accent2 w-4 text-right">
                {pattern.length}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Scale & Root */}
            <div className="flex items-center gap-1 rounded hw-glass-screen px-1.5 h-6">
              <select
                aria-label="Root note"
                value={pattern.rootNote}
                onChange={(e) => updatePattern({ rootNote: Number(e.target.value) })}
                className="bg-transparent text-[10px] font-mono font-semibold hw-screen-text focus:outline-none"
              >
                {NOTE_NAMES.map((n, idx) => (
                  <option key={n} value={idx} className="bg-[#151a22] text-[#eaf5fa]">
                    {n}
                  </option>
                ))}
              </select>
              <select
                aria-label="Musical scale"
                value={pattern.scale}
                onChange={(e) => updatePattern({ scale: e.target.value as ScaleId })}
                className="bg-transparent text-[10px] text-[#eef4f8] focus:outline-none"
              >
                {(Object.keys(SCALES) as ScaleId[]).map((sid) => (
                  <option key={sid} value={sid} className="bg-[#151a22] text-[#eaf5fa]">
                    {SCALES[sid].label}
                  </option>
                ))}
              </select>
            </div>

            {/* Transpose */}
            <div className="flex items-center gap-0.5 synth-subpanel px-1 py-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => updatePattern({ transpose: Math.max(-12, pattern.transpose - 1) })}
                className="hw-btn w-4 h-4 rounded font-mono leading-none"
                title="Transpose down"
              >
                -
              </button>
              <span className="font-mono tabular-nums font-semibold w-6 text-center hw-text">
                {pattern.transpose > 0 ? `+${pattern.transpose}` : pattern.transpose}
              </span>
              <button
                type="button"
                onClick={() => updatePattern({ transpose: Math.min(12, pattern.transpose + 1) })}
                className="hw-btn w-4 h-4 rounded font-mono leading-none"
                title="Transpose up"
              >
                +
              </button>
            </div>

            {/* Pattern Banks A-D */}
            <div className="flex items-center gap-0.5 hw-well p-0.5 rounded">
              {BANKS.map((b, idx) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => onBankChange(idx)}
                  className={`w-5 h-5 rounded text-[10px] font-mono font-semibold transition-all ${
                    activeBank === idx
                      ? 'hw-btn-blue'
                      : 'text-[#cfc4b7] hover:text-white'
                  }`}
                >
                  {b}
                </button>
              ))}
              <button
                type="button"
                onClick={onCopyPatternToNextBank}
                title="Copy pattern to next bank"
                className="w-5 h-5 flex items-center justify-center rounded text-[#cfc4b7] hover:text-white transition-colors"
              >
                <Copy className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>

        {/* Row 2: Parameter Lock Lanes + Algorithmic Generators */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-0.5 hw-well p-0.5 rounded">
            {LANES.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLane(l.id)}
                className={`px-2 py-0.5 text-[10px] font-medium rounded transition-all whitespace-nowrap ${
                  lane === l.id ? 'hw-btn-blue' : 'text-[#cfc4b7] hover:text-white'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <div className="flex items-center gap-1.5 synth-subpanel px-2 py-0.5">
              <Sparkles className="w-3 h-3 hw-text-accent2 shrink-0" />
              <span className="text-[10px] font-medium hw-text-muted whitespace-nowrap">Euclid</span>
              <input
                type="range"
                aria-label="Euclidean pulses"
                min={1}
                max={pattern.length}
                value={Math.min(euclidPulses, pattern.length)}
                onChange={(e) => applyEuclidean(Number(e.target.value))}
                className="hw-slider hw-slider-green w-14"
              />
              <span className="font-mono tabular-nums text-[10px] font-semibold hw-text-accent2 w-7">
                {Math.min(euclidPulses, pattern.length)}/{pattern.length}
              </span>
            </div>

            <button
              type="button"
              onClick={() => shiftSteps(-1)}
              title="Rotate steps left"
              className="hw-btn px-1.5 py-0.5 text-xs rounded"
            >
              <ArrowLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => shiftSteps(1)}
              title="Rotate steps right"
              className="hw-btn px-1.5 py-0.5 text-xs rounded"
            >
              <ArrowRight className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={randomizePattern}
              className="hw-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded whitespace-nowrap"
            >
              <Dices className="w-3 h-3" style={{ color: skin.envStroke.green }} />
              Generate
            </button>
            <button
              type="button"
              onClick={clearPattern}
              className="hw-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          </div>
        </div>

        {/* Row 3: Locked 16-Step Hardware Pad Grid (never collapses on VST3 resize) */}
        <div className="grid grid-cols-16 gap-1 flex-1 min-h-[170px] items-stretch">
          {pattern.steps.map((step, idx) => {
            const isCurrent = isPlaying && currentStep === idx;
            const isSelected = selectedStep === idx;
            const isInLength = idx < pattern.length;
            const isBeatHead = idx % 4 === 0;
            const bar = getBarMetrics(step);

            return (
              <div
                key={idx}
                onClick={() => setSelectedStep(idx)}
                className={`relative h-full flex flex-col justify-between gap-1 p-1 rounded-md border transition-colors ${
                  isCurrent
                    ? 'hw-step-tile-current'
                    : isSelected
                    ? 'hw-step-tile-selected'
                    : isBeatHead
                    ? 'hw-step-tile-head'
                    : 'hw-step-tile'
                } ${!isInLength ? 'opacity-35' : ''}`}
              >
                {/* Dedicated High-Contrast Top Playhead LED Bar */}
                <div
                  className={`h-1.5 w-full rounded-full shrink-0 transition-all ${
                    isCurrent ? 'hw-playhead-led-active' : 'hw-playhead-led'
                  }`}
                />

                {/* Step Index & Value */}
                <div className="flex items-center justify-between text-[8.5px] font-mono tabular-nums leading-none shrink-0">
                  <span className={isCurrent ? 'hw-text font-extrabold' : 'hw-text-muted'}>
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="hw-text font-semibold truncate">{bar.label}</span>
                </div>

                {/* Elongated Recessed Glass P-Lock Bar Meter */}
                <div
                  onPointerDown={(e) => {
                    isPaintingRef.current = true;
                    handleBarInteraction(idx, e, true);
                  }}
                  onPointerEnter={(e) => {
                    if (isPaintingRef.current) {
                      handleBarInteraction(idx, e, false);
                    }
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons === 1) {
                      handleBarInteraction(idx, e, true);
                    }
                  }}
                  className="relative flex-1 min-h-[104px] w-full rounded hw-glass-screen cursor-ns-resize overflow-hidden"
                >
                  {/* Subtle horizontal LED bargraph calibration lines */}
                  <div
                    className="absolute inset-0 pointer-events-none opacity-25"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(0deg, rgba(255,255,255,0.22) 0px, rgba(255,255,255,0.22) 1px, transparent 1px, transparent 12px)',
                    }}
                  />
                  {bar.bipolar ? (
                    <>
                      <div className="absolute left-0 right-0 top-1/2 h-px bg-white/25" />
                      <div
                        className="absolute left-0.5 right-0.5 rounded-sm"
                        style={{
                          top: step.cutoffOffset >= 0 ? `${50 - step.cutoffOffset}%` : '50%',
                          height: `${Math.abs(step.cutoffOffset)}%`,
                          backgroundColor:
                            step.cutoffOffset >= 0 ? skin.modPosHex : skin.modNegHex,
                        }}
                      />
                    </>
                  ) : (
                    <div
                      className="absolute bottom-0 left-0 right-0"
                      style={{
                        height: `${Math.max(5, bar.pct)}%`,
                        background: step.active
                          ? lane === 'gate'
                            ? `linear-gradient(0deg, ${skin.ledHex.green}, ${skin.envStroke.green})`
                            : lane === 'slide'
                            ? step.slide
                              ? `linear-gradient(0deg, ${skin.ledHex.teal}, ${skin.envStroke.blue})`
                              : `linear-gradient(0deg, ${skin.ledHex.blue}99, ${skin.envStroke.blue}99)`
                            : lane === 'ratchet'
                            ? `linear-gradient(0deg, ${skin.ledHex.teal}, ${skin.envStroke.teal})`
                            : `linear-gradient(0deg, ${skin.ledHex.blue}, ${skin.envStroke.blue})`
                          : 'rgba(120,135,150,0.28)',
                      }}
                    />
                  )}
                  {isCurrent && (
                    <div className="absolute inset-0 pointer-events-none hw-playhead-beam" />
                  )}
                  <div className="absolute inset-0 hw-glass-glare" />
                </div>

                {/* Tactile Backlit Step Pad */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStep(idx);
                    updateStep(idx, { active: !step.active });
                  }}
                  className={`h-6 w-full rounded font-mono text-[9.5px] font-semibold transition-all ${
                    step.active
                      ? isCurrent
                        ? 'hw-btn-green'
                        : 'hw-btn-blue'
                      : isCurrent
                      ? 'hw-btn hw-playhead-pad-rest'
                      : 'hw-btn text-[#968b7e]'
                  }`}
                >
                  {step.active ? midiToNoteName(step.note + pattern.transpose) : '—'}
                </button>

                {/* Accent / Slide / Tie LED switches */}
                <div className="grid grid-cols-3 gap-0.5">
                  <button
                    type="button"
                    title="Accent"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStep(idx, { accent: !step.accent });
                    }}
                    className={`py-0.5 rounded text-[8px] font-mono font-semibold leading-none transition-all ${
                      step.accent
                        ? 'hw-btn-teal'
                        : 'bg-[#2a241f] border border-[#1a1511] text-[#9e9386]'
                    }`}
                  >
                    A
                  </button>
                  <button
                    type="button"
                    title="Slide / Portamento"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStep(idx, { slide: !step.slide });
                    }}
                    className={`py-0.5 rounded text-[8px] font-mono font-semibold leading-none transition-all ${
                      step.slide
                        ? 'hw-btn-blue'
                        : 'bg-[#2a241f] border border-[#1a1511] text-[#9e9386]'
                    }`}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    title="Tie"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateStep(idx, { tie: !step.tie });
                    }}
                    className={`py-0.5 rounded text-[8px] font-mono font-semibold leading-none transition-all ${
                      step.tie
                        ? 'hw-btn-green'
                        : 'bg-[#2a241f] border border-[#1a1511] text-[#9e9386]'
                    }`}
                  >
                    T
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Row 4: Slim Selected Step Precision Hardware Fader Strip */}
        <div className="synth-subpanel px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[10px] shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="font-mono font-bold hw-text-accent">
              Step {String(selectedStep + 1).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => updateStep(selectedStep, { active: !insp.active })}
              className={`px-2 py-0.5 rounded text-[9.5px] font-medium ${
                insp.active ? 'hw-btn-blue' : 'hw-btn'
              }`}
            >
              {insp.active ? 'Active' : 'Rest'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <label className="flex items-center gap-1 hw-text-muted">
              Note
              <input
                type="range"
                min={24}
                max={84}
                value={insp.note}
                onChange={(e) =>
                  updateStep(selectedStep, {
                    note: quantizeNoteToScale(Number(e.target.value), pattern.rootNote, pattern.scale),
                  })
                }
                className="hw-slider hw-slider-blue w-14"
              />
              <span className="hw-text font-semibold w-6">{midiToNoteName(insp.note)}</span>
            </label>

            <label className="flex items-center gap-1 hw-text-muted">
              Vel
              <input
                type="range"
                min={15}
                max={127}
                value={insp.velocity}
                onChange={(e) => updateStep(selectedStep, { velocity: Number(e.target.value) })}
                className="hw-slider hw-slider-blue w-12"
              />
              <span className="hw-text font-semibold w-6">{insp.velocity}</span>
            </label>

            <label className="flex items-center gap-1 hw-text-muted">
              Gate
              <input
                type="range"
                min={10}
                max={100}
                value={Math.round(insp.gate * 100)}
                onChange={(e) => updateStep(selectedStep, { gate: Number(e.target.value) / 100 })}
                className="hw-slider hw-slider-green w-12"
              />
              <span className="hw-text font-semibold w-7">{Math.round(insp.gate * 100)}%</span>
            </label>

            <label
              className="flex items-center gap-1 hw-text-muted"
              title="Per-step exponential slide / portamento length (15ms – 300ms)"
            >
              Slide
              <input
                type="range"
                aria-label="Step slide length"
                min={Math.round(MIN_STEP_SLIDE_TIME * 1000)}
                max={Math.round(MAX_STEP_SLIDE_TIME * 1000)}
                step={1}
                value={Math.round((insp.slideTime ?? DEFAULT_STEP_SLIDE_TIME) * 1000)}
                onChange={(e) =>
                  updateStep(selectedStep, { slideTime: Number((Number(e.target.value) / 1000).toFixed(3)) })
                }
                className="hw-slider hw-slider-blue w-12"
              />
              <span className="hw-text-accent font-semibold w-9">
                {Math.round((insp.slideTime ?? DEFAULT_STEP_SLIDE_TIME) * 1000)}ms
              </span>
            </label>

            <label className="flex items-center gap-1 hw-text-muted">
              Prob
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={insp.probability}
                onChange={(e) => updateStep(selectedStep, { probability: Number(e.target.value) })}
                className="hw-slider hw-slider-blue w-12"
              />
              <span className="hw-text-accent font-semibold w-7">{insp.probability}%</span>
            </label>

            <div className="flex items-center gap-0.5 hw-text-muted">
              <span className="mr-0.5">Retrig</span>
              {([1, 2, 3, 4] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => updateStep(selectedStep, { ratchet: r })}
                  className={`px-1.5 py-0.5 rounded text-[9px] ${
                    insp.ratchet === r ? 'hw-btn-teal' : 'hw-btn'
                  }`}
                >
                  {r}×
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1 hw-text-muted">
              Cut
              <input
                type="range"
                min={-50}
                max={50}
                value={insp.cutoffOffset}
                onChange={(e) => updateStep(selectedStep, { cutoffOffset: Number(e.target.value) })}
                className="hw-slider hw-slider-green w-12"
              />
              <span className="hw-text-accent2 font-semibold w-6">
                {insp.cutoffOffset > 0 ? `+${insp.cutoffOffset}` : insp.cutoffOffset}
              </span>
            </label>
          </div>
        </div>
      </section>
    );
  }
);
