@echo off
setlocal enabledelayedexpansion

set "ROOT_DIR=%~dp0..\.."
set "PLUGIN_DIR=%ROOT_DIR%\plugin"
set "BUILD_DIR=%PLUGIN_DIR%\build-win"

echo ==^> 1/3 Building MathMatrix Web UI bundle (dist/)...
pushd "%ROOT_DIR%"
call npm install
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
popd

echo ==^> 2/3 Configuring CMake (Windows x64 Release: VST3 + Standalone)...
cmake -S "%PLUGIN_DIR%" -B "%BUILD_DIR%" -G "Visual Studio 17 2022" -A x64
if errorlevel 1 exit /b 1

echo ==^> 3/3 Compiling Windows VST3 and Standalone...
cmake --build "%BUILD_DIR%" --config Release --parallel
if errorlevel 1 exit /b 1

echo.
echo Build complete! Artifacts:
echo   VST3:       %BUILD_DIR%\MathMatrix_artefacts\Release\VST3\MathMatrix.vst3
echo   Standalone: %BUILD_DIR%\MathMatrix_artefacts\Release\Standalone\MathMatrix.exe
echo.
echo Copy MathMatrix.vst3 to:
echo   C:\Program Files\Common Files\VST3\
endlocal
