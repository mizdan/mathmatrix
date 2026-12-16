import React, { useEffect, useRef } from 'react';
import { SynthEngine } from '../audio/SynthEngine';
import { LfoParams, LfoSyncDivision, LfoWaveform } from '../audio/types';
import { RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface LfoModuleProps {
  title: string;
  lfoIndex: 1 | 2;
  params: LfoParams;
  engine: SynthEngine;
  onChange: React.Dispatch<React.SetStateAction<LfoParams>>;
}

const LFO_WAVES: { id: LfoWaveform; label: string }[] = [
  { id: 'sine', label: 'Sin' },
  { id: 'triangle', label: 'Tri' },
  { id: 'sawtooth', label: 'Saw' },
  { id: 'square', label: 'Sqr' },
  { id: 'random', label: 'S&H' },
];

const SYNC_DIVS: LfoSyncDivision[] = ['1/1', '1/2', '1/4', '1/8', '1/16', '1/8T', '1/16T'];

export const LfoModule: React.FC<LfoModuleProps> = React.memo(
  ({ title, lfoIndex, params, engine, onChange }) => {
    const skin = useSkin();
    const barFillRef = useRef<HTMLDivElement | null>(null);
    const ledRef = useRef<HTMLSpanElement | null>(null);

    useEffect(() => {
      let rafId = 0;
      let lastMs = 0;
      const loop = (now: number) => {
        rafId = requestAnimationFrame(loop);
        if (document.hidden || now - lastMs < 50) return; // 20fps low-CPU
        lastMs = now;
        const t = engine.getLiveTelemetry();
        const val = lfoIndex === 1 ? t.lfo1Value : t.lfo2Value;
        if (barFillRef.current) {
          const pct = Math.abs(val) * 50;
          const left = val >= 0 ? 50 : 50 - pct;
          barFillRef.current.style.left = `${left}%`;
          barFillRef.current.style.width = `${Math.max(2, pct)}%`;
        }
        if (ledRef.current) {
          const bright = 0.25 + (val * 0.5 + 0.5) * 0.75;
          ledRef.current.style.opacity = bright.toFixed(2);
        }
      };
      rafId = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(rafId);
    }, [engine, lfoIndex]);

    const update = <K extends keyof LfoParams>(k: K, v: LfoParams[K]) => {
      onChange((prev) => ({ ...prev, [k]: v }));
    };

    return (
      <section className="synth-panel px-2.5 py-2 flex-1 flex flex-col justify-between gap-1.5">
        <div className="flex items-center justify-between gap-1.5 border-b hw-divider pb-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              ref={ledRef}
              className="hw-led shrink-0"
              style={{
                backgroundColor: skin.ledHex.teal,
                boxShadow: `0 0 6px ${skin.ledHex.teal}bf, inset 0 1px 1px rgba(255,255,255,0.65)`,
              }}
            />
            <h2 className="text-[12px] font-bold tracking-wide hw-text whitespace-nowrap">
              {title}
            </h2>
            <div className="relative w-10 h-1.5 rounded-full bg-black/40 border border-black/30 overflow-hidden shrink-0">
              <div className="absolute top-0 bottom-0 left-1/2 w-px bg-white/25" />
              <div
                ref={barFillRef}
                className="absolute top-0 bottom-0 rounded-full"
                style={{ left: '50%', width: '2%', backgroundColor: skin.envStroke.teal }}
              />
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => update('sync', !params.sync)}
              className={`px-1.5 py-0.5 text-[9px] font-medium rounded transition-all whitespace-nowrap ${
                params.sync ? 'hw-btn-teal' : 'hw-btn'
              }`}
            >
              Sync
            </button>
            <button
              type="button"
              onClick={() => update('retrigger', !params.retrigger)}
              className={`px-1.5 py-0.5 text-[9px] font-medium rounded transition-all whitespace-nowrap ${
                params.retrigger ? 'hw-btn-teal' : 'hw-btn'
              }`}
            >
              Retrig
            </button>
          </div>
        </div>

        {/* Waveform buttons */}
        <div className="grid grid-cols-5 gap-1">
          {LFO_WAVES.map((w) => {
            const active = params.waveform === w.id;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => update('waveform', w.id)}
                className={`py-1 rounded text-[9.5px] font-medium transition-all whitespace-nowrap ${
                  active ? 'hw-btn-teal' : 'hw-btn'
                }`}
              >
                {w.label}
              </button>
            );
          })}
        </div>

        {/* Large md hardware knobs */}
        <div className="grid grid-cols-3 gap-1 items-center justify-items-center">
          {params.sync ? (
            <div className="flex flex-col items-center gap-1 w-full">
              <select
                aria-label={`${title} tempo division`}
                value={params.syncDivision}
                onChange={(e) => update('syncDivision', e.target.value as LfoSyncDivision)}
                className="w-full h-9 px-1 rounded hw-glass-screen hw-screen-text font-mono text-[11px] text-center focus:outline-none"
              >
                {SYNC_DIVS.map((d) => (
                  <option key={d} value={d} className="bg-[#151a22] text-[#edf7fb]">
                    {d}
                  </option>
                ))}
              </select>
              <span className="text-[10px] font-semibold hw-text-muted">Div</span>
            </div>
          ) : (
            <RotaryKnob
              label="Rate"
              value={params.rate}
              min={0.05}
              max={30}
              curve="log"
              defaultValue={1.5}
              size="md"
              accent="teal"
              onChange={(v) => update('rate', v)}
              formatValue={(v) => `${v < 10 ? v.toFixed(1) : Math.round(v)}Hz`}
            />
          )}
          <RotaryKnob
            label="Depth"
            value={params.depth}
            min={0}
            max={1}
            defaultValue={0.6}
            size="md"
            accent="teal"
            onChange={(v) => update('depth', v)}
            formatValue={(v) => `${Math.round(v * 100)}%`}
          />
          <RotaryKnob
            label="Fade"
            value={params.fadeIn}
            min={0}
            max={2.5}
            defaultValue={0}
            size="md"
            accent="teal"
            onChange={(v) => update('fadeIn', v)}
            formatValue={(v) => (v < 0.01 ? '0ms' : `${v.toFixed(1)}s`)}
          />
        </div>
      </section>
    );
  }
);
