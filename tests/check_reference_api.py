"""Reference editor API regression checks using a temporary loopback workspace."""
import io
import json
import os
import struct
import sys
import tempfile
import threading
import time
import wave
from unittest.mock import Mock, patch
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from dev_preview import LOG, Preview, Workspace, studio_settings


def recording(rate,ms,*levels):
    output = io.BytesIO()
    with wave.open(output,"wb") as wav:
        wav.setparams((len(levels),2,rate,0,"NONE",""))
        wav.writeframes(struct.pack("<"+"h"*len(levels),*levels)*(rate*ms//1000))
    return output.getvalue()


def check_independent_edit(workspace, post):
    """Run separate model jobs and reassemble original frame boundaries."""
    engine = Mock()
    engine.threads, engine.load_id, engine.process = "4", "test-load", None
    synth = {"第一段。":700, "第二段。":-500}

    def speak(line,reference,transcript,seed,target):
        target.write_bytes(recording(16000,400,synth[line]))

    def adjust(job,kind,work,command):
        engine.close.assert_called_once()
        assert kind=="edit"
        assert "template_name=edit" in command
        path = next(item.split("=",1)[1] for item in command if item.startswith("source_audio="))
        Path(command[command.index("--out")+1]).write_bytes(Path(path).read_bytes())

    engine.synthesize.side_effect = speak
    workspace.meanflow = engine
    count = len(post("state")["takes"])
    data = dict(text="第一段。\n第二段。",speed=115,style="轻快自然",loadId=engine.load_id,pause=200)
    def finish(kind,form):
        job = post("start",dict(kind=kind,data=form))
        for _ in range(100):
            status = post("job",job)
            if status["state"]!="busy":
                break
            time.sleep(.02)
        assert status["state"]=="ok",status
        return status["takeId"]
    with patch("dev_preview.dots_ready",side_effect=lambda i:i==0), patch.object(workspace,"run_command",side_effect=adjust) as edit:
        original=finish("tts",data)
        assert engine.synthesize.call_count==2 and edit.call_count==0
    takes = post("state")["takes"]
    assert len(takes)==count+1
    saved = next(t for t in takes if t["id"]==original)
    assert saved["kind"]=="tts" and saved["style"]=="" and saved["speed"]==100
    assert saved["segmentFrames"]==[6400,6400] and saved["pause"]==0
    with wave.open(str(workspace.take(saved["id"])),"rb") as audio:
        assert audio.readframes(13000)==struct.pack("<h",700)*6400+struct.pack("<h",-500)*6400
    source=workspace.take(original).read_bytes()
    form=dict(sourceId=original,text=data["text"],speed=145,style="轻快自然")
    post("draft",dict(text="保留配音草稿",edit=form))
    assert post("state")["draft"]["edit"]["sourceId"]==original
    for change,error in [({"sourceId":""},"选择"),({"text":" "},"原话"),({"speed":146},"语速"),
                         ({"speed":100,"style":""},"调整"),({"sourceId":"nonexistent"},"不存在")]:
        post("start",dict(kind="edit",data=dict(form,**change)),error)
    with patch("dev_preview.dots_ready",side_effect=lambda i:i==1), patch.object(workspace,"run_command",side_effect=adjust) as edit:
        result=finish("edit",form)
        assert engine.synthesize.call_count==2 and edit.call_count==4
        assert result!=original and workspace.take(original).read_bytes()==source
        saved=next(t for t in post("state")["takes"] if t["id"]==result)
        assert saved["kind"]=="edit" and saved["speed"]==145 and saved["sourceId"]==original and saved["segmentFrames"]==[6400,6400]
        audio=post("upload",recording(16000,13000,210))["id"]
        result=finish("edit",dict(sourceId=audio,text="导入音频",speed=90))
        assert edit.call_count==5 and workspace.take(result).read_bytes()==workspace.take(audio).read_bytes()
        full=post("upload",recording(16000,60000,200))["id"]
        finish("edit",dict(sourceId=full,text="整段录音",speed=80))
        budget=next(int(v.split("=")[1]) for v in edit.call_args.args[-1] if v.startswith("max_tokens="))
        assert budget >= (60000+75000)/160
        long_audio=post("upload",recording(16000,61000,200))["id"]
        post("start",dict(kind="edit",data=dict(form,sourceId=long_audio)),"60 秒")


def check(origin,workspace):
    def post(action,payload=None,reject=""):
        audio = action=="upload"
        data = payload if audio else json.dumps(payload or {}).encode()
        headers = {"Content-Type":"audio/wav" if audio else "application/json","Origin":origin}
        try:
            with urlopen(Request(origin+"/api/"+action,data,headers),timeout=80) as response:
                result = json.load(response)["result"]
        except HTTPError as error:
            body = json.load(error)
            assert error.code==400 and reject and reject in body["error"],body
            return
        assert not reject,(action,result)
        return result

    assert post("state")["rhythmLibrary"]=={}
    for speaker in (0,11):
        req = Request(f"{origin}/speakers/{speaker}.wav",headers={"Range":"bytes=0-43"})
        with urlopen(req) as response:
            assert response.status==206 and response.read(44).startswith(b"RIFF")
    for invalid in ("12","-1","00","transcript.txt"):
        try:
            urlopen(f"{origin}/speakers/{invalid}.wav")
        except HTTPError as error:
            assert error.code==404
        else:
            raise AssertionError(invalid)
    custom = dict(id=2_147_483_647,name="开场白",style="轻快有力",speed=107,hidden=False)
    builtin = dict(id=3,hidden=True)
    rhythms = {"rows":[custom,builtin]}
    post("rhythmLibrary",{"rows":[custom,dict(builtin,speed=120,name="改名")]})
    assert post("state")["rhythmLibrary"]==rhythms
    for change,error in [({"id":-1},"编号"),({"id":2_147_483_648},"编号"),({"id":True},"编号"),
                         ({"hidden":"false"},"显示"),({"speed":146},"语速"),({"speed":80.5},"语速"),
                         ({"name":"　"},"为空"),({"name":"🎤"*11},"超过"),({"style":"字"*81},"超过")]:
        post("rhythmLibrary",{"rows":[dict(custom,**change)]},error)
    post("rhythmLibrary",{"rows":[builtin,builtin]},"重复")
    assert post("state")["rhythmLibrary"]==rhythms
    for key in (-1,0,5,custom["id"]):
        post("draft",dict(preset=key))
        assert post("state")["draft"]["preset"]==key
    post("draft",dict(preset=2_147_483_648),"范围")
    many = [dict(custom,id=i+6,name=f"节奏{i}",style="字"*80) for i in range(64)]
    post("rhythmLibrary",{"rows":many})
    post("rhythmLibrary",{"rows":many+[builtin]},"64")
    assert post("state")["rhythmLibrary"]=={"rows":many}
    post("rhythmLibrary",{"rows":[]})
    assert post("state")["rhythmLibrary"]=={"rows":[]}
    assert post("state")["draft"]["preset"]==custom["id"]

    low = post("upload",recording(16000,650,1000,3000))["id"]
    high = post("upload",recording(48000,750,-1500))["id"]
    long = post("upload",recording(24000,12100,400))["id"]
    post("joinReference",{"ids":[low]},"2 至 6")
    post("joinReference",{"ids":[long,low]},"1 至 12")
    post("joinReference",{"ids":[low,"../x"]},"编号")
    trimmed = post("trim",{"id":low,"start":100,"end":600})["id"]
    joined = post("joinReference",{"ids":[high,trimmed]})["id"]
    assert next(t for t in post("state")["takes"] if t["id"]==joined)["clips"]==[high,trimmed]
    with urlopen(f"{origin}/audio/{joined}.wav") as response, wave.open(io.BytesIO(response.read()),"rb") as wav:
        assert wav.getparams()[:4]==(1,2,24000,30000)
        assert wav.readframes(30000)==struct.pack("<h",-1500)*18000+struct.pack("<h",2000)*12000

    voice = {"id":joined,"hidden":False,"name":"讲解","transcript":"第一段和第二段","clips":[high,trimmed]}
    library = {"lite":[{"id":0,"name":"女声 1","hidden":False}],"dots":[voice]}
    post("voiceLibrary",library)
    post("voiceLibrary",{"lite":library["lite"]})
    post("voiceLibrary",dict(library,dots=[voice,voice]),"重复")
    for change,error in [({"id":low},"1 至 12"),({"clips":["../x"]},"编号"),
                         ({"name":" "},"为空"),({"transcript":"啊"*261},"超过")]:
        post("voiceLibrary",dict(library,dots=[dict(voice,**change)]),error)
    assert post("state")["voiceLibrary"]==library
    post("delete",{"id":joined},"音色设置")
    post("delete",{"id":high})
    voice["hidden"] = True
    post("voiceLibrary",library)
    assert post("state")["voiceLibrary"]==library

    form = dict(fireVoice=True,text="这是新台词",voiceName=voice["name"],refId=joined,transcript=voice["transcript"])
    post("draft",form)
    draft = post("state")["draft"]
    assert all(draft[k]==form[k] for k in ("text","refId","transcript"))
    assert draft["dots"] and not draft["fireVoice"]
    post("start",{"kind":"tts","data":dict(form,refId=low)},"1 至 12")
    post("start",{"kind":"clone","data":form},"DotTTS")
    with patch("dev_preview.dots_ready",return_value=False), patch("dev_preview.fire_ready",return_value=True):
        for ref in ("",joined):
            post("start",{"kind":"tts","data":dict(form,text="字"*1500,refId=ref)},"DotTTS MeanFlow")
    with patch("dev_preview.dots_ready",side_effect=lambda i:i==0):
        post("start",{"kind":"edit","data":dict(form,sourceId=joined,speed=115)},"DotTTS Edit")
    del form["voiceName"]
    assert not studio_settings("clone",form,True).get("fireVoice")
    assert studio_settings("clone",form,True)["cloneModel"]=="instruct"
    base=dict(form,cloneModel="base",language="ZH_Sichuan")
    post("draft",{"clone":base})
    clone=post("state")["draft"]["clone"]
    assert clone["cloneModel"]=="base" and clone["language"]=="ZH_Sichuan"
    post("draft",{"clone":dict(base,cloneModel="unknown")},"克隆模型")
    with patch("dev_preview.fire_ready",side_effect=lambda key:key=="instruct"):
        post("start",{"kind":"clone","data":base},"FireRedTTS3 Base")
    with patch("dev_preview.fire_ready",side_effect=lambda key:key=="base"):
        post("start",{"kind":"clone","data":form},"FireRedTTS3 Instruct")
    post("voiceLibrary",dict(library,dots=[]))
    post("delete",{"id":joined})
    assert not any(take["id"]==joined for take in post("state")["takes"])
    check_independent_edit(workspace,post)


if __name__=="__main__":
    deps = Path(os.environ.get("ANDROID_HOME","D:/X86/AndroidSDK")).parent/"AndroidData/Jisheng/lite-dev/testpackages"
    LOG.disabled = True
    with tempfile.TemporaryDirectory() as directory, ThreadingHTTPServer(("127.0.0.1",0),Preview) as server:
        server.workspace = Workspace(Path(directory),os.environ.get("JISHENG_PREVIEW_PYTHON_PATH") or (deps if deps.is_dir() else None))
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            check(f"http://127.0.0.1:{server.server_port}",server.workspace)
        finally:
            server.shutdown()
            thread.join()
    print("节奏库、草稿、参考音色存取、音频处理与配音模型分流测试通过。")
