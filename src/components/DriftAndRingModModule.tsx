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
  onChange: React.Dispatch<React.SetStateAction<MasterParams>>;
}

const VU_SEGMENTS = 16;
// Calibrated dB thresholds for segments 0 (bottom, -36 dB) -> 15 (top, +3 dB)
// Top 3 segments (13, 14, 15: 0 dB .. +3 dB) form the "hot" red zone
const VU_DB_THRESHOLDS = [
  -36, -31, -27, -23, -19, -16, -13, -10.5, -8, -6, -4.5, -3, -1.5, 0, 1.5, 3,
];
const VU_HOT_START = 13; // segments 13..15 = hot zone (0 dB, +1.5 dB, +3 dB)
const VU_MID_START = 8; // segments 8..12 = mid zone (-8 dB .. -1.5 dB)
const VU_SCALE_MARKS: { label: string; hot?: boolean }[] = [
  { label: '-36' },
  { label: '-20' },
  { label: '-12' },
  { label: '-6' },
  { label: '-3' },
  { label: '0', hot: true },
  { label: '+3', hot: true },
];
// Studio VU reference: 0 VU = 0.62 linear (~ -4.1 dBFS headroom before soft limiter)
const VU_ZERO_REF = 0.62;

function levelToVuDb(level: number): number {
  if (level <= 0.0008) return -60;
  return 20 * Math.log10(level / VU_ZERO_REF);
}

export const DriftAndRingModModule: React.FC<DriftAndRingModModuleProps> = React.memo(
  ({ master, hostClockLocked = false, engine, onChange }) => {
    const skin = useSkin();
    const skinRef = useRef(skin);
    skinRef.current = skin;

    const needle1Ref = useRef<SVGGElement | null>(null);
    const needle2Ref = useRef<SVGGElement | null>(null);
    const centsReadoutRef = useRef<HTMLSpanElement | null>(null);
    const voicesRef = useRef<HTMLSpanElement | null>(null);

    // Stereo VU Meter DOM refs (zero React re-renders during playback)
    const segLRefs = useRef<(HTMLDivElement | null)[]>([]);
    const segRRefs = useRef<(HTMLDivElement | null)[]>([]);
    const dbReadoutRef = useRef<HTMLSpanElement | null>(null);
    const clipLedRef = useRef<HTMLSpanElement | null>(null);

    // Ballistics state stored in ref across frames & skin changes
    const vuStateRef = useRef({
      smoothL: 0,
      smoothR: 0,
      peakDbL: -60,
      peakDbR: -60,
      peakHoldL: 0,
      peakHoldR: 0,
      clipHold: 0,
      forceRepaint: true,
    });

    // Force immediate palette repaint whenever active skin changes
    useEffect(() => {
      vuStateRef.current.forceRepaint = true;
    }, [skin.id]);

    // Low-CPU 30fps VU ballistics + 15fps analog needle deflection (direct DOM updates only)
    useEffect(() => {
      let rafId = 0;
      let lastMs = 0;
      let frameCount = 0;

      const paintChannel = (
        refs: (HTMLDivElement | null)[],
        db: number,
        peakDb: number
      ) => {
        const vu = skinRef.current.vu;
        let peakSeg = -1;
        for (let i = VU_SEGMENTS - 1; i >= 0; i--) {
          if (peakDb >= VU_DB_THRESHOLDS[i]) {
            peakSeg = i;
            break;
          }
        }

        for (let i = 0; i < VU_SEGMENTS; i++) {
          const el = refs[i];
          if (!el) continue;
          const lit = db >= VU_DB_THRESHOLDS[i];
          const isPeak = !lit && i === peakSeg && peakSeg >= 0;
          const isHot = i >= VU_HOT_START;
          const isMid = !isHot && i >= VU_MID_START;

          if (lit) {
            const base = isHot ? vu.hot : isMid ? vu.mid : vu.low;
            const bright = isHot ? vu.hotBright : isMid ? vu.midBright : vu.lowBright;
            el.style.background = `linear-gradient(180deg, ${bright}, ${base})`;
            el.style.boxShadow = isHot
              ? `0 0 6px ${vu.hotBright}aa`
              : `0 0 4px ${bright}77`;
            el.style.opacity = '1';
          } else if (isPeak) {
            const peakColor = isHot ? vu.hotBright : vu.peak;
            el.style.background = peakColor;
            el.style.boxShadow = `0 0 5px ${peakColor}99`;
            el.style.opacity = '0.92';
          } else {
            el.style.background = vu.off;
            el.style.boxShadow = 'none';
            el.style.opacity = '1';
          }
        }
      };

      const tick = (now: number) => {
        rafId = requestAnimationFrame(tick);
        if (document.hidden || now - lastMs < 33) return;
        const dt = Math.min(0.1, (now - lastMs) / 1000 || 0.033);
        lastMs = now;
        frameCount++;

        const t = engine.getLiveTelemetry();

        // Update Analog Drift galvanometer needles & voice counter at ~15fps
        if (frameCount % 2 === 0 || vuStateRef.current.forceRepaint) {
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
        }

        // Update Stereo Output VU Meter ballistics at ~30fps
        const st = vuStateRef.current;
        const targetL = t.levelL || 0;
        const targetR = t.levelR || 0;

        // Fast analog VU attack, smooth logarithmic release
        const atk = 0.65;
        const rel = 0.22;
        st.smoothL += (targetL - st.smoothL) * (targetL > st.smoothL ? atk : rel);
        st.smoothR += (targetR - st.smoothR) * (targetR > st.smoothR ? atk : rel);
        if (st.smoothL < 0.0006) st.smoothL = 0;
        if (st.smoothR < 0.0006) st.smoothR = 0;

        const dbL = levelToVuDb(st.smoothL);
        const dbR = levelToVuDb(st.smoothR);

        // Peak-hold tracking (~650ms hold, then gentle fall)
        if (dbL >= st.peakDbL) {
          st.peakDbL = dbL;
          st.peakHoldL = 0.65;
        } else if (st.peakHoldL > 0) {
          st.peakHoldL -= dt;
        } else {
          st.peakDbL = Math.max(-60, st.peakDbL - dt * 24);
        }

        if (dbR >= st.peakDbR) {
          st.peakDbR = dbR;
          st.peakHoldR = 0.65;
        } else if (st.peakHoldR > 0) {
          st.peakHoldR -= dt;
        } else {
          st.peakDbR = Math.max(-60, st.peakDbR - dt * 24);
        }

        const maxDb = Math.max(dbL, dbR);
        if (maxDb >= 0) {
          st.clipHold = 0.45;
        } else if (st.clipHold > 0) {
          st.clipHold = Math.max(0, st.clipHold - dt);
        }

        paintChannel(segLRefs.current, dbL, st.peakDbL);
        paintChannel(segRRefs.current, dbR, st.peakDbR);

        const vu = skinRef.current.vu;
        if (clipLedRef.current) {
          const isHotNow = st.clipHold > 0;
          clipLedRef.current.style.backgroundColor = isHotNow ? vu.hotBright : skinRef.current.ledOffHex;
          clipLedRef.current.style.boxShadow = isHotNow
            ? `0 0 6px ${vu.hotBright}cc, inset 0 1px 1px rgba(255,255,255,0.65)`
            : 'inset 0 1px 1px rgba(0,0,0,0.45)';
        }

        if (dbReadoutRef.current) {
          const dispDb = Math.max(st.peakDbL, st.peakDbR);
          if (dispDb <= -38) {
            dbReadoutRef.current.textContent = '-∞ dB';
            dbReadoutRef.current.style.color = '';
          } else {
            const clamped = Math.min(3.0, dispDb);
            dbReadoutRef.current.textContent = `${clamped >= 0 ? '+' : ''}${clamped.toFixed(1)} dB`;
            dbReadoutRef.current.style.color = clamped >= 0 ? vu.hotBright : '';
          }
        }

        st.forceRepaint = false;
      };

      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }, [engine]);

    const update = <K extends keyof MasterParams>(key: K, val: MasterParams[K]) => {
      onChange((prev) => ({ ...prev, [key]: val }));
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
      <section className="synth-panel px-2.5 py-2 flex flex-col justify-between gap-2 h-full">
        {/* Header with Voices + Poly / Mono / Legato switches */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b hw-divider pb-1">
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

        {/* Centerpiece: Analog Drift Bay (Left) + Compact Ring Mod & Stereo Output VU Meter (Right) */}
        <div className="grid grid-cols-2 gap-2 flex-1 min-h-0">
          {/* Analog Drift Bay with Needle Galvanometer */}
          <div className="synth-subpanel p-2 flex flex-col items-center justify-between gap-1">
            <div className="w-full flex items-center justify-between text-[10px]">
              <span className="font-bold hw-text-accent2">Analog Drift</span>
              <span className="font-mono text-[9px] font-medium hw-text-muted">{driftCharacter}</span>
            </div>

            {/* Skin-adaptive Backlit Analog Needle Galvanometer */}
            <div className="relative w-full h-[54px] rounded overflow-hidden hw-meter-window">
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

          {/* Right Column: Vertically Expanded Ring Mod + Compact Horizontal Stereo Output VU Meter */}
          <div className="flex flex-col gap-1.5 min-h-0">
            {/* Ring Modulation Bay (occupies main vertical space) */}
            <div className="synth-subpanel px-2 py-1.5 flex flex-col items-center justify-between gap-1 flex-1 min-h-0">
              <div className="w-full flex items-center justify-between text-[10px]">
                <span className="font-bold hw-text-accent">Ring Modulation</span>
                <span className="font-mono text-[9px] font-medium hw-text-muted">O1 × O2</span>
              </div>

              <div className="w-full flex items-center justify-between px-2 py-1 rounded hw-glass-screen text-[9.5px] font-mono">
                <span className="hw-screen-dim">4-Quad Mult</span>
                <span
                  className={
                    master.ringModMix > 0.02 ? 'hw-screen-text font-semibold' : 'hw-screen-dim'
                  }
                >
                  {master.ringModMix > 0.02
                    ? `${Math.round(master.ringModMix * 100)}% ON`
                    : 'BYPASS'}
                </span>
              </div>

              <RotaryKnob
                label="Ring Mod Mix"
                value={master.ringModMix}
                min={0}
                max={1}
                defaultValue={0}
                size="md"
                accent="teal"
                onChange={(v) => update('ringModMix', v)}
                formatValue={(v) => `${Math.round(v * 100)}%`}
              />

              <div className="w-full h-1.5 rounded-full bg-black/40 border border-black/30 overflow-hidden">
                <div
                  className="h-full transition-[width] duration-75"
                  style={{
                    width: `${master.ringModMix * 100}%`,
                    background: `linear-gradient(90deg, ${skin.ledHex.teal}, ${skin.envStroke.green})`,
                  }}
                />
              </div>
            </div>

            {/* Compact Horizontal Stereo Output VU Meter Bay (~half previous height) */}
            <div className="synth-subpanel px-2 py-1.5 flex flex-col gap-1 shrink-0">
              <div className="w-full flex items-center justify-between text-[10px] leading-none">
                <div className="flex items-center gap-1.5">
                  <span
                    ref={clipLedRef}
                    className="w-[6px] h-[6px] rounded-full shrink-0 transition-colors"
                    style={{
                      backgroundColor: skin.ledOffHex,
                      boxShadow: 'inset 0 1px 1px rgba(0,0,0,0.45)',
                    }}
                  />
                  <span className="font-bold hw-text-accent2">Output VU</span>
                </div>
                <span
                  ref={dbReadoutRef}
                  className="font-mono tabular-nums text-[9px] font-semibold hw-text-muted"
                >
                  -∞ dB
                </span>
              </div>

              <div className="relative w-full rounded hw-glass-screen px-2 py-1.5 flex flex-col gap-[3px] overflow-hidden">
                {/* Left Channel Horizontal 16-Segment LED Row (L -> R) */}
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 text-[7.5px] font-mono font-bold leading-none select-none shrink-0"
                    style={{ color: skin.vu.scaleText }}
                  >
                    L
                  </span>
                  <div className="flex-1 flex flex-row gap-[2px] h-[7px]">
                    {Array.from({ length: VU_SEGMENTS }, (_, segIdx) => (
                      <div
                        key={`L-${segIdx}`}
                        ref={(el) => {
                          segLRefs.current[segIdx] = el;
                        }}
                        className="flex-1 h-full rounded-[1.5px]"
                        style={{ background: skin.vu.off }}
                      />
                    ))}
                  </div>
                </div>

                {/* Calibrated Horizontal dB Scale (-36 .. +3) */}
                <div className="pl-4 flex items-center justify-between select-none pointer-events-none">
                  {VU_SCALE_MARKS.map((m) => (
                    <span
                      key={m.label}
                      className="text-[7px] font-mono font-semibold leading-none tracking-tight"
                      style={{ color: m.hot ? skin.vu.scaleHot : skin.vu.scaleText }}
                    >
                      {m.label}
                    </span>
                  ))}
                </div>

                {/* Right Channel Horizontal 16-Segment LED Row (L -> R) */}
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 text-[7.5px] font-mono font-bold leading-none select-none shrink-0"
                    style={{ color: skin.vu.scaleText }}
                  >
                    R
                  </span>
                  <div className="flex-1 flex flex-row gap-[2px] h-[7px]">
                    {Array.from({ length: VU_SEGMENTS }, (_, segIdx) => (
                      <div
                        key={`R-${segIdx}`}
                        ref={(el) => {
                          segRRefs.current[segIdx] = el;
                        }}
                        className="flex-1 h-full rounded-[1.5px]"
                        style={{ background: skin.vu.off }}
                      />
                    ))}
                  </div>
                </div>

                <div className="absolute inset-0 hw-glass-glare pointer-events-none" />
              </div>
            </div>
          </div>
        </div>

        {/* Master FX & Output Hardware Strip (with Host/DAW Sync for Delay) */}
        <div className="border-t hw-divider pt-1.5 flex flex-col">
          <div className="grid grid-cols-6 gap-0.5 justify-items-center items-start">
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
                      onChange((prev) => ({
                        ...prev,
                        delaySync: !prev.delaySync,
                        delaySyncDivision: prev.delaySyncDivision ?? '1/8D',
                      }))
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
