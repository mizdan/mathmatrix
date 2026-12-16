import React, { useEffect, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { SynthEngine } from '../audio/SynthEngine';
import {
  MOD_DEST_LABELS,
  MOD_SOURCE_LABELS,
  ModDestination,
  ModSlot,
  ModSource,
} from '../audio/types';
import { useSkin } from './SkinContext';

interface ModMatrixModuleProps {
  slots: ModSlot[];
  engine: SynthEngine;
  onChange: React.Dispatch<React.SetStateAction<ModSlot[]>>;
}

const SOURCES = Object.keys(MOD_SOURCE_LABELS) as ModSource[];
const DESTINATIONS = Object.keys(MOD_DEST_LABELS) as ModDestination[];

export const ModMatrixModule: React.FC<ModMatrixModuleProps> = React.memo(
  ({ slots, engine, onChange }) => {
    const skin = useSkin();
    const skinRef = useRef(skin);
    skinRef.current = skin;
    const meterRefs = useRef<Array<HTMLDivElement | null>>([]);

    useEffect(() => {
      let rafId = 0;
      let lastMs = 0;
      const loop = (now: number) => {
        rafId = requestAnimationFrame(loop);
        if (document.hidden || now - lastMs < 50) return; // 20fps low-CPU meter loop
        lastMs = now;

        const outputs = engine.getLiveTelemetry().slotOutputs;
        const curSkin = skinRef.current;
        for (let i = 0; i < 8; i++) {
          const el = meterRefs.current[i];
          if (!el) continue;
          const val = outputs[i] || 0;
          const pct = Math.min(50, Math.abs(val) * 50);
          const left = val >= 0 ? 50 : 50 - pct;
          el.style.left = `${left}%`;
          el.style.width = `${pct}%`;
          el.style.backgroundColor = val >= 0 ? curSkin.modPosHex : curSkin.modNegHex;
        }
      };
      rafId = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(rafId);
    }, [engine]);

    const updateSlot = (index: number, patch: Partial<ModSlot>) => {
      onChange((prev) =>
        prev.map((s, i) => {
          if (i !== index) return s;
          const merged = { ...s, ...patch };
          if (
            (patch.source && patch.source !== 'none') ||
            (patch.destination && patch.destination !== 'none')
          ) {
            if (
              merged.source !== 'none' &&
              merged.destination !== 'none' &&
              patch.enabled === undefined
            ) {
              merged.enabled = true;
              if (merged.amount === 0) merged.amount = 25;
            }
          }
          return merged;
        })
      );
    };

    const resetMatrix = () => {
      onChange((prev) =>
        prev.map((s) => ({
          ...s,
          enabled: false,
          source: 'none',
          destination: 'none',
          amount: 0,
        }))
      );
    };

    const activeCount = slots.filter(
      (s) => s.enabled && s.source !== 'none' && s.destination !== 'none' && s.amount !== 0
    ).length;

    return (
      <section className="synth-panel p-2.5 flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-3 border-b hw-divider pb-1.5">
          <div className="flex items-center gap-2">
            <span
              className="hw-led shrink-0"
              style={{
                backgroundColor: activeCount > 0 ? skin.ledHex.blue : skin.ledOffHex,
                boxShadow:
                  activeCount > 0
                    ? `0 0 6px ${skin.ledHex.blue}b3, inset 0 1px 1px rgba(255,255,255,0.65)`
                    : undefined,
              }}
            />
            <h2 className="text-[12px] font-bold tracking-wide hw-text">
              Modulation Matrix
            </h2>
            <span className="text-[10px] font-mono tabular-nums hw-text-muted">
              {activeCount}/8 active
            </span>
          </div>

          <button
            type="button"
            onClick={resetMatrix}
            className="hw-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            Clear Matrix
          </button>
        </div>

        {/* Ultra-compact 2 columns × 4 rows locked layout right below Sequencer */}
        <div className="grid grid-cols-2 gap-1.5">
          {slots.map((slot, idx) => {
            const isRouted =
              slot.enabled &&
              slot.source !== 'none' &&
              slot.destination !== 'none' &&
              slot.amount !== 0;

            return (
              <div
                key={slot.id}
                className={`synth-subpanel px-2 py-1.5 flex flex-nowrap items-center gap-1.5 transition-colors ${
                  isRouted ? '' : 'opacity-85'
                }`}
              >
                {/* Compact illuminated slot toggle */}
                <button
                  type="button"
                  onClick={() => updateSlot(idx, { enabled: !slot.enabled })}
                  title={slot.enabled ? 'Disable route' : 'Enable route'}
                  className={`w-6 h-6 rounded font-mono text-[10px] font-semibold shrink-0 transition-all ${
                    isRouted
                      ? 'hw-btn-blue'
                      : slot.enabled
                      ? 'hw-btn'
                      : 'hw-well text-[#8d8a84]'
                  }`}
                >
                  {String(slot.id).padStart(2, '0')}
                </button>

                {/* Source */}
                <select
                  aria-label={`Slot ${slot.id} source`}
                  value={slot.source}
                  onChange={(e) => updateSlot(idx, { source: e.target.value as ModSource })}
                  className="h-6 flex-1 min-w-[95px] px-1.5 rounded hw-glass-screen text-[10.5px] text-[#eef4f8] focus:outline-none"
                >
                  {SOURCES.map((src) => (
                    <option key={src} value={src} className="bg-[#151a22] text-[#eaf5fa]">
                      {MOD_SOURCE_LABELS[src]}
                    </option>
                  ))}
                </select>

                <span className="hw-text-accent font-bold text-[10px] select-none">→</span>

                {/* Destination */}
                <select
                  aria-label={`Slot ${slot.id} destination`}
                  value={slot.destination}
                  onChange={(e) =>
                    updateSlot(idx, { destination: e.target.value as ModDestination })
                  }
                  className="h-6 flex-1 min-w-[100px] px-1.5 rounded hw-glass-screen text-[10.5px] text-[#eef4f8] focus:outline-none"
                >
                  {DESTINATIONS.map((dst) => (
                    <option key={dst} value={dst} className="bg-[#151a22] text-[#eaf5fa]">
                      {MOD_DEST_LABELS[dst]}
                    </option>
                  ))}
                </select>

                {/* Bipolar Hardware Fader Slider + Live Activity Bar */}
                <div className="flex items-center gap-1.5 w-[144px] shrink-0">
                  <div className="flex flex-col flex-1 gap-0.5">
                    <input
                      type="range"
                      aria-label={`Slot ${slot.id} amount`}
                      title="Double-click to reset to 0%"
                      min={-100}
                      max={100}
                      step={1}
                      value={slot.amount}
                      onDoubleClick={() => updateSlot(idx, { amount: 0 })}
                      onChange={(e) => updateSlot(idx, { amount: Number(e.target.value) })}
                      className={`hw-slider w-full ${
                        slot.amount > 0 ? 'hw-slider-green' : 'hw-slider-blue'
                      }`}
                    />
                    <div className="relative w-full h-1 rounded-full bg-black/45 border border-black/30 overflow-hidden">
                      <div className="absolute top-0 bottom-0 left-1/2 w-px bg-white/25" />
                      <div
                        ref={(el) => {
                          meterRefs.current[idx] = el;
                        }}
                        className="absolute top-0 bottom-0 rounded-full"
                        style={{ left: '50%', width: '0%' }}
                      />
                    </div>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-[10px] font-semibold w-9 text-right ${
                      slot.amount > 0
                        ? 'hw-text-accent2'
                        : slot.amount < 0
                        ? 'hw-text-accent'
                        : 'hw-text-muted'
                    }`}
                  >
                    {slot.amount > 0 ? `+${slot.amount}%` : `${slot.amount}%`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  }
);
