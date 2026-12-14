#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
PLUGIN_DIR="$ROOT_DIR/plugin"
BUILD_DIR="$PLUGIN_DIR/build-macos"

echo "==> 1/3 Building MathMatrix Web UI bundle (dist/)..."
cd "$ROOT_DIR"
npm install
npm run build

echo "==> 2/3 Configuring CMake (macOS Universal Binary arm64 + x86_64: VST3, AU, Standalone)..."
cmake -S "$PLUGIN_DIR" -B "$BUILD_DIR" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES="arm64;x86_64" \
  -DCMAKE_OSX_DEPLOYMENT_TARGET="12.0"

echo "==> 3/3 Compiling VST3, AudioUnit (.component), and Standalone..."
cmake --build "$BUILD_DIR" --config Release --parallel

echo ""
echo "Build complete! Artifacts installed automatically to:"
echo "  VST3:       ~/Library/Audio/Plug-Ins/VST3/MathMatrix.vst3"
echo "  AudioUnit:  ~/Library/Audio/Plug-Ins/Components/MathMatrix.component"
echo "  Standalone: $BUILD_DIR/MathMatrix_artefacts/Release/Standalone/MathMatrix.app"
echo ""
echo "Optional: Validate AudioUnit for Logic Pro / GarageBand:"
echo "  auval -v aumu MtMx PrAu"
