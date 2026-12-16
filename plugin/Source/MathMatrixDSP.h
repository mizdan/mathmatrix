#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <juce_core/juce_core.h>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <algorithm>

namespace mathmatrix
{

inline constexpr float kPi = 3.14159265358979323846f;
inline constexpr float kTwoPi = 6.28318530717958647692f;
inline constexpr int kMaxVoices = 6;

inline float fastTanh (float x) noexcept
{
    if (x <= -3.0f) return -1.0f;
    if (x >=  3.0f) return  1.0f;
    const float x2 = x * x;
    return (x * (27.0f + x2)) / (27.0f + 9.0f * x2);
}

inline float polyBlep (float t, float dt) noexcept
{
    if (t < dt)
    {
        t /= dt;
        return t + t - t * t - 1.0f;
    }
    if (t > 1.0f - dt)
    {
        t = (t - 1.0f) / dt;
        return t * t + t + t + 1.0f;
    }
    return 0.0f;
}

inline float midiToFreq (float note) noexcept
{
    return 440.0f * std::pow (2.0f, (note - 69.0f) / 12.0f);
}

enum class OscWave : int { Sine = 0, Saw = 1, Square = 2, Supersaw = 3, Noise = 4 };
enum class NoiseColor : int { White = 0, Pink = 1, Brown = 2, Metallic = 3 };
enum class FilterTopo : int { SVF = 0, Ladder = 1, Dual = 2 };
enum class LfoWave : int { Sine = 0, Triangle = 1, Saw = 2, Square = 3, Random = 4 };
enum class PitchTarget : int { Both = 0, Osc1 = 1, Osc2 = 2 };

struct OscSettings
{
    OscWave waveform = OscWave::Saw;
    NoiseColor noiseType = NoiseColor::White;
    float pulseWidth = 50.0f; // 5..95 (%)
    float pwmDepth = 0.0f;    // 0..100 (%)
    int pwmSource = 0;        // 0 = LFO 1, 1 = LFO 2
    int octave = 0;
    int semitone = 0;
    float fine = 0.0f;
    bool unison = false;
    float spread = 25.0f;
    float level = 0.8f;
};

struct EnvSettings
{
    float attack = 0.01f;
    float decay = 0.35f;
    float sustain = 0.65f;
    float release = 0.35f;
    bool legato = false;
};

struct PitchEnvSettings : EnvSettings
{
    float amount = 0.0f;
    PitchTarget target = PitchTarget::Both;
};

struct LfoSettings
{
    LfoWave waveform = LfoWave::Sine;
    float rate = 1.5f;
    bool sync = false;
    float syncBeats = 1.0f;
    float depth = 0.5f;
    float fadeIn = 0.0f;
    bool retrigger = false;
};

struct FilterSettings
{
    FilterTopo type = FilterTopo::Ladder;
    float cutoff = 2400.0f;
    float resonance = 0.3f;
    float morph = 0.0f;
    float env2Amount = 40.0f;
    float keytrack = 35.0f;
    float drive = 18.0f;
};

struct ModSlotSettings
{
    bool enabled = false;
    int source = 0;      // 0=none, 1=lfo1, 2=lfo2, 3=env1, 4=env2, 5=pitchEnv, 6=vel, 7=key, 8=mw, 9=drift, 10=rand
    int destination = 0; // 0=none, 1=o1P, 2=o2P, 3=bothP, 4=o1L, 5=o2L, 6=o1Sp, 7=o2Sp, 8=rm, 9=cut, 10=res, 11=morph, 12=drv, 13=amp, 14=lfo1R, 15=lfo2R, 16=drift, 17=pan
    float amount = 0.0f;
};

struct MasterSettings
{
    float ringModMix = 0.0f;
    float analogDrift = 28.0f;
    float glide = 0.0f;
    bool glideExp = true; // true = analog 1V/Oct RC exponential, false = linear pitch
    bool mono = false;
    bool legato = false;
    float volume = 0.78f;
    float chorusMix = 0.2f;
    float delayMix = 0.18f;
    float delayTime = 0.34f;
    float delayFeedback = 0.35f;
    bool delaySync = false;
    float delaySyncBeats = 0.75f;
};

struct PatchState
{
    OscSettings osc1;
    OscSettings osc2;
    EnvSettings env1;
    EnvSettings env2;
    PitchEnvSettings pitchEnv;
    LfoSettings lfo1;
    LfoSettings lfo2;
    FilterSettings filter;
    std::array<ModSlotSettings, 8> modMatrix;
    MasterSettings master;
};

struct SeqStep
{
    bool active = false;
    int note = 48;
    int velocity = 100;
    float gate = 0.65f;
    bool tie = false;
    bool accent = false;
    bool slide = false;
    float slideTime = 0.065f;
    int probability = 100;
    int ratchet = 1;
    float cutoffOffset = 0.0f;
};

struct SequencerState
{
    std::array<SeqStep, 16> steps;
    int length = 16;
    int direction = 0; // 0=fwd, 1=rev, 2=pend, 3=rand
    float stepBeats = 0.25f;
    float swing = 50.0f;
    int rootNote = 0;
    int scaleId = 0;
    int transpose = 0;
    float bpm = 120.0f;
    bool hostSync = false;
};

struct TelemetrySnapshot
{
    float lfo1Value = 0.0f;
    float lfo2Value = 0.0f;
    float driftCentsOsc1 = 0.0f;
    float driftCentsOsc2 = 0.0f;
    float driftWarmth = 0.0f;
    int activeVoices = 0;
    std::array<float, 8> slotOutputs {};
    float levelL = 0.0f;
    float levelR = 0.0f;
    float bpm = 120.0f;
    bool hostPlaying = false;
    bool hostClockLocked = false;
    int currentStep = -1;
};

/**
 * Click-free Analog RC Exponential ADSR with guaranteed 4ms fade-in and 6ms exact-zero fade-out.
 */
struct AnalogEnvelope
{
    enum class Stage { Idle, Attack, Decay, Sustain, Release };
    Stage stage = Stage::Idle;
    float value = 0.0f;
    float fadeIn = 0.0f;
    float releaseTail = 0.0f;

    void trigger (bool resetToZero) noexcept
    {
        stage = Stage::Attack;
        if (resetToZero)
        {
            value = 0.0f;
            fadeIn = 0.0f;
        }
        releaseTail = 1.0f;
    }

    void release() noexcept
    {
        if (stage != Stage::Idle)
            stage = Stage::Release;
    }

    float process (const EnvSettings& env, float sr) noexcept
    {
        if (stage == Stage::Idle)
            return 0.0f;

        const float fadeInInc = 1.0f / std::max (1.0f, 0.004f * sr);
        fadeIn = std::min (1.0f, fadeIn + fadeInInc);

        if (stage == Stage::Attack)
        {
            const float tau = std::max (0.002f, std::max (0.004f, env.attack) / 1.675f);
            const float coeff = 1.0f - std::exp (-1.0f / (tau * sr));
            value += (1.2305f - value) * coeff;
            if (value >= 1.0f)
            {
                value = 1.0f;
                stage = Stage::Decay;
            }
        }
        else if (stage == Stage::Decay)
        {
            const float tau = std::max (0.0025f, std::max (0.008f, env.decay) / 2.5f);
            const float coeff = 1.0f - std::exp (-1.0f / (tau * sr));
            if (value > env.sustain)
            {
                const float undershoot = env.sustain - std::max (0.0f, 1.0f - env.sustain) * 0.089425f;
                value += (undershoot - value) * coeff;
                if (value <= env.sustain + 1e-4f)
                {
                    value = env.sustain;
                    stage = Stage::Sustain;
                }
            }
            else
            {
                value += (env.sustain - value) * coeff;
                if (std::abs (value - env.sustain) < 1e-4f)
                {
                    value = env.sustain;
                    stage = Stage::Sustain;
                }
            }
        }
        else if (stage == Stage::Sustain)
        {
            value += (env.sustain - value) * (1.0f - std::exp (-1.0f / (0.015f * sr)));
        }
        else if (stage == Stage::Release)
        {
            const float tau = std::max (0.003f, std::max (0.008f, env.release) / 2.6f);
            const float coeff = 1.0f - std::exp (-1.0f / (tau * sr));
            value += (0.0f - value) * coeff;
            if (value < 0.0018f)
            {
                // Guaranteed 6ms linear micro fade-out to mathematical 0.0
                releaseTail -= 1.0f / std::max (1.0f, 0.006f * sr);
                if (releaseTail <= 0.0f)
                {
                    releaseTail = 0.0f;
                    value = 0.0f;
                    stage = Stage::Idle;
                    return 0.0f;
                }
            }
        }

        return std::clamp (value * fadeIn * releaseTail, 0.0f, 1.0f);
    }

    bool isActive() const noexcept { return stage != Stage::Idle; }
};

struct StereoAsm2Filter
{
    float svfS1[2] { 0, 0 };
    float svfS2[2] { 0, 0 };
    float ladY[2][4] {};
    float ladT[2][4] {};
    float slewY[2] { 0, 0 };
    float dcX[2] { 0, 0 };
    float dcY[2] { 0, 0 };

    void reset() noexcept
    {
        for (int ch = 0; ch < 2; ++ch)
        {
            svfS1[ch] = svfS2[ch] = 0.0f;
            slewY[ch] = dcX[ch] = dcY[ch] = 0.0f;
            for (int k = 0; k < 4; ++k)
                ladY[ch][k] = ladT[ch][k] = 0.0f;
        }
    }

    inline void processStereo (float& l, float& r,
                               float cutoff, float res, float morph,
                               FilterTopo topo, float drive, float drift,
                               float wMod1, float wMod2, float sr) noexcept
    {
        const float maxCut = std::min (20000.0f, 0.45f * sr);
        const float c = std::clamp (cutoff, 20.0f, maxCut);
        const float piOverSr = kPi / sr;
        const float svfG = std::tan (piOverSr * c);
        const float svfK = 2.0f * std::pow (0.025f, topo == FilterTopo::Dual ? res * 0.72f : res);
        const float ladG = std::min (0.9f, 1.0f - std::exp (-piOverSr * c));
        const float drv = 1.0f + std::clamp (drive, 0.0f, 1.0f) * 2.4f;
        const bool hasDrift = drift > 0.008f;
        const float asymBase = drift * (0.20f + 0.14f * wMod1);
        const float warpBase = drift * (0.16f + 0.12f * wMod2);
        const float driftDrv = 1.0f + drift * 0.85f;
        const float slewPos = 1.0f - drift * (0.18f + 0.08f * wMod1);
        const float slewNeg = 1.0f - drift * (0.11f - 0.06f * wMod2);

        float chSig[2] { l, r };
        for (int ch = 0; ch < 2; ++ch)
        {
            float x = chSig[ch];
            if (hasDrift)
            {
                const float chAsym = (ch == 0) ? asymBase : (asymBase * 0.88f - drift * 0.04f);
                const float chWarp = (ch == 0) ? warpBase : (-warpBase * 0.78f);
                const float x2 = x * x;
                const float warped = x + chAsym * x2 + chWarp * (x * x2 - 0.55f * x);
                const float sat = fastTanh (warped * driftDrv);
                const float coeff = (sat > slewY[ch]) ? slewPos : slewNeg;
                slewY[ch] += coeff * (sat - slewY[ch]);
                dcY[ch] = slewY[ch] - dcX[ch] + 0.995f * dcY[ch];
                dcX[ch] = slewY[ch];
                x = dcY[ch];
            }

            x *= drv;
            float out = 0.0f;

            if (topo == FilterTopo::SVF)
            {
                const float hp = (x - (svfG + svfK) * svfS1[ch] - svfS2[ch]) / (1.0f + svfG * (svfG + svfK));
                const float bp = svfG * hp + svfS1[ch];
                const float lp = svfG * bp + svfS2[ch];
                svfS1[ch] = svfG * hp + bp;
                svfS2[ch] = svfG * bp + lp;
                if (morph < 1.0f)      out = lp + (bp - lp) * morph;
                else if (morph < 2.0f) out = bp + (hp - bp) * (morph - 1.0f);
                else                   out = hp + lp * (morph - 2.0f);
                out = fastTanh (out);
            }
            else if (topo == FilterTopo::Ladder)
            {
                const float k = res * 3.9f;
                const float gainComp = 1.0f + 0.5f * k;
                auto& y = ladY[ch];
                auto& t = ladT[ch];
                for (int sub = 0; sub < 2; ++sub)
                {
                    const float u = fastTanh (x * gainComp - k * y[3]);
                    y[0] += ladG * (u - t[0]);    t[0] = fastTanh (y[0]);
                    y[1] += ladG * (t[0] - t[1]); t[1] = fastTanh (y[1]);
                    y[2] += ladG * (t[1] - t[2]); t[2] = fastTanh (y[2]);
                    y[3] += ladG * (t[2] - t[3]); t[3] = fastTanh (y[3]);
                }
                out = y[3];
            }
            else
            {
                const float hp = (x - (svfG + svfK) * svfS1[ch] - svfS2[ch]) / (1.0f + svfG * (svfG + svfK));
                const float bp = svfG * hp + svfS1[ch];
                const float lp = svfG * bp + svfS2[ch];
                svfS1[ch] = svfG * hp + bp;
                svfS2[ch] = svfG * bp + lp;
                float svfOut;
                if (morph < 1.0f)      svfOut = lp + (bp - lp) * morph;
                else if (morph < 2.0f) svfOut = bp + (hp - bp) * (morph - 1.0f);
                else                   svfOut = hp + lp * (morph - 2.0f);

                const float kL = res * 3.3f;
                const float gainComp = 1.0f + 0.5f * kL;
                auto& y = ladY[ch];
                auto& t = ladT[ch];
                for (int sub = 0; sub < 2; ++sub)
                {
                    const float u = fastTanh (svfOut * gainComp - kL * y[3]);
                    y[0] += ladG * (u - t[0]);    t[0] = fastTanh (y[0]);
                    y[1] += ladG * (t[0] - t[1]); t[1] = fastTanh (y[1]);
                    y[2] += ladG * (t[1] - t[2]); t[2] = fastTanh (y[2]);
                    y[3] += ladG * (t[2] - t[3]); t[3] = fastTanh (y[3]);
                }
                out = y[3];
            }

            if (! std::isfinite (out))
            {
                reset();
                out = 0.0f;
            }
            chSig[ch] = out;
        }
        l = chSig[0];
        r = chSig[1];
    }
};

struct NoiseOscState
{
    uint32_t rng = 0x12345678u;
    uint32_t lfsr = 0x5a3du;
    float b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    float brown = 0.0f;
    float metalHold = 0.0f;
    float metalSmooth = 0.0f;
    float clockPhase = 0.0f;

    void seed (uint32_t s) noexcept
    {
        rng = s ? s : 0x51A9F321u;
        lfsr = (s & 0x7fffu) ? (s & 0x7fffu) : 0x5a3du;
        b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0f;
        brown = 0.0f;
        metalHold = metalSmooth = 0.0f;
        clockPhase = 0.0f;
    }

    inline float nextSample (NoiseColor color, float baseFreq, float sr) noexcept
    {
        rng = rng * 1664525u + 1013904223u;
        const float w = static_cast<float> (rng) / 2147483648.0f - 1.0f;

        if (color == NoiseColor::White)
            return w * 0.68f;

        if (color == NoiseColor::Pink)
        {
            b0 = 0.99886f * b0 + w * 0.0555179f;
            b1 = 0.99332f * b1 + w * 0.0750759f;
            b2 = 0.96900f * b2 + w * 0.1538520f;
            b3 = 0.86650f * b3 + w * 0.3104856f;
            b4 = 0.55000f * b4 + w * 0.5329522f;
            b5 = -0.7616f * b5 - w * 0.0168980f;
            const float p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362f;
            b6 = w * 0.115926f;
            return std::clamp (p * 0.145f, -1.0f, 1.0f);
        }

        if (color == NoiseColor::Brown)
        {
            brown = (brown + 0.032f * w) / 1.032f;
            return std::clamp (brown * 3.1f, -1.0f, 1.0f);
        }

        // Metallic 15-bit LFSR XOR hardware noise tracked to note pitch
        const float shiftHz = std::clamp (baseFreq * 8.0f, 120.0f, sr * 0.45f);
        clockPhase += shiftHz / sr;
        if (clockPhase >= 1.0f)
        {
            clockPhase -= std::floor (clockPhase);
            const uint32_t bit = ((lfsr >> 0) ^ (lfsr >> 1) ^ (lfsr >> 6)) & 1u;
            lfsr = ((lfsr >> 1) | (bit << 14)) & 0x7fffu;
            if (lfsr == 0) lfsr = 0x5a3du;
            metalHold = ((lfsr & 1u) ? 1.0f : -1.0f) * 0.62f + (((lfsr >> 3) & 1u) ? 0.18f : -0.18f);
        }
        metalSmooth += (metalHold - metalSmooth) * 0.62f;
        return metalSmooth;
    }
};

struct Voice
{
    bool active = false;
    bool released = false;
    bool isSeqVoice = false;
    int note = 60;
    float velocity = 0.8f;
    float targetFreq = 261.63f;
    float currentFreq = 261.63f;
    float glideStartPitch = 8.0314f;
    float glideTargetPitch = 8.0314f;
    float glideProgress = 1.0f;
    float stepGlideSec = 0.0f;
    float randomVal = 0.0f;
    float cutoffLockOffset = 0.0f;
    float accentBoost = 0.0f;
    uint64_t age = 0;
    int seqGateSamples = 0;

    float osc1Phase[5] {};
    float osc2Phase[5] {};
    NoiseOscState osc1Noise[2] {};
    NoiseOscState osc2Noise[2] {};

    float slopOsc1Cents = 0.0f;
    float slopOsc2Cents = 0.0f;
    float slopCutoffOct = 0.0f;
    float slopPan = 0.0f;
    float driftPhase1A = 0.0f, driftPhase1B = 0.0f;
    float driftPhase2A = 0.0f, driftPhase2B = 0.0f;
    float driftWalk1 = 0.0f, driftWalk2 = 0.0f;
    float elapsedSec = 0.0f;
    float lfo1Offset = 0.0f, lfo2Offset = 0.0f;

    AnalogEnvelope env1;
    AnalogEnvelope env2;
    AnalogEnvelope pitchEnv;
    StereoAsm2Filter filter;
};

class MathMatrixEngine
{
public:
    MathMatrixEngine()
    {
        rngState = 0x51A9F321u;
        chorusBufL.fill (0.0f);
        chorusBufR.fill (0.0f);
        delayBufL.fill (0.0f);
        delayBufR.fill (0.0f);
    }

    void prepare (double newSampleRate) noexcept
    {
        sr = static_cast<float> (std::max (22050.0, newSampleRate));
        for (auto& v : voices)
        {
            v.active = false;
            v.seqGateSamples = 0;
            v.filter.reset();
        }
        chorusBufL.fill (0.0f);
        chorusBufR.fill (0.0f);
        delayBufL.fill (0.0f);
        delayBufR.fill (0.0f);
        chorusIdx = 0;
        delayIdx = 0;
        delayLpL = delayLpR = 0.0f;
        seqTiedVoiceIdx = -1;
        flushState = 0;
        flushGain = 1.0f;
    }

    void allNotesOff() noexcept
    {
        flushState = 1; // 4ms click-free fade-out -> clear voices & FX buffers -> 4ms fade-in
    }

    void setPatch (const PatchState& next) noexcept { patch = next; }
    void setSequencer (const SequencerState& next) noexcept { seq = next; }
    void setManualTransport (bool playing) noexcept
    {
        if (manualPlaying && ! playing)
            releaseSeqVoices();
        manualPlaying = playing;
        if (playing)
        {
            seqStepCursor = (seq.direction == 1) ? std::max (0, seq.length - 1) : 0;
            seqPendDir = 1;
            seqSampleAccum = 0.0;
            seqTiedVoiceIdx = -1;
        }
    }

    int noteOn (int midiNote, float velocityNorm, bool isSeq = false,
                bool slide = false, bool accent = false, float cutoffLock = 0.0f,
                float slideTimeSec = 0.065f) noexcept
    {
        const float targetFreq = midiToFreq (static_cast<float> (midiNote));
        const bool isMono = patch.master.mono;
        const bool globalLegato = patch.master.legato;

        if (isMono || globalLegato || slide)
        {
            Voice* existing = nullptr;
            if (isSeq && seqTiedVoiceIdx >= 0 && seqTiedVoiceIdx < kMaxVoices)
            {
                auto& candidate = voices[static_cast<size_t> (seqTiedVoiceIdx)];
                if (candidate.active)
                    existing = &candidate;
            }
            if (! existing)
            {
                for (auto& v : voices)
                {
                    if (! v.active || v.released) continue;
                    if (! isMono && v.isSeqVoice != isSeq) continue;
                    if (! existing || v.age > existing->age) existing = &v;
                }
            }
            if (! existing && isMono)
            {
                for (auto& v : voices)
                    if (v.active && (! existing || v.age > existing->age)) existing = &v;
            }

            if (existing)
            {
                const bool wasStillHeld = ! existing->released;
                const bool legatoActive = wasStillHeld && (slide || globalLegato || isMono);
                const bool skipEnv1 = wasStillHeld && (slide || (legatoActive && patch.env1.legato));
                const bool skipEnv2 = wasStillHeld && (slide || (legatoActive && patch.env2.legato));
                const bool skipPitch = wasStillHeld && (slide || (legatoActive && patch.pitchEnv.legato));

                existing->note = midiNote;
                existing->velocity = std::clamp (velocityNorm, 0.05f, 1.0f);
                existing->targetFreq = targetFreq;
                existing->stepGlideSec = slide ? std::clamp (slideTimeSec, 0.015f, 0.30f) : 0.0f;
                const float effGlide = (existing->stepGlideSec > 0.0f) ? existing->stepGlideSec : patch.master.glide;
                if (effGlide <= 0.002f)
                {
                    existing->currentFreq = targetFreq;
                    const float pLog = std::log2 (std::max (16.0f, targetFreq));
                    existing->glideStartPitch = pLog;
                    existing->glideTargetPitch = pLog;
                    existing->glideProgress = 1.0f;
                }
                else
                {
                    existing->glideStartPitch = std::log2 (std::max (16.0f, existing->currentFreq));
                    existing->glideTargetPitch = std::log2 (std::max (16.0f, targetFreq));
                    existing->glideProgress = 0.0f;
                }
                existing->cutoffLockOffset = cutoffLock;
                existing->accentBoost = accent ? 0.35f : 0.0f;
                existing->released = false;
                existing->isSeqVoice = isSeq;
                existing->seqGateSamples = 0;
                if (! skipEnv1)  existing->env1.trigger (false);
                if (! skipEnv2)  existing->env2.trigger (false);
                if (! skipPitch) existing->pitchEnv.trigger (false);
                lastMonoFreq = targetFreq;
                return static_cast<int> (existing - voices.data());
            }
        }

        Voice* target = nullptr;
        for (auto& v : voices)
            if (! v.active) { target = &v; break; }
        if (! target)
        {
            target = &voices[0];
            for (auto& v : voices)
                if ((v.released && ! target->released) || v.age < target->age)
                    target = &v;
        }

        const float stepGlide = slide ? std::clamp (slideTimeSec, 0.015f, 0.30f) : 0.0f;
        const float effGlide = (stepGlide > 0.0f) ? stepGlide : patch.master.glide;
        const bool shouldGlide = effGlide > 0.002f;

        target->active = true;
        target->released = false;
        target->isSeqVoice = isSeq;
        target->seqGateSamples = 0;
        target->note = midiNote;
        target->velocity = std::clamp (velocityNorm, 0.05f, 1.0f);
        target->targetFreq = targetFreq;
        const float initFreq = (shouldGlide && lastMonoFreq > 0.0f) ? lastMonoFreq : targetFreq;
        target->currentFreq = initFreq;
        target->glideStartPitch = std::log2 (std::max (16.0f, initFreq));
        target->glideTargetPitch = std::log2 (std::max (16.0f, targetFreq));
        target->glideProgress = (shouldGlide && std::abs (initFreq - targetFreq) > 0.05f) ? 0.0f : 1.0f;
        target->stepGlideSec = stepGlide;
        target->randomVal = nextRand();
        target->cutoffLockOffset = cutoffLock;
        target->accentBoost = accent ? 0.35f : 0.0f;
        target->age = ++voiceAgeCounter;
        target->elapsedSec = 0.0f;
        target->slopOsc1Cents = nextRand() * 13.0f;
        target->slopOsc2Cents = nextRand() * 13.0f;
        target->slopCutoffOct = nextRand() * 0.22f;
        target->slopPan = nextRand() * 0.22f;
        target->driftPhase1A = (nextRand() + 1.0f) * kPi;
        target->driftPhase1B = (nextRand() + 1.0f) * kPi;
        target->driftPhase2A = (nextRand() + 1.0f) * kPi;
        target->driftPhase2B = (nextRand() + 1.0f) * kPi;
        target->driftWalk1 = nextRand() * 0.4f;
        target->driftWalk2 = nextRand() * 0.4f;
        target->lfo1Offset = lfo1Phase;
        target->lfo2Offset = lfo2Phase;
        for (int i = 0; i < 5; ++i)
        {
            target->osc1Phase[i] = 0.0f;
            target->osc2Phase[i] = 0.0f;
        }
        target->osc1Noise[0].seed (rngState ^ 0x19a3u);
        target->osc1Noise[1].seed (rngState ^ 0x73d1u);
        target->osc2Noise[0].seed (rngState ^ 0x4b97u);
        target->osc2Noise[1].seed (rngState ^ 0x9c25u);
        target->filter.reset();
        target->env1.trigger (true);
        target->env2.trigger (true);
        target->pitchEnv.trigger (true);
        lastMonoFreq = targetFreq;
        return static_cast<int> (target - voices.data());
    }

    void noteOff (int midiNote, bool onlySeq = false) noexcept
    {
        for (auto& v : voices)
        {
            if (! v.active || v.released) continue;
            if (onlySeq && ! v.isSeqVoice) continue;
            if (v.note == midiNote)
            {
                v.released = true;
                v.seqGateSamples = 0;
                v.env1.release();
                v.env2.release();
                v.pitchEnv.release();
            }
        }
    }

    void releaseSeqVoices() noexcept
    {
        for (auto& v : voices)
        {
            if (v.active && v.isSeqVoice)
            {
                v.seqGateSamples = 0;
                if (! v.released)
                {
                    v.released = true;
                    v.env1.release();
                    v.env2.release();
                    v.pitchEnv.release();
                }
            }
        }
        seqTiedVoiceIdx = -1;
        seqCurrentStep = -1;
    }

    void setPitchBend (float val) noexcept { pitchBend = std::clamp (val, -1.0f, 1.0f); }
    void setModWheel (float val) noexcept { modWheel = std::clamp (val, 0.0f, 1.0f); }

    void processBlock (float* outL, float* outR, int numSamples,
                       double hostBpm, bool hostPlaying, bool hasHostClock) noexcept
    {
        const float activeBpm = (hasHostClock && (seq.hostSync || patch.master.delaySync))
            ? static_cast<float> (std::clamp (hostBpm, 40.0, 240.0))
            : seq.bpm;

        const bool seqShouldRun = seq.hostSync ? (hasHostClock && hostPlaying) : manualPlaying;
        if (wasSeqRunning && ! seqShouldRun)
            releaseSeqVoices();
        wasSeqRunning = seqShouldRun;

        const double stepSamples = std::max (256.0, (60.0 / activeBpm) * seq.stepBeats * sr);
        float blockSqL = 0.0f, blockSqR = 0.0f;
        float blockPeakL = 0.0f, blockPeakR = 0.0f;

        for (int s = 0; s < numSamples; ++s)
        {
            // Sample-accurate internal / DAW-synced step sequencer
            if (seqShouldRun)
            {
                if (seqSampleAccum <= 0.0)
                {
                    triggerCurrentSeqStep (stepSamples);
                    seqSampleAccum += stepSamples;
                }
                seqSampleAccum -= 1.0;
            }

            // Advance global LFOs
            const float dt = 1.0f / sr;
            const float lfo1Hz = patch.lfo1.sync
                ? (activeBpm / 60.0f) / std::max (0.0625f, patch.lfo1.syncBeats)
                : patch.lfo1.rate;
            const float lfo2Hz = patch.lfo2.sync
                ? (activeBpm / 60.0f) / std::max (0.0625f, patch.lfo2.syncBeats)
                : patch.lfo2.rate;

            const float prevP1 = lfo1Phase;
            const float prevP2 = lfo2Phase;
            lfo1Phase = std::fmod (lfo1Phase + std::clamp (lfo1Hz, 0.03f, 45.0f) * dt, 1.0f);
            lfo2Phase = std::fmod (lfo2Phase + std::clamp (lfo2Hz, 0.03f, 45.0f) * dt, 1.0f);
            if (lfo1Phase < prevP1) lfo1Sh = nextRand();
            if (lfo2Phase < prevP2) lfo2Sh = nextRand();

            const float gLfo1 = evalLfo (patch.lfo1.waveform, lfo1Phase, lfo1Sh) * patch.lfo1.depth;
            const float gLfo2 = evalLfo (patch.lfo2.waveform, lfo2Phase, lfo2Sh) * patch.lfo2.depth;

            float sumL = 0.0f;
            float sumR = 0.0f;
            int activeCount = 0;
            float dispDrift1 = 0.0f, dispDrift2 = 0.0f;
            std::array<float, 8> slotOut {};

            for (int vIdx = 0; vIdx < kMaxVoices; ++vIdx)
            {
                auto& v = voices[static_cast<size_t> (vIdx)];
                if (! v.active) continue;
                if (v.seqGateSamples > 0)
                {
                    if (--v.seqGateSamples == 0 && ! v.released)
                    {
                        v.released = true;
                        v.env1.release();
                        v.env2.release();
                        v.pitchEnv.release();
                    }
                }
                const float env1Val = v.env1.process (patch.env1, sr);
                if (! v.env1.isActive())
                {
                    v.active = false;
                    v.seqGateSamples = 0;
                    if (seqTiedVoiceIdx == vIdx) seqTiedVoiceIdx = -1;
                    continue;
                }
                ++activeCount;
                const float env2Val = v.env2.process (patch.env2, sr);
                const float pitchEnvVal = v.pitchEnv.process (patch.pitchEnv, sr);
                v.elapsedSec += dt;

                const float activeGlide = (v.stepGlideSec > 0.0f) ? v.stepGlideSec : patch.master.glide;
                if (activeGlide <= 0.002f || v.glideProgress >= 1.0f)
                {
                    v.currentFreq = v.targetFreq;
                    v.glideProgress = 1.0f;
                }
                else
                {
                    v.glideProgress = std::min (1.0f, v.glideProgress + dt / activeGlide);
                    const float u = v.glideProgress;
                    const float shaped = (1.0f - std::exp (-4.5f * u)) / (1.0f - std::exp (-4.5f));
                    const float pitch = v.glideStartPitch + (v.glideTargetPitch - v.glideStartPitch) * shaped;
                    v.currentFreq = std::pow (2.0f, pitch);
                }

                const float fade1 = (patch.lfo1.fadeIn > 0.01f) ? std::min (1.0f, v.elapsedSec / patch.lfo1.fadeIn) : 1.0f;
                const float fade2 = (patch.lfo2.fadeIn > 0.01f) ? std::min (1.0f, v.elapsedSec / patch.lfo2.fadeIn) : 1.0f;
                const float p1 = patch.lfo1.retrigger ? std::fmod (lfo1Phase - v.lfo1Offset + 1.0f, 1.0f) : lfo1Phase;
                const float p2 = patch.lfo2.retrigger ? std::fmod (lfo2Phase - v.lfo2Offset + 1.0f, 1.0f) : lfo2Phase;
                const float rawLfo1 = evalLfo (patch.lfo1.waveform, p1, lfo1Sh) * fade1;
                const float rawLfo2 = evalLfo (patch.lfo2.waveform, p2, lfo2Sh) * fade2;
                const float vLfo1 = rawLfo1 * patch.lfo1.depth;
                const float vLfo2 = rawLfo2 * patch.lfo2.depth;

                v.driftPhase1A += dt * 0.43f; if (v.driftPhase1A > kTwoPi) v.driftPhase1A -= kTwoPi;
                v.driftPhase1B += dt * 1.19f; if (v.driftPhase1B > kTwoPi) v.driftPhase1B -= kTwoPi;
                v.driftPhase2A += dt * 0.37f; if (v.driftPhase2A > kTwoPi) v.driftPhase2A -= kTwoPi;
                v.driftPhase2B += dt * 1.31f; if (v.driftPhase2B > kTwoPi) v.driftPhase2B -= kTwoPi;
                v.driftWalk1 = std::clamp (v.driftWalk1 + (-v.driftWalk1 * 0.45f + nextRand() * 0.45f) * dt, -1.0f, 1.0f);
                v.driftWalk2 = std::clamp (v.driftWalk2 + (-v.driftWalk2 * 0.45f + nextRand() * 0.45f) * dt, -1.0f, 1.0f);

                const float rawD1 = std::sin (v.driftPhase1A) * 0.45f + std::sin (v.driftPhase1B) * 0.25f + v.driftWalk1 * 0.45f;
                const float rawD2 = std::sin (v.driftPhase2A) * 0.45f + std::sin (v.driftPhase2B) * 0.25f + v.driftWalk2 * 0.45f;
                const float driftCv = (rawD1 + rawD2) * 0.5f;
                const float keytrack = (static_cast<float> (v.note) - 60.0f) / 36.0f;

                float modO1P = 0, modO2P = 0, modO1Pw = 0, modO2Pw = 0, modO1L = 0, modO2L = 0, modO1Sp = 0, modO2Sp = 0;
                float modRm = 0, modCutOct = 0, modRes = 0, modMorph = 0, modDrv = 0, modAmp = 0, modDrift = 0, modPan = 0;

                for (int i = 0; i < 8; ++i)
                {
                    const auto& slot = patch.modMatrix[static_cast<size_t> (i)];
                    if (! slot.enabled || slot.source == 0 || slot.destination == 0 || slot.amount == 0.0f) continue;
                    float src = 0.0f;
                    switch (slot.source)
                    {
                        case 1: src = vLfo1; break;
                        case 2: src = vLfo2; break;
                        case 3: src = env1Val; break;
                        case 4: src = env2Val; break;
                        case 5: src = pitchEnvVal; break;
                        case 6: src = v.velocity; break;
                        case 7: src = keytrack; break;
                        case 8: src = modWheel; break;
                        case 9: src = driftCv; break;
                        case 10: src = v.randomVal; break;
                        default: break;
                    }
                    const float out = src * (slot.amount / 100.0f);
                    slotOut[static_cast<size_t> (i)] = std::clamp (out, -1.0f, 1.0f);
                    switch (slot.destination)
                    {
                        case 1: modO1P += out * 12.0f; break;
                        case 2: modO2P += out * 12.0f; break;
                        case 3: modO1P += out * 12.0f; modO2P += out * 12.0f; break;
                        case 4: modO1L += out; break;
                        case 5: modO2L += out; break;
                        case 6: modO1Sp += out * 100.0f; break;
                        case 7: modO2Sp += out * 100.0f; break;
                        case 8: modRm += out; break;
                        case 9: modCutOct += out * 4.5f; break;
                        case 10: modRes += out * 0.85f; break;
                        case 11: modMorph += out * 3.0f; break;
                        case 12: modDrv += out * 60.0f; break;
                        case 13: modAmp += out; break;
                        case 16: modDrift += out * 100.0f; break;
                        case 17: modPan += out; break;
                        case 18: modO1Pw += out * 45.0f; break;
                        case 19: modO2Pw += out * 45.0f; break;
                        case 20: modO1Pw += out * 45.0f; modO2Pw += out * 45.0f; break;
                        default: break;
                    }
                }

                const float effDrift = std::clamp ((patch.master.analogDrift + modDrift) / 100.0f, 0.0f, 1.35f);
                const float dCents1 = (rawD1 * 21.0f + v.slopOsc1Cents) * effDrift;
                const float dCents2 = (rawD2 * 21.0f + v.slopOsc2Cents) * effDrift;
                dispDrift1 = dCents1;
                dispDrift2 = dCents2;

                const float pe1 = (patch.pitchEnv.target == PitchTarget::Both || patch.pitchEnv.target == PitchTarget::Osc1)
                    ? pitchEnvVal * patch.pitchEnv.amount : 0.0f;
                const float pe2 = (patch.pitchEnv.target == PitchTarget::Both || patch.pitchEnv.target == PitchTarget::Osc2)
                    ? pitchEnvVal * patch.pitchEnv.amount : 0.0f;

                const float s1 = patch.osc1.octave * 12.0f + patch.osc1.semitone + pitchBend * 2.0f + pe1 + modO1P + (patch.osc1.fine + dCents1) / 100.0f;
                const float s2 = patch.osc2.octave * 12.0f + patch.osc2.semitone + pitchBend * 2.0f + pe2 + modO2P + (patch.osc2.fine + dCents2) / 100.0f;
                const float f1 = std::clamp (v.currentFreq * std::pow (2.0f, s1 / 12.0f), 16.0f, 18000.0f);
                const float f2 = std::clamp (v.currentFreq * std::pow (2.0f, s2 / 12.0f), 16.0f, 18000.0f);

                const float pwmSrc1 = (patch.osc1.pwmSource == 1) ? rawLfo2 : rawLfo1;
                const float pwmSrc2 = (patch.osc2.pwmSource == 0) ? rawLfo1 : rawLfo2;
                const float pw1 = std::clamp ((patch.osc1.pulseWidth + pwmSrc1 * (patch.osc1.pwmDepth * 0.44f) + modO1Pw) / 100.0f, 0.05f, 0.95f);
                const float pw2 = std::clamp ((patch.osc2.pulseWidth + pwmSrc2 * (patch.osc2.pwmDepth * 0.44f) + modO2Pw) / 100.0f, 0.05f, 0.95f);

                float o1L = 0, o1R = 0, o2L = 0, o2R = 0;
                renderOscBank (v.osc1Phase, v.osc1Noise, patch.osc1, f1, std::clamp (patch.osc1.spread + modO1Sp, 0.0f, 100.0f), effDrift, pw1, o1L, o1R);
                renderOscBank (v.osc2Phase, v.osc2Noise, patch.osc2, f2, std::clamp (patch.osc2.spread + modO2Sp, 0.0f, 100.0f), effDrift, pw2, o2L, o2R);

                const float l1 = std::clamp (patch.osc1.level + modO1L, 0.0f, 1.2f) * 0.5f;
                const float l2 = std::clamp (patch.osc2.level + modO2L, 0.0f, 1.2f) * 0.5f;
                const float rm = std::clamp (patch.master.ringModMix + modRm, 0.0f, 1.2f) * 0.9f;

                float fltL = o1L * l1 + o2L * l2 + (o1L * o2L) * rm;
                float fltR = o1R * l1 + o2R * l2 + (o1R * o2R) * rm;

                const float env2Oct = env2Val * (patch.filter.env2Amount / 100.0f) * 5.2f;
                const float ktOct = ((static_cast<float> (v.note) - 60.0f) / 12.0f) * (patch.filter.keytrack / 100.0f);
                const float dCutOct = (v.slopCutoffOct + rawD1 * 0.14f) * effDrift;
                const float finalCut = std::clamp (patch.filter.cutoff * std::pow (2.0f, env2Oct + ktOct + dCutOct + v.cutoffLockOffset * 4.0f + v.accentBoost * 2.2f * env2Val + modCutOct), 20.0f, 20000.0f);
                const float finalRes = std::clamp (patch.filter.resonance + modRes + (v.accentBoost > 0.0f ? 0.14f : 0.0f), 0.0f, 1.0f);
                const float finalMorph = std::clamp (patch.filter.morph + modMorph, 0.0f, 3.0f);
                const float finalDrv = std::clamp (patch.filter.drive + modDrv, 0.0f, 100.0f) / 100.0f;

                v.filter.processStereo (fltL, fltR, finalCut, finalRes, finalMorph,
                                        patch.filter.type, finalDrv, effDrift, rawD1, rawD2, sr);

                const float amp = env1Val * v.velocity * (v.accentBoost > 0.0f ? 1.25f : 1.0f)
                                * std::clamp ((1.0f + modAmp * 0.85f) * (1.0f + rawD2 * 0.045f * effDrift), 0.0f, 1.5f);
                const float pan = std::clamp (modPan + v.slopPan * effDrift, -1.0f, 1.0f);
                const float panL = std::cos ((pan + 1.0f) * 0.25f * kPi);
                const float panR = std::sin ((pan + 1.0f) * 0.25f * kPi);

                sumL += fltL * amp * panL * 0.58f;
                sumR += fltR * amp * panR * 0.58f;
            }

            // Stereo Juno-inspired Chorus
            chorusPhase = std::fmod (chorusPhase + 0.55f * dt, 1.0f);
            const float cMod = std::sin (chorusPhase * kTwoPi);
            chorusBufL[chorusIdx] = sumL;
            chorusBufR[chorusIdx] = sumR;
            const float dL = readDelay (chorusBufL, chorusIdx, (0.015f + cMod * 0.0038f) * sr);
            const float dR = readDelay (chorusBufR, chorusIdx, (0.021f - cMod * 0.0038f) * sr);
            chorusIdx = (chorusIdx + 1) & (kChorusSize - 1);

            const float cDry = 1.0f - patch.master.chorusMix * 0.35f;
            const float cWet = patch.master.chorusMix * 0.65f;
            float sigL = sumL * cDry + dL * cWet;
            float sigR = sumR * cDry + dR * cWet;

            // Warm Tape-Filtered Tempo-Synced Delay
            float targetDelSec = patch.master.delayTime;
            if (patch.master.delaySync)
                targetDelSec = (60.0f / activeBpm) * patch.master.delaySyncBeats;
            const float delSamples = std::clamp (targetDelSec, 0.04f, 1.45f) * sr;
            const float tapL = readDelay (delayBufL, delayIdx, delSamples);
            const float tapR = readDelay (delayBufR, delayIdx, delSamples);
            delayLpL += 0.22f * (tapL - delayLpL);
            delayLpR += 0.22f * (tapR - delayLpR);
            const float fb = std::clamp (patch.master.delayFeedback, 0.0f, 0.84f);
            delayBufL[delayIdx] = sigL + delayLpL * fb;
            delayBufR[delayIdx] = sigR + delayLpR * fb;
            delayIdx = (delayIdx + 1) & (kDelaySize - 1);

            sigL += delayLpL * patch.master.delayMix;
            sigR += delayLpR * patch.master.delayMix;

            // Master Volume + Soft Analog Limiter + Click-Free Preset-Switch Flush
            if (flushState == 1)
            {
                const float step = 1.0f / std::max (1.0f, 0.004f * sr);
                flushGain = std::max (0.0f, flushGain - step);
                if (flushGain <= 0.0f)
                {
                    for (auto& v : voices)
                    {
                        v.active = false;
                        v.released = true;
                        v.seqGateSamples = 0;
                        v.filter.reset();
                    }
                    chorusBufL.fill (0.0f);
                    chorusBufR.fill (0.0f);
                    delayBufL.fill (0.0f);
                    delayBufR.fill (0.0f);
                    delayLpL = delayLpR = 0.0f;
                    seqTiedVoiceIdx = -1;
                    lastMonoFreq = 0.0f;
                    flushState = 2;
                }
            }
            else if (flushState == 2)
            {
                const float step = 1.0f / std::max (1.0f, 0.004f * sr);
                flushGain = std::min (1.0f, flushGain + step);
                if (flushGain >= 1.0f)
                    flushState = 0;
            }

            const float masterVol = patch.master.volume * 0.85f * flushGain;
            const float finalL = fastTanh (sigL * masterVol);
            const float finalR = fastTanh (sigR * masterVol);
            outL[s] = finalL;
            outR[s] = finalR;
            const float absL = std::abs (finalL);
            const float absR = std::abs (finalR);
            blockSqL += finalL * finalL;
            blockSqR += finalR * finalR;
            if (absL > blockPeakL) blockPeakL = absL;
            if (absR > blockPeakR) blockPeakR = absR;

            if (s == numSamples - 1)
            {
                const float invN = 1.0f / static_cast<float> (std::max (1, numSamples));
                const float rmsL = std::sqrt (blockSqL * invN);
                const float rmsR = std::sqrt (blockSqR * invN);
                telemetry.lfo1Value = gLfo1;
                telemetry.lfo2Value = gLfo2;
                telemetry.driftCentsOsc1 = dispDrift1;
                telemetry.driftCentsOsc2 = dispDrift2;
                telemetry.driftWarmth = patch.master.analogDrift / 100.0f;
                telemetry.activeVoices = activeCount;
                telemetry.slotOutputs = slotOut;
                telemetry.levelL = std::min (1.5f, rmsL * 0.92f + blockPeakL * 0.35f);
                telemetry.levelR = std::min (1.5f, rmsR * 0.92f + blockPeakR * 0.35f);
                telemetry.bpm = activeBpm;
                telemetry.hostPlaying = seqShouldRun;
                telemetry.hostClockLocked = hasHostClock;
                telemetry.currentStep = seqShouldRun ? seqCurrentStep : -1;
            }
        }
    }

    TelemetrySnapshot getTelemetry() const noexcept { return telemetry; }

private:
    static constexpr int kChorusSize = 8192;
    static constexpr int kDelaySize = 131072; // ~2.7s @ 48kHz

    float nextRand() noexcept
    {
        rngState = rngState * 1664525u + 1013904223u;
        return static_cast<float> (rngState) / 2147483648.0f - 1.0f;
    }

    static float evalLfo (LfoWave w, float p, float sh) noexcept
    {
        switch (w)
        {
            case LfoWave::Sine:     return std::sin (p * kTwoPi);
            case LfoWave::Triangle: return p < 0.25f ? p * 4.0f : (p < 0.75f ? 2.0f - p * 4.0f : p * 4.0f - 4.0f);
            case LfoWave::Saw:      return 1.0f - p * 2.0f;
            case LfoWave::Square:   return p < 0.5f ? 1.0f : -1.0f;
            case LfoWave::Random:   return sh;
        }
        return 0.0f;
    }

    inline float evalSingleWave (OscWave w, float phase, float dt, float pulseWidth = 0.5f) const noexcept
    {
        if (w == OscWave::Sine)
            return std::sin (phase * kTwoPi);
        if (w == OscWave::Square)
        {
            const float pw = std::clamp (pulseWidth, 0.05f, 0.95f);
            float v = phase < pw ? 1.0f : -1.0f;
            v += polyBlep (phase, dt);
            float fall = phase - pw;
            if (fall < 0.0f) fall += 1.0f;
            v -= polyBlep (fall, dt);
            v -= (2.0f * pw - 1.0f);
            return v;
        }
        float v = 2.0f * phase - 1.0f;
        v -= polyBlep (phase, dt);
        return v;
    }

    inline void renderOscBank (float* phases, NoiseOscState* noiseSt, const OscSettings& osc, float baseFreq,
                               float spreadPct, float drift, float pulseWidth, float& outL, float& outR) const noexcept
    {
        const float spreadNorm = std::clamp (spreadPct / 100.0f, 0.0f, 1.0f);
        if (osc.waveform == OscWave::Noise)
        {
            if (osc.unison)
            {
                const float detCents = 4.0f + spreadNorm * 40.0f;
                const float panW = 0.22f + spreadNorm * 0.72f;
                const float sL = noiseSt[0].nextSample (osc.noiseType, baseFreq * std::pow (2.0f, -detCents / 1200.0f), sr) * 0.72f;
                const float sR = noiseSt[1].nextSample (osc.noiseType, baseFreq * std::pow (2.0f,  detCents / 1200.0f), sr) * 0.72f;
                outL = sL * (0.5f + panW * 0.5f) + sR * (0.5f - panW * 0.5f);
                outR = sL * (0.5f - panW * 0.5f) + sR * (0.5f + panW * 0.5f);
            }
            else
            {
                const float s = noiseSt[0].nextSample (osc.noiseType, baseFreq, sr) * 0.92f;
                outL = s;
                outR = s;
            }
            return;
        }
        if (osc.waveform == OscWave::Supersaw)
        {
            static constexpr float ratios[5] { -1.0f, -0.44f, 0.0f, 0.44f, 1.0f };
            const float spreadCents = spreadNorm * (osc.unison ? 66.0f : 48.0f);
            const float panW = osc.unison ? (0.45f + spreadNorm * 0.5f) : (0.35f + spreadNorm * 0.4f);
            float l = 0.0f, r = 0.0f;
            for (int i = 0; i < 5; ++i)
            {
                const float det = ratios[i] * spreadCents + (i - 2) * drift * 2.4f;
                const float freq = baseFreq * std::pow (2.0f, det / 1200.0f);
                const float dt = std::min (0.45f, freq / sr);
                phases[i] += dt;
                if (phases[i] >= 1.0f) phases[i] -= 1.0f;
                const float sample = evalSingleWave (OscWave::Saw, phases[i], dt);
                if (i < 2)      { l += sample * (0.5f + panW * 0.5f) * 0.30f; r += sample * (0.5f - panW * 0.5f) * 0.30f; }
                else if (i > 2) { l += sample * (0.5f - panW * 0.5f) * 0.30f; r += sample * (0.5f + panW * 0.5f) * 0.30f; }
                else            { l += sample * 0.45f; r += sample * 0.45f; }
            }
            outL = l;
            outR = r;
        }
        else if (osc.unison)
        {
            const float uniCents = 2.5f + spreadNorm * 37.5f + drift * 4.2f;
            const float panW = 0.14f + spreadNorm * 0.74f;
            const float fL = baseFreq * std::pow (2.0f, -uniCents / 1200.0f);
            const float fR = baseFreq * std::pow (2.0f,  uniCents / 1200.0f);
            const float dtL = std::min (0.45f, fL / sr);
            const float dtR = std::min (0.45f, fR / sr);
            phases[0] += dtL; if (phases[0] >= 1.0f) phases[0] -= 1.0f;
            phases[1] += dtR; if (phases[1] >= 1.0f) phases[1] -= 1.0f;
            const float pwL = std::clamp (pulseWidth + drift * 0.022f, 0.05f, 0.95f);
            const float pwR = std::clamp (pulseWidth - drift * 0.018f, 0.05f, 0.95f);
            const float sL = evalSingleWave (osc.waveform, phases[0], dtL, pwL) * 0.62f;
            const float sR = evalSingleWave (osc.waveform, phases[1], dtR, pwR) * 0.62f;
            outL = sL * (0.5f + panW * 0.5f) + sR * (0.5f - panW * 0.5f);
            outR = sL * (0.5f - panW * 0.5f) + sR * (0.5f + panW * 0.5f);
        }
        else
        {
            const float dt = std::min (0.45f, baseFreq / sr);
            phases[0] += dt; if (phases[0] >= 1.0f) phases[0] -= 1.0f;
            const float effPw = std::clamp (pulseWidth + drift * 0.025f, 0.05f, 0.95f);
            const float s = evalSingleWave (osc.waveform, phases[0], dt, effPw) * 0.85f;
            outL = s;
            outR = s;
        }
    }

    template <size_t N>
    static float readDelay (const std::array<float, N>& buf, int writeIdx, float delaySamples) noexcept
    {
        float readPos = static_cast<float> (writeIdx) - delaySamples;
        while (readPos < 0.0f) readPos += static_cast<float> (N);
        const int i0 = static_cast<int> (readPos) & static_cast<int> (N - 1);
        const int i1 = (i0 + 1) & static_cast<int> (N - 1);
        const float frac = readPos - std::floor (readPos);
        return buf[static_cast<size_t> (i0)] + frac * (buf[static_cast<size_t> (i1)] - buf[static_cast<size_t> (i0)]);
    }

    void triggerCurrentSeqStep (double stepSamples) noexcept
    {
        const int len = std::clamp (seq.length, 1, 16);
        const int idx = std::clamp (seqStepCursor, 0, len - 1);
        seqCurrentStep = idx;
        const auto& step = seq.steps[static_cast<size_t> (idx)];

        const int prevTied = seqTiedVoiceIdx;
        if (step.active && (step.probability >= 100 || (nextRand() * 0.5f + 0.5f) * 100.0f <= step.probability))
        {
            int nextIdx = -1;
            if (len == 1) nextIdx = 0;
            else if (seq.direction == 0) nextIdx = (idx + 1) % len;
            else if (seq.direction == 1) nextIdx = (idx - 1 + len) % len;
            else if (seq.direction == 2)
            {
                int n = idx + seqPendDir;
                if (n >= len) n = len - 2;
                else if (n < 0) n = 1;
                nextIdx = std::clamp (n, 0, len - 1);
            }
            const bool nextStepSlides = (nextIdx >= 0)
                && seq.steps[static_cast<size_t> (nextIdx)].active
                && seq.steps[static_cast<size_t> (nextIdx)].slide
                && seq.steps[static_cast<size_t> (nextIdx)].probability >= 100;

            const int finalNote = std::clamp (step.note + seq.transpose, 12, 108);
            const int vIdx = noteOn (finalNote, static_cast<float> (step.velocity) / 127.0f,
                                     true, step.slide, step.accent, step.cutoffOffset / 100.0f,
                                     step.slideTime);

            // Release any previously tied voice that was NOT reused (e.g. Poly mode non-slide step)
            if (prevTied >= 0 && prevTied < kMaxVoices && prevTied != vIdx)
            {
                auto& prevV = voices[static_cast<size_t> (prevTied)];
                prevV.seqGateSamples = 0;
                if (prevV.active && ! prevV.released)
                {
                    prevV.released = true;
                    prevV.env1.release();
                    prevV.env2.release();
                    prevV.pitchEnv.release();
                }
            }

            if (step.tie || nextStepSlides)
            {
                voices[static_cast<size_t> (vIdx)].seqGateSamples = 0;
                seqTiedVoiceIdx = vIdx;
            }
            else
            {
                voices[static_cast<size_t> (vIdx)].seqGateSamples =
                    std::max (1, static_cast<int> (stepSamples * std::clamp (step.gate, 0.12f, 0.96f)));
                seqTiedVoiceIdx = -1;
            }
        }
        else
        {
            if (prevTied >= 0 && prevTied < kMaxVoices)
            {
                auto& prevV = voices[static_cast<size_t> (prevTied)];
                prevV.seqGateSamples = 0;
                if (prevV.active && ! prevV.released)
                {
                    prevV.released = true;
                    prevV.env1.release();
                    prevV.env2.release();
                    prevV.pitchEnv.release();
                }
            }
            seqTiedVoiceIdx = -1;
        }

        if (len > 1)
        {
            if (seq.direction == 0)      seqStepCursor = (seqStepCursor + 1) % len;
            else if (seq.direction == 1) seqStepCursor = (seqStepCursor - 1 + len) % len;
            else if (seq.direction == 2)
            {
                seqStepCursor += seqPendDir;
                if (seqStepCursor >= len) { seqPendDir = -1; seqStepCursor = len - 2; }
                else if (seqStepCursor < 0) { seqPendDir = 1; seqStepCursor = 1; }
            }
            else
            {
                seqStepCursor = static_cast<int> ((nextRand() * 0.5f + 0.5f) * len) % len;
            }
        }
    }

    float sr = 48000.0f;
    uint32_t rngState = 1;
    uint64_t voiceAgeCounter = 0;
    float pitchBend = 0.0f;
    float modWheel = 0.0f;
    float lastMonoFreq = 0.0f;
    float lfo1Phase = 0.0f, lfo2Phase = 0.0f;
    float lfo1Sh = 0.0f, lfo2Sh = 0.0f;

    PatchState patch;
    SequencerState seq;
    std::array<Voice, kMaxVoices> voices;

    bool manualPlaying = false;
    bool wasSeqRunning = false;
    int seqStepCursor = 0;
    int seqPendDir = 1;
    int seqCurrentStep = -1;
    int seqTiedVoiceIdx = -1;
    double seqSampleAccum = 0.0;
    int flushState = 0;
    float flushGain = 1.0f;

    std::array<float, kChorusSize> chorusBufL {};
    std::array<float, kChorusSize> chorusBufR {};
    int chorusIdx = 0;
    float chorusPhase = 0.0f;

    std::array<float, kDelaySize> delayBufL {};
    std::array<float, kDelaySize> delayBufR {};
    int delayIdx = 0;
    float delayLpL = 0.0f, delayLpR = 0.0f;

    TelemetrySnapshot telemetry;
};

} // namespace mathmatrix
