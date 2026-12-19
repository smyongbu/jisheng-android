# 即声 · 安卓离线配音

给短视频配旁白，给故事里的角色挑声音，或者用自己的声音补录一句。即声在手机上生成音频，导入模型后，开飞行模式也能用。

**[下载安卓安装包](https://github.com/smyongbu/jisheng-android/releases/latest)**　·　[第一次配音](#第一次配音)　·　[功能示例](#功能示例)　·　[挑选模型](#挑选模型)　·　[常见问题](#常见问题)

**先听听四种内置音色**

[▶ 女声 1](https://cdn.jsdelivr.net/gh/smyongbu/jisheng-android@v0.1.4/app/src/main/assets/speakers/0.wav)　[▶ 女声 2](https://cdn.jsdelivr.net/gh/smyongbu/jisheng-android@v0.1.4/app/src/main/assets/speakers/1.wav)　[▶ 男声 1](https://cdn.jsdelivr.net/gh/smyongbu/jisheng-android@v0.1.4/app/src/main/assets/speakers/2.wav)　[▶ 男声 2](https://cdn.jsdelivr.net/gh/smyongbu/jisheng-android@v0.1.4/app/src/main/assets/speakers/3.wav)

四段参考录音读的是同一句话，方便比较音色。也可以在即声里点「整段音色」旁的「试听」。

## 第一次配音

准备一台 **Android 9 或更高版本的 64 位 ARM 手机**。下图从左到右是导入模型、输入台词和导出作品，点图可放大。

<p align="center">
  <img width="31%" src="docs/screens/models.png" alt="第一步，在本地模型页选择 DotTTS MeanFlow 的模型文件">
  <img width="31%" src="docs/screens/voice.png" alt="第二步，输入咖啡旁白，选女声 1，点生成整段配音">
  <img width="31%" src="docs/screens/works.png" alt="第三步，在我的作品里展开更多，点导出">
</p>

第一次可以用这句咖啡广告试试。

> 把清晨的阳光，装进这一杯咖啡。让一天的好心情，从第一口香浓开始。

1. **装好即声，导入模型。** 在发布页的 Assets 里下载并安装 `.apk`，再用浏览器下载 [配音模型 MeanFlow（2.97 GB）](https://huggingface.co/audio-cpp/audio.cpp-gguf/blob/6cfb9fb92f11caa4c99665eff95f9ed44daad818/DotTTS-MF-GGUF/dots-tts-mf-q8_0.gguf)。打开即声，点右上角「模型」，在 DotTTS MeanFlow 下点「选择模型文件」，选中刚下载的 `.gguf` 文件。
2. **贴上台词，选个声音。** 回到「配音」，把上面的句子贴进「整段台词」，选「女声 1」。如果按钮显示「加载模型」，先点一下，等它变成「生成整段配音」再点一次。
3. **听一遍，保存到手机。** 点播放键试听。满意后，打开右上角「作品」，点这条配音的「更多」→「导出」，保存为 WAV，就能放进剪辑软件了。

图中使用 v0.1.4 发布版界面和示例台词。如果你的版本显示「提交任务」，点一次就会自动加载模型并生成。

## 功能示例

想从零设计声音，选「音色设计」。已经有一段录音，想换台词就选「声音克隆」，只想改语气或语速就选「声音编辑」。

<p align="center">
  <img width="31%" src="docs/screens/app-design.png" alt="音色设计，沉稳男声朗读渔船出港的故事">
  <img width="31%" src="docs/screens/app-clone.png" alt="声音克隆，录音原话与新台词分开填写">
  <img width="31%" src="docs/screens/app-edit.png" alt="声音编辑，选择轻快自然，语速调到 115%">
</p>

### 音色设计 · 给故事找个讲述者

选「沉稳男声」，输入一句试听台词，比如「天刚亮，第一艘渔船就驶出了港口。」点「生成音色试听」，再换成「温柔旁白」，用同一句话听听差别。

也可以直接写下想要的声音，比如「男声，低沉温和，语速稍慢」。喜欢这次的效果，就在作品的「更多」里点「保存音色」。

### 声音克隆 · 用自己的声音说新台词

在「声音克隆」里录一段 **1 到 12 秒**的清晰单人录音，或导入已获授权的录音。分清下面两个框，点「生成克隆配音」就行。

- **录音原话**填录音里实际说的内容，比如「大家好，欢迎收听今天的节目，我们一起看看这款手机。」
- **新台词**填这次想让它说的话，比如「今天试试这款手机的相机，看看夜景拍得怎么样。」

### 声音编辑 · 给同一句话换个语气

刚才的咖啡旁白听起来太慢？在「作品」里点「更多」→「编辑」，核对「音频原话」，选「轻快自然」，把语速调到 115%，再点「生成新音频」。原版会保留，可以来回对比。

## 挑选模型

安装包不含模型。**给文字配音只需下载第一行的 MeanFlow**。点下表的模型名进入文件页，再点下载。每个模型都从即声右上角的「模型」导入。

| 我想做什么 | 选择哪个模型 | 文件大小 |
| --- | --- | ---: |
| 给文字配音 | [DotTTS MeanFlow](https://huggingface.co/audio-cpp/audio.cpp-gguf/blob/6cfb9fb92f11caa4c99665eff95f9ed44daad818/DotTTS-MF-GGUF/dots-tts-mf-q8_0.gguf) | 2.97 GB |
| 给已有音频调语气、语速 | [DotTTS Edit](https://huggingface.co/audio-cpp/audio.cpp-gguf/blob/6cfb9fb92f11caa4c99665eff95f9ed44daad818/DotTTS-Edit-GGUF/dots-tts-edit-q8_0.gguf) | 2.96 GB |
| 设计音色，也想克隆声音 | [FireRedTTS3 Instruct](https://huggingface.co/audio-cpp/audio.cpp-gguf/blob/6cfb9fb92f11caa4c99665eff95f9ed44daad818/FireRedTTS3-Instruct-GGUF/fireredtts3-instruct-q8_0.gguf) | 4.15 GB |
| 换个模型试试克隆 | [FireRedTTS3 Base](https://huggingface.co/audio-cpp/audio.cpp-gguf/blob/6cfb9fb92f11caa4c99665eff95f9ed44daad818/FireRedTTS3-Base-GGUF/fireredtts3-base-q8_0.gguf) | 4.18 GB |
| 自动填写中文录音原话（也可手填） | [Zipformer 中文识别](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-small-ctc-zh-int8-2025-04-01/blob/763e4e5169ede1a08c65ee03b20ee6adb797ad0a/model.int8.onnx) | 26 MB |

## 常见问题

**我的手机能用吗？**

需要 Android 9 或更高版本的 64 位 ARM 手机。上表是存文件用的空间。生成时还要看手机当时空闲的运行内存，扣除系统预留后，DotTTS 需要约 4.5 GB，FireRedTTS3 需要约 5.5 GB。提示内存不足时，先关掉其他占内存的应用再试。

**模型导入失败怎么办？**

检查文件有没有下完，再核对模型名称。给文字配音选 MeanFlow，改已有录音选 Edit。两个文件大小很接近，不能互换。导入时手机会保存一份副本，记得多留一份文件的空间。

**录音会上传吗？卸载后还能找回来吗？**

即声没有申请联网权限，录音、台词和作品都保存在手机上。清除应用数据或卸载前，请先导出想保留的作品。

---

[更多用法与开发说明](docs/guide.md) · [反馈问题](https://github.com/smyongbu/jisheng-android/issues) · [许可说明](LICENSING.md)
