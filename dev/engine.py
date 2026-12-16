"""Desktop development adapter for the same bundled ONNX models."""
import json
import os
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx as sherpa

ASSETS = Path(__file__).resolve().parents[1] / "app/src/main/assets"


def read_pcm(filename):
    with wave.open(str(filename), "rb") as sound:
        rate, channels, count = sound.getframerate(), sound.getnchannels(), sound.getnframes()
        if sound.getsampwidth() != 2 or channels not in (1, 2) or not 1000 <= rate <= 384000:
            raise ValueError("请选择 16 位 PCM 单声道或双声道 WAV")
        pcm = np.frombuffer(sound.readframes(count), dtype="<i2")
    if len(pcm) != count * channels or not len(pcm):
        raise ValueError("WAV 内容为空或不完整")
    return pcm.reshape(-1, channels), rate


def save_pcm(filename, pcm, rate):
    with wave.open(str(filename), "wb") as sound:
        sound.setparams((pcm.shape[1], 2, rate, 0, "NONE", "not compressed"))
        sound.writeframes(pcm.astype("<i2", copy=False).tobytes())


def join_reference(output, sources):
    # Match Android Wave.readMono: interpolate up, average sample areas down.
    target = 24000
    clips = []
    for source in sources:
        pcm, rate = read_pcm(source)
        mono = pcm.mean(axis=1)
        count = max(1, len(mono)*target//rate)
        if rate > target:
            edges = np.arange(count+1)*rate/target
            integral = np.concatenate(([0.0], np.cumsum(mono)))
            mono = np.diff(np.interp(edges,np.arange(len(integral)),integral))*target/rate
        elif rate < target:
            mono = np.interp(np.arange(count)*rate/target,np.arange(len(mono)),mono)
        clips.append(mono)
    samples = np.floor(np.concatenate(clips)+0.5).clip(-32768,32767)
    if not target <= len(samples) <= 12*target:
        raise ValueError("合并后的参考音频需为 1 至 12 秒")
    save_pcm(output,samples[:,None],target)


def transcribe(filename):
    with wave.open(str(filename), "rb") as sound:
        if sound.getnframes() > sound.getframerate() * 120:
            raise ValueError("中文转录最长支持 2 分钟，请先裁剪")
    pcm, rate = read_pcm(filename)
    mono = pcm.mean(axis=1, dtype=np.float32) / 32768
    if rate != 16000:
        mono = np.interp(np.arange(0, len(mono), rate / 16000), np.arange(len(mono)), mono).astype(np.float32)
    model = Path("asr")
    recognizer = sherpa.OnlineRecognizer.from_zipformer2_ctc(
        tokens=str(model / "tokens.txt"), model=str(model / "model.int8.onnx"))
    stream = recognizer.create_stream()
    for start in range(0, len(mono), 8000):
        stream.accept_waveform(16000, mono[start:start + 8000])
        while recognizer.is_ready(stream):
            recognizer.decode_stream(stream)
    stream.accept_waveform(16000, np.zeros(12800, dtype=np.float32))
    stream.input_finished()
    while recognizer.is_ready(stream):
        recognizer.decode_stream(stream)
    result = recognizer.get_result(stream).strip()
    if not result:
        raise ValueError("未识别到语音")
    return result


def metrics(filename, action):
    data, rate = read_pcm(filename)
    if action == "trim":
        start, end = map(int, sys.argv[4:6])
        if not 0 <= start < end or end - start < 100 or end > int(np.ceil(len(data) * 1000 / rate)):
            raise ValueError("裁剪范围无效")
        save_pcm(sys.argv[3],data[start*rate//1000:min(len(data),end*rate//1000)],rate)
        return {}
    amp = np.abs(data.astype(np.float32))
    if action == "peaks":
        return {"peaks":[float(x.max() / 32768) if len(x) else 0 for x in np.array_split(amp,100)]}
    def db(value):
        return f"{20*np.log10(value/32768):.1f} dBFS" if value else "静音"
    return {"text":f"时长    {len(data)/rate:.2f} 秒\n采样率    {rate} Hz\n声道    {data.shape[1]}\n"
                   f"峰值    {db(amp.max())}\n均方根电平    {db(np.sqrt(np.mean(amp*amp)))}\n"
                   f"触及满刻度的采样点    {np.count_nonzero((data==-32768)|(data==32767))}"}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    try:
        # Kaldi's Windows file reader needs ASCII paths. Python handles the Unicode workspace.
        os.chdir(ASSETS)
        command, path = sys.argv[1:3]
        if command == "asr":
            result = {"text":transcribe(path)}
        elif command == "joinReference":
            join_reference(path,sys.argv[3:])
            result = {}
        else:
            result = metrics(path,command)
        print(json.dumps({"result":result},ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error":str(exc)},ensure_ascii=False))
        sys.exit(1)
