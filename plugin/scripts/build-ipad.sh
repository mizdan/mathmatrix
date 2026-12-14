#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
PLUGIN_DIR="$ROOT_DIR/plugin"
BUILD_DIR="$PLUGIN_DIR/build-ipad"

echo "==> 1/2 Building MathMatrix Web UI bundle (dist/)..."
cd "$ROOT_DIR"
npm install
npm run build

echo "==> 2/2 Generating Xcode Project for iPad (AUv3 + Standalone App)..."
cmake -S "$PLUGIN_DIR" -B "$BUILD_DIR" -G Xcode \
  -DCMAKE_SYSTEM_NAME=iOS \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0 \
  -DCMAKE_OSX_ARCHITECTURES=arm64

echo ""
echo "Xcode iPad project generated at:"
echo "  $BUILD_DIR/MathMatrix.xcodeproj"
echo ""
echo "Next steps on macOS:"
echo "  1. Open $BUILD_DIR/MathMatrix.xcodeproj in Xcode"
echo "  2. Select your Apple Developer Team under Signing & Capabilities (both MathMatrix_Standalone & MathMatrix_AUv3)"
echo "  3. Connect your iPad and press Run (Cmd+R) to install Standalone + AUv3 (works in Logic Pro for iPad, AUM, Cubasis, GarageBand)"
