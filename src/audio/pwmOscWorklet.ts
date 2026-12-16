export const PWM_OSC_PROCESSOR_NAME = 'mathmatrix-pwm-osc';

/**
 * Sample-accurate PolyBLEP Pulse-Width Modulated Square Oscillator AudioWorklet.
 * - True continuous band-limited duty cycle (5%..95%) with zero DC offset
 * - Zero Doppler artifacts during pitch glide, pitch envelopes, or vibrato
 * - Per-sample 1-pole smoothing on pulseWidth & detune for 100% zipper-free PWM sweeps
 * - Built-in 2-voice stereo analog unison mode inside a single pooled AudioWorkletNode
 * - Subtle analog thermal droop & asymmetry scaled by Analog Drift
 */
export const PWM_OSC_WORKLET_CODE = `
class MathMatrixPwmOscProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 261.63, minValue: 16, maxValue: 18000, automationRate: 'a-rate' },
      { name: 'pulseWidth', defaultValue: 0.5, minValue: 0.05, maxValue: 0.95, automationRate: 'k-rate' },
      { name: 'unison', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'unisonCents', defaultValue: 12, minValue: 0, maxValue: 80, automationRate: 'k-rate' },
      { name: 'panWidth', defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'drift', defaultValue: 0, minValue: 0, maxValue: 1.35, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.phaseL = 0;
    this.phaseR = 0.27;
    this.smoothPw = 0.5;
    this.smoothDet = 12;
    this.smoothPan = 0.4;
    this.droopL = 0;
    this.droopR = 0;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (msg && msg.type === 'reset') {
        this.phaseL = 0;
        this.phaseR = 0.27;
        this.droopL = 0;
        this.droopR = 0;
        if (typeof msg.pw === 'number') {
          this.smoothPw = Math.max(0.05, Math.min(0.95, msg.pw));
        }
        if (typeof msg.unisonCents === 'number') {
          this.smoothDet = Math.max(0, Math.min(80, msg.unisonCents));
        }
        if (typeof msg.panWidth === 'number') {
          this.smoothPan = Math.max(0, Math.min(1, msg.panWidth));
        }
      }
    };
  }

  polyBlep(t, dt) {
    if (t < dt) {
      const x = t / dt;
      return x + x - x * x - 1.0;
    }
    if (t > 1.0 - dt) {
      const x = (t - 1.0) / dt;
      return x * x + x + x + 1.0;
    }
    return 0.0;
  }

  evalPulse(phase, dt, pw) {
    let v = phase < pw ? 1.0 : -1.0;
    v += this.polyBlep(phase, dt);
    let fall = phase - pw;
    if (fall < 0.0) fall += 1.0;
    v -= this.polyBlep(fall, dt);
    // Exact zero-DC compensation across all duty cycles
    v -= (2.0 * pw - 1.0);
    return v;
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : null;
    const frames = outL.length;

    const freqArr = parameters.frequency;
    const freqIsARate = freqArr.length > 1;
    const targetPw = Math.max(0.05, Math.min(0.95, parameters.pulseWidth[0]));
    const isUnison = parameters.unison[0] >= 0.5;
    const targetDet = Math.max(0, Math.min(80, parameters.unisonCents[0]));
    const targetPan = Math.max(0, Math.min(1, parameters.panWidth[0]));
    const drift = Math.max(0, Math.min(1.35, parameters.drift[0]));

    const invSr = 1.0 / sampleRate;
    const pwCoeff = 1.0 - Math.exp(-1.0 / (0.008 * sampleRate));
    const ctrlCoeff = 1.0 - Math.exp(-1.0 / (0.014 * sampleRate));
    const droopCoeff = drift > 0.02 ? (0.002 + drift * 0.0045) : 0;

    let pL = this.phaseL;
    let pR = this.phaseR;
    let pw = this.smoothPw;
    let det = this.smoothDet;
    let panW = this.smoothPan;
    let dL = this.droopL;
    let dR = this.droopR;

    if (isUnison) {
      for (let i = 0; i < frames; i++) {
        pw += (targetPw - pw) * pwCoeff;
        det += (targetDet - det) * ctrlCoeff;
        panW += (targetPan - panW) * ctrlCoeff;

        const baseFreq = freqIsARate ? freqArr[i] : freqArr[0];
        const detRatio = Math.pow(2, det / 1200);
        const dtL = Math.min(0.45, (baseFreq / detRatio) * invSr);
        const dtR = Math.min(0.45, (baseFreq * detRatio) * invSr);

        pL += dtL;
        if (pL >= 1.0) pL -= 1.0;
        pR += dtR;
        if (pR >= 1.0) pR -= 1.0;

        // Subtle opposite-sign thermal PW asymmetry between L & R unison voices when drift > 0
        const pwL = Math.max(0.05, Math.min(0.95, pw + drift * 0.022));
        const pwR = Math.max(0.05, Math.min(0.95, pw - drift * 0.018));

        let sL = this.evalPulse(pL, dtL, pwL) * 0.62;
        let sR = this.evalPulse(pR, dtR, pwR) * 0.62;

        if (droopCoeff > 0) {
          dL += (sL - dL) * droopCoeff;
          dR += (sR - dR) * droopCoeff;
          sL -= dL * drift * 0.14;
          sR -= dR * drift * 0.14;
        }

        const gMain = 0.5 + panW * 0.5;
        const gCross = 0.5 - panW * 0.5;
        const lVal = sL * gMain + sR * gCross;
        const rVal = sL * gCross + sR * gMain;

        outL[i] = lVal;
        if (outR) outR[i] = rVal;
      }
    } else {
      for (let i = 0; i < frames; i++) {
        pw += (targetPw - pw) * pwCoeff;
        const baseFreq = freqIsARate ? freqArr[i] : freqArr[0];
        const dt = Math.min(0.45, baseFreq * invSr);

        pL += dt;
        if (pL >= 1.0) pL -= 1.0;

        const effPw = Math.max(0.05, Math.min(0.95, pw + drift * 0.025));
        let s = this.evalPulse(pL, dt, effPw) * 0.85;

        if (droopCoeff > 0) {
          dL += (s - dL) * droopCoeff;
          s -= dL * drift * 0.14;
        }

        outL[i] = s;
        if (outR) outR[i] = s;
      }
    }

    this.phaseL = pL;
    this.phaseR = pR;
    this.smoothPw = pw;
    this.smoothDet = det;
    this.smoothPan = panW;
    this.droopL = dL;
    this.droopR = dR;

    return true;
  }
}

registerProcessor('${PWM_OSC_PROCESSOR_NAME}', MathMatrixPwmOscProcessor);
`;
