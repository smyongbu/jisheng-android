// The development page and its same-origin audio worklet share this file.
(() => {
  "use strict";
  const rate = 24000;
  if (typeof AudioWorkletProcessor !== "undefined") {
    class VoiceCapture extends AudioWorkletProcessor {
      process(inputs) {
        const samples = inputs[0]?.[0];
        if (samples) this.port.postMessage(samples);
        // Leave the output silent. The microphone must not play through the speakers.
        return true;
      }
    }
    registerProcessor("voice-capture", VoiceCapture);
    return;
  }

  const moduleUrl = document.currentScript?.src || "/ui/voice-input.js";
  let recording = null;

  function wavFile(name, channels, frames) {
    if (!frames) throw new Error("没有收到音频，请检查麦克风或音频文件");
    const buffer = new ArrayBuffer(44 + frames * 2);
    const view = new DataView(buffer);
    const tag = (offset, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    tag(0, "RIFF");
    view.setUint32(4, buffer.byteLength - 8, true);
    tag(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, "data");
    view.setUint32(40, frames * 2, true);
    for (let i = 0; i < frames; i++) {
      let value = 0;
      for (const channel of channels) value += channel[i];
      const pcm = Math.round(value * 32768 / channels.length);
      view.setInt16(44 + 2 * i, Math.min(32767, Math.max(-32768, pcm)), true);
    }
    return new File([buffer], name, {type:"audio/wav"});
  }

  function release(session) {
    if (recording === session) recording = null;
    session.stream?.getTracks().forEach(track => track.stop());
    session.node?.port.close();
    session.node?.disconnect();
    if (session.context.state !== "closed") session.context.close().catch(() => {});
  }

  async function start() {
    if (recording) throw new Error("正在录音，请先停止");
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      throw new Error("当前浏览器不支持录音，请用本机浏览器打开开发页，或上传音频");
    }
    const session = {context:new AudioContext({sampleRate:rate}), audio:new Float32Array(60 * rate), frames:0};
    recording = session;
    try {
      const context = session.context;
      await context.audioWorklet.addModule(moduleUrl);
      if (recording !== session) throw new Error();
      session.stream = await navigator.mediaDevices.getUserMedia({
        audio:{channelCount:1, autoGainControl:false, echoCancellation:false, noiseSuppression:false}
      });
      if (recording !== session) throw new Error();
      const node = new AudioWorkletNode(context, "voice-capture", {channelCount:1, channelCountMode:"explicit"});
      session.node = node;
      node.port.onmessage = event => {
        const count = Math.min(event.data.length, session.audio.length - session.frames);
        if (count > 0) {
          session.audio.set(event.data.subarray(0, count), session.frames);
          session.frames += count;
        }
      };
      context.createMediaStreamSource(session.stream).connect(node).connect(context.destination);
      await context.resume();
      if (recording !== session) throw new Error();
    } catch (error) {
      const cancelled = recording !== session;
      release(session);
      if (cancelled) throw new Error("录音已取消");
      if (error.name === "NotAllowedError") throw new Error("请允许浏览器使用麦克风，再开始录音");
      if (error.name === "NotFoundError") throw new Error("未找到麦克风，请连接设备后重试");
      throw new Error("无法启动录音，请检查麦克风是否可用，或上传音频");
    }
  }

  async function stop(cancel = false) {
    const session = recording;
    if (session) release(session);
    if (cancel) return null;
    if (!session) throw new Error("请先开始录音");
    return wavFile("录音 " + new Date().toTimeString().slice(0, 8).replaceAll(":", "-") + ".wav",
                   [session.audio], session.frames);
  }

  // Only inspect the header. The upload handler checks the complete data chunk.
  function pcm16(view) {
    if (view.byteLength < 44 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return false;
    for (let offset = 12; offset + 24 <= view.byteLength;) {
      const size = view.getUint32(offset + 4, true);
      if (view.getUint32(offset) === 0x666d7420) {
        const channels = view.getUint16(offset + 10, true);
        const hz = view.getUint32(offset + 12, true);
        return size >= 16 && view.getUint16(offset + 8, true) === 1 && view.getUint16(offset + 22, true) === 16 &&
          (channels === 1 || channels === 2) && hz >= 1000 && hz <= 384000;
      }
      offset += 8 + size + (size & 1);
    }
    return false;
  }

  async function wave(file) {
    if (!file?.size) throw new Error("音频文件为空");
    if (file.size > 100000000) throw new Error("请选择 100 MB 以内的音频");
    const header = new DataView(await file.slice(0, 65536).arrayBuffer());
    if (pcm16(header)) return file;
    if (file.size > 4 * 1024 * 1024) throw new Error("其他格式请先裁至 4 MB 以内，或转为 16 位 PCM WAV");
    let decoded;
    try {
      decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
    } catch {
      throw new Error("浏览器无法解码这段音频，请改用 16 位 PCM WAV");
    }
    if (decoded.duration > 120) throw new Error("其他格式音频请先裁至 2 分钟内，或转为 16 位 PCM WAV");
    const channels = Array.from({length:decoded.numberOfChannels}, (_, i) => decoded.getChannelData(i));
    return wavFile(file.name.replace(/\.[^.]+$/, "") + ".wav", channels, decoded.length);
  }

  async function text(file) {
    if (!file?.size) throw new Error("文本文件为空");
    if (file.size > 65536) throw new Error("请选择 64 KB 以内的 TXT 文件");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decode = encoding => new TextDecoder(encoding, {fatal:true}).decode(bytes);
    let content;
    try {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) content = decode("utf-16le");
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) content = decode("utf-16be");
      else {
        try { content = decode("utf-8"); }
        catch { content = decode("gb18030"); }
      }
    } catch {
      throw new Error("无法读取文本，请将 TXT 另存为 UTF-8 后重试");
    }
    content = content.replace(/\r\n?/g, "\n").trim();
    if (!content || content.includes("\0")) throw new Error("请选择含录音原话的 TXT 文件");
    if (content.length > 260) throw new Error("参考文本最多 260 字，请只保留录音原话");
    return content;
  }

  window.VoiceInput = {start, stop, wave, text};
})();
