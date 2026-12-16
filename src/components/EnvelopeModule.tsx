import React from 'react';
import { formatTime } from '../audio/musicUtils';
import { EnvelopeParams, PitchEnvParams, PitchEnvTarget } from '../audio/types';
import { KnobAccent, RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface EnvelopeModuleProps {
  title: string;
  subtitle: string;
  params: EnvelopeParams;
  onChange: React.Dispatch<React.SetStateAction<EnvelopeParams>>;
  accent?: KnobAccent;
}

interface PitchEnvelopeModuleProps {
  params: PitchEnvParams;
  onChange: React.Dispatch<React.SetStateAction<PitchEnvParams>>;
}

const ACCENT_BTN: Record<KnobAccent, string> = {
  blue: 'hw-btn-blue',
  green: 'hw-btn-green',
  teal: 'hw-btn-teal',
};

/**
 * High-Visibility Analog RC Exponential ADSR Display:
 * Draws authentic concave-down RC charging Attack, convex-down exponential Decay,
 * and exponential Release curves with calibration graticule and stage breakpoints.
 */
const AdsrGraph: React.FC<{
  env: EnvelopeParams;
  color: string;
  inverted?: boolean;
  maxAttack?: number;
  maxDecay?: number;
  maxRelease?: number;
}> = React.memo(
  ({ env, color, inverted = false, maxAttack = 4, maxDecay = 5, maxRelease = 6 }) => {
    const w = 220;
    const h = 104;
    const padX = 8;
    const padY = 9;
    const usableW = w - padX * 2;
    const usableH = h - padY * 2;

    // Normalize each stage strictly against its knob min..max (log-perceptual curve matching knob travel)
    const minA = 0.002;
    const minD = 0.01;
    const minR = 0.01;

    const aNorm =
      env.attack <= minA + 0.0005
        ? 0
        : Math.max(
            0,
            Math.min(1, Math.log(env.attack / minA) / Math.log(maxAttack / minA))
          );
    const dNorm =
      env.decay <= minD + 0.0005
        ? 0
        : Math.max(
            0,
            Math.min(1, Math.log(env.decay / minD) / Math.log(maxDecay / minD))
          );
    const rNorm =
      env.release <= minR + 0.0005
        ? 0
        : Math.max(
            0,
            Math.min(1, Math.log(env.release / minR) / Math.log(maxRelease / minR))
          );

    // Fixed maximum horizontal share per stage so moving one knob never distorts the others
    const maxStageW = usableW * 0.29;
    // Attack = 0ms/min -> exact 0px width (straight vertical line right at the start)
    const aW = aNorm < 0.015 ? 0 : Math.pow(aNorm, 1.35) * maxStageW;
    const dW = dNorm < 0.01 ? 0 : Math.pow(dNorm, 1.25) * maxStageW;
    const rW = rNorm < 0.01 ? 0 : Math.pow(rNorm, 1.25) * maxStageW;

    const x0 = padX;
    const x1 = x0 + aW;
    const x2 = x1 + dW;
    const x4 = padX + usableW;
    const x3 = x4 - rW;

    const yBase = inverted ? padY : h - padY;
    const yPeak = inverted ? h - padY : padY;
    const ySust = inverted
      ? padY + env.sustain * usableH
      : h - padY - env.sustain * usableH;

    // Straight vertical line when stage width is ~0, otherwise gentler half-steepness RC exponential curve
    const attackCtrlY = yBase + (yPeak - yBase) * 0.75;
    const decayCtrlY = ySust + (yPeak - ySust) * 0.1;
    const releaseCtrlY = yBase + (ySust - yBase) * 0.09;

    const attackSeg =
      aW < 1.5
        ? `L ${x1.toFixed(2)} ${yPeak.toFixed(2)}`
        : `Q ${(x0 + aW * 0.36).toFixed(2)} ${attackCtrlY.toFixed(2)}, ${x1.toFixed(2)} ${yPeak.toFixed(2)}`;

    const decaySeg =
      dW < 1.5
        ? `L ${x2.toFixed(2)} ${ySust.toFixed(2)}`
        : `Q ${(x1 + dW * 0.33).toFixed(2)} ${decayCtrlY.toFixed(2)}, ${x2.toFixed(2)} ${ySust.toFixed(2)}`;

    const releaseSeg =
      rW < 1.5
        ? `L ${x4.toFixed(2)} ${yBase.toFixed(2)}`
        : `Q ${(x3 + rW * 0.33).toFixed(2)} ${releaseCtrlY.toFixed(2)}, ${x4.toFixed(2)} ${yBase.toFixed(2)}`;

    const linePath = `M ${x0.toFixed(2)} ${yBase.toFixed(2)} ${attackSeg} ${decaySeg} L ${x3.toFixed(2)} ${ySust.toFixed(2)} ${releaseSeg}`;
    const fillPath = `${linePath} L ${x4.toFixed(2)} ${yBase.toFixed(2)} L ${x0.toFixed(2)} ${yBase.toFixed(2)} Z`;

    return (
      <div className="relative flex-1 min-h-[96px] rounded overflow-hidden hw-glass-screen flex">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          {/* Subtle hardware oscilloscope graticule */}
          <g stroke="rgba(255,255,255,0.09)" strokeWidth="0.75">
            <line x1={padX} y1={padY + usableH * 0.25} x2={w - padX} y2={padY + usableH * 0.25} />
            <line x1={padX} y1={padY + usableH * 0.5} x2={w - padX} y2={padY + usableH * 0.5} strokeDasharray="3 3" />
            <line x1={padX} y1={padY + usableH * 0.75} x2={w - padX} y2={padY + usableH * 0.75} />
            {aW >= 1.5 && (
              <line x1={x1} y1={padY} x2={x1} y2={h - padY} strokeDasharray="2 3" strokeOpacity="0.75" />
            )}
            <line x1={x2} y1={padY} x2={x2} y2={h - padY} strokeDasharray="2 3" strokeOpacity="0.75" />
            <line x1={x3} y1={padY} x2={x3} y2={h - padY} strokeDasharray="2 3" strokeOpacity="0.75" />
          </g>

          {/* Baseline reference */}
          <line
            x1={padX}
            y1={yBase}
            x2={w - padX}
            y2={yBase}
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="0.8"
          />

          {/* Area fill & crisp glowing curve */}
          <path d={fillPath} fill={color} fillOpacity="0.24" />
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeOpacity="0.32"
            strokeWidth="5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d={linePath}
            fill="none"
            stroke={color}
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Stage breakpoint nodes */}
          <circle cx={x1} cy={yPeak} r="2.7" fill={color} />
          <circle cx={x2} cy={ySust} r="2.7" fill={color} />
          <circle cx={x3} cy={ySust} r="2.7" fill={color} />
        </svg>

        <span className="absolute top-1.5 right-2 text-[8px] font-mono font-semibold tracking-wider text-white/50 pointer-events-none">
          EXP
        </span>
        <span className="absolute bottom-1 left-2 text-[7.5px] font-mono tracking-wider text-white/40 pointer-events-none">
          A · D · S · R
        </span>
        <div className="absolute inset-0 hw-glass-glare" />
      </div>
    );
  }
);

export const EnvelopeModule: React.FC<EnvelopeModuleProps> = React.memo(
  ({ title, subtitle, params, onChange, accent = 'blue' }) => {
    const skin = useSkin();
    const strokeColor = skin.envStroke[accent];
    const ledColor = skin.ledHex[accent];

    const update = <K extends keyof EnvelopeParams>(k: K, v: EnvelopeParams[K]) => {
      onChange((prev) => ({ ...prev, [k]: v }));
    };

    return (
      <section className="synth-panel px-2 py-2 flex flex-col justify-between gap-2 h-full">
        <div className="flex items-center justify-between gap-1 border-b hw-divider pb-1 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="hw-led shrink-0"
              style={{
                backgroundColor: ledColor,
                boxShadow: `0 0 6px ${ledColor}b3, inset 0 1px 1px rgba(255,255,255,0.65)`,
              }}
            />
            <h2 className="text-[12px] font-bold tracking-wide hw-text whitespace-nowrap">
              {title}
            </h2>
            <span className="text-[10px] font-medium hw-text-muted truncate inline">
              {subtitle}
            </span>
          </div>

          <button
            type="button"
            onClick={() => update('legato', !params.legato)}
            title="Legato: skip envelope retrigger on overlapping legato notes"
            className={`px-1.5 py-0.5 text-[9px] font-medium rounded transition-all whitespace-nowrap shrink-0 ${
              params.legato ? ACCENT_BTN[accent] : 'hw-btn'
            }`}
          >
            Legato
          </button>
        </div>

        <AdsrGraph env={params} color={strokeColor} />

        <div className="grid grid-cols-4 gap-0.5 justify-items-center shrink-0">
          <RotaryKnob
            label="Att"
            value={params.attack}
            min={0.002}
            max={4}
            curve="log"
            defaultValue={0.01}
            size="sm"
            accent={accent}
            onChange={(v) => update('attack', v)}
            formatValue={formatTime}
          />
          <RotaryKnob
            label="Dec"
            value={params.decay}
            min={0.01}
            max={5}
            curve="log"
            defaultValue={0.35}
            size="sm"
            accent={accent}
            onChange={(v) => update('decay', v)}
            formatValue={formatTime}
          />
          <RotaryKnob
            label="Sus"
            value={params.sustain}
            min={0}
            max={1}
            defaultValue={0.6}
            size="sm"
            accent={accent}
            onChange={(v) => update('sustain', v)}
            formatValue={(v) => `${Math.round(v * 100)}%`}
          />
          <RotaryKnob
            label="Rel"
            value={params.release}
            min={0.01}
            max={6}
            curve="log"
            defaultValue={0.35}
            size="sm"
            accent={accent}
            onChange={(v) => update('release', v)}
            formatValue={formatTime}
          />
        </div>
      </section>
    );
  }
);

export const PitchEnvelopeModule: React.FC<PitchEnvelopeModuleProps> = React.memo(
  ({ params, onChange }) => {
    const skin = useSkin();
    const update = <K extends keyof PitchEnvParams>(k: K, v: PitchEnvParams[K]) => {
      onChange((prev) => ({ ...prev, [k]: v }));
    };

    const targets: { id: PitchEnvTarget; label: string }[] = [
      { id: 'both', label: '1+2' },
      { id: 'osc1', label: 'O1' },
      { id: 'osc2', label: 'O2' },
    ];

    return (
      <section className="synth-panel px-2 py-2 flex flex-col justify-between gap-2 h-full">
        <div className="flex items-center justify-between gap-1 border-b hw-divider pb-1 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="hw-led shrink-0"
              style={{
                backgroundColor: Math.abs(params.amount) > 0.05 ? skin.ledHex.teal : skin.ledOffHex,
                boxShadow:
                  Math.abs(params.amount) > 0.05
                    ? `0 0 6px ${skin.ledHex.teal}bf, inset 0 1px 1px rgba(255,255,255,0.65)`
                    : undefined,
              }}
            />
            <h2 className="text-[12px] font-bold tracking-wide hw-text whitespace-nowrap">
              Pitch ENV
            </h2>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => update('legato', !params.legato)}
              title="Legato: skip Pitch ENV retrigger on overlapping legato notes"
              className={`px-1.5 py-0.5 text-[9px] font-medium rounded transition-all whitespace-nowrap ${
                params.legato ? 'hw-btn-teal' : 'hw-btn'
              }`}
            >
              Leg
            </button>
            <div className="flex items-center gap-0.5 hw-well p-0.5 rounded">
              {targets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => update('target', t.id)}
                  className={`px-1 py-0.5 text-[9px] font-medium rounded transition-all whitespace-nowrap ${
                    params.target === t.id ? 'hw-btn-teal' : 'text-[#cfc4b7] hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <AdsrGraph
          env={params}
          color={skin.envStroke.teal}
          inverted={params.amount < 0}
          maxAttack={3}
          maxDecay={4}
          maxRelease={4}
        />

        <div className="grid grid-cols-5 gap-0.5 justify-items-center shrink-0">
          <RotaryKnob
            label="Amt"
            value={params.amount}
            min={-24}
            max={24}
            step={0.5}
            defaultValue={0}
            bipolar
            size="sm"
            accent="teal"
            onChange={(v) => update('amount', v)}
            formatValue={(v) =>
              `${v > 0 ? '+' : ''}${v.toFixed(Math.abs(v) < 2 && v % 1 !== 0 ? 1 : 0)}st`
            }
          />
          <RotaryKnob
            label="Att"
            value={params.attack}
            min={0.002}
            max={3}
            curve="log"
            defaultValue={0.003}
            size="sm"
            accent="teal"
            onChange={(v) => update('attack', v)}
            formatValue={formatTime}
          />
          <RotaryKnob
            label="Dec"
            value={params.decay}
            min={0.01}
            max={4}
            curve="log"
            defaultValue={0.12}
            size="sm"
            accent="teal"
            onChange={(v) => update('decay', v)}
            formatValue={formatTime}
          />
          <RotaryKnob
            label="Sus"
            value={params.sustain}
            min={0}
            max={1}
            defaultValue={0}
            size="sm"
            accent="teal"
            onChange={(v) => update('sustain', v)}
            formatValue={(v) => `${Math.round(v * 100)}%`}
          />
          <RotaryKnob
            label="Rel"
            value={params.release}
            min={0.01}
            max={4}
            curve="log"
            defaultValue={0.1}
            size="sm"
            accent="teal"
            onChange={(v) => update('release', v)}
            formatValue={formatTime}
          />
        </div>
      </section>
    );
  }
);
