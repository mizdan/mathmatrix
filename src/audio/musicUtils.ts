import { LfoSyncDivision, ScaleId, SequencerDivision, StepData } from './types';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const SCALES: Record<ScaleId, { label: string; intervals: number[] }> = {
  chromatic: { label: 'Chromatic', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  minor: { label: 'Natural Minor', intervals: [0, 2, 3, 5, 7, 8, 10] },
  major: { label: 'Major', intervals: [0, 2, 4, 5, 7, 9, 11] },
  dorian: { label: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { label: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10] },
  pentatonicMinor: { label: 'Minor Pentatonic', intervals: [0, 3, 5, 7, 10] },
  harmonicMinor: { label: 'Harmonic Minor', intervals: [0, 2, 3, 5, 7, 8, 11] },
  hirajoshi: { label: 'Hirajoshi', intervals: [0, 2, 3, 7, 8] },
};

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const name = NOTE_NAMES[clamped % 12];
  const octave = Math.floor(clamped / 12) - 1;
  return `${name}${octave}`;
}

export function quantizeNoteToScale(midi: number, rootNote: number, scaleId: ScaleId): number {
  const scale = SCALES[scaleId];
  if (!scale || scaleId === 'chromatic') return Math.max(24, Math.min(84, Math.round(midi)));

  const pitchClass = ((midi - rootNote) % 12 + 12) % 12;
  let bestInterval = scale.intervals[0];
  let bestDist = 99;

  for (const interval of scale.intervals) {
    const dist = Math.min(Math.abs(pitchClass - interval), 12 - Math.abs(pitchClass - interval));
    if (dist < bestDist) {
      bestDist = dist;
      bestInterval = interval;
    }
  }

  let diff = bestInterval - pitchClass;
  if (diff > 6) diff -= 12;
  if (diff < -6) diff += 12;
  return Math.max(24, Math.min(84, Math.round(midi + diff)));
}

/**
 * Bjorklund Euclidean rhythm generator — returns boolean[] of length `steps` with `pulses` evenly distributed hits.
 */
export function generateEuclidean(steps: number, pulses: number, rotation = 0): boolean[] {
  const n = Math.max(1, Math.min(16, Math.round(steps)));
  const k = Math.max(0, Math.min(n, Math.round(pulses)));
  if (k === 0) return Array(n).fill(false);
  if (k === n) return Array(n).fill(true);

  const pattern: boolean[] = [];
  for (let i = 0; i < n; i++) {
    // Bresenham / Euclidean distribution
    const hit = Math.floor((i * k) / n) !== Math.floor(((i - 1) * k) / n);
    pattern.push(hit);
  }

  // Rotate so step 0 starts on a pulse if rotation == 0
  const rot = ((rotation % n) + n) % n;
  return pattern.map((_, i) => pattern[(i - rot + n) % n]);
}

export function lfoDivisionToHz(division: LfoSyncDivision, bpm: number): number {
  const beatsPerSec = bpm / 60;
  switch (division) {
    case '1/1':
      return beatsPerSec / 4;
    case '1/2':
      return beatsPerSec / 2;
    case '1/4':
      return beatsPerSec;
    case '1/8':
      return beatsPerSec * 2;
    case '1/16':
      return beatsPerSec * 4;
    case '1/8T':
      return beatsPerSec * 3;
    case '1/16T':
      return beatsPerSec * 6;
    default:
      return beatsPerSec;
  }
}

export function seqDivisionToStepSeconds(division: SequencerDivision, bpm: number): number {
  const beatSec = 60 / Math.max(30, bpm);
  switch (division) {
    case '1/8':
      return beatSec / 2;
    case '1/16':
      return beatSec / 4;
    case '1/32':
      return beatSec / 8;
    case '1/8T':
      return beatSec / 3;
    case '1/16T':
      return beatSec / 6;
    default:
      return beatSec / 4;
  }
}

export function createDefaultStep(note = 48, active = false): StepData {
  return {
    active,
    note,
    velocity: 100,
    gate: 0.65,
    tie: false,
    accent: false,
    slide: false,
    probability: 100,
    ratchet: 1,
    cutoffOffset: 0,
  };
}

export function formatHz(hz: number): string {
  if (hz >= 1000) {
    return `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function formatTime(sec: number): string {
  if (sec < 0.1) {
    return `${Math.round(sec * 1000)} ms`;
  }
  if (sec < 1) {
    return `${Math.round(sec * 1000)} ms`;
  }
  return `${sec.toFixed(2)} s`;
}
