"""Loopback development server. Both entry points use the packaged WebView source."""
import argparse
from array import array
from collections import deque
from contextlib import ExitStack
from dataclasses import dataclass
from html import escape
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from dev.meanflow import MeanFlow

ROOT = Path(__file__).resolve().parent
UI = ROOT / "app/src/main/assets/web"
SHELL = ROOT / "dev/shell"
STATIC = {
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".ttf": "font/ttf",
}
VOICES = [f"{gender}声 {n}" for first in (1, 3, 5) for gender in ("女", "男") for n in (first, first + 1)]
MAX_WAVE = 100_000_000
FFMPEG = ROOT.parents[1] / "创作工坊/tools/ffmpeg-runtime/ffmpeg.exe"
LOG = logging.getLogger("jisheng.preview")
AUDIO_CLI = ROOT.parents[1] / "创作工坊/TTS模型/运行环境/audio.cpp-v0.9.8-cpu/audiocpp_cli.exe"
SPEAKERS = UI.parent / "speakers"
DOTS_ROOT = ROOT.parents[1] / "创作工坊/TTS模型/dots.tts"
DOTS_MODELS = (DOTS_ROOT / "dots-tts-mf-q8_0.gguf", DOTS_ROOT / "dots-tts-edit-q8_0.gguf")
DOTS_SIZES = (2_965_377_472, 2_962_805_408)
FIRE_WEIGHTS = (Path("D:/程序/共享模型仓库/fireredtts3-instruct-gguf-q8") /
                "d10b30545a7488e023baf7e34833c26a431734d7/fireredtts3-instruct-q8_0.gguf")
BASE_WEIGHTS = DOTS_ROOT.parent / "audio.cpp/FireRedTTS3-Base-GGUF/fireredtts3-base-q8_0.gguf"
FIRE_MODELS = {
    "instruct": ("FireRedTTS3 Instruct", FIRE_WEIGHTS, 4_149_194_336),
    "base": ("FireRedTTS3 Base", BASE_WEIGHTS, 4_180_336_192),
}
STUDIO = {"design":"音色设计", "clone":"声音克隆"}
GENERATORS = {"tts", "edit", *STUDIO}


def script_segments(script):
    for line in script.splitlines():
        for part in re.split(r"(?<=[。！？!?；;])", line):
            part = part.strip()
            while part:
                end = min(32, len(part))
                if len(part) > 32:
                    for index in range(31, 15, -1):
                        if part[index] in "，、,：: ":
                            end = index + 1
                            break
                if re.search(r"\w", part[:end]):
                    yield part[:end].strip()
                part = part[end:].strip()


def dots_ready(index):
    model = DOTS_MODELS[index]
    engine = AUDIO_CLI if index else AUDIO_CLI.with_name("audiocpp_server.exe")
    return engine.is_file() and model.is_file() and model.stat().st_size == DOTS_SIZES[index]


def fire_ready(model="instruct"):
    _, weights, size = FIRE_MODELS[model]
    return AUDIO_CLI.is_file() and weights.is_file() and weights.stat().st_size == size


def checked_text(value, limit):
    if not isinstance(value,str) or "\0" in value or len(value.encode("utf-16-le"))//2 > limit:
        raise ValueError("输入文字超过限制或含无效字符")
    return value


def validate_scripts(texts, batch):
    if not 1 <= len(texts) <= 100:
        raise ValueError("每次批量配音可提交 1 至 100 条台词")
    total = 0
    for index, text in enumerate(texts, 1):
        prefix = f"第 {index} 条" if batch else ""
        if not isinstance(text, str) or "\0" in text or not any(c.isalnum() for c in text):
            raise ValueError(prefix + "台词需包含文字或数字")
        length = len(text.encode("utf-16-le")) // 2
        if length > 1500:
            raise ValueError(prefix + "台词最多 1500 字")
        total += length
        if total > 15000:
            raise ValueError(prefix + "超出批量配音总长度限制 15000 字")
        if len(list(script_segments(text))) > 100:
            raise ValueError(prefix + "台词最多 100 段")


def studio_settings(kind, data, render=False):
    if not isinstance(data,dict):
        raise ValueError("无效的声音设置")
    meta = {"kind":kind,"name":STUDIO[kind]}
    fields = {"description":180} if kind=="design" else {"refId":100,"transcript":260}
    for key, size in {"text":80, **fields}.items():
        meta[key] = checked_text(data.get(key,""),size)
    if kind=="clone":
        language = checked_text(data.get("language","Chinese"),24)
        if not re.fullmatch(r"[A-Za-z]+(?:_[A-Za-z]+)?",language):
            raise ValueError("无效的台词语言或方言")
        meta["language"] = language
        model = data.get("cloneModel", "instruct")
        if not isinstance(model, str) or model not in FIRE_MODELS:
            raise ValueError("请选择可用的声音克隆模型")
        meta["cloneModel"] = model
    if render and kind=="clone" and data.get("voiceName"):
        raise ValueError("配音已统一使用 DotTTS，请刷新页面")
    if render:
        if not any(c.isalnum() for c in meta["text"]):
            raise ValueError("请填写要朗读的台词")
        if not all(meta[k].strip() for k in fields):
            raise ValueError("请填写音色描述" if kind=="design" else "请选择参考录音并填写原话")
    return meta


def page_html():
    source = (UI / "index.html").read_text(encoding="utf-8")
    app = source.split("<!-- app-start -->",1)[1].split("<!-- app-end -->",1)[0]
    return (SHELL / "index.html").read_text(encoding="utf-8").replace("<!-- app-slot -->", app)


def new_id():
    return f"{int(time.time()*1000)}-{uuid.uuid4().hex[:8]}"


def save_json(path, value):
    temp = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent,
            prefix=f".{path.name}.", suffix=".part", delete=False,
        ) as stream:
            temp = Path(stream.name)
            json.dump(value, stream, ensure_ascii=False)
        for attempt in range(4):
            try:
                os.replace(temp, path)
                break
            except PermissionError:
                # A Windows reader can temporarily prevent replacing the destination.
                if os.name != "nt" or attempt == 3:
                    raise
                time.sleep(0.05 * (attempt + 1))
    finally:
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except OSError:
                LOG.warning("保存临时文件清理失败", exc_info=True)


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def validated_rhythms(data):
    rows = data.get("rows")
    if not isinstance(rows,list) or len(rows)>64:
        raise ValueError("节奏列表无效，最多 64 项")
    seen = set()
    result = []
    for row in rows:
        if not isinstance(row,dict) or not isinstance(row.get("hidden"),bool):
            raise ValueError("节奏显示设置无效")
        key = row.get("id")
        if type(key) is not int or not 0 <= key <= 2_147_483_647 or key in seen:
            raise ValueError("节奏编号无效或重复")
        seen.add(key)
        item = {"id":key,"hidden":row["hidden"]}
        # The six built-in presets are defined in the shared WebView UI.
        if key >= 6:
            name = checked_text(row.get("name"),20).strip()
            if not name:
                raise ValueError("节奏名称不能为空")
            speed = row.get("speed")
            if type(speed) is not int or not 80 <= speed <= 145:
                raise ValueError("语速请输入 80 到 145 之间的整数")
            item.update(name=name,speed=speed,style=checked_text(row.get("style",""),80))
        result.append(item)
    library = {"rows":result}
    if "defaultsVersion" in data:
        version = data["defaultsVersion"]
        if type(version) is not int or not 0 <= version <= 2_147_483_647:
            raise ValueError("内置风格版本无效")
        library["defaultsVersion"] = version
    return library


def tuning(meta,key):
    default,low,high = {"steps":(4,1,16),"seed":(1234,0,999999)}.get(key,(4,1,8))
    settings=meta.get("tuning")
    value=settings.get(key) if isinstance(settings,dict) else None
    return str(max(low,min(high,value)) if type(value) is int else default)


def edit_settings(data, render=False):
    if not isinstance(data,dict):
        raise ValueError("无效的声音编辑设置")
    speed, preset = data.get("speed",100), data.get("preset",-1)
    if type(speed) is not int or not 80 <= speed <= 145:
        raise ValueError("语速请输入 80 到 145 之间的整数")
    if type(preset) is not int or not -1 <= preset <= 2_147_483_647:
        raise ValueError("风格编号无效")
    source_job = checked_text(data.get("sourceJobId", ""), 100)
    meta = dict(kind="edit", name="声音编辑", speed=speed, preset=preset,
                sourceId=checked_text(data.get("sourceId",""),100),
                text="" if render and source_job else checked_text(data.get("text",""),1500),
                style=checked_text(data.get("style",""),80))
    if source_job:
        if meta["sourceId"]:
            raise ValueError("请只选择一个音频或任务作为编辑来源")
        meta["sourceJobId"] = source_job
    if render:
        if not source_job and not meta["sourceId"]:
            raise ValueError("请选择要编辑的音频")
        if not source_job and not any(c.isalnum() for c in meta["text"]):
            raise ValueError("请填写音频原话")
        if not meta["style"].strip() and speed==100:
            raise ValueError("请调整语气或语速")
    return meta


def validated_draft(data):
    draft = {}
    for key, size in (("text",1500),("style",80),("refId",100),("transcript",260)):
        draft[key] = checked_text(data.get(key,""),size)
    for key,default,lo,hi in (("voice",0,0,len(VOICES)-1),("speed",100,80,145),
                              ("preset",0,-1,2_147_483_647)):
        value = data.get(key,default)
        if type(value) is not int or not lo <= value <= hi:
            raise ValueError("配音设置超出范围")
        draft[key] = value
    draft.update(dots=True,fireVoice=False,pause=0,useStyle=data.get("useStyle") is not False)
    if "edit" in data:
        draft["edit"]=edit_settings(data["edit"])
    for kind in STUDIO:
        if kind in data:
            draft[kind]=studio_settings(kind,data[kind])
    return draft


def wav_duration(path, verify_data=False):
    with wave.open(str(path),"rb") as sound:
        rate, count = sound.getframerate(), sound.getnframes()
        if sound.getsampwidth() != 2 or sound.getnchannels() not in (1,2) or not 1000 <= rate <= 384000 or count <= 0:
            raise ValueError("请选择 16 位 PCM 单声道或双声道 WAV")
        if verify_data:
            sound.setpos(count-1)
            if len(sound.readframes(1)) != 2*sound.getnchannels():
                raise ValueError("WAV 内容不完整")
        return (count*1000 + rate-1)//rate


def denoise_audio(source, output):
    if not 100 <= wav_duration(source, True) <= 60000:
        raise ValueError("请选择 0.1 至 60 秒的音频")
    exe = str(FFMPEG) if FFMPEG.is_file() else shutil.which("ffmpeg")
    if not exe:
        raise ValueError("开发环境缺少 FFmpeg，无法试听降噪")
    with wave.open(str(source), "rb") as sound:
        rate = sound.getframerate()
        step = rate // 10
        channels = sound.getnchannels()
        levels = []
        while data := sound.readframes(step):
            samples = array("h",data)
            if sys.byteorder != "little":
                samples.byteswap()
            mono = samples if channels == 1 else ((samples[i]+samples[i+1])/2 for i in range(0,len(samples),2))
            levels.append(sum(value*value for value in mono)/(len(samples)//channels))
    span = min(5,len(levels))
    best = min(range(len(levels)-span+1),key=lambda i: sum(levels[i:i+span]))
    ordered = sorted(levels)
    length = best*step/rate
    end = (best+span)*step/rate
    profile_duration = end-length
    if span == 5 and sum(levels[best:best+span])/span < .12*ordered[len(ordered)*3//4]:
        # Learn the profile before the original samples enter the filter.
        graph = (
            f"[0:a]asplit[full][noise];[noise]atrim=start={length}:end={end},"
            "asetpts=PTS-STARTPTS[profile];[profile][full]concat=n=2:v=0:a=1,"
            "highpass=f=65,apad=pad_dur=0.025,asendcmd=c='0.03 afftdn sn start;0.40 afftdn sn stop',"
            f"afftdn=nr=9:nf=-48:gs=5,atrim=start={profile_duration+.025},asetpts=PTS-STARTPTS[out]"
        )
    else:
        graph = "[0:a]highpass=f=65[out]"
    # At 24 kHz the denoiser introduces 25 ms of delay. Keep preview and original aligned.
    args = [exe,"-nostdin","-v","error","-y","-i",str(source),"-filter_complex",
            graph.replace("[0:a]", "[0:a]aresample=24000,aformat=channel_layouts=mono,"),
            "-map","[out]","-c:a","pcm_s16le",str(output)]
    result = subprocess.run(args,capture_output=True,timeout=12)
    if result.returncode:
        raise ValueError("无法处理这段音频")


@dataclass
class RenderRequest:
    status: dict
    meta: dict
    load_id: str
    auto_load: bool


class Workspace:
    simulated = False

    def __init__(self, data, python_path):
        self.data = data
        data.mkdir(parents=True,exist_ok=True)
        self.environment = dict(os.environ, PYTHONUTF8="1")
        if python_path:
            self.environment["PYTHONPATH"] = str(python_path)
        self.lock = threading.RLock()
        self.jobs = deque()
        self.recent = deque(maxlen=20)
        self.completed_controls = {}
        self.loaded = {}
        self.interrupt = threading.Event()
        self.process = None
        self.meanflow = None
        self.expiry = None
        self.noise_preview = None
        self.transcription_source = None
        try:
            self.engine = subprocess.run(
                [sys.executable,"-c","import numpy, sherpa_onnx"],env=self.environment,
                stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15).returncode == 0
        except subprocess.TimeoutExpired:
            self.engine = False
            LOG.warning("转录依赖探测超时，继续启动开发预览")

    def path(self, id, suffix):
        if not isinstance(id,str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}",id):
            raise ValueError("无效的作品编号")
        return self.data / (id + suffix)

    def take(self, id):
        path = self.path(id,".wav")
        if not path.is_file() or not self.path(id,".json").is_file():
            raise ValueError("作品不存在")
        return path

    def voice_library(self, payload):
        library = {}
        for group in ("lite","dots"):
            # Older development pages only send the built-in voice list.
            if group=="dots" and group not in payload:
                library[group] = read_json(self.data/"voices.json").get(group,[])
                continue
            rows = payload.get(group)
            if not isinstance(rows,list) or (group=="lite" and len(rows)>len(VOICES)):
                raise ValueError("音色列表无效")
            ids, names = set(), set()
            library[group] = []
            for row in rows:
                if not isinstance(row,dict) or not isinstance(row.get("hidden"),bool):
                    raise ValueError("音色显示设置无效")
                name = checked_text(row.get("name"),20).strip()
                key = row.get("id")
                item = {"name":name,"id":key,"hidden":row["hidden"]}
                if group=="lite":
                    if type(key) is not int or key not in range(len(VOICES)):
                        raise ValueError("音色编号无效")
                else:
                    if not 1000 <= wav_duration(self.take(key),True) <= 12000:
                        raise ValueError("参考音频请保留 1 至 12 秒")
                    item["transcript"] = checked_text(row.get("transcript",""),260)
                    if "clips" in row:
                        clips = row["clips"]
                        if not isinstance(clips,list) or not 1 <= len(clips) <= 6:
                            raise ValueError("参考音频最多 6 段")
                        for clip in clips:
                            # The merged WAV is authoritative if a source was later deleted.
                            self.path(clip,".wav")
                        item["clips"] = clips
                if not name or key in ids or name in names:
                    raise ValueError("音色重复或名称为空")
                ids.add(key)
                names.add(name)
                library[group].append(item)
        return library

    def commit(self, file, meta):
        id = new_id()
        meta = dict(meta,id=id,time=int(time.time()*1000),duration=wav_duration(file,True))
        wav = self.path(id,".wav")
        os.replace(file,wav)
        try:
            save_json(self.path(id,".json"),meta)
        except Exception:
            wav.unlink()
            raise
        return meta

    def state(self):
        takes = [read_json(file) for file in sorted(self.data.glob("[0-9]*.json"),reverse=True)
                 if file.with_suffix(".wav").is_file()]
        return {**self.queue_state(), "supportsDenoise":True, "parallelTranscription":True, "takes":takes,"draft":read_json(self.data/"draft.json"),
                "voiceLibrary":read_json(self.data/"voices.json"),"speakers":VOICES,
                "rhythmLibrary":read_json(self.data/"rhythms.json"),
                "models":[{"name":name,"installed":dots_ready(i)}
                          for i,name in enumerate(("DotTTS MeanFlow","DotTTS Edit"))] +
                         [{"name":spec[0],"installed":fire_ready(key)}
                          for key,spec in FIRE_MODELS.items()],"engine":self.engine}

    def studio_command(self, meta, output):
        design=meta["kind"]=="design"
        model = "instruct" if design else meta.get("cloneModel","instruct")
        task = "vdes" if design else "clon" if model=="base" else "tts"
        command=[str(AUDIO_CLI),"--family","fireredtts3","--model",str(FIRE_MODELS[model][1]),
                 "--backend","cpu","--task",task,"--language",meta.get("language","Chinese"),
                 "--text",meta["text"].strip(),"--session-option","fireredtts3.mem_saver=true",
                 "--request-option","num_inference_steps="+tuning(meta,"steps"),"--threads",tuning(meta,"fireThreads"),"--out",str(output)]
        if design:
            return command+["--request-option","template_name=voice_design",
                            "--request-option","instruct="+meta["description"].strip()]
        if model=="instruct":
            command.extend(["--request-option","template_name=instruct_tts"])
        return command+["--voice-ref",str(self.take(meta["refId"])),
                        "--request-option","reference_text="+meta["transcript"].strip()]

    def worker_command(self,*args):
        return [sys.executable,str(ROOT/"dev/engine.py"),*map(str,args)]

    def worker_result(self, output):
        try:
            data = json.loads(output.splitlines()[-1])
        except (IndexError, json.JSONDecodeError) as exc:
            raise ValueError("本机音频引擎未返回有效结果，请查看开发日志") from exc
        if "error" in data:
            raise ValueError(data["error"])
        return data["result"]

    def edit_audio(self, action, *args):
        result = subprocess.run(self.worker_command(action,*args),
            capture_output=True,encoding="utf-8",env=self.environment,timeout=60,
            creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        return self.worker_result(result.stdout)

    def release_model(self):
        self.loaded = {}
        if self.expiry:
            self.expiry.cancel()
            self.expiry = None
        if self.meanflow:
            self.meanflow.close()
            self.meanflow = None

    def retain_model(self, job):
        def expire():
            with self.lock:
                if self.expiry is threading.current_thread():
                    self.release_model()
        self.loaded = dict(loadId=self.meanflow.load_id, expires=int(time.time()*1000)+180000)
        job.update(self.loaded)
        self.expiry = threading.Timer(180, expire)
        self.expiry.daemon = True
        self.expiry.start()

    def prepare_edit(self,data):
        meta=edit_settings(data,True)
        source_job = meta.get("sourceJobId")
        if not source_job:
            self.check_edit_audio(meta)
            return meta

        # A task may finish between the user opening the editor and submitting it.
        parent = next((item for item in self.jobs if item.status["id"] == source_job), None)
        if parent and parent.status["kind"] in GENERATORS and parent.status["state"] == "busy":
            meta["text"] = parent.meta["text"]
            return meta
        result = parent.status if parent else next((j for j in self.recent if j["id"] == source_job), {})
        if result.get("state") != "ok" or not result.get("takeId"):
            raise ValueError("来源任务不可用，请重新选择要编辑的音频")
        source = self.take(result["takeId"])
        meta.pop("sourceJobId")
        meta["sourceId"] = result["takeId"]
        meta["text"] = checked_text(read_json(source.with_suffix(".json")).get("text"), 1500)
        return meta

    def check_edit_audio(self, meta):
        source=self.take(meta["sourceId"])
        saved=read_json(source.with_suffix(".json"))
        duration=wav_duration(source,True)
        # Only reuse frame boundaries that belong to this exact script and WAV.
        meta.pop("segmentFrames", None)
        frames=saved.get("segmentFrames")
        if saved.get("text")==meta["text"] and isinstance(frames,list) and 1<len(frames)<=100:
            with wave.open(str(source),"rb") as audio:
                if (all(type(n) is int and 0<n<=60*audio.getframerate() for n in frames)
                    and sum(frames)==audio.getnframes() and len(list(script_segments(meta["text"])))==len(frames)):
                    meta["segmentFrames"]=frames
        if duration>60000 and "segmentFrames" not in meta:
            raise ValueError("长音频需保留原分段台词，或先裁剪到 60 秒内")

    def prepare_job(self, kind, data, texts):
        if not isinstance(data, dict):
            raise ValueError("无效任务")
        if texts is not None and kind != "tts":
            raise ValueError("只有配音支持批量提交台词")
        if kind == "load":
            if not self.simulated and not dots_ready(0):
                raise ValueError("请先导入 DotTTS MeanFlow")
            meta = {}
        elif kind == "edit":
            meta=self.prepare_edit(data)
            if not self.simulated and not dots_ready(1):
                raise ValueError("请先导入 DotTTS Edit")
        elif kind == "tts":
            meta = validated_draft(data if texts is None else dict(data, text=""))
            meta.update(kind="tts",style="",speed=100,preset=0,useStyle=False)
            validate_scripts([meta["text"]] if texts is None else texts, texts is not None)
            ref = meta["refId"]
            if ref and not 1000<=wav_duration(self.take(ref),True)<=12000:
                raise ValueError("请选择 1 至 12 秒的参考录音")
            if not self.simulated and not dots_ready(0):
                raise ValueError("本机缺少 DotTTS MeanFlow 模型或 audio.cpp 引擎")
            names = read_json(self.data/"voices.json").get("dots" if ref else "lite", [])
            default = "参考音色" if ref else VOICES[meta["voice"]]
            meta["name"] = next((v["name"] for v in names if v["id"] == (ref or meta["voice"])), default)
            meta["reference"] = bool(ref)
        elif kind in STUDIO:
            meta=studio_settings(kind,data,True)
            if kind=="clone" and not 1000<=wav_duration(self.take(meta["refId"]),True)<=12000:
                raise ValueError("请选择 1 至 12 秒的参考录音")
            model = meta.get("cloneModel","instruct")
            if not self.simulated and not fire_ready(model):
                raise ValueError(f"本机缺少 {FIRE_MODELS[model][0]} Q8 模型或 audio.cpp 引擎")
        elif kind == "asr":
            if self.transcription_source is not None:
                raise ValueError("正在转录原话")
            if not self.engine:
                raise ValueError("转录需安装 sherpa-onnx 与 numpy")
            meta = {"id":data["id"]}
            self.take(meta["id"])
        else:
            raise ValueError("无效任务")
        if kind!="asr" and isinstance(data.get("tuning"),dict):
            meta["tuning"]=dict(data["tuning"])
        return meta

    def pending_jobs(self):
        # The head owns the engine until all subprocesses and temporary files are released.
        return [dict(item.status, state="busy") for item in self.jobs]

    def queue_state(self):
        queue = self.pending_jobs()
        current = queue[0] if queue else {}
        state = dict(queue=queue, recent=list(self.recent), supportsQueuedEdit=True,
                     job=current.get("id", ""), jobKind=current.get("kind", ""))
        if not queue and self.loaded.get("expires", 0) > time.time()*1000:
            state.update(self.loaded)
        return state

    def job_status(self, job_id):
        for item in self.jobs:
            job = item.status
            if job["id"] == job_id:
                info = job["info"] if job["state"] == "busy" else "正在释放模型…"
                return dict(job, state="busy", info=info, script=item.meta.get("text", ""))
        for job in (*self.completed_controls.values(), *self.recent):
            if job["id"] == job_id:
                return dict(job)
        return {"state":"error", "info":"任务已结束"}

    def remember(self, job):
        if job["kind"] in GENERATORS:
            self.recent.appendleft(job)
        else:
            self.completed_controls[job["kind"]] = job

    def bind_edits(self, job):
        # Bind the output before its parent can fall out of the 20-entry history.
        for item in self.jobs:
            if item.meta.get("sourceJobId") == job["id"]:
                for record in (item.meta, item.status):
                    record.pop("sourceJobId")
                    record["sourceId"] = job["takeId"]

    def skip_edits(self, job):
        # A dependent can only refer to an earlier item. One pass also visits every descendant.
        unavailable = {job["id"]}
        reason = "来源任务已取消，已跳过编辑" if job["state"] == "cancelled" else "来源任务失败，已跳过编辑"
        remaining = deque()
        for item in self.jobs:
            if item.meta.get("sourceJobId") in unavailable:
                item.status.update(state="skipped", info=reason)
                unavailable.add(item.status["id"])
                self.remember(item.status)
            else:
                remaining.append(item)
        self.jobs = remaining

    def launch(self, kind, data, texts=None):
        if self.jobs and (kind not in GENERATORS or self.jobs[0].status["kind"] == "asr"):
            raise ValueError("当前任务正在转录" if self.jobs[0].status["kind"] == "asr" else "当前任务队列运行中，暂时无法单独加载模型或转录")
        # All lines share the same validated reference, voice and model settings.
        settings = self.prepare_job(kind, data, texts)
        entries = [settings] if texts is None else [dict(settings, text=text) for text in texts]
        idle = not self.jobs
        batch = []
        for meta in entries:
            job = dict(id=new_id(), kind=kind, state="busy",
                       text=meta.get("text", "")[:60], name=meta.get("name", ""),
                       info="正在准备…" if idle and not batch else "等待中")
            if kind == "edit":
                job.update(speed=meta["speed"], style=meta["style"])
                source = "sourceJobId" if meta.get("sourceJobId") else "sourceId"
                job[source] = meta[source]
            batch.append(RenderRequest(job, meta, data.get("loadId", ""), data.get("autoLoad") is True))
        self.jobs.extend(batch)
        if idle:
            try:
                threading.Thread(target=self.drain_queue, daemon=True).start()
            except RuntimeError:
                self.jobs.clear()
                raise ValueError("暂时无法启动音频任务，请稍后重试")
        return {"id":batch[0].status["id"], "queue":self.pending_jobs()}

    def cancel(self, job_id, waiting=False):
        item = next((item for item in self.jobs if item.status["id"] == job_id), None)
        if item is None or item.status["state"] != "busy":
            raise ValueError("任务已结束")
        if waiting and item is self.jobs[0]:
            raise ValueError("任务已开始，请在运行中取消")
        job = item.status
        job.update(state="cancelled" if job["kind"] in GENERATORS else "error",
                   info="已取消加载" if job["kind"] == "load" else "已取消任务")
        LOG.info("任务 %s 已取消", job_id)
        self.skip_edits(job)
        if item is not self.jobs[0]:
            self.jobs.remove(item)
            self.remember(job)
        else:
            self.interrupt.set()
            if self.process is not None and self.process.poll() is None:
                self.process.kill()
        return {}

    def reorder_queue(self, job_id, neighbor_id, step):
        if type(step) is not int or not step:
            raise ValueError("无效的移动方向")
        index = next((i for i,item in enumerate(self.jobs) if item.status["id"]==job_id), -1)
        target = index+step
        if not (1 <= index < len(self.jobs) and 1 <= target < len(self.jobs)) or self.jobs[target].status["id"]!=neighbor_id:
            raise ValueError("任务顺序已变化，请重新选择")
        moving = self.jobs[index]
        direction = 1 if step>0 else -1
        for i in range(index+direction,target+direction,direction):
            other = self.jobs[i]
            earlier, later = (moving, other) if step>0 else (other, moving)
            if later.meta.get("sourceJobId")==earlier.status["id"]:
                raise ValueError("声音编辑必须排在它的原音频任务之后")
        del self.jobs[index]
        self.jobs.insert(target,moving)
        return {}

    def drain_queue(self):
        while True:
            try:
                with self.lock:
                    item = self.jobs[0]
                    job = item.status
                    kind = job["kind"]
                    if job["state"] == "busy":
                        job["info"] = "正在准备…"
                        if kind != "tts":
                            self.release_model()
                        elif self.expiry:
                            self.expiry.cancel()
                            self.expiry = None
                        if kind == "edit":
                            self.check_edit_audio(item.meta)
                if job["state"] == "busy":
                    LOG.info("任务 %s 开始 %s", job["id"], kind)
                    self.run_job(job, kind, item.meta, item.load_id, item.auto_load)
            except Exception as exc:
                with self.lock:
                    if job["state"] == "busy":
                        LOG.exception("音频任务 %s 失败", job["id"])
                        job.update(state="error", info=str(exc) or "任务中断")
            with self.lock:
                if job["state"] in ("error", "cancelled"):
                    try:
                        self.release_model()
                    except (OSError, subprocess.TimeoutExpired):
                        LOG.exception("任务 %s 无法释放模型", job["id"])
                self.process = None
                self.interrupt.clear()
                self.jobs.popleft()
                if job["state"] == "ok" and job.get("takeId"):
                    self.bind_edits(job)
                elif job["state"] == "error":
                    self.skip_edits(job)
                self.remember(job)
                if not self.jobs:
                    return

    def run_command(self, job, kind, work, command):
        started=time.monotonic()
        with self.lock:
            if job["state"] != "busy":
                raise InterruptedError("任务已取消")
            log=(work/"worker.log").open("w+",encoding="utf-8")
            self.process = subprocess.Popen(command,env=self.environment,stdout=subprocess.PIPE,stderr=log,
                                            cwd=AUDIO_CLI.parent if kind!="asr" else ROOT,
                                            encoding="utf-8",errors="replace",
                                            creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            process = self.process
        try:
            while True:
                try:
                    output,_ = process.communicate(timeout=15)
                    break
                except subprocess.TimeoutExpired:
                    elapsed=int(time.monotonic()-started)
                    if elapsed>=900:
                        process.kill()
                        process.communicate()
                        raise ValueError("本机处理超时") from None
                    LOG.info("任务 %s %s 已运行 %s 秒",job["id"],kind,elapsed)
                    with self.lock:
                        if job["state"]=="busy" and kind in STUDIO:
                            job["info"]=f"{STUDIO[kind]}中 · 本机 CPU · {elapsed} 秒"
            log.seek(0)
            details=log.read()
            if details and kind=="asr":
                LOG.info("音频引擎任务 %s %s\n%s",job["id"],kind,details[-2400:])
        finally:
            log.close()
        if job["state"]!="busy":
            raise InterruptedError("任务已取消")
        if kind=="asr":
            return self.worker_result(output)
        if process.returncode:
            engine="DotTTS" if kind in ("tts","edit") else "FireRedTTS3"
            raise ValueError(f"{engine} 合成失败（{process.returncode}），请检查可用内存和输入")

    def render_dots(self, job, meta, work):
        if meta["refId"]:
            reference=self.take(meta["refId"])
            transcript=meta["transcript"].strip()
        else:
            reference=SPEAKERS / f"{meta['voice']}.wav"
            transcript=(SPEAKERS/"transcript.txt").read_text(encoding="utf-8").strip()
        lines=list(script_segments(meta["text"]))
        originals=[]
        for i,line in enumerate(lines):
            with self.lock:
                if job["state"]!="busy":
                    raise InterruptedError()
                job["info"]=f"生成原声  {i+1} / {len(lines)}"
            target=work/f"{i}-原声.wav"
            self.meanflow.synthesize(line,reference,transcript,tuning(meta,"seed"),target)
            wav_duration(target,True)
            originals.append(target)
        self.finish_dots(job, meta, work, lines, originals)

    def render_edit(self,job,meta,work):
        source=self.take(meta["sourceId"])
        frames=meta.get("segmentFrames")
        if not frames:
            return self.finish_dots(job,meta,work,[meta["text"].strip()],[source])
        parts=[]
        with wave.open(str(source),"rb") as audio:
            for i,count in enumerate(frames):
                path=work/f"source-{i}.wav"
                with wave.open(str(path),"wb") as part:
                    part.setparams(audio.getparams())
                    part.writeframes(audio.readframes(count))
                parts.append(path)
        self.finish_dots(job,meta,work,list(script_segments(meta["text"])),parts)

    def finish_dots(self, job, meta, work, lines, originals):
        style = meta["style"].strip()
        meta["segmentFrames"] = []
        base=[str(AUDIO_CLI),"--task","tts","--family","dots_tts","--backend","cpu",
              "--threads",tuning(meta,"editThreads"),"--model",str(DOTS_MODELS[1])]
        # Only open a WAV writer once format is known. Closing an unconfigured
        # writer would mask the engine error if editing the first segment fails.
        with ExitStack() as outputs:
            for i,line in enumerate(lines):
                if job["state"] != "busy":
                    raise InterruptedError()
                source=originals[i]
                edits=[]
                if style:
                    edits.append(("调整语气",f'<emo desc="{escape(style)}">{escape(line)}</emo>'))
                if meta["speed"]!=100:
                    edits.append(("调整语速",f'<rate, factor={meta["speed"]/100:g}>{escape(line)}</rate>'))
                for label,instruction in edits:
                    # Edit budgets both source and output, one patch per 160 ms.
                    # Allow a 50% longer output, including the slowest rate (80%).
                    patches=(wav_duration(source)+159)//160
                    budget=max(500,patches*5//2+48)
                    options=["instruct="+instruction,"source_text="+line,"target_text="+line,
                             "source_audio="+str(source),"template_name=edit","use_xvector=auto",
                             "max_tokens="+str(budget)]
                    with self.lock:
                        if job["state"] != "busy":
                            raise InterruptedError()
                        job["info"]=f"{label}  {i+1} / {len(lines)}"
                    args=[item for option in options for item in ("--request-option",option)]
                    source=work/f"{i}-{label}.wav"
                    self.run_command(job,"edit",work,base+["--text",line,*args,"--out",str(source)])
                    if wav_duration(source,True)>90000:
                        raise ValueError("编辑后的单段音频过长，请先裁剪原音频")
                with wave.open(str(source),"rb") as part:
                    if not i:
                        mix = outputs.enter_context(wave.open(str(work/"take.wav"),"wb"))
                        mix.setparams(part.getparams())
                    elif mix.getparams()[:3]!=part.getparams()[:3]:
                        raise ValueError("分段音频格式不一致")
                    meta["segmentFrames"].append(part.getnframes())
                    mix.writeframes(part.readframes(part.getnframes()))

    def run_job(self, job, kind, meta, load_id, auto_load):
        started = time.monotonic()
        with tempfile.TemporaryDirectory(dir=self.data) as directory:
            work = Path(directory)
            needs_load = False
            with self.lock:
                if job["state"] != "busy":
                    return
                if kind in ("load", "tts"):
                    threads = tuning(meta, "mfThreads")
                    reusable = (self.meanflow and self.meanflow.threads == threads
                                and (not self.meanflow.process or self.meanflow.process.poll() is None))
                    needs_load = kind == "load" or (auto_load and not reusable)
                    if needs_load:
                        self.release_model()
                        job["info"] = "正在加载 DotTTS MeanFlow…"
                        self.meanflow = MeanFlow(AUDIO_CLI, DOTS_MODELS[0], threads, self.environment, job["id"])
                    elif not reusable or (not auto_load and self.meanflow.load_id != load_id):
                        raise ValueError("模型已释放或设置已更改，请重新加载")
                    self.process = self.meanflow.process
                if kind in STUDIO:
                    job["info"] = STUDIO[kind]+"中 · 本机 CPU"
            if needs_load:
                self.meanflow.wait_ready()
            if kind == "tts":
                self.render_dots(job, meta, work)
            elif kind == "edit":
                self.render_edit(job, meta, work)
            elif kind in STUDIO:
                self.run_command(job, kind, work, self.studio_command(meta, work/"take.wav"))
            elif kind == "asr":
                result = self.run_command(job, kind, work, self.worker_command("asr", self.take(meta["id"])))
            with self.lock:
                if job["state"] != "busy":
                    return
                if kind == "load":
                    job.update(state="loaded", info="模型已加载")
                elif kind in GENERATORS:
                    take = self.commit(work/"take.wav", meta)
                    label = "声音编辑" if kind == "edit" else STUDIO.get(kind, "配音")
                    job.update(state="ok", takeId=take["id"], info=label+"已保存到作品")
                else:
                    job.update(state="transcribed", info=result["text"])
                if self.meanflow:
                    self.retain_model(job)
                LOG.info("任务 %s 完成 %s 用时 %.1f 秒", job["id"], kind, time.monotonic()-started)

    def transcribe(self, source_id):
        with self.lock:
            if self.transcription_source is not None or (self.jobs and self.jobs[0].status["kind"]=="asr"):
                raise ValueError("正在转录原话")
            if not self.engine:
                raise ValueError("转录需安装 sherpa-onnx 与 numpy")
            source = self.take(source_id)
            self.transcription_source = source_id
        try:
            if self.simulated:
                return {"text":self.line}
            return self.edit_audio("asr",source)
        finally:
            with self.lock:
                self.transcription_source = None

    def dispatch(self, action, payload):
        if action=="transcribe":
            return self.transcribe(payload["id"])
        with self.lock:
            if action=="state":
                return self.state()
            if action=="voiceLibrary":
                save_json(self.data/"voices.json",self.voice_library(payload))
                return {}
            if action=="rhythmLibrary":
                save_json(self.data/"rhythms.json",validated_rhythms(payload))
                return {}
            if action=="draft":
                save_json(self.data/"draft.json",validated_draft(payload))
                return {}
            if action=="start":
                if "texts" in payload and not isinstance(payload["texts"], list):
                    raise ValueError("批量配音请提供台词列表")
                return self.launch(payload["kind"], payload["data"], payload.get("texts"))
            if action=="queue":
                return self.queue_state()
            if action=="reorderQueue":
                return self.reorder_queue(payload["id"],payload["neighborId"],payload["step"])
            if action=="job":
                return self.job_status(payload["id"])
            if action=="cancel":
                return self.cancel(payload["id"], payload.get("waiting") is True)
            if action == "denoisePreview":
                original = self.take(payload["id"])
                with tempfile.TemporaryDirectory(dir=self.data) as directory:
                    result = Path(directory)/"denoised.wav"
                    denoise_audio(original,result)
                    duration = wav_duration(result,True)
                    token = "denoise-" + new_id()
                    if self.noise_preview:
                        self.noise_preview[1].unlink(missing_ok=True)
                    sample = self.data/".denoise-preview.wav"
                    result.replace(sample)
                    self.noise_preview = (token,sample,read_json(original.with_suffix(".json")).get("text",""))
                    return {"id":token,"duration":duration}
            if action in ("denoiseSave","denoiseDiscard"):
                sample = self.noise_preview
                if not sample or sample[0] != payload["id"]:
                    if action == "denoiseDiscard":
                        return {}
                    raise ValueError("降噪试听已失效，请重新处理")
                result = {}
                if action == "denoiseSave":
                    with tempfile.TemporaryDirectory(dir=self.data) as directory:
                        copy = Path(directory)/"denoised.wav"
                        shutil.copyfile(sample[1],copy)
                        meta = self.commit(copy,{"name":"降噪录音","text":sample[2]})
                    result["id"] = meta["id"]
                self.noise_preview = None
                sample[1].unlink(missing_ok=True)
                return result
            if action=="delete":
                if payload["id"]==self.transcription_source:
                    raise ValueError("正在转录这段音频，不能删除")
                if any(payload["id"] in (item.meta.get("refId"), item.meta.get("sourceId"), item.meta.get("id"))
                       for item in self.jobs):
                    raise ValueError("当前任务或排队任务正在使用这段音频，不能删除")
                for row in read_json(self.data/"voices.json").get("dots",[]):
                    if row["id"]==payload["id"]:
                        raise ValueError(f"音色「{row['name']}」正在使用这段录音，请先在整段音色设置中移除该音色")
                self.take(payload["id"]).unlink()
                self.path(payload["id"],".json").unlink()
                return {}
            if action=="joinReference":
                ids = payload.get("ids")
                if not isinstance(ids,list) or not 2 <= len(ids) <= 6:
                    raise ValueError("请选择 2 至 6 段录音")
                files = [self.take(key) for key in ids]
                if not 1000 <= sum(wav_duration(path,True) for path in files) <= 12000:
                    raise ValueError("录音合计需为 1 至 12 秒，请先调整片段")
                with tempfile.TemporaryDirectory(dir=self.data) as directory:
                    out = Path(directory)/"merged.wav"
                    self.edit_audio(action,out,*files)
                    if not 1000 <= wav_duration(out,True) <= 12000:
                        raise ValueError("合并后的参考音频需为 1 至 12 秒")
                    meta = self.commit(out,{"name":"合并录音","text":f"参考音频 · {len(files)} 段","clips":ids})
                    return {"id":meta["id"]}
            if action=="trim":
                file = self.take(payload["id"])
                with tempfile.TemporaryDirectory(dir=self.data) as directory:
                    out = Path(directory)/"trim.wav"
                    self.edit_audio(action,file,out,payload["start"],payload["end"])
                    meta = self.commit(out,{"name":"裁剪片段","text":"裁剪 · "+read_json(file.with_suffix(".json")).get("text","")})
                    return {"id":meta["id"]}
            if action in ("peaks","analyze"):
                return self.edit_audio(action,self.take(payload["id"]))
        raise ValueError("不支持此操作")


class DemoWorkspace(Workspace):
    """Isolated preview data. Only built-in speaker clips are used for simulated jobs."""
    simulated = True
    LOAD_SECONDS = 2.5
    PROCESS_SECONDS = 1.4

    def __init__(self, data, python_path):
        super().__init__(data, python_path)
        self.engine = True
        self.line = (SPEAKERS/"transcript.txt").read_text(encoding="utf-8").strip()
        design = studio_settings("design",dict(text=self.line,description="年轻女声，音色明亮，语气亲切，语速轻快。"))
        ref = self.sample(0,design)
        clone = studio_settings("clone",dict(text=self.line,refId=ref["id"],transcript=self.line))
        self.sample(2,dict(design,description="沉稳男声，咬字清晰，适合新闻播报。"))
        self.sample(4,dict(clone,cloneModel="base"))
        self.sample(1,clone)
        for voice in (2,1):
            draft = validated_draft(dict(text=self.line,voice=voice))
            self.sample(voice,dict(draft,kind="tts",name=VOICES[voice]))
        save_json(data/"draft.json",dict(draft,design=design,clone=clone))
        save_json(data/"voices.json",dict(
            lite=[dict(id=i,name=name,hidden=False) for i,name in enumerate(VOICES[:4])],
            dots=[dict(id=ref["id"],name="清亮旁白",transcript=self.line,hidden=False)]))

    def sample(self, speaker, meta):
        with tempfile.TemporaryDirectory(dir=self.data) as folder:
            audio = Path(folder)/"sample.wav"
            sample = SPEAKERS/f"{speaker}.wav"
            if meta["kind"] == "tts":
                # Simulate one take with the bundled clip, tracking its segment boundaries.
                parts = len(list(script_segments(meta["text"])))
                if not 1 <= parts <= 100:
                    raise ValueError("请输入可朗读的台词，每次最多 100 段")
                with wave.open(str(sample), "rb") as source, wave.open(str(audio), "wb") as out:
                    out.setparams(source.getparams())
                    meta["segmentFrames"] = []
                    for index in range(parts):
                        count = (index+1)*source.getnframes()//parts - source.tell()
                        out.writeframesraw(source.readframes(count))
                        meta["segmentFrames"].append(count)
            else:
                shutil.copyfile(sample,audio)
            return self.commit(audio,dict(meta,demo=True))

    def state(self):
        result = super().state()
        for model in result["models"]:
            model["installed"] = True
        return result

    def run_job(self, job, kind, meta, load_id, auto_load):
        with self.lock:
            if job["state"] != "busy":
                return
            job["info"] = "正在模拟处理…"
        if self.interrupt.wait(self.LOAD_SECONDS if kind=="load" else self.PROCESS_SECONDS):
            return
        with self.lock:
            if job["state"] != "busy":
                return
            if kind == "asr":
                job.update(state="transcribed", info=self.line)
                return
            if kind == "load":
                job.update(state="loaded", info="模拟加载完成")
            else:
                if kind == "edit":
                    with tempfile.TemporaryDirectory(dir=self.data) as folder:
                        copy = Path(folder)/"edited.wav"
                        shutil.copyfile(self.take(meta["sourceId"]), copy)
                        take = self.commit(copy, dict(meta, demo=True))
                else:
                    speaker = meta["voice"] if kind == "tts" else 0
                    if kind == "clone":
                        speaker = 4 if meta["cloneModel"] == "base" else 1
                    take = self.sample(speaker, meta)
                job.update(state="ok", takeId=take["id"],
                           info="模拟编辑已保存，播放原音频" if kind=="edit" else "已添加模拟作品，播放内置样音")
            if kind in ("load", "tts"):
                self.loaded = dict(loadId=job["id"], expires=int(time.time()*1000)+180000)
                job.update(self.loaded)


class PreviewServer(ThreadingHTTPServer):
    # The phone shell and app request their scripts and styles in parallel on cold start.
    request_queue_size = 64


class Preview(BaseHTTPRequestHandler):
    def workspace(self, demo):
        if not demo:
            return self.server.workspace
        with self.server.demo_lock:
            if self.server.demo is None:
                self.server.demo = DemoWorkspace(Path(self.server.demo_dir),self.server.python_path)
            return self.server.demo

    def allowed_host(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def headers_for(self, status, content_type, length, **extra):
        self.send_response(status)
        self.send_header("Content-Type",content_type)
        self.send_header("Content-Length",str(length))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "img-src 'self'; font-src 'self'; media-src 'self'; connect-src 'self'; "
                         "frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
        for key,value in extra.items():
            self.send_header(key.replace("_","-"),value)
        self.end_headers()

    def respond(self, content_type, payload, status=200):
        self.headers_for(status,content_type,len(payload))
        self.wfile.write(payload)

    def json_response(self,payload,status=200):
        self.respond("application/json; charset=utf-8",json.dumps(payload,ensure_ascii=False).encode(),status)

    def do_GET(self):
        if not self.allowed_host():
            self.send_error(400)
            return
        path=urlsplit(self.path).path
        try:
            if path in ("/", "/demo/"):
                self.respond("text/html; charset=utf-8",page_html().encode())
                return
            if path=="/favicon.ico":
                self.headers_for(204,"image/x-icon",0)
                return
            speaker = re.fullmatch(r"/speakers/([0-9]|1[01])\.wav",path)
            if speaker:
                self.audio(SPEAKERS / (speaker[1]+".wav"))
                return
            if path.startswith(("/audio/","/demo/audio/")) and path.endswith(".wav"):
                workspace = self.workspace(path.startswith("/demo/"))
                id = path.split("/audio/",1)[1][:-4]
                sample = workspace.noise_preview
                self.audio(sample[1] if sample and sample[0]==id else workspace.take(id))
                return
            match=re.fullmatch(r"/(ui|shell)/([A-Za-z0-9_.-]+)",path)
            if match:
                folder, name=match.groups()
                file=(UI if folder=="ui" else SHELL)/name
                if file.suffix in STATIC and file.is_file():
                    self.respond(STATIC[file.suffix],file.read_bytes())
                    return
        except (OSError,ValueError):
            LOG.warning("资源读取失败 %s",path,exc_info=True)
        self.send_error(404)

    def audio(self,file):
        with file.open("rb") as source:
            full=file.stat().st_size
            start,end=0,full-1
            request=self.headers.get("Range")
            if request:
                match=re.fullmatch(r"bytes=(\d{0,12})-(\d{0,12})",request)
                if not match or not any(match.groups()):
                    self.headers_for(416,"audio/wav",0,Content_Range=f"bytes */{full}")
                    return
                first,last=match.groups()
                if not first:
                    start=max(full-int(last),0)
                else:
                    start=int(first)
                    if last:
                        end=min(end,int(last))
                if start>end:
                    self.headers_for(416,"audio/wav",0,Content_Range=f"bytes */{full}")
                    return
            length=end-start+1
            headers={"Accept_Ranges":"bytes"}
            if request:
                headers["Content_Range"]=f"bytes {start}-{end}/{full}"
            self.headers_for(206 if request else 200,"audio/wav",length,**headers)
            source.seek(start)
            left=length
            try:
                while left and (block:=source.read(min(left,65536))):
                    self.wfile.write(block)
                    left-=len(block)
            except ConnectionError:
                pass

    def do_POST(self):
        origin=f"http://127.0.0.1:{self.server.server_port}"
        if not self.allowed_host() or self.headers.get("Origin") != origin:
            self.json_response({"error":"仅允许本机开发页面调用"},403)
            return
        path=urlsplit(self.path).path
        demo=path.startswith("/demo/")
        if demo:
            path=path[5:]
        if not re.fullmatch(r"/api/[A-Za-z]+",path):
            self.json_response({"error":"接口不存在"},404)
            return
        action=path.removeprefix("/api/")
        try:
            length=int(self.headers.get("Content-Length","0"))
            limit={"upload":MAX_WAVE,"voiceLibrary":60000,"rhythmLibrary":60000,"start":60000}.get(action,20000)
            if not 0 < length <= limit:
                raise ValueError("请求或 WAV 大小超出限制")
            if action=="upload":
                if self.headers.get_content_type()!="audio/wav": raise ValueError("文件类型应为 WAV")
                result=self.upload(length,self.workspace(demo))
            else:
                if self.headers.get_content_type()!="application/json": raise ValueError("请求格式错误")
                data=json.loads(self.rfile.read(length))
                if not isinstance(data,dict): raise ValueError("请求格式错误")
                result=self.workspace(demo).dispatch(action,data)
            self.json_response({"result":result})
        except PermissionError:
            LOG.warning("操作 %s 的数据访问被拒绝", action, exc_info=True)
            message = "草稿保存失败，预览服务没有数据目录的写入权限。" if action == "draft" else "预览服务无法访问本地数据，请检查数据目录权限。"
            self.json_response({"error": message}, 500)
        except (ValueError, KeyError, TypeError, OSError, wave.Error, EOFError, subprocess.TimeoutExpired) as exc:
            LOG.warning("操作 %s 失败",action,exc_info=True)
            self.json_response({"error":str(exc)[:240] or "请求或音频文件不完整"},400)

    def upload(self,length,workspace):
        filename=unquote(self.headers.get("X-File-Name","导入音频"))[:150]
        with tempfile.TemporaryDirectory(dir=workspace.data) as folder:
            path=Path(folder)/"upload.wav"
            with path.open("wb") as dest:
                left=length
                while left:
                    block=self.rfile.read(min(left,65536))
                    if not block: raise ValueError("文件未传输完整")
                    dest.write(block)
                    left-=len(block)
            duration=wav_duration(path,True)
            if self.headers.get("X-Import-Kind")=="ref" and not 1000<=duration<=12000:
                raise ValueError("参考音频请选 1 至 12 秒的 WAV")
            with workspace.lock:
                return workspace.commit(path,{"name":"导入音频","text":filename})

    def log_message(self, format_string, *args):
        LOG.info(format_string,*args)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=17894)
    parser.add_argument("--data",type=Path,default=Path(os.environ["LOCALAPPDATA"])/"Jisheng/Development")
    parser.add_argument("--python-path",type=Path)
    parser.add_argument("--check",action="store_true")
    args=parser.parse_args()
    if args.check:
        assert page_html().count('id="phoneApp"')==1
        for name in ("app.js","app.css","production.js","reference.js","voice-input.js","phone-dialog.js","phone-dialog.css","ui.ttf"):
            assert (UI/name).is_file(), name
        print("正式 WebView 资源和统一手机框入口检查通过")
        return
    logs=ROOT/"logs"
    logs.mkdir(exist_ok=True)
    formatter=logging.Formatter("%(asctime)s %(levelname)s %(message)s")
    for name,level in (("normal.log",logging.INFO),("error.log",logging.WARNING)):
        handler=RotatingFileHandler(logs/name,encoding="utf-8",maxBytes=2_000_000,backupCount=1)
        handler.setLevel(level)
        if level==logging.INFO:
            handler.addFilter(lambda record: record.levelno<logging.WARNING)
        handler.setFormatter(formatter)
        LOG.addHandler(handler)
    LOG.setLevel(logging.INFO)
    try:
        local_deps=Path(os.environ.get("JISHENG_PREVIEW_PYTHON_PATH") or
                       Path(os.environ.get("ANDROID_HOME","D:/X86/AndroidSDK")).parent/"AndroidData/Jisheng/lite-dev/testpackages")
        python_path=args.python_path or (local_deps if local_deps.is_dir() else None)
        workspace=Workspace(args.data,python_path)
        with tempfile.TemporaryDirectory(prefix="jisheng-demo-") as folder, PreviewServer(("127.0.0.1",args.port),Preview) as server:
            server.demo_lock=threading.Lock()
            server.demo_dir=folder
            server.demo=None
            server.python_path=python_path
            server.workspace=workspace
            LOG.info("开发页启动，端口=%d，同源入口=%s，转录组件=%s",args.port,UI,workspace.engine)
            print(f"http://127.0.0.1:{args.port}/",flush=True)
            try:
                server.serve_forever()
            finally:
                with workspace.lock:
                    workspace.release_model()
    except KeyboardInterrupt:
        pass
    except Exception:
        LOG.exception("开发入口启动失败")
        raise


if __name__=="__main__":
    main()
