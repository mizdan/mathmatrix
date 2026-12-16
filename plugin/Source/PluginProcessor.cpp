#include "PluginProcessor.h"
#include "PluginEditor.h"

namespace
{
mathmatrix::OscWave parseWave (const juce::String& s)
{
    if (s == "sine")     return mathmatrix::OscWave::Sine;
    if (s == "square")   return mathmatrix::OscWave::Square;
    if (s == "supersaw") return mathmatrix::OscWave::Supersaw;
    if (s == "noise")    return mathmatrix::OscWave::Noise;
    return mathmatrix::OscWave::Saw;
}

mathmatrix::NoiseColor parseNoiseColor (const juce::String& s)
{
    if (s == "pink")     return mathmatrix::NoiseColor::Pink;
    if (s == "brown")    return mathmatrix::NoiseColor::Brown;
    if (s == "metallic") return mathmatrix::NoiseColor::Metallic;
    return mathmatrix::NoiseColor::White;
}

mathmatrix::FilterTopo parseFilterTopo (const juce::String& s)
{
    if (s == "svf")  return mathmatrix::FilterTopo::SVF;
    if (s == "dual") return mathmatrix::FilterTopo::Dual;
    return mathmatrix::FilterTopo::Ladder;
}

mathmatrix::LfoWave parseLfoWave (const juce::String& s)
{
    if (s == "triangle") return mathmatrix::LfoWave::Triangle;
    if (s == "sawtooth") return mathmatrix::LfoWave::Saw;
    if (s == "square")   return mathmatrix::LfoWave::Square;
    if (s == "random")   return mathmatrix::LfoWave::Random;
    return mathmatrix::LfoWave::Sine;
}

float parseDivisionBeats (const juce::String& s)
{
    if (s == "1/1")   return 4.0f;
    if (s == "1/2")   return 2.0f;
    if (s == "1/4D")  return 1.5f;
    if (s == "1/4")   return 1.0f;
    if (s == "1/8D")  return 0.75f;
    if (s == "1/8")   return 0.5f;
    if (s == "1/8T")  return 1.0f / 3.0f;
    if (s == "1/16")  return 0.25f;
    if (s == "1/16T") return 1.0f / 6.0f;
    if (s == "1/32")  return 0.125f;
    return 0.5f;
}

int parseModSource (const juce::String& s)
{
    if (s == "lfo1")     return 1;
    if (s == "lfo2")     return 2;
    if (s == "env1")     return 3;
    if (s == "env2")     return 4;
    if (s == "pitchEnv") return 5;
    if (s == "velocity") return 6;
    if (s == "keytrack") return 7;
    if (s == "modWheel") return 8;
    if (s == "drift")    return 9;
    if (s == "random")   return 10;
    return 0;
}

int parseModDest (const juce::String& s)
{
    if (s == "osc1Pitch")   return 1;
    if (s == "osc2Pitch")   return 2;
    if (s == "bothPitch")   return 3;
    if (s == "osc1Level")   return 4;
    if (s == "osc2Level")   return 5;
    if (s == "osc1Spread")  return 6;
    if (s == "osc2Spread")  return 7;
    if (s == "ringMod")     return 8;
    if (s == "cutoff")      return 9;
    if (s == "resonance")   return 10;
    if (s == "filterMorph") return 11;
    if (s == "drive")       return 12;
    if (s == "ampLevel")    return 13;
    if (s == "lfo1Rate")    return 14;
    if (s == "lfo2Rate")    return 15;
    if (s == "drift")       return 16;
    if (s == "pan")         return 17;
    if (s == "osc1Pw")      return 18;
    if (s == "osc2Pw")      return 19;
    if (s == "bothPw")      return 20;
    return 0;
}

float propF (const juce::var& obj, const juce::Identifier& key, float fallback)
{
    if (auto* d = obj.getDynamicObject())
        if (d->hasProperty (key))
            return static_cast<float> (d->getProperty (key));
    return fallback;
}

int propI (const juce::var& obj, const juce::Identifier& key, int fallback)
{
    if (auto* d = obj.getDynamicObject())
        if (d->hasProperty (key))
            return static_cast<int> (d->getProperty (key));
    return fallback;
}

bool propB (const juce::var& obj, const juce::Identifier& key, bool fallback)
{
    if (auto* d = obj.getDynamicObject())
        if (d->hasProperty (key))
            return static_cast<bool> (d->getProperty (key));
    return fallback;
}

juce::String propS (const juce::var& obj, const juce::Identifier& key, const juce::String& fallback)
{
    if (auto* d = obj.getDynamicObject())
        if (d->hasProperty (key))
            return d->getProperty (key).toString();
    return fallback;
}
} // namespace

MathMatrixAudioProcessor::MathMatrixAudioProcessor()
    : AudioProcessor (BusesProperties().withOutput ("Output", juce::AudioChannelSet::stereo(), true))
{
    uiMidiQueue.reserve (64);
}

void MathMatrixAudioProcessor::prepareToPlay (double sampleRate, int)
{
    const juce::SpinLock::ScopedLockType lock (stateLock);
    engine.prepare (sampleRate);
}

void MathMatrixAudioProcessor::releaseResources() {}

bool MathMatrixAudioProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    return layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo();
}

void MathMatrixAudioProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages)
{
    juce::ScopedNoDenormals noDenormals;
    buffer.clear();

    // Pull DAW Host Tempo & Transport from AudioPlayHead (Sample-accurate Host Sync!)
    double hostBpm = lastBpm;
    bool hostPlaying = false;
    bool hasHostClock = false;
    if (auto* playHead = getPlayHead())
    {
        if (const auto pos = playHead->getPosition())
        {
            if (const auto bpmOpt = pos->getBpm())
            {
                hostBpm = *bpmOpt;
                hasHostClock = true;
            }
            hostPlaying = pos->getIsPlaying();
        }
    }

    const juce::SpinLock::ScopedLockType lock (stateLock);

    // Drain any UI QWERTY note triggers
    {
        const juce::SpinLock::ScopedLockType mLock (midiQueueLock);
        for (const auto& ev : uiMidiQueue)
        {
            if (ev.isOn) engine.noteOn (ev.note, static_cast<float> (ev.velocity) / 127.0f);
            else         engine.noteOff (ev.note);
        }
        uiMidiQueue.clear();
    }

    // Handle incoming DAW MIDI events
    for (const auto meta : midiMessages)
    {
        const auto msg = meta.getMessage();
        if (msg.isNoteOn())
            engine.noteOn (msg.getNoteNumber(), msg.getFloatVelocity());
        else if (msg.isNoteOff())
            engine.noteOff (msg.getNoteNumber());
        else if (msg.isPitchWheel())
            engine.setPitchBend ((static_cast<float> (msg.getPitchWheelValue()) - 8192.0f) / 8192.0f);
        else if (msg.isControllerOfType (1))
            engine.setModWheel (static_cast<float> (msg.getControllerValue()) / 127.0f);
        else if (msg.isAllNotesOff() || msg.isAllSoundOff())
            engine.allNotesOff();
    }

    auto* outL = buffer.getWritePointer (0);
    auto* outR = buffer.getNumChannels() > 1 ? buffer.getWritePointer (1) : outL;
    engine.processBlock (outL, outR, buffer.getNumSamples(), hostBpm, hostPlaying, hasHostClock);
}

mathmatrix::PatchState MathMatrixAudioProcessor::parsePatchVar (const juce::var& v)
{
    mathmatrix::PatchState p;
    auto parseOsc = [] (const juce::var& o, int defaultPwmSrc)
    {
        mathmatrix::OscSettings r;
        r.waveform   = parseWave (propS (o, "waveform", "sawtooth"));
        r.noiseType  = parseNoiseColor (propS (o, "noiseType", "white"));
        r.pulseWidth = propF (o, "pulseWidth", 50.0f);
        r.pwmDepth   = propF (o, "pwmDepth", 0.0f);
        const auto pwmSrc = propS (o, "pwmSource", defaultPwmSrc == 1 ? "lfo2" : "lfo1");
        r.pwmSource  = (pwmSrc == "lfo2") ? 1 : 0;
        r.octave     = propI (o, "octave", 0);
        r.semitone   = propI (o, "semitone", 0);
        r.fine       = propF (o, "fine", 0.0f);
        r.unison     = propB (o, "unison", false);
        r.spread     = propF (o, "spread", 25.0f);
        r.level      = propF (o, "level", 0.8f);
        return r;
    };
    auto parseEnv = [] (const juce::var& e)
    {
        mathmatrix::EnvSettings r;
        r.attack  = propF (e, "attack", 0.01f);
        r.decay   = propF (e, "decay", 0.35f);
        r.sustain = propF (e, "sustain", 0.65f);
        r.release = propF (e, "release", 0.35f);
        r.legato  = propB (e, "legato", false);
        return r;
    };
    auto parseLfo = [] (const juce::var& l)
    {
        mathmatrix::LfoSettings r;
        r.waveform  = parseLfoWave (propS (l, "waveform", "sine"));
        r.rate      = propF (l, "rate", 1.5f);
        r.sync      = propB (l, "sync", false);
        r.syncBeats = parseDivisionBeats (propS (l, "syncDivision", "1/4"));
        r.depth     = propF (l, "depth", 0.5f);
        r.fadeIn    = propF (l, "fadeIn", 0.0f);
        r.retrigger = propB (l, "retrigger", false);
        return r;
    };

    if (auto* d = v.getDynamicObject())
    {
        p.osc1 = parseOsc (d->getProperty ("osc1"), 0);
        p.osc2 = parseOsc (d->getProperty ("osc2"), 1);
        p.env1 = parseEnv (d->getProperty ("env1"));
        p.env2 = parseEnv (d->getProperty ("env2"));

        const auto pe = d->getProperty ("pitchEnv");
        static_cast<mathmatrix::EnvSettings&> (p.pitchEnv) = parseEnv (pe);
        p.pitchEnv.amount = propF (pe, "amount", 0.0f);
        const auto tgt = propS (pe, "target", "both");
        p.pitchEnv.target = (tgt == "osc1") ? mathmatrix::PitchTarget::Osc1
                          : (tgt == "osc2") ? mathmatrix::PitchTarget::Osc2
                                            : mathmatrix::PitchTarget::Both;

        p.lfo1 = parseLfo (d->getProperty ("lfo1"));
        p.lfo2 = parseLfo (d->getProperty ("lfo2"));

        const auto f = d->getProperty ("filter");
        p.filter.type       = parseFilterTopo (propS (f, "type", "ladder"));
        p.filter.cutoff     = propF (f, "cutoff", 2400.0f);
        p.filter.resonance  = propF (f, "resonance", 0.3f);
        p.filter.morph      = propF (f, "morph", 0.0f);
        p.filter.env2Amount = propF (f, "env2Amount", 40.0f);
        p.filter.keytrack   = propF (f, "keytrack", 35.0f);
        p.filter.drive      = propF (f, "drive", 18.0f);

        if (auto* arr = d->getProperty ("modMatrix").getArray())
        {
            for (int i = 0; i < std::min (8, arr->size()); ++i)
            {
                const auto& slot = (*arr)[i];
                auto& dst = p.modMatrix[static_cast<size_t> (i)];
                dst.enabled     = propB (slot, "enabled", false);
                dst.source      = parseModSource (propS (slot, "source", "none"));
                dst.destination = parseModDest (propS (slot, "destination", "none"));
                dst.amount      = propF (slot, "amount", 0.0f);
            }
        }

        const auto m = d->getProperty ("master");
        p.master.ringModMix     = propF (m, "ringModMix", 0.0f);
        p.master.analogDrift    = propF (m, "analogDrift", 28.0f);
        p.master.glide          = propF (m, "glide", 0.0f);
        p.master.glideExp       = true;
        p.master.mono           = propS (m, "polyMode", "poly") == "mono";
        p.master.legato         = propB (m, "legato", false);
        p.master.volume         = propF (m, "volume", 0.78f);
        p.master.chorusMix      = propF (m, "chorusMix", 0.2f);
        p.master.delayMix       = propF (m, "delayMix", 0.18f);
        p.master.delayTime      = propF (m, "delayTime", 0.34f);
        p.master.delayFeedback  = propF (m, "delayFeedback", 0.35f);
        p.master.delaySync      = propB (m, "delaySync", false);
        p.master.delaySyncBeats = parseDivisionBeats (propS (m, "delaySyncDivision", "1/8D"));
    }
    return p;
}

mathmatrix::SequencerState MathMatrixAudioProcessor::parseSequencerVar (const juce::var& payload)
{
    mathmatrix::SequencerState s;
    s.bpm = propF (payload, "bpm", 120.0f);
    s.hostSync = propB (payload, "hostSync", false);
    if (auto* d = payload.getDynamicObject())
    {
        const auto pat = d->getProperty ("pattern");
        s.length    = propI (pat, "length", 16);
        s.stepBeats = parseDivisionBeats (propS (pat, "division", "1/16"));
        s.swing     = propF (pat, "swing", 50.0f);
        s.rootNote  = propI (pat, "rootNote", 0);
        s.transpose = propI (pat, "transpose", 0);
        const auto dir = propS (pat, "direction", "forward");
        s.direction = (dir == "reverse") ? 1 : (dir == "pendulum") ? 2 : (dir == "random") ? 3 : 0;

        if (auto* patObj = pat.getDynamicObject())
        {
            if (auto* stepsArr = patObj->getProperty ("steps").getArray())
            {
                for (int i = 0; i < std::min (16, stepsArr->size()); ++i)
                {
                    const auto& st = (*stepsArr)[i];
                    auto& dst = s.steps[static_cast<size_t> (i)];
                    dst.active       = propB (st, "active", false);
                    dst.note         = propI (st, "note", 48);
                    dst.velocity     = propI (st, "velocity", 100);
                    dst.gate         = propF (st, "gate", 0.65f);
                    dst.tie          = propB (st, "tie", false);
                    dst.accent       = propB (st, "accent", false);
                    dst.slide        = propB (st, "slide", false);
                    dst.slideTime    = std::clamp (propF (st, "slideTime", 0.065f), 0.015f, 0.30f);
                    dst.probability  = propI (st, "probability", 100);
                    dst.ratchet      = propI (st, "ratchet", 1);
                    dst.cutoffOffset = propF (st, "cutoffOffset", 0.0f);
                }
            }
        }
    }
    return s;
}

void MathMatrixAudioProcessor::applyPatchFromJson (const juce::var& patchVar)
{
    const auto parsed = parsePatchVar (patchVar);
    const juce::SpinLock::ScopedLockType lock (stateLock);
    lastPatchJson = patchVar;
    engine.setPatch (parsed);
}

void MathMatrixAudioProcessor::applySequencerFromJson (const juce::var& seqPayload)
{
    const auto parsed = parseSequencerVar (seqPayload);
    const juce::SpinLock::ScopedLockType lock (stateLock);
    lastSeqJson = seqPayload;
    lastBpm = parsed.bpm;
    lastHostSync = parsed.hostSync;
    engine.setSequencer (parsed);
}

void MathMatrixAudioProcessor::setManualTransport (bool playing)
{
    const juce::SpinLock::ScopedLockType lock (stateLock);
    engine.setManualTransport (playing);
}

void MathMatrixAudioProcessor::triggerUiNoteOn (int midiNote, int velocity)
{
    const juce::SpinLock::ScopedLockType lock (midiQueueLock);
    uiMidiQueue.push_back ({ midiNote, velocity, true });
}

void MathMatrixAudioProcessor::triggerUiNoteOff (int midiNote)
{
    const juce::SpinLock::ScopedLockType lock (midiQueueLock);
    uiMidiQueue.push_back ({ midiNote, 0, false });
}

void MathMatrixAudioProcessor::triggerAllNotesOff()
{
    {
        const juce::SpinLock::ScopedLockType mLock (midiQueueLock);
        uiMidiQueue.clear();
    }
    const juce::SpinLock::ScopedLockType lock (stateLock);
    engine.allNotesOff();
}

juce::var MathMatrixAudioProcessor::getCurrentUiStateJson() const
{
    const juce::SpinLock::ScopedLockType lock (stateLock);
    auto* obj = new juce::DynamicObject();
    if (! lastPatchJson.isVoid())
        obj->setProperty ("patch", lastPatchJson);
    if (auto* seqDyn = lastSeqJson.getDynamicObject())
        obj->setProperty ("pattern", seqDyn->getProperty ("pattern"));
    obj->setProperty ("bpm", lastBpm);
    obj->setProperty ("seqHostSync", lastHostSync);
    return juce::var (obj);
}

mathmatrix::TelemetrySnapshot MathMatrixAudioProcessor::getTelemetry() const
{
    const juce::SpinLock::ScopedLockType lock (stateLock);
    return engine.getTelemetry();
}

void MathMatrixAudioProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    const auto jsonText = juce::JSON::toString (getCurrentUiStateJson());
    destData.replaceAll (jsonText.toRawUTF8(), jsonText.getNumBytesAsUTF8());
}

void MathMatrixAudioProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    const auto jsonText = juce::String::fromUTF8 (static_cast<const char*> (data), sizeInBytes);
    const auto parsed = juce::JSON::parse (jsonText);
    if (auto* obj = parsed.getDynamicObject())
    {
        if (obj->hasProperty ("patch"))
            applyPatchFromJson (obj->getProperty ("patch"));
        if (obj->hasProperty ("pattern"))
        {
            auto* seqWrap = new juce::DynamicObject();
            seqWrap->setProperty ("pattern", obj->getProperty ("pattern"));
            seqWrap->setProperty ("bpm", obj->hasProperty ("bpm") ? obj->getProperty ("bpm") : juce::var (120.0));
            seqWrap->setProperty ("hostSync", obj->hasProperty ("seqHostSync") ? obj->getProperty ("seqHostSync") : juce::var (false));
            applySequencerFromJson (juce::var (seqWrap));
        }
    }
}

juce::AudioProcessorEditor* MathMatrixAudioProcessor::createEditor()
{
    return new MathMatrixAudioProcessorEditor (*this);
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new MathMatrixAudioProcessor();
}
