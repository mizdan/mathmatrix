import React from 'react';
import { NoiseType, OscParams, OscWaveform, PwmSource } from '../audio/types';
import { KnobAccent, RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface OscillatorModuleProps {
  title: string;
  params: OscParams;
  onChange: React.Dispatch<React.SetStateAction<OscParams>>;
  accent?: KnobAccent;
  defaultPwmSource?: PwmSource;
}

const WAVEFORMS: { id: OscWaveform; label: string }[] = [
  { id: 'sine', label: 'Sine' },
  { id: 'sawtooth', label: 'Saw' },
  { id: 'square', label: 'Square' },
  { id: 'supersaw', label: 'Super' },
  { id: 'noise', label: 'Noise' },
];

const NOISE_TYPES: { id: NoiseType; label: string; title: string }[] = [
  { id: 'white', label: 'WHT', title: 'White Noise — flat full-spectrum analog hiss' },
  { id: 'pink', label: 'PNK', title: 'Pink Noise — warm -3 dB/oct studio spectrum' },
  { id: 'brown', label: 'BRN', title: 'Brown Noise — deep -6 dB/oct sub rumble' },
  { id: 'metallic', label: 'MTL', title: 'Metallic Noise — pitched 15-bit LFSR XOR harmonics' },
];

const WaveIcon: React.FC<{ type: OscWaveform; active: boolean }> = ({ type, active }) => {
  const stroke = active ? '#ffffff' : '#d0c7be';
  if (type === 'sine') {
    return (
      <svg width="17" height="10" viewBox="0 0 20 12" fill="none">
        <path
          d="M1 6 C4 1, 7 1, 10 6 C13 11, 16 11, 19 6"
          stroke={stroke}
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (type === 'sawtooth') {
    return (
      <svg width="17" height="10" viewBox="0 0 20 12" fill="none">
        <path
          d="M1 10 L10 2 L10 10 L19 2"
          stroke={stroke}
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (type === 'square') {
    return (
      <svg width="17" height="10" viewBox="0 0 20 12" fill="none">
        <path
          d="M1 10 L1 2 L10 2 L10 10 L19 10 L19 2"
          stroke={stroke}
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (type === 'noise') {
    return (
      <svg width="19" height="10" viewBox="0 0 22 12" fill="none">
        <path
          d="M1 7 L3 3 L5 9 L7 2 L9 10 L11 4 L13 9 L15 2 L17 8 L19 4 L21 7"
          stroke={stroke}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width="19" height="10" viewBox="0 0 22 12" fill="none">
      <path
        d="M1 10 L8 2 L8 10 L15 2"
        stroke={stroke}
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M3.5 10 L10.5 2 L10.5 10 L17.5 2"
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M6 10 L13 2 L13 10 L20 2"
        stroke={stroke}
        strokeOpacity="0.65"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
};

const PulseWidthIcon: React.FC<{ widthPct: number; active: boolean; color: string }> = ({
  widthPct,
  active,
  color,
}) => {
  const duty = Math.max(0.1, Math.min(0.9, widthPct / 100));
  const xFall = (2 + duty * 14).toFixed(1);
  return (
    <svg width="15" height="9" viewBox="0 0 18 10" fill="none" className="shrink-0">
      <path
        d={`M 1 8.5 L 2 8.5 L 2 1.5 L ${xFall} 1.5 L ${xFall} 8.5 L 16 8.5 L 16 1.5 L 17 1.5`}
        stroke={active ? color : 'currentColor'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const OscillatorModule: React.FC<OscillatorModuleProps> = React.memo(
  ({ title, params, onChange, accent = 'blue', defaultPwmSource = 'lfo1' }) => {
    const skin = useSkin();
    const update = <K extends keyof OscParams>(key: K, val: OscParams[K]) => {
      onChange((prev) => ({ ...prev, [key]: val }));
    };

    const isSquare = params.waveform === 'square';
    const isSupersaw = params.waveform === 'supersaw';
    const isNoise = params.waveform === 'noise';
    const activeNoiseType: NoiseType = params.noiseType ?? 'white';
    const pulseWidth = Math.round(params.pulseWidth ?? 50);
    const pwmDepth = Math.round(params.pwmDepth ?? 0);
    const pwmSource: PwmSource = params.pwmSource ?? defaultPwmSource;

    return (
      <section className="synth-panel px-2.5 py-1.5 flex-1 min-h-0 flex flex-col justify-between gap-1">
        <div className="flex items-center justify-between gap-1.5 border-b hw-divider pb-1">
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className="hw-led"
              style={{
                backgroundColor: params.level > 0.01 ? skin.ledHex.blue : skin.ledOffHex,
                boxShadow:
                  params.level > 0.01
                    ? `0 0 6px ${skin.ledHex.blue}b3, inset 0 1px 1px rgba(255,255,255,0.65)`
                    : undefined,
              }}
            />
            <h2 className="text-[12px] font-bold tracking-wide hw-text">{title}</h2>
          </div>

          {/* 4-Type Hardware Noise Flavor Selector (clicking selects Noise + flavor) */}
          <div
            className={`flex items-center gap-0.5 hw-well p-0.5 rounded transition-opacity ${
              isNoise ? 'opacity-100' : 'opacity-70 hover:opacity-100'
            }`}
            role="group"
            aria-label={`${title} noise type`}
          >
            <span className="text-[8.5px] font-mono uppercase tracking-wider text-white/60 px-1 select-none">
              Noise
            </span>
            {NOISE_TYPES.map((nt) => {
              const selected = isNoise && activeNoiseType === nt.id;
              return (
                <button
                  key={nt.id}
                  type="button"
                  title={nt.title}
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      waveform: 'noise',
                      noiseType: nt.id,
                    }))
                  }
                  className={`px-1.5 py-[2px] text-[8.5px] font-mono font-semibold rounded-[3px] transition-all whitespace-nowrap ${
                    selected
                      ? 'hw-btn-green'
                      : activeNoiseType === nt.id
                        ? 'text-white/90 hover:text-white bg-white/10'
                        : 'text-[#cfc4b7]/75 hover:text-white'
                  }`}
                >
                  {nt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 5 Rubberized MIDI-pad waveform selectors (Sine, Saw, Square, Super, Noise) */}
        <div className="grid grid-cols-5 gap-1">
          {WAVEFORMS.map((wf) => {
            const active = params.waveform === wf.id;
            return (
              <button
                key={wf.id}
                type="button"
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    waveform: wf.id,
                    noiseType: prev.noiseType ?? 'white',
                  }))
                }
                className={`flex flex-col items-center justify-center gap-0.5 py-[3px] px-1 rounded-[5px] text-[9.5px] leading-tight font-medium transition-all whitespace-nowrap ${
                  active ? 'hw-btn-blue' : 'hw-btn'
                }`}
              >
                <WaveIcon type={wf.id} active={active} />
                <span>{wf.label}</span>
              </button>
            );
          })}
        </div>

        {/* Dedicated Square Wave Pulse Width & PWM Modulation Strip */}
        <div
          className={`synth-subpanel px-1.5 py-[2px] flex items-center gap-1.5 transition-opacity ${
            isSquare ? 'opacity-100' : 'opacity-55 hover:opacity-90'
          }`}
        >
          <button
            type="button"
            onClick={() => update('waveform', 'square')}
            title={
              isSquare
                ? `${title} Square Wave Pulse Width Modulation active`
                : `Switch ${title} to Square wave for Pulse Width Modulation`
            }
            className={`inline-flex items-center gap-1 px-1.5 py-[2px] rounded-[3px] text-[8.5px] font-mono font-semibold shrink-0 transition-all ${
              isSquare ? 'hw-btn-blue' : 'hw-btn'
            }`}
          >
            <PulseWidthIcon
              widthPct={pulseWidth}
              active={isSquare}
              color="#ffffff"
            />
            <span>PWM</span>
          </button>

          {/* Base Pulse Width (5% - 95%) */}
          <div className="flex items-center gap-1 flex-1 min-w-0">
            <span className="text-[8.5px] font-mono font-semibold hw-text-muted shrink-0">PW</span>
            <input
              type="range"
              aria-label={`${title} pulse width`}
              title="Square Pulse Width (5%–95%) · Double-click to reset to 50%"
              min={5}
              max={95}
              step={1}
              value={pulseWidth}
              onDoubleClick={() => update('pulseWidth', 50)}
              onChange={(e) => update('pulseWidth', Number(e.target.value))}
              className="hw-slider hw-slider-blue w-full min-w-0"
            />
            <span className="font-mono tabular-nums text-[9px] font-semibold hw-text w-[25px] text-right shrink-0">
              {pulseWidth}%
            </span>
          </div>

          {/* Direct LFO PWM Depth (0% - 100%) */}
          <div className="flex items-center gap-1 flex-1 min-w-0">
            <span className="text-[8.5px] font-mono font-semibold hw-text-muted shrink-0">Mod</span>
            <input
              type="range"
              aria-label={`${title} PWM depth`}
              title="Square PWM LFO Depth (0%–100%) · Double-click to reset to 0%"
              min={0}
              max={100}
              step={1}
              value={pwmDepth}
              onDoubleClick={() => update('pwmDepth', 0)}
              onChange={(e) => update('pwmDepth', Number(e.target.value))}
              className="hw-slider hw-slider-green w-full min-w-0"
            />
            <span className="font-mono tabular-nums text-[9px] font-semibold hw-text w-[26px] text-right shrink-0">
              {pwmDepth}%
            </span>
          </div>

          {/* Built-in PWM LFO Source Selector (LFO 1 / LFO 2) */}
          <button
            type="button"
            onClick={() => update('pwmSource', pwmSource === 'lfo1' ? 'lfo2' : 'lfo1')}
            title={`PWM modulation source: ${pwmSource === 'lfo1' ? 'LFO 1' : 'LFO 2'} (click to toggle)`}
            className={`px-1.5 py-[2px] rounded-[3px] text-[8.5px] font-mono font-semibold shrink-0 transition-all whitespace-nowrap ${
              isSquare && pwmDepth > 0 ? 'hw-btn-teal' : 'hw-btn'
            }`}
          >
            {pwmSource === 'lfo1' ? 'LFO1' : 'LFO2'}
          </button>
        </div>

        {/* Tuning + Level Knobs paired directly with 2-Voice Unison Pad & Spread Knob */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="grid grid-cols-4 gap-0.5 flex-1 justify-items-center">
            <RotaryKnob
              label="Octave"
              value={params.octave}
              min={-2}
              max={2}
              step={1}
              defaultValue={0}
              bipolar
              size="sm"
              accent={accent}
              onChange={(v) => update('octave', Math.round(v))}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            />
            <RotaryKnob
              label="Semi"
              value={params.semitone}
              min={-12}
              max={12}
              step={1}
              defaultValue={0}
              bipolar
              size="sm"
              accent={accent}
              onChange={(v) => update('semitone', Math.round(v))}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}st`}
            />
            <RotaryKnob
              label="Fine"
              value={params.fine}
              min={-50}
              max={50}
              step={1}
              defaultValue={0}
              bipolar
              size="sm"
              accent={accent}
              onChange={(v) => update('fine', Math.round(v))}
              formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}¢`}
            />
            <RotaryKnob
              label="Level"
              value={params.level}
              min={0}
              max={1}
              defaultValue={0.8}
              size="sm"
              accent={accent}
              onChange={(v) => update('level', v)}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />
          </div>

          {/* Dedicated 2-Voice Unison + Spread Sub-bay */}
          <div className="synth-subpanel px-1.5 py-0.5 flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => update('unison', !params.unison)}
              title="Toggle 2-Voice Stereo Unison for this oscillator"
              className={`flex flex-col items-center justify-center gap-0.5 px-1.5 py-2.5 rounded-[5px] text-[9px] font-semibold leading-none transition-all whitespace-nowrap ${
                params.unison ? 'hw-btn-teal' : 'hw-btn'
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: params.unison ? '#ffffff' : '#5e564d',
                  boxShadow: params.unison ? '0 0 6px #ffffff' : undefined,
                }}
              />
              <span>Uni</span>
              <span className="text-[8px] font-mono opacity-80">2V</span>
            </button>

            <RotaryKnob
              label="Spread"
              value={params.spread}
              min={0}
              max={100}
              step={1}
              defaultValue={25}
              size="sm"
              accent={params.unison || isSupersaw || isNoise ? 'green' : 'teal'}
              onChange={(v) => update('spread', Math.round(v))}
              formatValue={(v) => `${Math.round(v)}%`}
            />
          </div>
        </div>
      </section>
    );
  }
);
