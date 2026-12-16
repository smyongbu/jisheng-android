param([switch]$Online)
$ErrorActionPreference='Stop'
$secrets=Join-Path $env:LOCALAPPDATA 'Jisheng\Signing'
New-Item -ItemType Directory -Path $secrets -Force | Out-Null
$vault=Join-Path $secrets 'key.xml'
$env:JISHENG_SIGN_FILE=Join-Path $secrets 'jisheng.p12'
Push-Location $PSScriptRoot
try {
    if (!(Test-Path $vault)) {
        if (Test-Path $env:JISHENG_SIGN_FILE) { throw '缺少签名口令文件，请恢复原签名备份' }
        $bytes=New-Object byte[] 32
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force | Export-Clixml $vault
    }
    $env:JISHENG_SIGN_PASS=[System.Net.NetworkCredential]::new('',(Import-Clixml $vault)).Password
    if (!(Test-Path $env:JISHENG_SIGN_FILE)) {
        & "$env:JAVA_HOME/bin/keytool.exe" -genkeypair -noprompt -storetype PKCS12 -keystore $env:JISHENG_SIGN_FILE -alias jisheng -storepass:env JISHENG_SIGN_PASS -keypass:env JISHENG_SIGN_PASS -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=Jisheng Voice,OU=Mobile'
        if ($LASTEXITCODE) {throw '签名初始化失败'}
    }
    foreach ($file in @('libaudiocpp.so','libjisheng.so')) {
        if (!(Test-Path "app/src/main/jniLibs/arm64-v8a/$file")) { throw "缺少原生库 $file" }
    }
    $argsGradle=@(':app:assembleRelease')
    if(!$Online){$argsGradle+='--offline'}
    & .\gradlew.bat @argsGradle
    if($LASTEXITCODE){throw '安卓构建失败'}
    $apk='app/build/outputs/apk/release/app-release.apk'
    & "$env:ANDROID_HOME/build-tools/36.0.0/apksigner.bat" verify --verbose $apk
    if ($LASTEXITCODE) {throw 'APK 签名无效'}
    & "$env:ANDROID_HOME/build-tools/36.0.0/zipalign.exe" -c -P 16 4 $apk
    if ($LASTEXITCODE) {throw 'APK 内存页对齐失败'}
    $manifest=& "$env:ANDROID_HOME/build-tools/36.0.0/aapt2.exe" dump badging $apk
    $config=Get-Content 'app/build.gradle' -Raw
    $version=[regex]::Match($config,"versionName = '([0-9.]+)'").Groups[1].Value
    $code=[regex]::Match($config,'versionCode = (\d+)').Groups[1].Value
    if ($LASTEXITCODE -or ($manifest -match 'android.permission.INTERNET') -or !($manifest -match "native-code: 'arm64-v8a'") -or
        !($manifest -match "name='cn\.jisheng\.voice' versionCode='$code' versionName='$([regex]::Escape($version))'")) {
        throw '安装包必须支持离线 ARM64'
    }
    $bundle=[IO.Compression.ZipFile]::OpenRead((Get-Item $apk).FullName)
    try {
        $bad=$bundle.Entries | Where-Object {
            $_.Length -gt 8000000000L -or $_.FullName -match '\.(onnx|onnx\.data|gguf|pt|pth|safetensors|tflite|ort|bin)$'
        }
        if($bad){throw "发现模型权重或超限文件 $($bad.FullName -join ', ')"}
        foreach ($sample in @('transcript.txt') + (0..11 | ForEach-Object { "$_.wav" })) {
            if (!$bundle.GetEntry("assets/speakers/$sample")) {throw "缺少内置音色样本 $sample"}
        }
        if (!$bundle.GetEntry('assets/asr/tokens.txt')) {throw '缺少中文识别词表'}
        foreach ($file in 'index.html','app.js','production.js','reference.js','voice-input.js','app.css','phone-dialog.js','phone-dialog.css','ui.ttf') {
            $source=(Get-FileHash "app/src/main/assets/web/$file").Hash
            $stream=$bundle.GetEntry("assets/web/$file").Open()
            try {
                if((Get-FileHash -InputStream $stream).Hash -ne $source){throw "APK 前端与开发源码不一致 $file"}
            } finally { $stream.Dispose() }
        }
        if($bundle.Entries.FullName -match '^assets/(shell/|dev/|preview-panel\.js)'){
            throw 'APK 混入手机框开发资源'
        }
    } finally { $bundle.Dispose() }
    New-Item -ItemType Directory -Path 'dist' -Force | Out-Null
    $dest="dist/即声-$version.apk"
    Copy-Item -LiteralPath $apk -Destination $dest
    Get-FileHash $dest
} finally {
    Remove-Item Env:JISHENG_SIGN_PASS,Env:JISHENG_SIGN_FILE -ErrorAction SilentlyContinue
    Pop-Location
}
