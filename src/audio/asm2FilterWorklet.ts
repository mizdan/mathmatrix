/**
 * Ultra-low-CPU stereo AudioWorkletProcessor combining:
 * 1. Analog Waveform Drift & Irregularity Stage (pre-VCF):
 *    - Slow thermal wander + LCG micro-random walk (zero Math.random() overhead)
 *    - Dynamic asymmetric wave-bending (capacitor droop & even-harmonic shift)
 *    - Time-varying nonlinear wave irregularity (gentle analog wave-warping)
 *    - Asymmetric edge micro-slew + 1-pole DC blocker (zero clicks)
 * 2. ASM-2 C++ DSP Filters (from Synth_b07b5eaa.h):
 *    - VCF1: TPT State-Variable Filter (SVF) with continuous LP -> BP -> HP -> Notch morph (0..3)
 *    - VCF2: 4-Pole Nonlinear Transistor-Ladder LPF with 2x internal oversampling & per-stage saturation
 *    - Dual: Serial SVF -> Ladder mode
 *
 * Anti-Glitch CPU Optimizations:
 * - All AudioParams are k-rate (computed once per 128-sample block — 128x fewer tan/exp/pow calls!)
 * - Smooth per-sample 1-pole coefficient slewing prevents any zipper noise
 * - Fast rational tanh (~4x faster than Math.tanh)
 * - Supports instant state reset via MessagePort so pooled nodes are reused with zero GC/instantiation!
 */
export const ASM2_FILTER_PROCESSOR_NAME = 'asm2-filter-processor';

export const ASM2_FILTER_WORKLET_CODE = `
function fastTanh(x) {
  if (x <= -3.0) return -1.0;
  if (x >= 3.0) return 1.0;
  const x2 = x * x;
  return (x * (27.0 + x2)) / (27.0 + 9.0 * x2);
}

class Asm2FilterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'cutoff', defaultValue: 2400, minValue: 20, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'resonance', defaultValue: 0.25, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'morph', defaultValue: 0, minValue: 0, maxValue: 3, automationRate: 'k-rate' },
      { name: 'topology', defaultValue: 1, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'drive', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'drift', defaultValue: 0.28, minValue: 0, maxValue: 1.35, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.svfS1 = new Float32Array(2);
    this.svfS2 = new Float32Array(2);
    this.ladY = [new Float32Array(4), new Float32Array(4)];
    this.ladT = [new Float32Array(4), new Float32Array(4)];

    // Analog waveform irregularity & DC-blocker state per channel
    this.slewState = new Float32Array(2);
    this.dcPrevIn = new Float32Array(2);
    this.dcPrevOut = new Float32Array(2);

    // Per-instance thermal wander oscillators (seeded uniquely)
    const seed = ((Math.random() * 2147483646) | 0) + 1;
    this.rng = seed;
    this.wPhase1 = Math.random() * 6.283185;
    this.wPhase2 = Math.random() * 6.283185;
    this.wWalk = (Math.random() * 2 - 1) * 0.35;

    // Smoothed k-rate coefficients (eliminates zipper noise without a-rate trig cost)
    this.curSvfG = 0.16;
    this.curSvfK = 0.8;
    this.curLadG = 0.15;
    this.curRes = 0.25;
    this.curMorph = 0.0;
    this.curDrv = 1.0;

    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'reset') {
        this.svfS1[0] = this.svfS1[1] = 0;
        this.svfS2[0] = this.svfS2[1] = 0;
        this.ladY[0].fill(0);
        this.ladY[1].fill(0);
        this.ladT[0].fill(0);
        this.ladT[1].fill(0);
        this.slewState[0] = this.slewState[1] = 0;
        this.dcPrevIn[0] = this.dcPrevIn[1] = 0;
        this.dcPrevOut[0] = this.dcPrevOut[1] = 0;
        if (typeof e.data.cutoff === 'number') {
          const sr = sampleRate;
          const c = Math.max(20.0, Math.min(Math.min(20000.0, 0.45 * sr), e.data.cutoff));
          this.curSvfG = Math.tan((Math.PI / sr) * c);
          this.curLadG = Math.min(0.9, 1.0 - Math.exp((-Math.PI / sr) * c));
        }
      }
    };
  }

  nextRand() {
    this.rng = (this.rng * 1664525 + 1013904223) >>> 0;
    return (this.rng / 2147483648.0) - 1.0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const numChannels = output.length < 2 ? output.length : 2;
    const blockSize = output[0].length;

    if (!input || input.length === 0) {
      for (let ch = 0; ch < numChannels; ch++) output[ch].fill(0);
      return true;
    }

    const sr = sampleRate;
    const piOverSr = Math.PI / sr;
    const maxCut = Math.min(20000.0, 0.45 * sr);

    // Read k-rate parameters ONCE per 128-sample block
    let cCut = parameters.cutoff[0];
    if (cCut < 20.0) cCut = 20.0;
    else if (cCut > maxCut) cCut = maxCut;

    let cRes = parameters.resonance[0];
    if (cRes < 0.0) cRes = 0.0;
    else if (cRes > 1.0) cRes = 1.0;

    let cMorph = parameters.morph[0];
    if (cMorph < 0.0) cMorph = 0.0;
    else if (cMorph > 3.0) cMorph = 3.0;

    const topo = (parameters.topology[0] + 0.5) | 0;

    let rawDrv = parameters.drive[0];
    if (rawDrv < 0.0) rawDrv = 0.0;
    else if (rawDrv > 1.0) rawDrv = 1.0;
    const targetDrv = 1.0 + rawDrv * 2.4;

    let driftAmt = parameters.drift[0];
    if (driftAmt < 0.0) driftAmt = 0.0;
    else if (driftAmt > 1.35) driftAmt = 1.35;

    // Target filter coefficients (computed ONCE per block!)
    const targetSvfG = Math.tan(piOverSr * cCut);
    const targetSvfK = 2.0 * Math.pow(0.025, topo === 2 ? cRes * 0.72 : cRes);
    const targetLadG = Math.min(0.9, 1.0 - Math.exp(-piOverSr * cCut));

    // Advance analog waveform irregularity wander once per block (~375 Hz)
    const blockDt = blockSize / sr;
    this.wPhase1 += blockDt * 1.15;
    this.wPhase2 += blockDt * 2.73;
    if (this.wPhase1 > 6.283185) this.wPhase1 -= 6.283185;
    if (this.wPhase2 > 6.283185) this.wPhase2 -= 6.283185;
    this.wWalk += (-this.wWalk * 0.65 + this.nextRand() * 1.9) * blockDt;
    if (this.wWalk > 1.0) this.wWalk = 1.0;
    else if (this.wWalk < -1.0) this.wWalk = -1.0;

    const wMod1 = Math.sin(this.wPhase1) * 0.55 + Math.sin(this.wPhase2) * 0.3 + this.wWalk * 0.35;
    const wMod2 = Math.cos(this.wPhase1 * 0.7 + 0.9) * 0.5 + this.wWalk * 0.5;

    const hasDriftWave = driftAmt > 0.008;
    // Dynamic waveform shape irregularity terms (asymmetry, harmonic warp, uneven analog slew)
    const asymBias = driftAmt * (0.20 + 0.14 * wMod1);
    const warpAmt = driftAmt * (0.16 + 0.12 * wMod2);
    const driftDrive = 1.0 + driftAmt * 0.85;
    const slewPos = 1.0 - driftAmt * (0.18 + 0.08 * wMod1);
    const slewNeg = 1.0 - driftAmt * (0.11 - 0.06 * wMod2);

    const invBlock = 1.0 / blockSize;
    const dSvfG = (targetSvfG - this.curSvfG) * invBlock;
    const dSvfK = (targetSvfK - this.curSvfK) * invBlock;
    const dLadG = (targetLadG - this.curLadG) * invBlock;
    const dRes = (cRes - this.curRes) * invBlock;
    const dMorph = (cMorph - this.curMorph) * invBlock;
    const dDrv = (targetDrv - this.curDrv) * invBlock;

    for (let ch = 0; ch < numChannels; ch++) {
      const inCh = input[ch] || input[0];
      const outCh = output[ch];
      if (!inCh) {
        outCh.fill(0);
        continue;
      }

      let s1 = this.svfS1[ch];
      let s2 = this.svfS2[ch];
      const ly = this.ladY[ch];
      const lt = this.ladT[ch];
      let y0 = ly[0], y1 = ly[1], y2 = ly[2], y3 = ly[3];
      let t0 = lt[0], t1 = lt[1], t2 = lt[2], t3 = lt[3];

      let slewY = this.slewState[ch];
      let dcX = this.dcPrevIn[ch];
      let dcY = this.dcPrevOut[ch];

      // Slight L/R stereo component tolerance in waveform irregularity
      const chAsym = ch === 0 ? asymBias : asymBias * 0.88 - driftAmt * 0.04;
      const chWarp = ch === 0 ? warpAmt : -warpAmt * 0.78;

      let svfG = this.curSvfG;
      let svfK = this.curSvfK;
      let ladG = this.curLadG;
      let res = this.curRes;
      let morph = this.curMorph;
      let drv = this.curDrv;

      for (let i = 0; i < blockSize; i++) {
        svfG += dSvfG;
        svfK += dSvfK;
        ladG += dLadG;
        res += dRes;
        morph += dMorph;
        drv += dDrv;

        let x = inCh[i];

        // Stage 1: Analog Waveform Drift & Irregularity (pre-filter)
        if (hasDriftWave) {
          // Asymmetric capacitor droop + cubic harmonic wave-warp (exact 0 when x === 0)
          const x2 = x * x;
          const warped = x + chAsym * x2 + chWarp * (x * x2 - 0.55 * x);
          const sat = fastTanh(warped * driftDrive);
          // Asymmetric analog edge slew (rising vs falling slope differs slightly)
          const coeff = sat > slewY ? slewPos : slewNeg;
          slewY += coeff * (sat - slewY);
          // 1-pole DC blocker removes asymmetric DC shift cleanly
          dcY = slewY - dcX + 0.995 * dcY;
          dcX = slewY;
          x = dcY;
        }

        x *= drv;
        let out = 0.0;

        if (topo === 0) {
          // VCF1: TPT SVF with LP -> BP -> HP -> Notch morph
          const hp = (x - (svfG + svfK) * s1 - s2) / (1.0 + svfG * (svfG + svfK));
          const bp = svfG * hp + s1;
          const lp = svfG * bp + s2;
          s1 = svfG * hp + bp;
          s2 = svfG * bp + lp;

          if (morph < 1.0) out = lp + (bp - lp) * morph;
          else if (morph < 2.0) out = bp + (hp - bp) * (morph - 1.0);
          else out = hp + lp * (morph - 2.0);
          out = fastTanh(out);
        } else if (topo === 1) {
          // VCF2: 4-Pole Nonlinear Transistor Ladder (2x oversampled)
          const k = res * 3.9;
          const gainComp = 1.0 + 0.5 * k;
          for (let sub = 0; sub < 2; sub++) {
            const u = fastTanh(x * gainComp - k * y3);
            y0 += ladG * (u - t0);  t0 = fastTanh(y0);
            y1 += ladG * (t0 - t1); t1 = fastTanh(y1);
            y2 += ladG * (t1 - t2); t2 = fastTanh(y2);
            y3 += ladG * (t2 - t3); t3 = fastTanh(y3);
          }
          out = y3;
        } else {
          // Dual: Serial SVF -> Ladder
          const hp = (x - (svfG + svfK) * s1 - s2) / (1.0 + svfG * (svfG + svfK));
          const bp = svfG * hp + s1;
          const lp = svfG * bp + s2;
          s1 = svfG * hp + bp;
          s2 = svfG * bp + lp;

          let svfOut;
          if (morph < 1.0) svfOut = lp + (bp - lp) * morph;
          else if (morph < 2.0) svfOut = bp + (hp - bp) * (morph - 1.0);
          else svfOut = hp + lp * (morph - 2.0);

          const kL = res * 3.3;
          const gainComp = 1.0 + 0.5 * kL;
          for (let sub = 0; sub < 2; sub++) {
            const u = fastTanh(svfOut * gainComp - kL * y3);
            y0 += ladG * (u - t0);  t0 = fastTanh(y0);
            y1 += ladG * (t0 - t1); t1 = fastTanh(y1);
            y2 += ladG * (t1 - t2); t2 = fastTanh(y2);
            y3 += ladG * (t2 - t3); t3 = fastTanh(y3);
          }
          out = y3;
        }

        if (!Number.isFinite(out)) {
          s1 = s2 = y0 = y1 = y2 = y3 = t0 = t1 = t2 = t3 = 0.0;
          slewY = dcX = dcY = 0.0;
          out = 0.0;
        }
        outCh[i] = out;
      }

      this.svfS1[ch] = s1;
      this.svfS2[ch] = s2;
      ly[0] = y0; ly[1] = y1; ly[2] = y2; ly[3] = y3;
      lt[0] = t0; lt[1] = t1; lt[2] = t2; lt[3] = t3;
      this.slewState[ch] = slewY;
      this.dcPrevIn[ch] = dcX;
      this.dcPrevOut[ch] = dcY;
    }

    this.curSvfG = targetSvfG;
    this.curSvfK = targetSvfK;
    this.curLadG = targetLadG;
    this.curRes = cRes;
    this.curMorph = cMorph;
    this.curDrv = targetDrv;

    return true;
  }
}

registerProcessor('${ASM2_FILTER_PROCESSOR_NAME}', Asm2FilterProcessor);
`;
