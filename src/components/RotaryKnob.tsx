import React, { useCallback, useId, useMemo, useRef, useState } from 'react';
import { useSkin } from './SkinContext';

export type KnobAccent = 'blue' | 'green' | 'teal';

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  curve?: 'linear' | 'log';
  bipolar?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  accent?: KnobAccent;
  sublabel?: string;
}

const START_ANGLE = -135;
const END_ANGLE = 135;
const ANGLE_RANGE = END_ANGLE - START_ANGLE;

function valueToNorm(val: number, min: number, max: number, curve: 'linear' | 'log'): number {
  const clamped = Math.max(min, Math.min(max, val));
  if (curve === 'log' && min > 0) {
    return (Math.log(clamped) - Math.log(min)) / (Math.log(max) - Math.log(min));
  }
  return (clamped - min) / (max - min);
}

function normToValue(norm: number, min: number, max: number, curve: 'linear' | 'log'): number {
  const clamped = Math.max(0, Math.min(1, norm));
  if (curve === 'log' && min > 0) {
    return min * Math.pow(max / min, clamped);
  }
  return min + clamped * (max - min);
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  if (Math.abs(endAngle - startAngle) < 0.1) return '';
  const start = polarToCartesian(cx, cy, r, Math.min(startAngle, endAngle));
  const end = polarToCartesian(cx, cy, r, Math.max(startAngle, endAngle));
  const largeArc = Math.abs(endAngle - startAngle) > 180 ? '1' : '0';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function describeWedge(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const p1 = polarToCartesian(cx, cy, r, startDeg);
  const p2 = polarToCartesian(cx, cy, r, endDeg);
  return `M ${cx.toFixed(2)} ${cy.toFixed(2)} L ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${r} ${r} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} Z`;
}

// Parametric Vintage Moog / Oberheim 8-lobe scalloped Bakelite knob silhouette
function describeScallopedPath(
  cx: number,
  cy: number,
  outerR: number,
  depth: number,
  lobes: number,
  rotationDeg: number
): string {
  const samples = lobes * 8;
  const pts: string[] = [];
  for (let i = 0; i < samples; i++) {
    const thetaDeg = rotationDeg + (i / samples) * 360;
    const localPhase = ((i / samples) * lobes) * Math.PI * 2;
    // Flat-crested lobes with soft concave finger valleys
    const wave = Math.cos(localPhase);
    const shaped = wave >= 0 ? Math.pow(wave, 0.72) : -Math.pow(-wave, 0.85);
    const r = outerR - depth * (0.5 - 0.5 * shaped);
    const p = polarToCartesian(cx, cy, r, thetaDeg);
    pts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`);
  }
  return `${pts.join(' ')} Z`;
}

// Precision Braun / Davies 1900H Pointer-Beak Knob Silhouette (cylinder + tapered pointer nose)
function describePointerBodyPath(
  cx: number,
  cy: number,
  bodyR: number,
  noseR: number,
  angleDeg: number
): string {
  const halfBaseAngle = 21; // degrees each side where pointer beak blends into cylinder
  const tipHalfAngle = 5.2;
  const leftBase = polarToCartesian(cx, cy, bodyR, angleDeg - halfBaseAngle);
  const leftTip = polarToCartesian(cx, cy, noseR, angleDeg - tipHalfAngle);
  const tipCenter = polarToCartesian(cx, cy, noseR + 0.55, angleDeg);
  const rightTip = polarToCartesian(cx, cy, noseR, angleDeg + tipHalfAngle);
  const rightBase = polarToCartesian(cx, cy, bodyR, angleDeg + halfBaseAngle);

  return [
    `M ${leftBase.x.toFixed(2)} ${leftBase.y.toFixed(2)}`,
    `L ${leftTip.x.toFixed(2)} ${leftTip.y.toFixed(2)}`,
    `Q ${tipCenter.x.toFixed(2)} ${tipCenter.y.toFixed(2)} ${rightTip.x.toFixed(2)} ${rightTip.y.toFixed(2)}`,
    `L ${rightBase.x.toFixed(2)} ${rightBase.y.toFixed(2)}`,
    `A ${bodyR.toFixed(2)} ${bodyR.toFixed(2)} 0 1 1 ${leftBase.x.toFixed(2)} ${leftBase.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export const RotaryKnob: React.FC<RotaryKnobProps> = React.memo(
  ({
    label,
    value,
    min,
    max,
    step,
    defaultValue,
    onChange,
    formatValue,
    curve = 'linear',
    bipolar = false,
    size = 'md',
    accent = 'blue',
    sublabel,
  }) => {
    const uid = useId();
    const [dragging, setDragging] = useState(false);
    const dragStartY = useRef(0);
    const dragStartNorm = useRef(0);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const skin = useSkin();
    const norm = valueToNorm(value, min, max, curve);
    const angle = START_ANGLE + norm * ANGLE_RANGE;
    const pal = skin.knobs[accent];

    const dims = useMemo(
      () =>
        size === 'lg'
          ? { box: 72, r: 29, base: 25.4, skirt: 23.4, bevel: 17.8, cap: 16.0, stroke: 2.7, minW: 'min-w-[68px]' }
          : size === 'md'
          ? { box: 56, r: 22.2, base: 19.3, skirt: 17.7, bevel: 13.4, cap: 12.0, stroke: 2.3, minW: 'min-w-[52px]' }
          : size === 'xs'
          ? { box: 42, r: 16.6, base: 14.2, skirt: 13.0, bevel: 9.8, cap: 8.8, stroke: 2.0, minW: 'min-w-[40px]' }
          : { box: 48, r: 19.2, base: 16.5, skirt: 15.1, bevel: 11.4, cap: 10.2, stroke: 2.2, minW: 'min-w-[44px]' },
      [size]
    );

    const cx = dims.box / 2;
    const cy = dims.box / 2;

    const commitNorm = useCallback(
      (nextNorm: number) => {
        let nextVal = normToValue(nextNorm, min, max, curve);
        if (step && step > 0) {
          nextVal = Math.round(nextVal / step) * step;
        }
        nextVal = Math.max(min, Math.min(max, nextVal));
        onChangeRef.current(nextVal);
      },
      [min, max, curve, step]
    );

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      dragStartY.current = e.clientY;
      dragStartNorm.current = norm;
      setDragging(true);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      const dy = dragStartY.current - e.clientY;
      const sensitivity = e.shiftKey ? 520 : 145;
      const nextNorm = Math.max(0, Math.min(1, dragStartNorm.current + dy / sensitivity));
      commitNorm(nextNorm);
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      setDragging(false);
      try {
        (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1 : -1;
      const fine = e.shiftKey ? 0.008 : 0.03;
      commitNorm(norm + delta * fine);
    };

    const handleDoubleClick = () => {
      if (defaultValue !== undefined) {
        onChangeRef.current(defaultValue);
      } else if (bipolar) {
        onChangeRef.current(0);
      }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const inc = e.shiftKey ? 0.01 : 0.04;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        commitNorm(norm + inc);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        commitNorm(norm - inc);
      } else if (e.key === 'Home') {
        e.preventDefault();
        onChangeRef.current(min);
      } else if (e.key === 'End') {
        e.preventDefault();
        onChangeRef.current(max);
      }
    };

    const zeroNorm = bipolar ? valueToNorm(0, min, max, 'linear') : 0;
    const arcStart = bipolar ? START_ANGLE + zeroNorm * ANGLE_RANGE : START_ANGLE;
    const arcPath = describeArc(cx, cy, dims.r, arcStart, angle);
    const trackPath = useMemo(
      () => describeArc(cx, cy, dims.r, START_ANGLE, END_ANGLE),
      [cx, cy, dims.r]
    );

    const formatted = formatValue
      ? formatValue(value)
      : Math.abs(max - min) <= 2
      ? value.toFixed(2)
      : `${Math.round(value)}`;

    const tickCount = size === 'lg' ? 11 : 9;
    const fluteCount = size === 'lg' ? 24 : size === 'md' ? 18 : 14;

    const baseGradId = `kb-${uid}`;
    const skirtGradId = `ks-${uid}`;
    const bevelGradId = `kv-${uid}`;
    const capGradId = `kc-${uid}`;
    const capSheenId = `ksh-${uid}`;
    const capClipId = `kcl-${uid}`;
    const shadowGradId = `kw-${uid}`;

    const flatCapRadius =
      skin.knobStyle === 'knurled'
        ? dims.cap
        : skin.knobStyle === 'fluted'
        ? dims.cap * 0.88
        : dims.cap * 0.93;

    // Shared pointer geometry
    const ptrInner = polarToCartesian(cx, cy, flatCapRadius * 0.2, angle);
    const ptrMid = polarToCartesian(cx, cy, dims.bevel * 0.95, angle);
    const ptrNose = polarToCartesian(cx, cy, dims.skirt * 0.98, angle);

    // Fluted Moog/Oberheim geometry (Obsidian)
    const flutedLobedPath =
      skin.knobStyle === 'fluted'
        ? describeScallopedPath(cx, cy, dims.base * 0.97, dims.base * 0.145, 8, angle)
        : '';
    const flutedShadowPath =
      skin.knobStyle === 'fluted'
        ? describeScallopedPath(cx + 1.5, cy + 2.6, dims.base * 0.99, dims.base * 0.14, 8, angle)
        : '';

    // Braun / Davies 1900H Pointer-Beak geometry (Cobalt Lab)
    const pointerBodyR = dims.skirt * 0.94;
    const pointerNoseR = dims.base * 1.07;
    const pointerBodyPath =
      skin.knobStyle === 'pointer'
        ? describePointerBodyPath(cx, cy, pointerBodyR, pointerNoseR, angle)
        : '';
    const pointerShadowPath =
      skin.knobStyle === 'pointer'
        ? describePointerBodyPath(cx + 1.8, cy + 2.8, pointerBodyR + 0.3, pointerNoseR + 0.3, angle)
        : '';
    const beakTipStart = polarToCartesian(cx, cy, dims.cap * 0.32, angle);
    const beakTipEnd = polarToCartesian(cx, cy, pointerNoseR - 0.6, angle);

    return (
      <div className={`flex flex-col items-center gap-0.5 no-select ${dims.minW}`}>
        <div
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={Number(value.toFixed(3))}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onWheel={handleWheel}
          onDoubleClick={handleDoubleClick}
          onKeyDown={handleKeyDown}
          title={`${label}: ${formatted} (Drag vertically · Shift fine · Double-click reset)`}
          className={`relative cursor-ns-resize rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4b6682]/60 transition-transform duration-100 ${
            dragging ? 'scale-[1.04]' : ''
          }`}
          style={{ width: dims.box, height: dims.box }}
        >
          <svg width={dims.box} height={dims.box} viewBox={`0 0 ${dims.box} ${dims.box}`}>
            <defs>
              {/* Soft elliptical studio cast shadow */}
              <radialGradient id={shadowGradId} cx="45%" cy="45%" r="55%">
                <stop offset="0%" stopColor={`rgba(${skin.knobShadowRgb},0.72)`} />
                <stop offset="68%" stopColor={`rgba(${skin.knobShadowRgb},0.42)`} />
                <stop offset="100%" stopColor={`rgba(${skin.knobShadowRgb},0)`} />
              </radialGradient>

              {/* Outer flared base skirt catching studio rim light */}
              <linearGradient id={baseGradId} x1="12%" y1="8%" x2="88%" y2="92%">
                <stop offset="0%" stopColor={skin.knobBaseGrad[0]} />
                <stop offset="28%" stopColor={skin.knobBaseGrad[1]} />
                <stop offset="68%" stopColor={skin.knobBaseGrad[2]} />
                <stop offset="100%" stopColor={skin.knobBaseGrad[3]} />
              </linearGradient>

              {/* Main cylindrical/fluted body gradient */}
              <radialGradient id={skirtGradId} cx="32%" cy="26%" r="76%">
                <stop offset="0%" stopColor={skin.knobSkirtGrad[0]} />
                <stop offset="38%" stopColor={skin.knobSkirtGrad[1]} />
                <stop offset="76%" stopColor={skin.knobSkirtGrad[2]} />
                <stop offset="100%" stopColor={skin.knobSkirtGrad[3]} />
              </radialGradient>

              {/* CNC-turned metallic chamfer bezel */}
              <linearGradient id={bevelGradId} x1="12%" y1="8%" x2="88%" y2="92%">
                <stop offset="0%" stopColor={skin.knobBevelGrad[0]} />
                <stop offset="26%" stopColor={skin.knobBevelGrad[1]} />
                <stop offset="60%" stopColor={skin.knobBevelGrad[2]} />
                <stop offset="86%" stopColor={skin.knobBevelGrad[3]} />
                <stop offset="100%" stopColor={skin.knobBevelGrad[4]} />
              </linearGradient>

              {/* Flat planar brushed metallic top disc (linear reflection across flat machined surface) */}
              <linearGradient id={capGradId} x1="14%" y1="10%" x2="86%" y2="90%">
                <stop offset="0%" stopColor={pal.capSpec} />
                <stop offset="24%" stopColor={pal.capLight} />
                <stop offset="56%" stopColor={pal.capMid} />
                <stop offset="86%" stopColor={pal.capDark} />
                <stop offset="100%" stopColor={pal.capMid} />
              </linearGradient>

              {/* Cross-diagonal flat metallic ambient light & studio shadow overlay */}
              <linearGradient id={capSheenId} x1="8%" y1="16%" x2="92%" y2="84%">
                <stop offset="0%" stopColor="rgba(255,255,255,0.34)" />
                <stop offset="32%" stopColor="rgba(255,255,255,0.04)" />
                <stop offset="52%" stopColor="rgba(0,0,0,0.08)" />
                <stop offset="76%" stopColor="rgba(0,0,0,0.28)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0.14)" />
              </linearGradient>

              <clipPath id={capClipId}>
                <circle cx={cx} cy={cy} r={flatCapRadius - 0.15} />
              </clipPath>
            </defs>

            {/* Stamped circular mounting recess ring on faceplate */}
            <circle
              cx={cx}
              cy={cy}
              r={dims.base + 1.1}
              fill="none"
              stroke={skin.knobRingOuter}
              strokeWidth="1.15"
            />
            <circle
              cx={cx + 0.4}
              cy={cy + 0.6}
              r={dims.base + 1.4}
              fill="none"
              stroke={skin.knobRingHi}
              strokeWidth="0.7"
            />

            {/* Faceplate calibration ticks (classic lines for Latte/Obsidian, precision Swiss lab dots+ticks for Cobalt Lab) */}
            {Array.from({ length: tickCount }).map((_, idx) => {
              const tickAngle = START_ANGLE + (idx / (tickCount - 1)) * ANGLE_RANGE;
              const isMajor = idx === 0 || idx === tickCount - 1 || idx === Math.floor(tickCount / 2);
              if (skin.knobStyle === 'pointer') {
                if (isMajor) {
                  const dot = polarToCartesian(cx, cy, dims.r + 3.0, tickAngle);
                  return (
                    <circle
                      key={idx}
                      cx={dot.x}
                      cy={dot.y}
                      r={size === 'lg' ? 1.25 : 1.0}
                      fill={skin.knobTickMajor}
                    />
                  );
                }
                const p1 = polarToCartesian(cx, cy, dims.r + 1.8, tickAngle);
                const p2 = polarToCartesian(cx, cy, dims.r + 3.2, tickAngle);
                return (
                  <line
                    key={idx}
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={skin.knobTickMinor}
                    strokeWidth="0.75"
                    strokeLinecap="round"
                  />
                );
              }
              const p1 = polarToCartesian(cx, cy, dims.r + 1.5, tickAngle);
              const p2 = polarToCartesian(cx, cy, dims.r + (isMajor ? 4.0 : 2.7), tickAngle);
              return (
                <line
                  key={idx}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={isMajor ? skin.knobTickMajor : skin.knobTickMinor}
                  strokeWidth={isMajor ? '1.2' : '0.8'}
                  strokeLinecap="round"
                />
              );
            })}

            {/* Engraved value track & active value arc */}
            <path
              d={trackPath}
              fill="none"
              stroke={skin.knobTrackStroke}
              strokeWidth={dims.stroke + 0.5}
              strokeLinecap="round"
            />
            {arcPath && (
              <path
                d={arcPath}
                fill="none"
                stroke={pal.arc}
                strokeWidth={dims.stroke - 0.15}
                strokeLinecap="round"
                strokeOpacity="0.92"
              />
            )}

            {/* ====================================================================
                KNOB STYLE 1: CAFÉ LATTE — KNURLED RUBBER + ANODIZED DOME CAP
               ==================================================================== */}
            {skin.knobStyle === 'knurled' && (
              <>
                <ellipse
                  cx={cx + 3.0}
                  cy={cy + 4.8}
                  rx={dims.base + 1.8}
                  ry={dims.base + 1.2}
                  fill={`url(#${shadowGradId})`}
                />
                <circle
                  cx={cx + 1.0}
                  cy={cy + 1.8}
                  r={dims.base + 0.35}
                  fill={`rgba(${skin.knobShadowRgb},0.68)`}
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.base}
                  fill={`url(#${baseGradId})`}
                  stroke="#120f0d"
                  strokeWidth="0.9"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.skirt}
                  fill={`url(#${skirtGradId})`}
                  stroke={dragging ? pal.capRim : '#0e0c0a'}
                  strokeWidth="0.95"
                />

                {Array.from({ length: fluteCount }).map((_, idx) => {
                  const fluteAng = angle + (idx / fluteCount) * 360;
                  const lightDot = Math.cos(((fluteAng + 45) * Math.PI) / 180);
                  const hiAlpha = Math.max(0.04, 0.14 + lightDot * 0.24);
                  const shAlpha = Math.max(0.42, 0.74 - lightDot * 0.22);

                  const rStart = dims.bevel + 0.4;
                  const rEnd = dims.skirt - 0.35;
                  const hi1 = polarToCartesian(cx, cy, rStart, fluteAng);
                  const hi2 = polarToCartesian(cx, cy, rEnd, fluteAng);
                  const sh1 = polarToCartesian(cx, cy, rStart, fluteAng + 165 / fluteCount);
                  const sh2 = polarToCartesian(cx, cy, rEnd, fluteAng + 165 / fluteCount);

                  return (
                    <g key={idx}>
                      <line
                        x1={sh1.x}
                        y1={sh1.y}
                        x2={sh2.x}
                        y2={sh2.y}
                        stroke={`rgba(0,0,0,${shAlpha.toFixed(2)})`}
                        strokeWidth={size === 'lg' ? '1.65' : '1.25'}
                        strokeLinecap="round"
                      />
                      <line
                        x1={hi1.x}
                        y1={hi1.y}
                        x2={hi2.x}
                        y2={hi2.y}
                        stroke={`rgba(255,248,236,${hiAlpha.toFixed(2)})`}
                        strokeWidth={size === 'lg' ? '1.05' : '0.8'}
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}

                {/* Deep drop shadow cast by the stepped flat metal cap onto the knurled rubber body */}
                <circle cx={cx + 0.65} cy={cy + 1.15} r={dims.bevel + 0.75} fill="rgba(0,0,0,0.78)" />

                {/* CNC-Turned Metallic Outer Chamfer Bevel */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.bevel}
                  fill={`url(#${bevelGradId})`}
                  stroke="rgba(16,13,10,0.82)"
                  strokeWidth="0.7"
                />
                {/* Recessed Anodized Color-Group Collar Ring around the Flat Metal Top */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.bevel - 0.7}
                  fill="none"
                  stroke={pal.arc}
                  strokeOpacity="0.88"
                  strokeWidth="1.05"
                />
                {/* Crisp Planar Break Shadow Ring separating Chamfer from Flat Metallic Top */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={flatCapRadius + 0.45}
                  fill="rgba(0,0,0,0.68)"
                />

                {/* Flat Brushed Aluminum Metallic Top Disc */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={flatCapRadius}
                  fill={`url(#${capGradId})`}
                  stroke="rgba(14,12,10,0.58)"
                  strokeWidth="0.6"
                />

                {/* Anisotropic Spun-Metal Bow-Tie Reflections, Deep Shadows & CNC Lathe Grooves */}
                <g clipPath={`url(#${capClipId})`}>
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -82, -8)} fill="rgba(255,255,255,0.22)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -56, -28)} fill="rgba(255,255,255,0.44)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 102, 168)} fill="rgba(255,255,255,0.18)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 122, 146)} fill="rgba(255,255,255,0.28)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 12, 84)} fill="rgba(0,0,0,0.22)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 32, 64)} fill="rgba(0,0,0,0.16)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -168, -96)} fill="rgba(0,0,0,0.2)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -148, -116)} fill="rgba(0,0,0,0.14)" />
                  <circle cx={cx} cy={cy} r={flatCapRadius} fill={`url(#${capSheenId})`} />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.82} fill="none" stroke="rgba(255,255,255,0.24)" strokeWidth="0.45" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.64} fill="none" stroke="rgba(0,0,0,0.18)" strokeWidth="0.4" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.46} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="0.38" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.28} fill="none" stroke="rgba(0,0,0,0.14)" strokeWidth="0.35" />
                  <circle cx={cx} cy={cy} r={0.75} fill="rgba(0,0,0,0.28)" />
                </g>

                {/* Crisp Machined Flat-Edge Top-Left Catch-Light & Bottom-Right Lip Shadow */}
                <path
                  d={describeArc(cx, cy, flatCapRadius - 0.45, -135, 25)}
                  fill="none"
                  stroke="rgba(255,255,255,0.74)"
                  strokeWidth="0.7"
                />
                <path
                  d={describeArc(cx, cy, flatCapRadius - 0.45, 42, 208)}
                  fill="none"
                  stroke="rgba(0,0,0,0.44)"
                  strokeWidth="0.75"
                />

                {/* Machined Indicator Notch: Engraved Dark Slot on Flat Metal + Ivory Index on Skirt */}
                <line
                  x1={ptrMid.x + 0.5}
                  y1={ptrMid.y + 0.8}
                  x2={ptrNose.x + 0.5}
                  y2={ptrNose.y + 0.8}
                  stroke="rgba(0,0,0,0.82)"
                  strokeWidth={size === 'lg' ? 3.2 : 2.5}
                  strokeLinecap="round"
                />
                <line
                  x1={ptrMid.x}
                  y1={ptrMid.y}
                  x2={ptrNose.x}
                  y2={ptrNose.y}
                  stroke={skin.knobPointerSkirt}
                  strokeWidth={size === 'lg' ? 2.1 : 1.55}
                  strokeLinecap="round"
                />
                <line
                  x1={ptrInner.x - 0.35}
                  y1={ptrInner.y - 0.35}
                  x2={ptrMid.x - 0.35}
                  y2={ptrMid.y - 0.35}
                  stroke="rgba(255,255,255,0.58)"
                  strokeWidth={size === 'lg' ? 2.3 : 1.75}
                  strokeLinecap="round"
                />
                <line
                  x1={ptrInner.x}
                  y1={ptrInner.y}
                  x2={ptrMid.x}
                  y2={ptrMid.y}
                  stroke={skin.knobPointerCap}
                  strokeWidth={size === 'lg' ? 2.2 : 1.7}
                  strokeLinecap="round"
                />
              </>
            )}

            {/* ====================================================================
                KNOB STYLE 2: OBSIDIAN — VINTAGE MOOG/OBERHEIM 8-LOBE FLUTED BAKELITE
                WITH BRUSHED PEWTER-SILVER TOP INLAY & RECESSED INDEX CUT
               ==================================================================== */}
            {skin.knobStyle === 'fluted' && (
              <>
                {/* Soft ambient drop shadow & scalloped silhouette shadow */}
                <ellipse
                  cx={cx + 2.8}
                  cy={cy + 4.4}
                  rx={dims.base + 1.5}
                  ry={dims.base + 1.0}
                  fill={`url(#${shadowGradId})`}
                />
                <path d={flutedShadowPath} fill="rgba(0,0,0,0.78)" />

                {/* Subtle recessed desaturated color accent collar under fluted skirt */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.base * 0.99}
                  fill="none"
                  stroke={pal.arc}
                  strokeOpacity={dragging ? 0.65 : 0.34}
                  strokeWidth="1.2"
                />

                {/* 8-Lobe Scalloped Matte Bakelite Outer Skirt */}
                <path
                  d={flutedLobedPath}
                  fill={`url(#${skirtGradId})`}
                  stroke={dragging ? pal.capRim : '#07080a'}
                  strokeWidth="1.05"
                  strokeLinejoin="round"
                />

                {/* Light-angle-aware lobe crest highlights (8 sculpted finger grips) */}
                {Array.from({ length: 8 }).map((_, idx) => {
                  const lobeAng = angle + idx * 45;
                  const lightDot = Math.cos(((lobeAng + 45) * Math.PI) / 180);
                  const crestAlpha = Math.max(0.03, 0.11 + lightDot * 0.22);
                  const valleyAng = lobeAng + 22.5;
                  const p1 = polarToCartesian(cx, cy, dims.bevel * 0.96, lobeAng);
                  const p2 = polarToCartesian(cx, cy, dims.base * 0.9, lobeAng);
                  const v1 = polarToCartesian(cx, cy, dims.bevel * 0.96, valleyAng);
                  const v2 = polarToCartesian(cx, cy, dims.base * 0.81, valleyAng);
                  return (
                    <g key={idx}>
                      <line
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={`rgba(235,230,222,${crestAlpha.toFixed(2)})`}
                        strokeWidth={size === 'lg' ? 1.6 : 1.2}
                        strokeLinecap="round"
                      />
                      <line
                        x1={v1.x}
                        y1={v1.y}
                        x2={v2.x}
                        y2={v2.y}
                        stroke="rgba(0,0,0,0.72)"
                        strokeWidth={size === 'lg' ? 1.5 : 1.1}
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}

                {/* Stepped black Bakelite shoulder casting crisp rim shadow around metal insert */}
                <circle
                  cx={cx + 0.5}
                  cy={cy + 0.95}
                  r={dims.bevel * 1.05}
                  fill="rgba(0,0,0,0.82)"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.bevel * 1.03}
                  fill="#121418"
                  stroke="rgba(255,255,255,0.1)"
                  strokeWidth="0.6"
                />

                {/* CNC-Machined Satin Pewter Chamfer Ring */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.bevel * 0.94}
                  fill={`url(#${bevelGradId})`}
                  stroke="rgba(0,0,0,0.82)"
                  strokeWidth="0.65"
                />

                {/* Sharp Planar Step Shadow separating Chamfer from Flat Metallic Inlay */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={flatCapRadius + 0.4}
                  fill="rgba(0,0,0,0.74)"
                />

                {/* Flat CNC-Turned Dark Satin Pewter / Gunmetal Metallic Top Disc */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={flatCapRadius}
                  fill={`url(#${capGradId})`}
                  stroke="rgba(0,0,0,0.58)"
                  strokeWidth="0.6"
                />

                {/* High-Contrast Anisotropic Spun-Metal Bow-Tie Reflections & Shadows */}
                <g clipPath={`url(#${capClipId})`}>
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -80, -10)} fill="rgba(255,252,248,0.26)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -55, -28)} fill="rgba(255,255,255,0.48)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 104, 166)} fill="rgba(255,252,246,0.2)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 124, 146)} fill="rgba(255,255,255,0.32)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 14, 86)} fill="rgba(0,0,0,0.3)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 34, 66)} fill="rgba(0,0,0,0.22)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -166, -94)} fill="rgba(0,0,0,0.28)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -146, -114)} fill="rgba(0,0,0,0.2)" />
                  <circle cx={cx} cy={cy} r={flatCapRadius} fill={`url(#${capSheenId})`} />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.82} fill="none" stroke="rgba(255,255,255,0.24)" strokeWidth="0.45" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.62} fill="none" stroke="rgba(0,0,0,0.28)" strokeWidth="0.42" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.42} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="0.38" />
                  <circle cx={cx} cy={cy} r={0.75} fill="rgba(0,0,0,0.42)" />
                </g>

                {/* Razor-Sharp Flat Metallic Edge Highlight & Shadow */}
                <path
                  d={describeArc(cx, cy, flatCapRadius - 0.4, -135, 25)}
                  fill="none"
                  stroke="rgba(255,255,255,0.62)"
                  strokeWidth="0.65"
                />
                <path
                  d={describeArc(cx, cy, flatCapRadius - 0.4, 42, 208)}
                  fill="none"
                  stroke="rgba(0,0,0,0.56)"
                  strokeWidth="0.7"
                />

                {/* Engraved Ivory/Sand-Brass Indicator Line slicing across the flat metal inlay & down the Bakelite lobe */}
                {(() => {
                  const i1 = polarToCartesian(cx, cy, flatCapRadius * 0.16, angle);
                  const i2 = polarToCartesian(cx, cy, dims.base * 0.93, angle);
                  const iRim = polarToCartesian(cx, cy, dims.bevel * 0.93, angle);
                  return (
                    <>
                      <line
                        x1={i1.x + 0.55}
                        y1={i1.y + 0.85}
                        x2={i2.x + 0.55}
                        y2={i2.y + 0.85}
                        stroke="rgba(0,0,0,0.9)"
                        strokeWidth={size === 'lg' ? 3.2 : 2.5}
                        strokeLinecap="round"
                      />
                      <line
                        x1={iRim.x}
                        y1={iRim.y}
                        x2={i2.x}
                        y2={i2.y}
                        stroke={pal.capRim}
                        strokeWidth={size === 'lg' ? 2.1 : 1.65}
                        strokeLinecap="round"
                      />
                      <line
                        x1={i1.x}
                        y1={i1.y}
                        x2={iRim.x}
                        y2={iRim.y}
                        stroke={skin.knobPointerCap}
                        strokeWidth={size === 'lg' ? 2.0 : 1.55}
                        strokeLinecap="round"
                      />
                    </>
                  );
                })()}
              </>
            )}

            {/* ====================================================================
                KNOB STYLE 3: COBALT LAB — PRECISION BRAUN / BUCHLA / DAVIES 1900H
                CYLINDRICAL POINTER-BEAK HARDWARE KNOB
               ==================================================================== */}
            {skin.knobStyle === 'pointer' && (
              <>
                {/* Directional studio shadow matching the sculpted pointer beak */}
                <ellipse
                  cx={cx + 2.4}
                  cy={cy + 4.0}
                  rx={pointerBodyR + 2.2}
                  ry={pointerBodyR + 1.4}
                  fill={`url(#${shadowGradId})`}
                />
                <path d={pointerShadowPath} fill={`rgba(${skin.knobShadowRgb},0.56)`} />

                {/* Recessed machined aluminum mounting washer ring */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.base * 0.95}
                  fill="none"
                  stroke="rgba(255,255,255,0.55)"
                  strokeWidth="0.7"
                />

                {/* Matte Slate Cylindrical Body + 3D Tapered Pointer Beak */}
                <path
                  d={pointerBodyPath}
                  fill={`url(#${skirtGradId})`}
                  stroke={dragging ? pal.arc : '#171c22'}
                  strokeWidth="0.95"
                  strokeLinejoin="round"
                />

                {/* Top-left rim sheen along cylindrical flank */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={pointerBodyR - 0.8}
                  fill="none"
                  stroke="rgba(255,255,255,0.16)"
                  strokeWidth="0.8"
                />

                {/* 12 Fine Precision Machined Grip Flutes around the Davies-style cylinder (skip beak sector) */}
                {Array.from({ length: 12 }).map((_, idx) => {
                  const relDeg = idx * 30;
                  if (relDeg < 26 || relDeg > 334) return null;
                  const fAng = angle + relDeg;
                  const lightDot = Math.cos(((fAng + 45) * Math.PI) / 180);
                  const hiAlpha = Math.max(0.05, 0.14 + lightDot * 0.22);
                  const rIn = dims.bevel * 0.95;
                  const rOut = pointerBodyR - 0.6;
                  const p1 = polarToCartesian(cx, cy, rIn, fAng);
                  const p2 = polarToCartesian(cx, cy, rOut, fAng);
                  return (
                    <line
                      key={idx}
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={`rgba(235,242,248,${hiAlpha.toFixed(2)})`}
                      strokeWidth={size === 'lg' ? 1.15 : 0.9}
                      strokeLinecap="round"
                    />
                  );
                })}

                {/* Crisp Cast Rim Shadow under Machined Metallic Top Cap */}
                <circle
                  cx={cx + 0.55}
                  cy={cy + 0.95}
                  r={dims.bevel * 0.98}
                  fill="rgba(12,18,24,0.68)"
                />

                {/* Hairline Machined Silver Bezel Framing Flat Metallic Top Disc */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.bevel * 0.96}
                  fill={`url(#${bevelGradId})`}
                  stroke="rgba(18,24,32,0.62)"
                  strokeWidth="0.65"
                />

                {/* Subtle Desaturated Hairline Color Collar (Slate-Cobalt or Oxide-Clay) */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={dims.bevel * 0.96 - 0.55}
                  fill="none"
                  stroke={pal.arc}
                  strokeOpacity="0.86"
                  strokeWidth="0.95"
                />

                {/* Crisp Planar Step Shadow separating Bezel from Flat Stainless Top */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={flatCapRadius + 0.35}
                  fill="rgba(14,20,28,0.58)"
                />

                {/* Flush Flat CNC-Machined Brushed Stainless-Steel Top Disc */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={flatCapRadius}
                  fill={`url(#${capGradId})`}
                  stroke="rgba(16,22,28,0.48)"
                  strokeWidth="0.55"
                />

                {/* Anisotropic Spun-Metal Bow-Tie Reflections, Shadows & Swiss Lathe Grooves */}
                <g clipPath={`url(#${capClipId})`}>
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -82, -10)} fill="rgba(255,255,255,0.24)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -56, -28)} fill="rgba(255,255,255,0.48)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 102, 168)} fill="rgba(255,255,255,0.18)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 122, 146)} fill="rgba(255,255,255,0.3)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 14, 84)} fill="rgba(14,22,30,0.22)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, 34, 64)} fill="rgba(14,22,30,0.16)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -166, -96)} fill="rgba(14,22,30,0.2)" />
                  <path d={describeWedge(cx, cy, flatCapRadius + 1, -146, -116)} fill="rgba(14,22,30,0.14)" />
                  <circle cx={cx} cy={cy} r={flatCapRadius} fill={`url(#${capSheenId})`} />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.82} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="0.45" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.62} fill="none" stroke="rgba(16,24,32,0.18)" strokeWidth="0.4" />
                  <circle cx={cx} cy={cy} r={flatCapRadius * 0.42} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="0.38" />
                </g>

                {/* Crisp Flat-Plane Metallic Rim Catch-Light & Lower-Right Edge Shadow */}
                <path
                  d={describeArc(cx, cy, flatCapRadius - 0.4, -135, 25)}
                  fill="none"
                  stroke="rgba(255,255,255,0.78)"
                  strokeWidth="0.7"
                />
                <path
                  d={describeArc(cx, cy, flatCapRadius - 0.4, 42, 208)}
                  fill="none"
                  stroke="rgba(14,20,28,0.42)"
                  strokeWidth="0.75"
                />

                {/* Center Machined Micro-Rivet Dimple on Flat Steel Face */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={size === 'lg' ? 2.1 : 1.55}
                  fill="rgba(22,30,38,0.28)"
                  stroke="rgba(255,255,255,0.45)"
                  strokeWidth="0.45"
                />

                {/* Engraved Dark Metal Slot across Flat Steel Cap + Crisp Enamel Stripe on Tapered Pointer Beak */}
                {(() => {
                  const capEdge = polarToCartesian(cx, cy, dims.bevel * 0.96, angle);
                  return (
                    <>
                      <line
                        x1={capEdge.x + 0.45}
                        y1={capEdge.y + 0.7}
                        x2={beakTipEnd.x + 0.45}
                        y2={beakTipEnd.y + 0.7}
                        stroke="rgba(0,0,0,0.62)"
                        strokeWidth={size === 'lg' ? 2.5 : 1.9}
                        strokeLinecap="round"
                      />
                      <line
                        x1={capEdge.x}
                        y1={capEdge.y}
                        x2={beakTipEnd.x}
                        y2={beakTipEnd.y}
                        stroke={skin.knobPointerSkirt}
                        strokeWidth={size === 'lg' ? 1.85 : 1.45}
                        strokeLinecap="round"
                      />
                      <line
                        x1={beakTipStart.x - 0.3}
                        y1={beakTipStart.y - 0.3}
                        x2={capEdge.x - 0.3}
                        y2={capEdge.y - 0.3}
                        stroke="rgba(255,255,255,0.62)"
                        strokeWidth={size === 'lg' ? 2.0 : 1.5}
                        strokeLinecap="round"
                      />
                      <line
                        x1={beakTipStart.x}
                        y1={beakTipStart.y}
                        x2={capEdge.x}
                        y2={capEdge.y}
                        stroke={skin.knobPointerCap}
                        strokeWidth={size === 'lg' ? 1.9 : 1.45}
                        strokeLinecap="round"
                      />
                    </>
                  );
                })()}
              </>
            )}
          </svg>
        </div>

        <div className="flex flex-col items-center leading-tight text-center">
          <span
            className="text-[10px] font-semibold whitespace-nowrap"
            style={{ color: skin.knobLabelColor }}
          >
            {label}
          </span>
          <span
            className="font-mono tabular-nums text-[10px] font-semibold whitespace-nowrap"
            style={{ color: dragging ? pal.activeText : skin.knobValueColor }}
          >
            {formatted}
          </span>
          {sublabel && (
            <span
              className="text-[9px] whitespace-nowrap"
              style={{ color: skin.knobSublabelColor }}
            >
              {sublabel}
            </span>
          )}
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.value === next.value &&
    prev.label === next.label &&
    prev.sublabel === next.sublabel &&
    prev.min === next.min &&
    prev.max === next.max &&
    prev.step === next.step &&
    prev.defaultValue === next.defaultValue &&
    prev.curve === next.curve &&
    prev.bipolar === next.bipolar &&
    prev.size === next.size &&
    prev.accent === next.accent
);
