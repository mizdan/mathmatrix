cmake_minimum_required(VERSION 3.22)

project(MathMatrix VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# macOS Universal Binary (Apple Silicon + Intel) by default
if(APPLE AND NOT IOS)
    if(NOT CMAKE_OSX_ARCHITECTURES)
        set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "Universal macOS build" FORCE)
    endif()
    set(CMAKE_OSX_DEPLOYMENT_TARGET "12.0" CACHE STRING "Minimum macOS deployment target")
endif()

# Fetch JUCE 8 automatically (no manual installation required)
include(FetchContent)
FetchContent_Declare(
    JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG        8.0.4
    GIT_SHALLOW    TRUE
)
FetchContent_MakeAvailable(JUCE)

# Locate compiled Web UI bundle (run `npm run build` in repository root first)
set(WEB_UI_DIST_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../dist")
if(NOT EXISTS "${WEB_UI_DIST_DIR}/index.html")
    message(FATAL_ERROR
        "MathMatrix Web UI dist/ not found at ${WEB_UI_DIST_DIR}.\n"
        "Run 'npm install && npm run build' in the repository root before running CMake.")
endif()

# Collect all built web assets and embed them directly into the plugin binary
file(GLOB_RECURSE WEB_UI_FILES CONFIGURE_DEPENDS "${WEB_UI_DIST_DIR}/*")

# Generate a C++ lookup manifest mapping original relative URLs ("/index.html", "/assets/...") to BinaryData
set(WEB_MANIFEST_HEADER "${CMAKE_CURRENT_BINARY_DIR}/GeneratedWebManifest.h")
set(MANIFEST_ENTRIES "")
foreach(ASSET_ABS ${WEB_UI_FILES})
    file(RELATIVE_PATH ASSET_REL "${WEB_UI_DIST_DIR}" "${ASSET_ABS}")
    # Convert filename to JUCE BinaryData C++ identifier (matching juceaide's makeBinaryDataIdentifierName:
    # spaces and dots become '_', every other non-identifier character such as '-' is dropped)
    get_filename_component(ASSET_NAME "${ASSET_ABS}" NAME)
    string(REGEX REPLACE "[ .]" "_" SYM_NAME "${ASSET_NAME}")
    string(REGEX REPLACE "[^A-Za-z0-9_]" "" SYM_NAME "${SYM_NAME}")
    if(SYM_NAME MATCHES "^[0-9]")
        set(SYM_NAME "_${SYM_NAME}")
    endif()
    string(APPEND MANIFEST_ENTRIES "    { \"/${ASSET_REL}\", MathMatrixWebUI::${SYM_NAME}, MathMatrixWebUI::${SYM_NAME}Size },\n")
endforeach()

file(WRITE "${WEB_MANIFEST_HEADER}"
"#pragma once
#include <cstddef>
#include \"BinaryData.h\"

struct EmbeddedWebAsset {
    const char* path;
    const char* data;
    int size;
};

inline constexpr EmbeddedWebAsset kMathMatrixWebAssets[] = {
${MANIFEST_ENTRIES}};
")

juce_add_binary_data(MathMatrixWebUI
    HEADER_NAME "BinaryData.h"
    NAMESPACE MathMatrixWebUI
    SOURCES ${WEB_UI_FILES}
)

# Choose target plugin formats per platform
if(IOS)
    set(MATHMATRIX_FORMATS AUv3 Standalone)
elseif(APPLE)
    set(MATHMATRIX_FORMATS VST3 AU Standalone)
else()
    set(MATHMATRIX_FORMATS VST3 Standalone)
endif()

juce_add_plugin(MathMatrix
    COMPANY_NAME                "Probabil Audio"
    COMPANY_WEBSITE             "https://probabilaudio.com"
    PRODUCT_NAME                "MathMatrix"
    BUNDLE_ID                   "com.probabilaudio.mathmatrix"
    PLUGIN_MANUFACTURER_CODE    PrAu
    PLUGIN_CODE                 MtMx
    IS_SYNTH                    TRUE
    NEEDS_MIDI_INPUT            TRUE
    NEEDS_MIDI_OUTPUT           FALSE
    IS_MIDI_EFFECT              FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    COPY_PLUGIN_AFTER_BUILD     TRUE
    FORMATS                     ${MATHMATRIX_FORMATS}
    AU_MAIN_TYPE                kAudioUnitType_MusicDevice
    VST3_CATEGORIES             Instrument Synth
    NEEDS_WEBVIEW2              TRUE
)

target_sources(MathMatrix
    PRIVATE
        Source/MathMatrixDSP.h
        Source/PluginProcessor.h
        Source/PluginProcessor.cpp
        Source/PluginEditor.h
        Source/PluginEditor.cpp
)

target_include_directories(MathMatrix
    PRIVATE
        Source
        "${CMAKE_CURRENT_BINARY_DIR}"
)

target_compile_definitions(MathMatrix
    PUBLIC
        JUCE_WEB_BROWSER=1
        JUCE_USE_CURL=0
        JUCE_VST3_CAN_REPLACE_VST2=0
        JUCE_DISPLAY_SPLASH_SCREEN=0
        JUCE_REPORT_APP_USAGE=0
        $<$<BOOL:${WIN32}>:JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1>
)

target_link_libraries(MathMatrix
    PRIVATE
        MathMatrixWebUI
        juce::juce_audio_utils
        juce::juce_dsp
        juce::juce_gui_extra
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
        juce::juce_recommended_warning_flags
)
