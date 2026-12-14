param([switch]$Online)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try {
    $work=Join-Path ([IO.Path]::GetDirectoryName($env:ANDROID_HOME)) 'AndroidData/Jisheng'
    $classes=Join-Path $work 'wave-test'
    $sdkJars=Join-Path $work 'ui-harness/sdk'
    if ((Test-Path $sdkJars) -and !$env:JISHENG_TEST_SDK) { $env:JISHENG_TEST_SDK=$sdkJars }
    New-Item -Force -ItemType Directory -Path $classes | Out-Null
    $j='app/src/main/java/cn/jisheng/voice'
    & "$env:JAVA_HOME/bin/javac.exe" -encoding UTF-8 --release 17 -d $classes "$j/Wave.java" "$j/Script.java" tests/WaveTest.java
    if($LASTEXITCODE){throw '音频测试编译失败'}
    Push-Location $classes
    try {
        & "$env:JAVA_HOME/bin/java.exe" -Xmx20m -cp . cn.jisheng.voice.WaveTest
        if($LASTEXITCODE){throw 'WAV 检查失败'}
    } finally {Pop-Location}
    $options=@()
    if(!$Online){$options+='--offline'}
    & .\gradlew.bat @options "-PtestBuildDir=$work/check" :app:testDebugUnitTest --rerun-tasks
    if($LASTEXITCODE){throw '界面测试失败'}
    & .\gradlew.bat @options :app:lintRelease
    if($LASTEXITCODE){throw '发布检查失败'}
} finally {Pop-Location}
