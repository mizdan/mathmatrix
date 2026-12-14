#pragma once
// ASM-2 "Assembler" DSP engine - pure C++ (no JUCE dependency).
// Hard-wired version of the panel: 2 VCO, ring mod, noise, S&H, 2 LFO, 2 ADSR,
// VCF1 (state-variable, LP/BP/HP/Notch morph), VCF2 (4-pole transistor-ladder style), 2 VCA. Monophonic.
#include "ParamList.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace asm2 {

constexpr double kPi = 3.14159265358979323846;

struct Params {
#define X(id, name, mn, mx, df, sk) float id = df;
  ASM_FLOAT_PARAMS(X)
#undef X
#define B(id, name, df) float id = df;
  ASM_BOOL_PARAMS(B)
#undef B
#define C(id, name, df) float id = df;
  ASM_CHOICE_PARAMS(C)
#undef C
};

class Engine {
public:
  Engine() { held.reserve(128); }

  void prepare(double sr) {
    sampleRate = sr;
    const double a = 2.0 * kPi * 3.0 / sr;        // ~3 Hz low-pass for the random voltage
    randA = (float) a;
    randGain = 0.5f / std::sqrt(randA / 6.f);
    reset();
  }

  void reset() {
    o1 = Osc(); o2 = Osc();
    e1 = Env(); e2 = Env();
    svf = SVF(); lad = Ladder();
    held.clear(); gate = false; played = false;
    gl = target = 0.f; bend = 0.f;
    lfo1Ph = lfo2Ph = shPh = 0.0;
    shVal = 0.f; prevW = redLp = randLp = 0.f;
    prevO2Sine = prevO1Pulse = 0.f;
  }

  void noteOn(int n) {
    held.erase(std::remove(held.begin(), held.end(), n), held.end());
    held.push_back(n);
    target = (n - 60) / 12.f;                     // GCV in octaves, C4 = 0
    if (!played) { gl = target; played = true; }
    gate = true;
  }
  void noteOff(int n) {
    held.erase(std::remove(held.begin(), held.end(), n), held.end());
    if (held.empty()) gate = false; else target = (held.back() - 60) / 12.f;
  }
  void allNotesOff() { held.clear(); gate = false; }
  void setPitchBend(float b) { bend = b; }        // -1..1 -> +-2 semitones

  void render(float* out, int n, const Params& p) {
    const double sr = sampleRate;
    const float fsr = (float) sr;
    // --- block-rate coefficients
    auto cDR = [&](float t) { return 1.f - std::exp(-4.6f / (t * fsr)); };
    auto cA  = [&](float t) { return 1.f - std::exp(-1.8f / (t * fsr)); };
    const float ca1 = cA(p.adsr1_a), cd1 = cDR(p.adsr1_d), cr1 = cDR(p.adsr1_r);
    const float ca2 = cA(p.adsr2_a), cd2 = cDR(p.adsr2_d), cr2 = cDR(p.adsr2_r);
    const float tg = p.glide * p.glide * 5.f;
    const float cg = tg > 1e-4f ? 1.f - std::exp(-4.6f / (tg * fsr)) : 1.f;
    const float stepLin = tg > 1e-4f ? 1.f / (tg * fsr) : 1e3f;
    const int wave1 = (int) (p.vco1_wave + 0.5f), wave2 = (int) (p.vco2_wave + 0.5f);
    const int sync = (int) (p.sync + 0.5f);
    const float maxCut = std::min(20000.f, 0.45f * fsr);

    for (int i = 0; i < n; ++i) {
      // ---- glide
      const float diff = target - gl;
      if (tg <= 1e-4f) gl = target;
      else if (p.glideLog > 0.5f) gl += diff * cg;
      else gl += std::clamp(diff, -stepLin, stepLin);
      const float gcv = gl + bend / 6.f;

      // ---- noise, random, S&H
      const float w = rnd();
      const float blue = (w - prevW) * 0.5f; prevW = w;
      redLp += 0.03f * (w - redLp);
      const float col = std::clamp(w * 0.6f + p.noise_blue * blue * 1.2f + p.noise_red * redLp * 3.f, -1.f, 1.f);
      const float nz = p.noise_white > 0.5f ? w : col;
      randLp += randA * (w - randLp);
      const float random = std::clamp(randLp * randGain, -1.f, 1.f);
      shPh += p.sh_rate / sr;
      if (shPh >= 1.0) { shPh -= 1.0; shVal = nz; }
      const float sh = shVal * p.inverter;

      // ---- LFOs
      const float f1 = p.lfo1_freq * std::exp2(p.lfo1_tune + p.lfo1_cv * gl);
      const float f2 = p.lfo2_freq * std::exp2(p.lfo2_tune + p.lfo2_cv * gl);
      lfo1Ph += std::min(f1, 400.f) / sr; if (lfo1Ph >= 1.0) lfo1Ph -= 1.0;
      lfo2Ph += std::min(f2, 400.f) / sr; if (lfo2Ph >= 1.0) lfo2Ph -= 1.0;
      const float tri1 = 4.f * (float) std::fabs(lfo1Ph - 0.5) - 1.f, sq1 = lfo1Ph < 0.5 ? 1.f : -1.f;
      const float tri2 = 4.f * (float) std::fabs(lfo2Ph - 0.5) - 1.f, sq2 = lfo2Ph < 0.5 ? 1.f : -1.f;

      // ---- envelopes
      const float env1 = e1.tick(gate || p.man1 > 0.5f, ca1, cd1, p.adsr1_s, cr1);
      const float env2 = e2.tick(gate || p.man2 > 0.5f, ca2, cd2, p.adsr2_s, cr2);

      // ---- oscillators (cross-FM uses previous sample)
      const float lfoS1 = p.vco1_lfoSq > 0.5f ? sq1 : tri1;
      const float lfoS2 = p.vco2_lfoSq > 0.5f ? sq2 : tri2;
      const float logFM1 = 3.f * (p.vco1_logV2 * prevO2Sine + p.vco1_logAdsr * env1 + p.vco1_logSH * sh);
      const float logFM2 = 3.f * (p.vco2_logV1 * prevO1Pulse + p.vco2_logAdsr * env1 + p.vco2_logSH * sh);
      const float lin1 = std::max(0.f, 1.f + 0.5f * (p.vco1_linLfo * lfoS1 + p.vco1_linAdsr * env1));
      const float lin2 = std::max(0.f, 1.f + 0.5f * (p.vco2_linLfo * lfoS2 + p.vco2_linAdsr * env2));
      const float oct1 = (p.vco1_freq + p.vco1_fine) / 12.f + (p.vco1_gcv > 0.5f ? gcv : 0.f) + logFM1;
      const float oct2 = (p.vco2_freq + p.vco2_fine) / 12.f + (p.vco2_gcv > 0.5f ? gcv : 0.f) + logFM2;
      o1.inc = std::clamp(261.6256 * std::exp2((double) oct1) * lin1 / sr, 0.0, 0.45);
      o2.inc = std::clamp(261.6256 * std::exp2((double) oct2) * lin2 / sr, 0.0, 0.45);

      if (sync == 2) {                           // VCO2 master -> VCO1 slave
        if (o2.step()) o1.ph = o1.inc * (o2.ph / std::max(o2.inc, 1e-9)); else o1.step();
      } else {
        const bool wrapped = o1.step();
        if (sync == 1 && wrapped) o2.ph = o2.inc * (o1.ph / std::max(o1.inc, 1e-9)); else o2.step();
      }
      const float pw1 = std::clamp(p.vco1_pw + 0.5f * p.vco1_pwm * nz, 0.02f, 0.98f);
      const float pw2 = std::clamp(p.vco2_pw + 0.5f * p.vco2_pwm * nz, 0.02f, 0.98f);
      o1.shape(pw1); o2.shape(pw2);
      prevO2Sine = o2.sine; prevO1Pulse = o1.pulse;
      const float v1 = o1.pick(wave1), v2 = o2.pick(wave2);

      // ---- ring modulator (VCO1 saw x VCO2 sine)
      const float ring = (o1.saw * p.ring_sig) * (o2.sine * p.ring_car);
      const float noiseOut = nz * p.noise_level;

      // ---- VCF1: state variable, 1V/oct CVs. CV1-/CV2- are inverting inputs.
      const float oc1 = p.vcf1_cvGcv * gcv + p.vcf1_cvAdsr1 * env1 * 5.f + p.vcf1_cvVco2 * o2.sine * 3.f
                        - p.vcf1_cvLfo1 * tri1 * 3.f - p.vcf1_cvRandom * random * 3.f;
      const float cut1 = std::clamp(p.vcf1_freq * std::exp2(oc1), 20.f, maxCut);
      const float in1 = v1 * p.vcf1_in1 + v2 * p.vcf1_in2 + noiseOut * p.vcf1_in3 + ring * p.vcf1_in4;
      const float k1 = 2.f * std::pow(0.025f, p.vcf1_res);
      float lp, bp, hp;
      svf.process(in1, std::tan((float) kPi * cut1 / fsr), k1, lp, bp, hp);
      const float nt = hp + lp;
      const float m = p.vcf1_mode;
      float f1out;
      if (m < 1.f) f1out = lp + (bp - lp) * m;
      else if (m < 2.f) f1out = bp + (hp - bp) * (m - 1.f);
      else f1out = hp + (nt - hp) * (m - 2.f);

      // ---- VCF2: transistor-ladder style LPF
      const float oc2 = p.vcf2_cvGcv * gcv + p.vcf2_cvAdsr2 * env2 * 5.f;
      const float cut2 = std::clamp(p.vcf2_freq * std::exp2(oc2), 20.f, maxCut);
      const float in2 = v1 * p.vcf2_in1 + v2 * p.vcf2_in2 + noiseOut * p.vcf2_in3 + ring * p.vcf2_in4;
      const float f2out = lad.process(in2, cut2, p.vcf2_emph * 3.9f, fsr);

      // ---- VCAs
      const float g1 = std::clamp(p.vca1_level + p.vca1_cvAdsr2 * env2 + p.vca1_cvSH * sh, 0.f, 2.f);
      const float g2 = std::clamp(p.vca2_level + p.vca2_cvAdsr2 * env2 + p.vca2_cvLfo2 * tri2, 0.f, 2.f);
      const float s1 = f1out * p.vca1_vcf1 + f2out * p.vca1_vcf2 - ring * p.vca1_ring;
      const float s2 = f1out * p.vca2_vcf1 + f2out * p.vca2_vcf2 - ring * p.vca2_ring;
      float y = std::tanh((s1 * g1 + s2 * g2) * p.master);
      if (!std::isfinite(y)) { svf = SVF(); lad = Ladder(); y = 0.f; }
      out[i] = y;
    }
  }

private:
  static float blep(double t, double dt) {
    if (t < dt) { t /= dt; return (float) (t + t - t * t - 1.0); }
    if (t > 1.0 - dt) { t = (t - 1.0) / dt; return (float) (t * t + t + t + 1.0); }
    return 0.f;
  }
  struct Osc {
    double ph = 0, inc = 0;
    float saw = 0, tri = 0, sine = 0, pulse = 0;
    bool step() { ph += inc; if (ph >= 1.0) { ph -= 1.0; return true; } return false; }
    void shape(float pw) {
      saw = (float) (2.0 * ph - 1.0) - blep(ph, inc);
      tri = 4.f * (float) std::fabs(ph - 0.5) - 1.f;
      sine = (float) std::sin(2.0 * kPi * ph);
      double t2 = ph - pw; if (t2 < 0) t2 += 1.0;
      pulse = (ph < pw ? 1.f : -1.f) + blep(ph, inc) - blep(t2, inc);
    }
    float pick(int w) const { return w == 0 ? sine : w == 1 ? tri : w == 2 ? saw : pulse; }
  };
  struct Env {
    enum S { Idle, Att, Dec, Sus, Rel } s = Idle;
    float v = 0; bool g = false;
    float tick(bool gateIn, float ca, float cd, float sus, float cr) {
      if (gateIn && !g) s = Att;
      if (!gateIn && g) s = Rel;
      g = gateIn;
      switch (s) {
        case Att: v += (1.2f - v) * ca; if (v >= 1.f) { v = 1.f; s = Dec; } break;
        case Dec: v += (sus - v) * cd;  if (std::fabs(v - sus) < 1e-4f) { v = sus; s = Sus; } break;
        case Sus: v = sus; break;
        case Rel: v += (0.f - v) * cr;  if (v < 1e-5f) { v = 0.f; s = Idle; } break;
        default: v = 0.f; break;
      }
      return v;
    }
  };
  struct SVF {   // TPT state-variable filter
    float s1 = 0, s2 = 0;
    void process(float x, float g, float k, float& lp, float& bp, float& hp) {
      hp = (x - (g + k) * s1 - s2) / (1.f + g * (g + k));
      bp = g * hp + s1; lp = g * bp + s2;
      s1 = g * hp + bp; s2 = g * bp + lp;
    }
  };
  struct Ladder {  // 4-pole nonlinear ladder, 2x internal oversampling
    float y[4] = {0, 0, 0, 0}, t[4] = {0, 0, 0, 0};
    float process(float x, float fc, float k, float fs) {
      const float g = std::min(0.9f, 1.f - std::exp(-2.f * (float) kPi * fc / (2.f * fs)));
      for (int sub = 0; sub < 2; ++sub) {
        const float u = std::tanh(x * (1.f + 0.5f * k) - k * y[3]);
        y[0] += g * (u - t[0]);    t[0] = std::tanh(y[0]);
        y[1] += g * (t[0] - t[1]); t[1] = std::tanh(y[1]);
        y[2] += g * (t[1] - t[2]); t[2] = std::tanh(y[2]);
        y[3] += g * (t[2] - t[3]); t[3] = std::tanh(y[3]);
      }
      return y[3];
    }
  };
  float rnd() { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return (int32_t) rng * (1.f / 2147483648.f); }

  double sampleRate = 44100.0;
  Osc o1, o2; Env e1, e2; SVF svf; Ladder lad;
  std::vector<int> held; bool gate = false, played = false;
  float gl = 0, target = 0, bend = 0;
  double lfo1Ph = 0, lfo2Ph = 0, shPh = 0;
  float shVal = 0, prevW = 0, redLp = 0, randLp = 0, randA = 0.0004f, randGain = 30.f;
  float prevO2Sine = 0, prevO1Pulse = 0;
  uint32_t rng = 0x12345678u;
};

} // namespace asm2
