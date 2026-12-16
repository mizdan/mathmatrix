import React from 'react';
import { formatHz } from '../audio/musicUtils';
import { FilterParams, FilterType } from '../audio/types';
import { RotaryKnob } from './RotaryKnob';
import { useSkin } from './SkinContext';

interface FilterModuleProps {
  params: FilterParams;
  onChange: React.Dispatch<React.SetStateAction<FilterParams>>;
}

const FILTER_TYPES: { id: FilterType; label: string; title: string }[] = [
  { id: 'ladder', label: 'Ladder', title: 'VCF2: 4-Pole Transistor Ladder (2× oversampling)' },
  { id: 'svf', label: 'SVF', title: 'VCF1: TPT State-Variable (LP / BP / HP / Notch)' },
  { id: 'dual', label: 'Dual', title: 'Serial VCF1 SVF → VCF2 Ladder' },
];

const MORPH_PRESETS: { label: string; val: number }[] = [
  { label: 'LP', val: 0 },
  { label: 'BP', val: 1 },
  { label: 'HP', val: 2 },
  { label: 'Nt', val: 3 },
];

function formatMorph(m: number): string {
  if (m <= 0.08) return 'LP';
  if (m < 0.92) return 'LP→BP';
  if (m <= 1.08) return 'BP';
  if (m < 1.92) return 'BP→HP';
  if (m <= 2.08) return 'HP';
  if (m < 2.92) return 'HP→Nt';
  return 'Notch';
}

export const FilterModule: React.FC<FilterModuleProps> = React.memo(({ params, onChange }) => {
  const skin = useSkin();
  const update = <K extends keyof FilterParams>(key: K, val: FilterParams[K]) => {
    onChange((prev) => ({ ...prev, [key]: val }));
  };

  const usesSvf = params.type === 'svf' || params.type === 'dual';

  return (
    <section className="synth-panel px-2.5 py-2 flex flex-col justify-between gap-1.5 h-full">
      <div className="flex items-center justify-between gap-1.5 border-b hw-divider pb-1 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="hw-led shrink-0"
            style={{
              backgroundColor: skin.ledHex.green,
              boxShadow: `0 0 6px ${skin.ledHex.green}b3, inset 0 1px 1px rgba(255,255,255,0.65)`,
            }}
          />
          <h2 className="text-[12px] font-bold tracking-wide hw-text whitespace-nowrap">
            ASM-2 Filter
          </h2>
        </div>

        <div className="flex items-center gap-0.5 hw-well p-0.5 rounded">
          {FILTER_TYPES.map((ft) => (
            <button
              key={ft.id}
              type="button"
              title={ft.title}
              onClick={() => update('type', ft.id)}
              className={`px-1.5 py-0.5 text-[10px] font-medium rounded transition-all whitespace-nowrap ${
                params.type === ft.id ? 'hw-btn-green' : 'text-[#cfc4b7] hover:text-white'
              }`}
            >
              {ft.label}
            </button>
          ))}
        </div>
      </div>

      {/* Recessed OLED status / SVF Morph selector */}
      <div className="flex items-center justify-between gap-1 hw-glass-screen rounded px-2 py-1 shrink-0">
        <span className="text-[10px] font-mono hw-screen-text whitespace-nowrap">
          {params.type === 'ladder' ? '4-Pole · 2×OS' : 'SVF Morph'}
        </span>
        {usesSvf ? (
          <div className="flex items-center gap-0.5">
            {MORPH_PRESETS.map((mp) => {
              const active = Math.abs(params.morph - mp.val) < 0.15;
              return (
                <button
                  key={mp.label}
                  type="button"
                  onClick={() => update('morph', mp.val)}
                  className={`px-1.5 py-0.5 text-[9px] font-mono rounded transition-colors ${
                    active ? 'hw-btn-green font-semibold' : 'hw-screen-dim hover:text-white'
                  }`}
                >
                  {mp.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="text-[10px] font-mono hw-screen-text whitespace-nowrap">
            24dB · tanh
          </span>
        )}
      </div>

      {/* Balanced 2×3 Grid of Large (md) Hardware Knobs — fills panel cleanly with zero dead space */}
      <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 flex-1 content-center justify-items-center">
        <RotaryKnob
          label="Cutoff"
          value={params.cutoff}
          min={20}
          max={20000}
          curve="log"
          defaultValue={2400}
          size="md"
          accent="green"
          onChange={(v) => update('cutoff', v)}
          formatValue={formatHz}
        />
        <RotaryKnob
          label={params.type === 'ladder' ? 'Emph' : 'Reson'}
          value={params.resonance}
          min={0}
          max={1}
          defaultValue={0.3}
          size="md"
          accent="green"
          onChange={(v) => update('resonance', v)}
          formatValue={(v) => `${Math.round(v * 100)}%`}
        />
        <RotaryKnob
          label="Drive"
          value={params.drive}
          min={0}
          max={100}
          step={1}
          defaultValue={18}
          size="md"
          accent="teal"
          onChange={(v) => update('drive', Math.round(v))}
          formatValue={(v) => `${Math.round(v)}%`}
        />
        <RotaryKnob
          label="ENV2"
          value={params.env2Amount}
          min={-100}
          max={100}
          step={1}
          defaultValue={40}
          bipolar
          size="md"
          accent="blue"
          onChange={(v) => update('env2Amount', Math.round(v))}
          formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}%`}
        />
        <RotaryKnob
          label="Keytrack"
          value={params.keytrack}
          min={0}
          max={100}
          step={1}
          defaultValue={35}
          size="md"
          accent="green"
          onChange={(v) => update('keytrack', Math.round(v))}
          formatValue={(v) => `${Math.round(v)}%`}
        />
        <div className={usesSvf ? 'opacity-100 transition-opacity' : 'opacity-45 transition-opacity'}>
          <RotaryKnob
            label="Morph"
            value={params.morph}
            min={0}
            max={3}
            step={0.02}
            defaultValue={0}
            size="md"
            accent="teal"
            onChange={(v) => update('morph', v)}
            formatValue={usesSvf ? formatMorph : () => 'SVF'}
          />
        </div>
      </div>
    </section>
  );
});
