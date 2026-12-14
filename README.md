# 即声配音 Android

独立安装包在 [dist](dist/) 中，面向 64 位 ARM 安卓手机，最低 Android 9。无联网权限，不连接原网页和电脑端服务。手机和电脑分别保存台词、录音和历史。

## 开始配音

1. 安装 APK，进入「配音」，粘贴台词。换行或句末标点分段，每个任务最多 1500 字、100 段。
2. 选择音色和朗读节奏，点「生成整段配音」。轻量模式的预设用于调整合成语速。播放保持原速，生成后不自动播放。
3. 在「作品」播放、导出、裁剪或转录。点「更多」可以加载设置、分析峰值和均方根电平、复制台词或删除作品。裁剪另存副本。
4. 「导入 WAV」支持单声道或双声道的 16 位 PCM WAV，最多 100 MB。中文转录目前最长 2 分钟。因未开启云备份，卸载或清除数据前请先导出需要保留的作品。

## 手机内存与可选模型

默认使用 [Kokoro 中文版](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) 与 [Zipformer Small CTC](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-small-ctc-zh-int8-2025-04-01)，模型和配套文件分别约 129 MB、26 MB。采用 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases/tag/v2.0.1)。只运行一个模型任务。

「整段音色 → 设置」管理当前模型的音色。轻量中文默认显示四种音色，可从十二种内置音色中添加。隐藏保留名称与顺序，删除后可重新添加。构建前用 `python dev/prepare_voices.py 原版目录/voices.bin` 从 [sherpa-onnx 原版压缩包](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2) 重建两组额外音色表。

### 录制和保存个人音色

1. 在「整段音色 → 设置」选择「上传音频」「开始录音」或「从作品选」。使用本人或已授权的人声。首次录音会请求麦克风权限，最长录制 60 秒，切到后台会停止录音。
2. 可试听、裁剪、移除和调整顺序。每个音色最多使用 6 段录音，合计 1 至 12 秒。导入和裁剪的音频会单独保留在「作品」，清除编辑内容不会删除这些文件。
3. 在「参考文本」填写原话，也可导入 TXT 或自动转录后校对。取一个名称，点「保存音色」。可在「我的音色」重新编辑、隐藏或删除。删除音色保留作品，若要删除正在使用的参考录音，请先移除关联音色。
4. 选中个人音色后，手机优先使用已安装的 DotTTS MeanFlow。未安装时使用 FireRedTTS3，需填写参考文本，每次最多朗读 80 字。浏览器开发页使用本机 FireRedTTS3。个人音色也可从「声音克隆」直接选择。内置音色仍由轻量中文合成。

### 音色设计与声音克隆

两个页面共用 [FireRedTTS3 Instruct](https://github.com/FireRedTeam/FireRedTTS3) 的 [Q8_0 文件](https://huggingface.co/audio-cpp/audio.cpp-gguf/blob/d10b30545a7488e023baf7e34833c26a431734d7/FireRedTTS3-Instruct-GGUF/fireredtts3-instruct-q8_0.gguf)，通过 [audio.cpp v0.9.8](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/models/fireredtts3.md) 在 CPU 上运行。手机只需导入这一个文件，模型不随 APK 分发。导入后可在飞行模式使用，无需连接电脑。建议导入前额外留出 4.5 GB 存储空间。

1. 在「音色设计」选择示例或填写音色描述，输入试听台词，点「生成音色试听」。描述和台词分别传给模型。作品不会自动播放。
2. 在作品下点「用此音色克隆」，或在「声音克隆」导入本人或已获授权的 WAV。参考录音需 1 至 12 秒，超长音频可在作品页裁剪。已有合成作品会带入原话，导入录音可点「自动转录」并校对。
3. 输入新台词，点「生成克隆配音」。两种任务的台词都限 80 字，方便短句试听。使用「作品 → 更多」加载原设置。删除参考作品后须重新选择录音。

可选的 [DotTTS](https://github.com/0xShug0/audio.cpp/blob/v0.9.8/docs/models/dots_tts.md) 模块为实验功能，使用手机 CPU。把电脑原有的以下文件复制到手机，在「模型」分别点「从手机导入」。模型导入时会复制到应用私有目录，导入阶段请额外预留存储空间。请保留电脑上的源文件。

| 文件 | 大小 | 用途 |
| --- | ---: | --- |
| fireredtts3-instruct-q8_0.gguf | 4.15 GB | 音色设计、声音克隆，独立于 DotTTS |
| dots-tts-mf-q8_0.gguf | 2.97 GB | MeanFlow 原声合成、参考音色克隆 |
| dots-tts-edit-q8_0.gguf | 2.96 GB | 在原声上分步编辑语气和语速，需要 MeanFlow |

应用按文件大小和 SHA-256 只接受表中的三个 Q8 文件。选中 MeanFlow 后可直接导入 1 至 12 秒参考 WAV，或从作品中选择。若要使用电脑端的个人音色，请在手机上选择相同的参考音频，并将参考录音原话填入文本框。个人音色和电脑台词没有打入 APK。

单模型文件限制为 8,000,000,000 字节。运行时占用另算。启动前要求可用内存达到系统低内存阈值加上 4.5 GB（DotTTS）或 5.5 GB（FireRedTTS3，保守预留值）。先释放原声模型，再加载编辑模型。独立进程每 2 秒检查系统低内存标记与常驻内存，检测到低内存或进程达到 7.4 GB 时停止。采样保护无法保证瞬时峰值，尚需真机验证，内存有限优先使用轻量中文。

## 本地构建与验证

运行 `启动手机开发页.cmd` 后打开 [手机开发页](http://127.0.0.1:17894/)。统一手机框来自「安卓通用 UI 浏览」的同文档模板。手机内的控件可直接操作和批注。APK 与浏览器均加载 `app/src/main/assets/web`，保存前端文件后刷新页面即可检查改动。运行 `启动手机开发页.cmd --check` 可检查入口文件。

浏览器端通过回环服务运行轻量中文配音和转录，使用 APK 携带的相同 ONNX 模型。电脑上安装 `sherpa-onnx==2.0.1` 和 `numpy` 即可运行，也可用 `JISHENG_PREVIEW_PYTHON_PATH` 指向已有环境。开发作品保存在本机用户应用数据的 `Jisheng/Development`。手机端使用 Android 本地引擎和设备里的作品目录，DotTTS 安装、克隆和语气编辑在安卓端操作。手机 APK 无联网权限。

Android 的主界面只从本地 HTTPS 资源映射加载，消息通道绑定到该界面。开发服务的 `POST /api/state` 返回草稿、作品和任务编号，`POST /api/start` 接受 `{kind:"tts",data:{text,voice,speed,pause}}` 或 `{kind:"asr",data:{id}}`，`POST /api/job` 按 `{id}` 查询进度。这些接口只接受开发页同源请求。

手机开发页另支持 `{kind:"design",data:{text,description}}` 和 `{kind:"clone",data:{text,refId,transcript}}`。开发服务从本机共享模型仓库读取 `fireredtts3-instruct-gguf-q8`，通过创作工坊现有 audio.cpp v0.9.8 CPU 程序生成。开发工具和大模型均不进入 APK。缺少文件时不会改用轻量音色。运行 `python -X utf8 tests/check_web.py --studio` 可追加实际合成、导入与转录检查。开发服务的运行、错误日志分别在 `logs/normal.log` 和 `logs/error.log`。共用控件见 [通用组件说明](通用组件说明.md)。

用 PowerShell 7 执行 `./build.ps1`，首次没有缓存时加 `-Online`。使用 Android SDK 36、Build Tools 36.0.0、JDK 17 以上、Gradle 9.4.1。脚本在当前 Windows 账户的本地应用数据目录中单独保管签名，覆盖安装时需要沿用原签名。仓库附有已编译 ARM64 库，可用 `native/build-audiocpp.ps1` 和 `native/build-jni.ps1` 依次重建。

`./test.ps1` 检查 WAV、分段、编辑指令、WebView 的本地安全策略、音频分段读取并运行 Android Lint。安装 Playwright 后，`python -X utf8 tests/check_web.py` 在隔离目录中用无头浏览器检查统一手机框、临时 CSS 批注、生成、试听、转录和历史操作。可用 `JISHENG_BROWSER` 指定本机 Chromium 或 Edge。构建阶段还检查签名、16 KB 对齐、权限、模型白名单和哈希。手机验收时可切到飞行模式，生成一段配音并从作品页试听，再重启确认作品仍可播放。
