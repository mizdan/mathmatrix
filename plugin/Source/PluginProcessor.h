#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include "MathMatrixDSP.h"

class MathMatrixAudioProcessor : public juce::AudioProcessor
{
public:
    MathMatrixAudioProcessor();
    ~MathMatrixAudioProcessor() override = default;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;
    bool isBusesLayoutSupported (const BusesLayout& layouts) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "MathMatrix"; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 3.0; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return "Default"; }
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock& destData) override;
    void setStateInformation (const void* data, int sizeInBytes) override;

    // Called from WebView UI bridge (message thread -> thread-safe swap)
    void applyPatchFromJson (const juce::var& patchVar);
    void applySequencerFromJson (const juce::var& seqPayload);
    void setManualTransport (bool playing);
    void triggerUiNoteOn (int midiNote, int velocity);
    void triggerUiNoteOff (int midiNote);
    void triggerAllNotesOff();

    juce::var getCurrentUiStateJson() const;
    mathmatrix::TelemetrySnapshot getTelemetry() const;

private:
    static mathmatrix::PatchState parsePatchVar (const juce::var& v);
    static mathmatrix::SequencerState parseSequencerVar (const juce::var& v);

    mutable juce::SpinLock stateLock;
    mathmatrix::MathMatrixEngine engine;
    juce::var lastPatchJson;
    juce::var lastSeqJson;
    double lastBpm = 120.0;
    bool lastHostSync = false;

    struct PendingNote { int note; int velocity; bool isOn; };
    juce::SpinLock midiQueueLock;
    std::vector<PendingNote> uiMidiQueue;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (MathMatrixAudioProcessor)
};
