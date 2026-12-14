"""Loopback development server. Both entry points use the packaged WebView source."""
import argparse
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import re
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
LOG = logging.getLogger("jisheng.preview")
FIRE_CLI = ROOT.parents[1] / "创作工坊/TTS模型/运行环境/audio.cpp-v0.9.8-cpu/audiocpp_cli.exe"
FIRE_WEIGHTS = (Path("D:/程序/共享模型仓库/fireredtts3-instruct-gguf-q8") /
                "d10b30545a7488e023baf7e34833c26a431734d7/fireredtts3-instruct-q8_0.gguf")
STUDIO = {"design":"音色设计", "clone":"声音克隆"}


def fire_ready():
    return FIRE_CLI.is_file() and FIRE_WEIGHTS.is_file() and FIRE_WEIGHTS.stat().st_size == 4_149_194_336


def checked_text(value, limit):
    if not isinstance(value,str) or "\0" in value or len(value.encode("utf-16-le"))//2 > limit:
        raise ValueError("输入文字超过限制或含无效字符")
    return value


def studio_settings(kind, data, render=False):
    if not isinstance(data,dict):
        raise ValueError("无效的声音设置")
    meta = {"kind":kind,"name":STUDIO[kind]}
    fields = {"description":180} if kind=="design" else {"refId":100,"transcript":260}
    for key, size in {"text":80, **fields}.items():
        meta[key] = checked_text(data.get(key,""),size)
    if render and kind=="clone":
        label = checked_text(data.get("voiceName",""),20).strip()
        if label:
            meta.update(name=label,fireVoice=True)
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
    temp = path.with_name(path.name + ".part")
    try:
        temp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        os.replace(temp,path)
    finally:
        temp.unlink(missing_ok=True)


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def validated_draft(data):
    draft = {}
    for key, size in (("text",1500),("style",80),("refId",100),("transcript",260)):
        draft[key] = checked_text(data.get(key,""),size)
    for key,default,lo,hi in (("voice",0,0,len(VOICES)-1),("speed",100,80,130),("pause",160,0,800),("preset",0,-1,5)):
        value = data.get(key,default)
        if type(value) is not int or not lo <= value <= hi:
            raise ValueError("配音设置超出范围")
        draft[key] = value
    draft["dots"] = False
    draft["fireVoice"] = data.get("fireVoice",False)
    if not isinstance(draft["fireVoice"],bool):
        raise ValueError("参考音色设置无效")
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


class Workspace:
    def __init__(self, data, python_path):
        self.data = data
        data.mkdir(parents=True,exist_ok=True)
        self.environment = dict(os.environ, PYTHONUTF8="1")
        if python_path:
            self.environment["PYTHONPATH"] = str(python_path)
        self.lock = threading.RLock()
        self.job = {}
        self.process = None
        self.engine = subprocess.run(
            [sys.executable,"-c","import numpy, sherpa_onnx"],env=self.environment,
            stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15).returncode == 0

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
        return {"takes":takes,"draft":read_json(self.data/"draft.json"),"job":
                self.job.get("id","") if self.job.get("state") == "busy" else "",
                "voiceLibrary":read_json(self.data/"voices.json"),"speakers":VOICES,
                "models":[{"name":name,"installed":False,"deviceOnly":True}
                          for name in ("DotTTS MeanFlow","DotTTS Edit")] +
                         [{"name":"FireRedTTS3 Instruct","installed":fire_ready()}],"engine":self.engine}

    def studio_command(self, meta, output):
        design=meta["kind"]=="design"
        command=[str(FIRE_CLI),"--family","fireredtts3","--model",str(FIRE_WEIGHTS),
                 "--backend","cpu","--task","vdes" if design else "tts","--language","Chinese",
                 "--text",meta["text"].strip(),"--session-option","fireredtts3.mem_saver=true",
                 "--request-option","num_inference_steps=4","--out",str(output)]
        if design:
            return command+["--request-option","template_name=voice_design",
                            "--request-option","instruct="+meta["description"].strip()]
        return command+["--request-option","template_name=instruct_tts",
                        "--voice-ref",str(self.take(meta["refId"])),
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

    def launch(self, kind, data):
        self.ensure_idle()
        if kind not in STUDIO and not self.engine:
            raise ValueError("本机轻量引擎未就绪，请安装 sherpa-onnx 与 numpy")
        if kind == "tts":
            if data.get("dots"):
                raise ValueError("DotTTS 请在手机上运行")
            meta = validated_draft(data)
            if meta["fireVoice"]:
                raise ValueError("请使用 FireRedTTS3 合成参考音色")
            if not re.search(r"\w",meta["text"]):
                raise ValueError("请先输入台词")
            names = read_json(self.data/"voices.json").get("lite", [])
            meta["name"] = next((v["name"] for v in names if v["id"] == meta["voice"]), VOICES[meta["voice"]])
        elif kind in STUDIO:
            meta=studio_settings(kind,data,True)
            if kind=="clone" and not 1000<=wav_duration(self.take(meta["refId"]),True)<=12000:
                raise ValueError("请选择 1 至 12 秒的参考录音")
            if not fire_ready():
                raise ValueError("本机缺少 FireRedTTS3 Instruct Q8 模型或 audio.cpp 引擎")
        elif kind == "asr":
            meta = {"id":data["id"]}
            self.take(meta["id"])
        else:
            raise ValueError("无效任务")
        self.job = {"id":new_id(),"state":"busy","info":"正在载入本机模型"}
        if kind in STUDIO:
            self.job["info"]=STUDIO[kind]+"中 · 本机 CPU"
        LOG.info("任务 %s 开始 %s",self.job["id"],kind)
        threading.Thread(target=self.run_job,args=(self.job,kind,meta),daemon=True).start()
        return {"id":self.job["id"]}

    def run_job(self, job, kind, meta):
        started=time.monotonic()
        with tempfile.TemporaryDirectory(dir=self.data) as directory:
            work=Path(directory)
            try:
                if kind == "tts":
                    config=work/"config.json"
                    save_json(config,meta)
                    command=self.worker_command("tts",config,work/"take.wav")
                elif kind in STUDIO:
                    command=self.studio_command(meta,work/"take.wav")
                else:
                    command=self.worker_command("asr",self.take(meta["id"]))
                with self.lock:
                    if job["state"] != "busy":
                        return
                    log=(work/"worker.log").open("w+",encoding="utf-8")
                    self.process = subprocess.Popen(command,env=self.environment,stdout=subprocess.PIPE,stderr=log,
                                                    cwd=FIRE_CLI.parent if kind in STUDIO else ROOT,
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
                    if details and kind not in STUDIO:
                        LOG.info("音频引擎任务 %s %s\n%s",job["id"],kind,details[-2400:])
                finally:
                    log.close()
                with self.lock:
                    if job["state"] != "busy":
                        return
                    if kind in STUDIO:
                        if process.returncode or not (work/"take.wav").is_file():
                            raise ValueError(f"FireRedTTS3 合成失败（{process.returncode}），请检查可用内存和输入")
                    else:
                        result=self.worker_result(output)
                    if kind == "tts" or kind in STUDIO:
                        self.commit(work/"take.wav",meta)
                        job.update(state="ok",info=STUDIO.get(kind,"配音")+"已保存到作品")
                    else:
                        job.update(state="transcribed",info=result["text"])
                    LOG.info("任务 %s 完成 %s 用时 %.1f 秒",job["id"],kind,time.monotonic()-started)
            except Exception as exc:
                LOG.exception("音频任务 %s 失败",job["id"])
                with self.lock:
                    if job["state"] == "busy":
                        job.update(state="error",info=str(exc))
            finally:
                with self.lock:
                    self.process=None

    def ensure_idle(self):
        if self.job.get("state") == "busy" or self.process is not None:
            raise ValueError("请等当前任务完成")

    def dispatch(self, action, payload):
        with self.lock:
            if action=="state":
                return self.state()
            if action=="voiceLibrary":
                save_json(self.data/"voices.json",self.voice_library(payload))
                return {}
            if action=="draft":
                save_json(self.data/"draft.json",validated_draft(payload))
                return {}
            if action=="start":
                return self.launch(payload["kind"],payload["data"])
            if action=="job":
                if payload["id"] != self.job.get("id"):
                    return {"state":"error","info":"任务已结束"}
                return dict(self.job)
            if action=="cancel":
                if payload["id"] != self.job.get("id") or self.job.get("state") != "busy":
                    raise ValueError("任务已结束")
                self.job.update(state="error",info="已取消任务")
                LOG.info("任务 %s 已取消",self.job["id"])
                if self.process is not None and self.process.poll() is None:
                    self.process.kill()
                return {}
            if action in ("delete","trim","joinReference"):
                self.ensure_idle()
            if action=="delete":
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
                    meta = self.commit(out,{"name":"合并录音","text":f"参考音频 · {len(files)} 段"})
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


class Preview(BaseHTTPRequestHandler):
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
            if path=="/":
                self.respond("text/html; charset=utf-8",page_html().encode())
                return
            if path=="/favicon.ico":
                self.headers_for(204,"image/x-icon",0)
                return
            if path.startswith("/audio/") and path.endswith(".wav"):
                self.audio(self.server.workspace.take(path[7:-4]))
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
            except (BrokenPipeError,ConnectionResetError):
                pass

    def do_POST(self):
        origin=f"http://127.0.0.1:{self.server.server_port}"
        if not self.allowed_host() or self.headers.get("Origin") != origin:
            self.json_response({"error":"仅允许本机开发页面调用"},403)
            return
        path=urlsplit(self.path).path
        if not re.fullmatch(r"/api/[A-Za-z]+",path):
            self.json_response({"error":"接口不存在"},404)
            return
        action=path.removeprefix("/api/")
        try:
            length=int(self.headers.get("Content-Length","0"))
            limit={"upload":MAX_WAVE,"voiceLibrary":60000}.get(action,20000)
            if not 0 < length <= limit:
                raise ValueError("请求或 WAV 大小超出限制")
            if action=="upload":
                if self.headers.get_content_type()!="audio/wav": raise ValueError("文件类型应为 WAV")
                result=self.upload(length)
            else:
                if self.headers.get_content_type()!="application/json": raise ValueError("请求格式错误")
                data=json.loads(self.rfile.read(length))
                if not isinstance(data,dict): raise ValueError("请求格式错误")
                result=self.server.workspace.dispatch(action,data)
            self.json_response({"result":result})
        except (ValueError, KeyError, TypeError, OSError, wave.Error, EOFError, subprocess.TimeoutExpired) as exc:
            LOG.warning("操作 %s 失败",action,exc_info=True)
            self.json_response({"error":str(exc)[:240] or "请求或音频文件不完整"},400)

    def upload(self,length):
        workspace=self.server.workspace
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
                workspace.ensure_idle()
                return workspace.commit(path,{"name":"导入 WAV","text":filename})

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
        for name in ("app.js","app.css","reference.js","voice-input.js","phone-dialog.js","phone-dialog.css","ui.ttf"):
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
        workspace=Workspace(args.data,args.python_path or (local_deps if local_deps.is_dir() else None))
        with ThreadingHTTPServer(("127.0.0.1",args.port),Preview) as server:
            server.workspace=workspace
            LOG.info("开发页启动，端口=%d，同源入口=%s，轻量引擎=%s",args.port,UI,workspace.engine)
            print(f"http://127.0.0.1:{args.port}/",flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    except Exception:
        LOG.exception("开发入口启动失败")
        raise


if __name__=="__main__":
    main()
