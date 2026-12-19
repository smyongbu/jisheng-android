// File import helpers for the phone preview.
(() => {
  "use strict";
  const rate = 24000;

  function wavFile(name, channels, frames) {
    if (!frames) throw new Error("音频文件为空");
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

  // Match the encoding and size limits of the Android document picker.
  async function transcript(file,limit=260) {
    if (!file?.size) throw new Error("TXT 文件没有文字");
    if (file.size>65536) throw new Error("请选择 64 KB 以内的 TXT 文件");
    const data=new Uint8Array(await file.arrayBuffer());
    let encoding="utf-8";
    if (data[0]===0xff && data[1]===0xfe) encoding="utf-16le";
    if (data[0]===0xfe && data[1]===0xff) encoding="utf-16be";
    const decode=name=>new TextDecoder(name,{fatal:true}).decode(data);
    let text;
    try {
      text=decode(encoding);
    } catch {
      if (encoding==="utf-8") {
        try { text=decode("gb18030"); }
        catch { /* Unrecognized encoding. */ }
      }
      if (!text) throw new Error("无法识别 TXT 编码，请另存为 UTF-8 后重试");
    }
    if (text.includes("\0")) throw new Error("请导入纯文本 TXT 文件");
    text=text.replace(/\r\n?/g,"\n").trim();
    if (!text) throw new Error("TXT 文件没有文字");
    if (text.length>limit) throw new Error("最多 "+limit+" 字，请精简后导入");
    return text;
  }

  window.VoiceInput = {wave, transcript};
})();
