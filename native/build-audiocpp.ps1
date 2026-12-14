# Reproduce the in-process DotTTS C ABI. This does not fetch model weights.
[CmdletBinding()]
param(
    [string]$WorkDir = (Join-Path ([IO.Path]::GetDirectoryName($env:ANDROID_HOME)) 'AndroidData\Jisheng'),
    [ValidateRange(1,64)][int]$Jobs = 10
)
$ErrorActionPreference = 'Stop'
$WorkDir = [IO.Path]::GetFullPath($WorkDir)
$ndk = Join-Path $env:ANDROID_HOME 'ndk\28.2.13676358'
$llvm = Join-Path $ndk 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$bin = Join-Path $env:ANDROID_HOME 'cmake\3.22.1\bin'
$cmake = Join-Path $bin 'cmake.exe'
$src = Join-Path $WorkDir 'audio.cpp-0.9.8'
$build = Join-Path $WorkDir 'arm64'
$archive = Join-Path $WorkDir 'audio.tar.gz'
$dest = Join-Path $PSScriptRoot '..\app\src\main\jniLibs\arm64-v8a'
$sha256 = '6cd8f917e57a7e969bfcfae7287cccfa1647b3edcec3303d11fb36946be22261'
$uri = 'https://codeload.github.com/0xShug0/audio.cpp/tar.gz/refs/tags/v0.9.8'
New-Item -ItemType Directory -Path $WorkDir -Force | Out-Null

if (!(Test-Path -LiteralPath $archive)) {
    & curl.exe -fL --retry 3 $uri -o "$archive.part"
    if ($LASTEXITCODE -ne 0) { throw 'Download failed' }
    Move-Item -LiteralPath "$archive.part" -Destination $archive
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash -ne $sha256) {
    throw "Unexpected SHA256: $archive"
}
if (!(Test-Path -LiteralPath $src)) {
    & tar.exe -xzf $archive -C $WorkDir
    if ($LASTEXITCODE -ne 0) { throw 'Extract failed' }
}


# No OpenMP runtime or shared libc++ in this APK. ggml uses pthreads on CPU.
$configure = @(
    '-S', $src, '-B', $build, '-G', 'Ninja',
    "-DCMAKE_MAKE_PROGRAM=$bin/ninja.exe",
    "-DCMAKE_TOOLCHAIN_FILE=$ndk/build/cmake/android.toolchain.cmake",
    '-DANDROID_ABI=arm64-v8a', '-DANDROID_PLATFORM=android-28', '-DANDROID_STL=c++_static',
    '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_POSITION_INDEPENDENT_CODE=ON',
    '-DENGINE_ENABLE_NATIVE_CPU=OFF', '-DENGINE_ENABLE_OPENMP=OFF', '-DGGML_OPENMP=OFF',
    '-DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF', '-DAUDIOCPP_DEPLOYMENT_BUILD=ON',
    '-DAUDIOCPP_BUILD_C_API=ON', '-DAUDIOCPP_MODEL_SET=custom', '-DAUDIOCPP_MODELS=dots_tts,fireredtts3',
    '-DBUILD_SHARED_LIBS=OFF', '-DAUDIOCPP_VERSION=0.9.8'
)
# CMake 3.22 on Windows can abort when launched from a non-ASCII working directory.
Push-Location -LiteralPath $WorkDir
try {
    & $cmake @configure 2>&1 | Tee-Object -FilePath "$WorkDir\configure-arm64.log"
    if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed' }
    & $cmake --build $build --target audiocpp -j $Jobs 2>&1 | Tee-Object -FilePath "$WorkDir\build-arm64.log"
    if ($LASTEXITCODE -ne 0) { throw 'audio.cpp build failed' }
} finally { Pop-Location }

$so = Join-Path $build 'bin\libaudiocpp.so'
$elf = & "$llvm\llvm-readelf.exe" -Whd --dyn-syms $so
if ($LASTEXITCODE -ne 0 -or !($elf -match 'Machine:\s+AArch64') -or
    !($elf -match 'SONAME.+\[libaudiocpp\.so\]') -or !($elf -match 'audiocpp_session_run\b')) {
    throw 'Incorrect ELF or missing C API'
}
if ($elf -match 'NEEDED.*\[(?!lib(c|dl|m|log|android)\.so\])') {
    throw "Unexpected runtime dependencies: $($elf -match 'NEEDED')"
}
New-Item -ItemType Directory -Force -Path $dest, "$PSScriptRoot\include" | Out-Null
& "$llvm\llvm-strip.exe" --strip-unneeded -o "$dest\libaudiocpp.so" $so
if ($LASTEXITCODE -ne 0) { throw 'Cannot strip shared library' }
Copy-Item -LiteralPath "$src\include\audiocpp.h" -Destination "$PSScriptRoot\include\audiocpp.h"
Get-FileHash -LiteralPath "$dest\libaudiocpp.so" -Algorithm SHA256
