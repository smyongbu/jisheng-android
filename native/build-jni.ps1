$ErrorActionPreference='Stop'
$ndk=Join-Path $env:ANDROID_HOME 'ndk/28.2.13676358/toolchains/llvm/prebuilt/windows-x86_64/bin'
$libs=Join-Path $PSScriptRoot '../app/src/main/jniLibs/arm64-v8a'
& "$ndk/clang++.exe" --target=aarch64-linux-android28 -std=c++17 -O2 -fvisibility=hidden -fPIC -shared -static-libstdc++ "-I$PSScriptRoot/include" "$PSScriptRoot/dots_jni.cpp" "-L$libs" -laudiocpp '-Wl,-z,max-page-size=16384' '-Wl,--no-undefined' '-Wl,-soname,libjisheng.so' -o "$libs/libjisheng.so"
if ($LASTEXITCODE) { throw '编译 JNI 失败' }
& "$ndk/llvm-strip.exe" --strip-unneeded "$libs/libjisheng.so"
