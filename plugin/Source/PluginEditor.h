#pragma once

#include <juce_gui_extra/juce_gui_extra.h>
#include "PluginProcessor.h"

class MathMatrixAudioProcessorEditor
    : public juce::AudioProcessorEditor,
      private juce::Timer
{
public:
    explicit MathMatrixAudioProcessorEditor (MathMatrixAudioProcessor& processor);
    ~MathMatrixAudioProcessorEditor() override = default;

    void resized() override;

private:
    void timerCallback() override;
    static std::optional<juce::WebBrowserComponent::Resource> provideWebResource (const juce::String& url);
    static const char* mimeTypeForPath (const juce::String& path);

    MathMatrixAudioProcessor& processorRef;
    juce::WebBrowserComponent webView;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (MathMatrixAudioProcessorEditor)
};
