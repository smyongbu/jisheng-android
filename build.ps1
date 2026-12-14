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
    $models=@{
        'assets/lite/model.int8.onnx'='2945b8da9bd8af4ed22e6b1af4ea27f57c4ccc8791a817579afe295259576283'
        'assets/lite/voices-1.bin'='2686e773d5f1a40f7d58b2e3752b1c2dfd14a7170d1c0b192491f9d8aa6bfe18'
        'assets/lite/voices-2.bin'='bca67a0d1e06e11ed437afbfa5ee11c4b1e6cbd6042f8ac865e1935471f763d8'
        'assets/asr/model.int8.onnx'='68c9c943840f7d9cf3e8a4970ba50f404feb5277f611fa82b7e72267786fa84a'
    }
    $bundle=[IO.Compression.ZipFile]::OpenRead((Get-Item $apk).FullName)
    try {
        $bad=$bundle.Entries | Where-Object {
            $_.Length -gt 8000000000L -or
            ($_.FullName -match '\.(onnx|gguf|pt|pth|safetensors|tflite)$' -and !$models.ContainsKey($_.FullName))
        }
        if($bad){throw '发现超限或未批准的模型文件'}
        foreach ($name in $models.Keys) {
            $stream=$bundle.GetEntry($name).Open()
            try {
                if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $models[$name]) {throw "模型校验失败 $name"}
            } finally { $stream.Dispose() }
        }
        foreach ($file in 'index.html','app.js','reference.js','voice-input.js','app.css','phone-dialog.js','phone-dialog.css','ui.ttf') {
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
    $dest="dist/即声配音-$version.apk"
    Copy-Item -LiteralPath $apk -Destination $dest
    Get-FileHash $dest
} finally {
    Remove-Item Env:JISHENG_SIGN_PASS,Env:JISHENG_SIGN_FILE -ErrorAction SilentlyContinue
    Pop-Location
}
