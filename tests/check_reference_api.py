"""Reference editor API regression checks using a temporary loopback workspace."""
import io
import json
import os
import struct
import sys
import tempfile
import threading
import wave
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


def check(origin):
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

    low = post("upload",recording(16000,650,1000,3000))["id"]
    high = post("upload",recording(48000,750,-1500))["id"]
    long = post("upload",recording(24000,12100,400))["id"]
    post("joinReference",{"ids":[low]},"2 至 6")
    post("joinReference",{"ids":[long,low]},"1 至 12")
    post("joinReference",{"ids":[low,"../x"]},"编号")
    trimmed = post("trim",{"id":low,"start":100,"end":600})["id"]
    joined = post("joinReference",{"ids":[high,trimmed]})["id"]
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
    assert all(draft[k]==form[k] for k in ("fireVoice","text","refId","transcript"))
    post("start",{"kind":"tts","data":form},"FireRedTTS3")
    meta = studio_settings("clone",form,True)
    assert meta["name"]==voice["name"] and meta["fireVoice"]
    del form["voiceName"]
    assert not studio_settings("clone",form,True).get("fireVoice")
    post("voiceLibrary",dict(library,dots=[]))
    post("delete",{"id":joined})
    assert not any(take["id"]==joined for take in post("state")["takes"])


if __name__=="__main__":
    deps = Path(os.environ.get("ANDROID_HOME","D:/X86/AndroidSDK")).parent/"AndroidData/Jisheng/lite-dev/testpackages"
    LOG.disabled = True
    with tempfile.TemporaryDirectory() as directory, ThreadingHTTPServer(("127.0.0.1",0),Preview) as server:
        server.workspace = Workspace(Path(directory),os.environ.get("JISHENG_PREVIEW_PYTHON_PATH") or (deps if deps.is_dir() else None))
        thread = threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            check(f"http://127.0.0.1:{server.server_port}")
        finally:
            server.shutdown()
            thread.join()
    print("参考音色接口通过：混合采样率与声道、片段裁剪和排序合并、存储与删除保护、配音模型分流。")
