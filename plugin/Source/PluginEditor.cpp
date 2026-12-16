#include "PluginEditor.h"
#include "GeneratedWebManifest.h"

MathMatrixAudioProcessorEditor::MathMatrixAudioProcessorEditor (MathMatrixAudioProcessor& p)
    : AudioProcessorEditor (&p),
      processorRef (p),
      webView (
          juce::WebBrowserComponent::Options {}
#if JUCE_WINDOWS
              .withBackend (juce::WebBrowserComponent::Options::Backend::webview2)
              .withWinWebView2Options (
                  juce::WebBrowserComponent::Options::WinWebView2 {}
                      .withUserDataFolder (juce::File::getSpecialLocation (juce::File::tempDirectory)
                                               .getChildFile ("ProbabilAudio_MathMatrix_WV2")))
#endif
              .withNativeIntegrationEnabled()
              .withResourceProvider (
                  [] (const juce::String& url) { return provideWebResource (url); })
              .withEventListener ("setPatch",
                  [this] (const juce::var& payload) { processorRef.applyPatchFromJson (payload); })
              .withEventListener ("setSequencer",
                  [this] (const juce::var& payload) { processorRef.applySequencerFromJson (payload); })
              .withEventListener ("setTransport",
                  [this] (const juce::var& payload)
                  {
                      if (auto* d = payload.getDynamicObject())
                          processorRef.setManualTransport (static_cast<bool> (d->getProperty ("playing")));
                  })
              .withEventListener ("noteOn",
                  [this] (const juce::var& payload)
                  {
                      if (auto* d = payload.getDynamicObject())
                          processorRef.triggerUiNoteOn (static_cast<int> (d->getProperty ("note")),
                                                        static_cast<int> (d->getProperty ("velocity")));
                  })
              .withEventListener ("noteOff",
                  [this] (const juce::var& payload)
                  {
                      if (auto* d = payload.getDynamicObject())
                          processorRef.triggerUiNoteOff (static_cast<int> (d->getProperty ("note")));
                  })
              .withEventListener ("allNotesOff",
                  [this] (const juce::var&)
                  {
                      processorRef.triggerAllNotesOff();
                  })
              .withEventListener ("uiReady",
                  [this] (const juce::var&)
                  {
                      const auto saved = processorRef.getCurrentUiStateJson();
                      if (auto* d = saved.getDynamicObject(); d && d->hasProperty ("patch"))
                          webView.emitEventIfBrowserIsVisible ("mathmatrix_state", saved);
                  }))
{
    // Lock plugin window to exact iPad Landscape aspect ratio (1140 x 830 = 1.3735:1)
    static constexpr double kDesignWidth  = 1140.0;
    static constexpr double kDesignHeight = 830.0;
    static constexpr double kAspectRatio  = kDesignWidth / kDesignHeight;

    setResizable (true, true);
    setResizeLimits (684, 498, 2280, 1660); // 0.6x .. 2.0x locked iPad aspect
    if (auto* constrainer = getConstrainer())
        constrainer->setFixedAspectRatio (kAspectRatio);
    setSize (1140, 830); // Crisp 1:1 default desktop VST3/AU size (exact iPad proportions)

    addAndMakeVisible (webView);
    webView.goToURL (juce::WebBrowserComponent::getResourceProviderRoot());

    // 20 Hz lightweight telemetry & DAW Host Sync push to WebView
    startTimerHz (20);
}

void MathMatrixAudioProcessorEditor::resized()
{
    webView.setBounds (getLocalBounds());
}

void MathMatrixAudioProcessorEditor::timerCallback()
{
    const auto t = processorRef.getTelemetry();
    auto* obj = new juce::DynamicObject();
    obj->setProperty ("lfo1Value", t.lfo1Value);
    obj->setProperty ("lfo2Value", t.lfo2Value);
    obj->setProperty ("driftCentsOsc1", t.driftCentsOsc1);
    obj->setProperty ("driftCentsOsc2", t.driftCentsOsc2);
    obj->setProperty ("driftWarmth", t.driftWarmth);
    obj->setProperty ("activeVoices", t.activeVoices);
    obj->setProperty ("levelL", t.levelL);
    obj->setProperty ("levelR", t.levelR);
    obj->setProperty ("bpm", t.bpm);
    obj->setProperty ("hostPlaying", t.hostPlaying);
    obj->setProperty ("hostClockLocked", t.hostClockLocked);
    obj->setProperty ("currentStep", t.currentStep);

    juce::Array<juce::var> slots;
    for (int i = 0; i < 8; ++i)
        slots.add (t.slotOutputs[static_cast<size_t> (i)]);
    obj->setProperty ("slotOutputs", slots);

    webView.emitEventIfBrowserIsVisible ("mathmatrix_telemetry", juce::var (obj));
}

const char* MathMatrixAudioProcessorEditor::mimeTypeForPath (const juce::String& path)
{
    if (path.endsWithIgnoreCase (".html")) return "text/html; charset=utf-8";
    if (path.endsWithIgnoreCase (".js"))   return "application/javascript; charset=utf-8";
    if (path.endsWithIgnoreCase (".mjs"))  return "application/javascript; charset=utf-8";
    if (path.endsWithIgnoreCase (".css"))  return "text/css; charset=utf-8";
    if (path.endsWithIgnoreCase (".svg"))  return "image/svg+xml";
    if (path.endsWithIgnoreCase (".png"))  return "image/png";
    if (path.endsWithIgnoreCase (".jpg"))  return "image/jpeg";
    if (path.endsWithIgnoreCase (".woff2")) return "font/woff2";
    if (path.endsWithIgnoreCase (".json")) return "application/json";
    return "application/octet-stream";
}

std::optional<juce::WebBrowserComponent::Resource>
MathMatrixAudioProcessorEditor::provideWebResource (const juce::String& url)
{
    juce::String req = url;
    if (const int q = req.indexOfChar ('?'); q >= 0)
        req = req.substring (0, q);
    if (req.isEmpty() || req == "/")
        req = "/index.html";

    for (const auto& asset : kMathMatrixWebAssets)
    {
        if (req == asset.path)
        {
            juce::WebBrowserComponent::Resource res;
            res.data.resize (static_cast<size_t> (asset.size));
            std::memcpy (res.data.data(), asset.data, static_cast<size_t> (asset.size));
            res.mimeType = mimeTypeForPath (req);
            return res;
        }
    }
    return std::nullopt;
}
