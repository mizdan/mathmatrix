import React from 'react';
import { formatTime } from '../audio/musicUtils';
import { EnvelopeParams, PitchEnvParams, PitchEnvTarget } from '../audio/types';
import { KnobAccent, RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface EnvelopeModuleProps {
  title: string;
  subtitle: string;
  params: EnvelopeParams;
  onChange: (next: EnvelopeParams) => void;
  accent?: KnobAccent;
}

interface PitchEnvelopeModuleProps {
  params: PitchEnvParams;
  onChange: (next: PitchEnvParams) => void;
}

const ACCENT_BTN: Record<KnobAccent, string> = {
  blue: 'hw-btn-blue',
  green: 'hw-btn-green',
  teal: 'hw-btn-teal',
};

/**
 * Analog RC Exponential ADSR Display:
 * Draws authentic concave-down RC charging Attack, convex-down exponential Decay,
 * and exponential Release curves matching the DSP engine.
 */
const AdsrGraph: React.FC<{ env: EnvelopeParams; color: string; inverted?: boolean }> = React.memo(
  ({ env, color, inverted = false }) => {
    const w = 180;
    const h = 40;
    const pad = 4;
    const usableW = w - pad * 2;
    const usableH = h - pad * 2;

    const aFrac = Math.min(0.32, 0.05 + Math.sqrt(env.attack / 4) * 0.27);
    const dFrac = Math.min(0.34, 0.06 + Math.sqrt(env.decay / 5) * 0.28);
    const sHoldFrac = 0.16;
    const rFrac = Math.min(0.28, 0.06 + Math.sqrt(env.release / 6) * 0.22);

    const total = aFrac + dFrac + sHoldFrac + rFrac;
    const x0 = pad;
    const x1 = x0 + (aFrac / total) * usableW;
    const x2 = x1 + (dFrac / total) * usableW;
    const x3 = x2 + (sHoldFrac / total) * usableW;
    const x4 = pad + usableW;

    const yBase = inverted ? pad : h - pad;
    const yPeak = inverted ? h - pad : pad;
    const ySust = inverted
      ? pad + env.sustain * usableH
      : h - pad - env.sustain * usableH;

    // Exponential RC attack control point (fast initial rise, smooth landing at peak)
    const axCtrl = x0 + (x1 - x0) * 0.22;
    // Exponential RC decay control point (steep initial drop, asymptotic settle)
    const dxCtrl = x1 + (x2 - x1) * 0.24;
    // Exponential RC release control point (snappy drop, natural tail)
    const rxCtrl = x3 + (x4 - x3) * 0.24;

    const linePath = `M ${x0} ${yBase} Q ${axCtrl} ${yPeak}, ${x1} ${yPeak} Q ${dxCtrl} ${ySust}, ${x2} ${ySust} L ${x3} ${ySust} Q ${rxCtrl} ${yBase}, ${x4} ${yBase}`;
    const fillPath = `${linePath} L ${x4} ${yBase} L ${x0} ${yBase} Z`;

    return (
      <div className="relative rounded overflow-hidden hw-glass-screen">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[40px] block">
          <path d={fillPath} fill={color} fillOpacity="0.2" />
          <path d={linePath} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        <span className="absolute top-1 right-1.5 text-[7.5px] font-mono tracking-wider text-white/40 pointer-events-none">
          EXP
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
      onChange({ ...params, [k]: v });
    };

    return (
      <section className="synth-panel p-2.5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-1.5 border-b hw-divider pb-1.5">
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
            <span className="text-[10px] font-medium hw-text-muted truncate hidden sm:inline">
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

        <div className="grid grid-cols-4 gap-0.5 justify-items-center pt-0.5">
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
      onChange({ ...params, [k]: v });
    };

    const targets: { id: PitchEnvTarget; label: string }[] = [
      { id: 'both', label: '1+2' },
      { id: 'osc1', label: 'O1' },
      { id: 'osc2', label: 'O2' },
    ];

    return (
      <section className="synth-panel p-2.5 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-1 border-b hw-divider pb-1.5">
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

        <AdsrGraph env={params} color={skin.envStroke.teal} inverted={params.amount < 0} />

        <div className="grid grid-cols-5 gap-0.5 justify-items-center pt-0.5">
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
