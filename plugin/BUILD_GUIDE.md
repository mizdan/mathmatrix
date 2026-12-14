# Probabil Audio — MathMatrix Native Plugin Build Guide
**Targets:** Windows VST3 (`.vst3`) · macOS VST3 (`.vst3`) · macOS AudioUnit / AU (`.component`) · iPad AUv3 & Standalone

This folder contains the complete, self-contained **C++20 + JUCE 8** native audio plugin project.
- **Audio DSP (`Source/MathMatrixDSP.h`)**: Runs natively in C++20 on the DAW audio thread (PolyBLEP oscillators, 2-voice stereo Unison, Supersaw, 4-quadrant Ring Mod, Analog Vintage Drift, ASM-2 SVF + 4-Pole Transistor Ladder filter, 3 click-free exponential envelopes with 4 ms fade-in / 6 ms exact-zero fade-out, 2 LFOs, 8-slot Mod Matrix, DAW-synced 16-step sequencer, Chorus & Tape Delay).
- **UI (`Source/PluginEditor.cpp`)**: Embeds the compiled MathMatrix React UI (`../dist`) directly inside the plugin binary (offline, zero external files). When hosted inside a DAW, the browser Web Audio engine is bypassed automatically via `src/audio/nativeBridge.ts` so there is zero double CPU usage.
- **JUCE 8.0.4** is downloaded automatically by CMake via `FetchContent` during the first build.

---

## 1. Windows VST3 (x64)

### Prerequisites
- [Node.js 20+](https://nodejs.org/)
- [CMake 3.22+](https://cmake.org/download/)
- [Visual Studio 2022 Community](https://visualstudio.microsoft.com/) with **"Desktop development with C++"** workload
- Git in `PATH`
- WebView2 SDK NuGet package (static loader), once, from PowerShell:
  ```powershell
  Register-PackageSource -ProviderName NuGet -Name nugetRepository -Location https://www.nuget.org/api/v2
  Install-Package Microsoft.Web.WebView2 -Scope CurrentUser -RequiredVersion 1.0.1901.177 -Source nugetRepository
  ```

Alternatively, every push to `main` is built by GitHub Actions (`.github/workflows/build-windows.yml`); download the `MathMatrix-Windows-x64` artifact from the run.

### Build (1 command)
Open **Developer Command Prompt for VS 2022** (or PowerShell) in the project root and run:
```bat
plugin\scripts\build-windows.bat
```

### Output & Install
- Output: `plugin\build-win\MathMatrix_artefacts\Release\VST3\MathMatrix.vst3`
- Copy `MathMatrix.vst3` into:
  `C:\Program Files\Common Files\VST3\`
- Rescan plugins in Ableton Live, FL Studio, Cubase, Reaper, Bitwig, or Studio One.

---

## 2. macOS VST3 + AudioUnit (AU) — Universal Binary (Apple Silicon + Intel)

### Prerequisites
- Xcode 15+ (with Command Line Tools: `xcode-select --install`)
- [Node.js 20+](https://nodejs.org/)
- [CMake 3.22+](https://cmake.org/download/) (`brew install cmake`)

### Build (1 command)
Open **Terminal** in the project root and run:
```bash
chmod +x plugin/scripts/build-macos.sh
./plugin/scripts/build-macos.sh
```

### Output & Install
CMake automatically installs both Universal Binary (`arm64 + x86_64`) plugins into your user plugin folders:
- **VST3:** `~/Library/Audio/Plug-Ins/VST3/MathMatrix.vst3`
- **AudioUnit (AU):** `~/Library/Audio/Plug-Ins/Components/MathMatrix.component`

### Validate AudioUnit (Logic Pro / GarageBand)
```bash
killall -9 AudioComponentRegistrar 2>/dev/null || true
auval -v aumu MtMx PrAu
```

---

## 3. iPad AUv3 & iPadOS Standalone App

Yes — MathMatrix supports **iPad (iPadOS 15+)** as both a **Standalone App** and an **AUv3 Audio Unit** (for Logic Pro for iPad, AUM, Cubasis, Loopy Pro, GarageBand) using the exact same C++20 DSP + embedded WKWebView UI!

### Build (requires a Mac with Xcode)
```bash
chmod +x plugin/scripts/build-ipad.sh
./plugin/scripts/build-ipad.sh
```
1. Open `plugin/build-ipad/MathMatrix.xcodeproj` in Xcode.
2. Select your Apple Developer Team in **Signing & Capabilities** for both `MathMatrix_Standalone` and `MathMatrix_AUv3`.
3. Connect your iPad (or select an iPad Simulator) and press **Run (`Cmd+R`)**.
