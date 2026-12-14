import React, { useEffect, useRef } from 'react';
import { SynthEngine } from '../audio/SynthEngine';
import {
  DELAY_SYNC_DIVISIONS,
  DelaySyncDivision,
  MasterParams,
} from '../audio/types';
import { RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface DriftAndRingModModuleProps {
  master: MasterParams;
  hostClockLocked?: boolean;
  engine: SynthEngine;
  onChange: (next: MasterParams) => void;
}

export const DriftAndRingModModule: React.FC<DriftAndRingModModuleProps> = React.memo(
  ({ master, hostClockLocked = false, engine, onChange }) => {
    const skin = useSkin();
    const needle1Ref = useRef<SVGGElement | null>(null);
    const needle2Ref = useRef<SVGGElement | null>(null);
    const centsReadoutRef = useRef<HTMLSpanElement | null>(null);
    const voicesRef = useRef<HTMLSpanElement | null>(null);

    // Ultra-low-CPU 15fps analog needle deflection (CSS transform only, zero canvas)
    useEffect(() => {
      let rafId = 0;
      let lastMs = 0;
      const tick = (now: number) => {
        rafId = requestAnimationFrame(tick);
        if (document.hidden || now - lastMs < 66) return;
        lastMs = now;

        const t = engine.getLiveTelemetry();
        const deg1 = Math.max(-44, Math.min(44, (t.driftCentsOsc1 / 30) * 42));
        const deg2 = Math.max(-44, Math.min(44, (t.driftCentsOsc2 / 30) * 42));

        if (needle1Ref.current) {
          needle1Ref.current.style.transform = `rotate(${deg1.toFixed(1)}deg)`;
        }
        if (needle2Ref.current) {
          needle2Ref.current.style.transform = `rotate(${deg2.toFixed(1)}deg)`;
        }
        if (centsReadoutRef.current) {
          const s1 = `${t.driftCentsOsc1 >= 0 ? '+' : ''}${t.driftCentsOsc1.toFixed(1)}¢`;
          const s2 = `${t.driftCentsOsc2 >= 0 ? '+' : ''}${t.driftCentsOsc2.toFixed(1)}¢`;
          centsReadoutRef.current.textContent = `O1 ${s1} / O2 ${s2}`;
        }
        if (voicesRef.current) {
          voicesRef.current.textContent = `${t.activeVoices}/6`;
        }
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }, [engine]);

    const update = <K extends keyof MasterParams>(key: K, val: MasterParams[K]) => {
      onChange({ ...master, [key]: val });
    };

    const driftCharacter =
      master.analogDrift < 10
        ? 'Pure Digital'
        : master.analogDrift < 38
        ? 'Calibrated'
        : master.analogDrift < 72
        ? 'Vintage'
        : 'Warm Tape';

    return (
      <section className="synth-panel p-3 flex flex-col justify-between gap-2.5 h-full">
        {/* Header with Voices + Poly / Mono / Legato switches */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b hw-divider pb-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="hw-led shrink-0"
              style={{
                backgroundColor: master.analogDrift > 5 ? skin.ledHex.green : skin.ledOffHex,
                boxShadow:
                  master.analogDrift > 5
                    ? `0 0 6px ${skin.ledHex.green}b3, inset 0 1px 1px rgba(255,255,255,0.65)`
                    : undefined,
              }}
            />
            <h2 className="text-[12px] font-bold tracking-wide hw-text truncate">
              Analog Drift · Ring Mod
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-mono hw-text-muted">
              <strong ref={voicesRef} className="hw-text">0/6</strong>
            </span>
            <div className="flex items-center gap-0.5 hw-well p-0.5 rounded">
              <button
                type="button"
                onClick={() => update('polyMode', 'poly')}
                className={`px-1.5 py-0.5 text-[9.5px] font-medium rounded transition-all whitespace-nowrap ${
                  master.polyMode === 'poly' ? 'hw-btn-blue' : 'text-[#cfc4b7] hover:text-white'
                }`}
              >
                Poly
              </button>
              <button
                type="button"
                onClick={() => update('polyMode', 'mono')}
                className={`px-1.5 py-0.5 text-[9.5px] font-medium rounded transition-all whitespace-nowrap ${
                  master.polyMode === 'mono' ? 'hw-btn-blue' : 'text-[#cfc4b7] hover:text-white'
                }`}
              >
                Mono
              </button>
              <button
                type="button"
                onClick={() => update('legato', !master.legato)}
                title="Global Legato: glide smoothly across overlapping notes respecting each envelope's Legato switch"
                className={`px-1.5 py-0.5 text-[9.5px] font-medium rounded-[4px] transition-all whitespace-nowrap ${
                  master.legato ? 'hw-btn-green' : 'text-[#cfc4b7] hover:text-white'
                }`}
              >
                Legato
              </button>
            </div>
          </div>
        </div>

        {/* Centerpiece Twin Textured Knobs + Backlit Analog Drift Needle Meter */}
        <div className="grid grid-cols-2 gap-2.5">
          {/* Analog Drift Bay with Needle Galvanometer */}
          <div className="synth-subpanel p-2.5 flex flex-col items-center justify-between gap-1.5">
            <div className="w-full flex items-center justify-between text-[10px]">
              <span className="font-bold hw-text-accent2">Analog Drift</span>
              <span className="font-mono text-[9px] font-medium hw-text-muted">{driftCharacter}</span>
            </div>

            {/* Skin-adaptive Backlit Analog Needle Galvanometer */}
            <div className="relative w-full h-[46px] rounded overflow-hidden hw-meter-window">
              <svg viewBox="0 0 160 52" className="w-full h-full block">
                <path
                  d="M 24 44 A 62 62 0 0 1 136 44"
                  fill="none"
                  stroke={skin.meterArc}
                  strokeWidth="1.2"
                />
                {[-36, -24, -12, 0, 12, 24, 36].map((deg, idx) => {
                  const rad = ((deg - 90) * Math.PI) / 180;
                  const x1 = 80 + 54 * Math.cos(rad);
                  const y1 = 62 + 54 * Math.sin(rad);
                  const x2 = 80 + (idx === 3 ? 61 : 58.5) * Math.cos(rad);
                  const y2 = 62 + (idx === 3 ? 61 : 58.5) * Math.sin(rad);
                  return (
                    <line
                      key={deg}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={Math.abs(deg) >= 36 ? skin.meterTickEnd : skin.meterTick}
                      strokeWidth={idx === 3 ? '1.6' : '1'}
                    />
                  );
                })}
                <text x="20" y="34" fill={skin.meterText} fontSize="7" fontFamily="monospace">-30</text>
                <text x="77" y="13" fill={skin.meterTick} fontSize="7.5" fontWeight="700" fontFamily="monospace">0</text>
                <text x="128" y="34" fill={skin.meterTickEnd} fontSize="7" fontFamily="monospace">+30</text>

                {/* OSC 2 Secondary Needle */}
                <g
                  ref={needle2Ref}
                  style={{
                    transformOrigin: '80px 62px',
                    transition: 'transform 120ms ease-out',
                  }}
                >
                  <line x1="80" y1="62" x2="80" y2="12" stroke={skin.meterNeedle2} strokeWidth="1.4" strokeOpacity="0.85" />
                </g>

                {/* OSC 1 Primary Needle */}
                <g
                  ref={needle1Ref}
                  style={{
                    transformOrigin: '80px 62px',
                    transition: 'transform 120ms ease-out',
                  }}
                >
                  <line x1="80" y1="62" x2="80" y2="10" stroke={skin.meterNeedle1} strokeWidth="1.75" />
                </g>

                <circle cx="80" cy="52" r="5" fill={skin.meterHub} />
              </svg>
              <div className="absolute inset-0 hw-glass-glare" />
            </div>

            <RotaryKnob
              label="Vintage Drift"
              sublabel="Pitch + Wave"
              value={master.analogDrift}
              min={0}
              max={100}
              step={1}
              defaultValue={28}
              size="lg"
              accent="green"
              onChange={(v) => update('analogDrift', Math.round(v))}
              formatValue={(v) => `${Math.round(v)}%`}
            />

            <span ref={centsReadoutRef} className="font-mono tabular-nums text-[9px] font-semibold hw-text-muted">
              O1 +0.0¢ / O2 +0.0¢
            </span>
          </div>

          {/* Ring Modulation Bay */}
          <div className="synth-subpanel p-2.5 flex flex-col items-center justify-between gap-1.5">
            <div className="w-full flex items-center justify-between text-[10px]">
              <span className="font-bold hw-text-accent">Ring Modulation</span>
              <span className="font-mono text-[9px] font-medium hw-text-muted">O1 × O2</span>
            </div>

            <div className="w-full flex items-center justify-between px-2 py-1.5 rounded hw-glass-screen text-[10px] font-mono">
              <span className="hw-screen-dim">4-Quad Mult</span>
              <span className={master.ringModMix > 0.02 ? 'hw-screen-text font-semibold' : 'hw-screen-dim'}>
                {master.ringModMix > 0.02 ? `${Math.round(master.ringModMix * 100)}% ON` : 'BYPASS'}
              </span>
            </div>

            <RotaryKnob
              label="Ring Mod Mix"
              value={master.ringModMix}
              min={0}
              max={1}
              defaultValue={0}
              size="lg"
              accent="teal"
              onChange={(v) => update('ringModMix', v)}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />

            <div className="w-full h-1.5 rounded-full bg-black/40 border border-black/30 overflow-hidden">
              <div
                className="h-full"
                style={{
                  width: `${master.ringModMix * 100}%`,
                  background: `linear-gradient(90deg, ${skin.ledHex.teal}, ${skin.envStroke.green})`,
                }}
              />
            </div>
          </div>
        </div>

        {/* Master FX & Output Hardware Strip (with Host/DAW Sync for Delay) */}
        <div className="border-t hw-divider pt-2 flex flex-col gap-1.5">
          <div className="grid grid-cols-6 gap-1 justify-items-center items-start">
            <RotaryKnob
              label="Glide"
              value={master.glide}
              min={0}
              max={0.8}
              defaultValue={0.05}
              size="sm"
              accent="teal"
              onChange={(v) => update('glide', v)}
              formatValue={(v) => (v < 0.005 ? 'Off' : `${Math.round(v * 1000)}ms`)}
            />
            <RotaryKnob
              label="Chorus"
              value={master.chorusMix}
              min={0}
              max={1}
              defaultValue={0.2}
              size="sm"
              accent="green"
              onChange={(v) => update('chorusMix', v)}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />
            <RotaryKnob
              label="Delay"
              value={master.delayMix}
              min={0}
              max={0.75}
              defaultValue={0.18}
              size="sm"
              accent="blue"
              onChange={(v) => update('delayMix', v)}
              formatValue={(v) => `${Math.round((v / 0.75) * 100)}%`}
            />
            {(() => {
              const isSynced = Boolean(master.delaySync);
              const activeDiv: DelaySyncDivision = master.delaySyncDivision ?? '1/8D';
              const divIdx = Math.max(0, DELAY_SYNC_DIVISIONS.indexOf(activeDiv));
              return (
                <div className="flex flex-col items-center gap-0.5">
                  {isSynced ? (
                    <RotaryKnob
                      label="Time"
                      value={divIdx}
                      min={0}
                      max={DELAY_SYNC_DIVISIONS.length - 1}
                      step={1}
                      defaultValue={3}
                      size="sm"
                      accent="green"
                      onChange={(idx) =>
                        update('delaySyncDivision', DELAY_SYNC_DIVISIONS[Math.round(idx)] ?? '1/8D')
                      }
                      formatValue={(idx) => DELAY_SYNC_DIVISIONS[Math.round(idx)] ?? '1/8D'}
                    />
                  ) : (
                    <RotaryKnob
                      label="Time"
                      value={master.delayTime}
                      min={0.06}
                      max={0.8}
                      defaultValue={0.34}
                      size="sm"
                      accent="blue"
                      onChange={(v) => update('delayTime', v)}
                      formatValue={(v) => `${Math.round(v * 1000)}ms`}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...master,
                        delaySync: !isSynced,
                        delaySyncDivision: master.delaySyncDivision ?? '1/8D',
                      })
                    }
                    title="Sync Delay time to Host / DAW tempo clock"
                    className={`px-1.5 py-[1px] rounded text-[8.5px] font-semibold tracking-tight whitespace-nowrap transition-all ${
                      isSynced ? 'hw-btn-green' : 'hw-btn opacity-90'
                    }`}
                  >
                    {isSynced ? (hostClockLocked ? 'DAW Sync' : 'Host Sync') : 'Host Sync'}
                  </button>
                </div>
              );
            })()}
            <RotaryKnob
              label="Fdbk"
              value={master.delayFeedback}
              min={0}
              max={0.82}
              defaultValue={0.35}
              size="sm"
              accent="blue"
              onChange={(v) => update('delayFeedback', v)}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />
            <RotaryKnob
              label="Master"
              value={master.volume}
              min={0}
              max={1}
              defaultValue={0.78}
              size="sm"
              accent="blue"
              onChange={(v) => update('volume', v)}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />
          </div>
        </div>
      </section>
    );
  }
);
