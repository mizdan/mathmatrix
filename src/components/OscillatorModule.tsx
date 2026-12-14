import React from 'react';
import { OscParams, OscWaveform } from '../audio/types';
import { KnobAccent, RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface OscillatorModuleProps {
  title: string;
  params: OscParams;
  onChange: (next: OscParams) => void;
  accent?: KnobAccent;
}

const WAVEFORMS: { id: OscWaveform; label: string }[] = [
  { id: 'sine', label: 'Sine' },
  { id: 'sawtooth', label: 'Saw' },
  { id: 'square', label: 'Square' },
  { id: 'supersaw', label: 'Supersaw' },
];

const WaveIcon: React.FC<{ type: OscWaveform; active: boolean }> = ({ type, active }) => {
  const stroke = active ? '#f5fbff' : '#c7bcb0';
  if (type === 'sine') {
    return (
      <svg width="18" height="10" viewBox="0 0 20 12" fill="none">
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
      <svg width="18" height="10" viewBox="0 0 20 12" fill="none">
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
      <svg width="18" height="10" viewBox="0 0 20 12" fill="none">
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
  return (
    <svg width="20" height="10" viewBox="0 0 22 12" fill="none">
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

export const OscillatorModule: React.FC<OscillatorModuleProps> = React.memo(
  ({ title, params, onChange, accent = 'blue' }) => {
    const skin = useSkin();
    const update = <K extends keyof OscParams>(key: K, val: OscParams[K]) => {
      onChange({ ...params, [key]: val });
    };

    const isSupersaw = params.waveform === 'supersaw';
    const statusText = isSupersaw
      ? params.unison
        ? 'Supersaw · Wide'
        : '5 stereo voices'
      : params.unison
      ? '2V Unison'
      : params.waveform;

    return (
      <section className="synth-panel p-2.5 flex-1 flex flex-col justify-between gap-2">
        <div className="flex items-center justify-between gap-2 border-b hw-divider pb-1.5">
          <div className="flex items-center gap-2">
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
          <span className="text-[10px] font-mono font-semibold hw-text-accent">
            {statusText}
          </span>
        </div>

        {/* Rubberized MIDI-pad waveform selectors */}
        <div className="grid grid-cols-4 gap-1.5">
          {WAVEFORMS.map((wf) => {
            const active = params.waveform === wf.id;
            return (
              <button
                key={wf.id}
                type="button"
                onClick={() => update('waveform', wf.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-[5px] text-[10px] font-medium transition-all whitespace-nowrap ${
                  active ? 'hw-btn-blue' : 'hw-btn'
                }`}
              >
                <WaveIcon type={wf.id} active={active} />
                <span>{wf.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tuning + Level Knobs paired directly with 2-Voice Unison Pad & Spread Knob */}
        <div className="flex items-center justify-between gap-1 pt-0.5">
          <div className="grid grid-cols-4 gap-0.5 flex-1 justify-items-center">
            <RotaryKnob
              label="Octave"
              value={params.octave}
              min={-2}
              max={2}
              step={1}
              defaultValue={0}
              bipolar
              size="xs"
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
              size="xs"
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
              size="xs"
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
              size="xs"
              accent={accent}
              onChange={(v) => update('level', v)}
              formatValue={(v) => `${Math.round(v * 100)}%`}
            />
          </div>

          {/* Dedicated 2-Voice Unison + Spread Sub-bay */}
          <div className="synth-subpanel px-1.5 py-1 flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => update('unison', !params.unison)}
              title="Toggle 2-Voice Stereo Unison for this oscillator"
              className={`flex flex-col items-center justify-center gap-0.5 px-2 py-2 rounded-[5px] text-[9.5px] font-semibold leading-none transition-all whitespace-nowrap ${
                params.unison ? 'hw-btn-teal' : 'hw-btn'
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{
                  backgroundColor: params.unison ? '#9bf5e4' : '#5e564d',
                  boxShadow: params.unison ? '0 0 6px #78f0da' : undefined,
                }}
              />
              <span>Unison</span>
              <span className="text-[8px] font-mono opacity-80">2V</span>
            </button>

            <RotaryKnob
              label="Spread"
              value={params.spread}
              min={0}
              max={100}
              step={1}
              defaultValue={25}
              size="xs"
              accent={params.unison || isSupersaw ? 'green' : 'teal'}
              onChange={(v) => update('spread', Math.round(v))}
              formatValue={(v) => `${Math.round(v)}%`}
            />
          </div>
        </div>
      </section>
    );
  }
);
