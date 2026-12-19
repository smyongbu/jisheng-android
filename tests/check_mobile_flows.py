"""Run python tests/check_mobile_flows.py with the same Playwright setup as check_web.py.

The preview uses a temporary workspace, a free loopback port and generated PCM.
"""
import base64
import io
import os
import struct
import sys
import tempfile
import threading
import wave
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_reference_api import recording
from dev_preview import Preview, PreviewServer, Workspace, UI


def tap(parent, name):
    parent.get_by_role("button", name=name, exact=True).click()


def pick_audio(page, target, filename, content):
    """Put a fixture in the simulated Downloads folder and select it in the phone."""
    page.evaluate("""async ([name, data]) => {
        await JishengDemoDocuments.entries([]);
        const open = indexedDB.open("即声配音模拟文件", 1);
        await new Promise((resolve, reject) => {
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const db = open.result;
                const tx = db.transaction("files", "readwrite");
                const blob = new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], {type:"audio/wav"});
                tx.objectStore("files").put(blob, ["下载", name]);
                tx.oncomplete = () => { db.close(); resolve(); };
                tx.onabort = () => reject(tx.error);
            };
        });
    }""", [filename, base64.b64encode(content).decode()])
    page.locator("#import-"+target).click()
    picker = page.locator("#phoneApp").get_by_role("dialog", name="文件", exact=True)
    picker.get_by_role("button", name=filename, exact=True).click()


def check_width(root, *selectors):
    for selector in selectors:
        area = root.locator(selector)
        expect(area).to_be_visible()
        width, content = area.evaluate("el => [el.clientWidth, el.scrollWidth]")
        assert 0 < content <= width, (selector, width, content)


def phone(page, ready_selector="#voice-options button"):
    root = page.locator("#phoneApp")
    expect(root.locator(ready_selector).first).to_be_visible()
    root.evaluate("el => Object.assign(el.style, {width:'320px', height:'568px'})")
    assert root.evaluate("el => [el.clientWidth, el.clientHeight]") == [320, 568]
    check_width(root, ".voice-content", ".voice-nav")
    return root


def combine(page, root):
    dialog = root.locator("#voice-dialog")
    clips = dialog.locator(".ref-clip")
    submit = dialog.get_by_role("button", name="使用参考录音")
    root.locator('[data-page="clone"]').click()
    root.locator("#edit-clone").click()
    with page.expect_file_chooser() as chooser:
        tap(dialog, "上传音频")
    chooser.value.set_files([
        {"name": "前段.wav", "mimeType": "audio/wav", "buffer": recording(16000, 650, 1200)},
        {"name": "损坏.mp3", "mimeType": "audio/mpeg", "buffer": b"invalid"},
        {"name": "后段.wav", "mimeType": "audio/wav", "buffer": recording(48000, 750, -900)},
        {"name": "长段.wav", "mimeType": "audio/wav", "buffer": recording(24000, 11000, 300)},
    ])
    expect(dialog.locator("#dialog-status")).to_contain_text("损坏.mp3", timeout=20000)
    expect(clips).to_have_count(3)
    total = dialog.locator(".ref-fields > .ref-heading output")
    expect(total).to_have_text("合计 12.4 秒")
    expect(submit).to_be_disabled()
    tap(clips.last, "移除")
    expect(total).to_have_text("合计 1.4 秒")
    expect(submit).to_be_enabled()
    dialog.locator("#ref-editor-text").fill("先说前段，再说后段。")
    tap(clips.last, "上移")
    expect(clips.first).to_contain_text("后段.wav")
    expect(dialog.get_by_text("录音片段已调整，请核对原话。")).to_be_visible()
    dialog.locator("#ref-editor-text").fill("先说后段，再说前段。")
    check_width(root, "#voice-dialog", ".ref-fields", ".ref-footer")
    with page.expect_response("**/api/joinReference", timeout=60000) as joined:
        tap(dialog, "合并试听")
    assert joined.value.ok, joined.value.text()
    mix_id = joined.value.json()["result"]["id"]
    expect(dialog.locator("#ref-mix-player input")).to_have_attribute("max", "1400")
    # Verify the actual mix follows the reordered list, even at different sample rates.
    response = page.request.get(f"/audio/{mix_id}.wav")
    assert response.ok
    with wave.open(io.BytesIO(response.body()), "rb") as wav:
        assert wav.getparams()[:4] == (1, 2, 24000, 33600)
        assert wav.readframes(18000) == struct.pack("<h", -900) * 18000
        assert wav.readframes(15600) == struct.pack("<h", 1200) * 15600
    with page.expect_response(lambda r: r.url.endswith("/api/draft") and
                              r.request.post_data_json["clone"]["transcript"] == "先说后段，再说前段。") as saved:
        submit.click()
    assert saved.value.ok
    assert saved.value.request.post_data_json["clone"]["refId"] == mix_id
    expect(root.locator("#clone-player input")).to_have_attribute("max", "1400")
    expect(root.locator("#saved-clone")).to_be_hidden()
    check_width(root, ".voice-content", ".clone-config", ".clone-sources")
    return mix_id


def check_reopen(root, transcript):
    dialog = root.locator("#voice-dialog")
    expect(root.locator("#clone-transcript")).to_have_value(transcript)
    root.locator("#edit-clone").click()
    clips = dialog.locator(".ref-clip")
    expect(clips).to_have_count(2)
    expect(clips.first).to_contain_text("后段.wav")
    expect(clips.last).to_contain_text("前段.wav")
    expect(dialog.locator("#ref-editor-text")).to_have_value(transcript)
    tap(clips.first, "移除")
    expect(dialog.get_by_role("button", name="使用参考录音")).to_be_disabled()
    tap(dialog, "取消")
    expect(root.locator("#clone-player input")).to_have_attribute("max", "1400")
    expect(root.locator("#clone-transcript")).to_have_value(transcript)


def check_android_ui(page):
    """Use the real app entry point with a simulated WebView port, without choosing real files."""
    page.route("**/native-ui", lambda route: route.fulfill(
        path=UI/"index.html", content_type="text/html; charset=utf-8"))
    page.route("**/audio/*.wav",lambda route:route.fulfill(
        body=recording(24000, 2000, 200),content_type="audio/wav"))
    page.goto("/native-ui")
    page.evaluate("""
        () => {
          const channel=new MessageChannel();
          const models=["DotTTS MeanFlow","DotTTS Edit","FireRedTTS3 Instruct","FireRedTTS3 Base"]
            .map(name=>({name,installed:false}));
          const sample={name:"声音克隆",kind:"clone",time:Date.now(),duration:2000,
            refId:"ref",text:"今天风很轻。",transcript:"你好。",language:"Chinese"};
          const takes=[{...sample,id:"one",cloneModel:"instruct"},
            {...sample,id:"two",cloneModel:"base"},
            {...sample,id:"three",language:"English",cloneModel:"base"},
            {id:"ref",name:"参考录音",text:"参考.wav",time:Date.now(),duration:1800}];
          const send=data=>channel.port1.postMessage(JSON.stringify(data));
          channel.port1.onmessage=({data})=>{
            const {action,id,payload}=JSON.parse(data);
            if (action==="state") {
              send({id,result:{models,takes,engine:true,draft:{}}});
            } else if (action==="pick" && payload.kind==="mf") {
              send({id,progress:37});
              window.finishImport=ok=>{
                if (!ok) return send({id,error:"校验未通过"});
                models[0].installed=true;
                send({id,progress:100});
                send({id,result:{}});
              };
            } else send({id,error:"未预期的动作 "+action});
          };
          window.postMessage("jisheng-host",location.origin,[channel.port2]);
        }
    """)
    root = page.locator("#phoneApp")
    dialog = root.locator("#voice-dialog")
    run = root.locator("#generate")
    expect(run).to_have_text("导入模型")
    run.click()
    tap(dialog, "选择模型文件")
    expect(dialog.locator("progress")).to_have_attribute("value", "37")
    page.evaluate("finishImport(false)")
    expect(dialog).to_contain_text("校验未通过")
    tap(dialog, "重新选择文件")
    expect(dialog.locator("progress")).to_have_attribute("value", "37")
    page.evaluate("finishImport(true)")
    expect(run).to_have_text("提交任务")
    root.locator('[data-page="clone"]').click()
    expect(root.get_by_role("button", name="对比试听", exact=True)).to_have_count(0)
    root.locator("#open-works").click()
    root.locator('[data-scope="clone"]').click()
    card = root.locator("#takes [data-take-id]").first
    tap(card, "更多")
    tap(card, "作品操作")
    dialog.locator(".take-details summary").click()
    expect(dialog.locator(".take-details")).to_have_attribute("open", "")
    root.locator("#close-dialog").click()
    expect(root.locator(".phone-dialog-layer")).to_be_hidden()
    root.locator("#works-query").fill("英语")
    expect(root.locator("#works-query")).to_have_value("英语")
    expect(root.locator("#takes .voice-card")).to_have_count(1)
    expect(root.locator("#takes .voice-card")).to_have_attribute("data-take-id", "three")


def check(page):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto("/")
    root = phone(page)
    dialog = root.locator("#voice-dialog")
    root.locator('[data-page="design"]').click()
    descriptions = root.locator("#design-presets")
    expect(descriptions.get_by_role("button")).to_have_text([
        "清亮女声", "沉稳男声", "软萌萝莉", "高冷御姐", "知性女声", "纪录片男声",
    ])
    tap(descriptions, "纪录片男声")
    expect(root.locator("#description")).to_have_value("中年男声，音色低沉厚实，语速稍慢，重音克制，句间停顿自然。")
    root.locator("#manage-design-presets").click()
    tap(dialog, "隐藏预设")
    expect(dialog.get_by_role("group", name="冷面吐槽", exact=True)).to_be_visible()
    tap(dialog, "添加预设")
    dialog.get_by_label("预设名称").fill("新旁白")
    dialog.locator("textarea").fill("温柔平和，语速稍慢。")
    tap(dialog, "保存并使用")
    expect(root.locator("#description")).to_have_value("温柔平和，语速稍慢。")
    preset=dialog.get_by_role("group",name="新旁白",exact=True)
    tap(preset,"隐藏")
    expect(root.locator("#design-presets").get_by_role("button",name="新旁白")).to_have_count(0)
    tap(dialog,"隐藏预设")
    tap(preset,"显示")
    tap(dialog,"全部预设")
    preset.get_by_role("button",name="排序 新旁白，可拖动或使用上下方向键").press("ArrowDown")
    expect(dialog.locator(".voice-library-row").nth(1)).to_have_attribute("aria-label","新旁白")
    tap(dialog,"关闭")
    check_width(root, ".voice-content", "#design-presets")
    mix_id = combine(page, root)

    page.reload()
    phone(page)
    root.locator('[data-page="design"]').click()
    expect(root.locator('#design-presets [aria-pressed="true"]')).to_have_text("新旁白")
    root.locator('[data-page="clone"]').click()
    check_reopen(root, "先说后段，再说前段。")
    root.locator("#open-works").click()
    expect(root.locator("#show-all")).to_have_attribute("aria-pressed","true")
    root.locator('[data-scope="material"]').click()
    mix_card=root.locator(f'#takes [data-take-id="{mix_id}"]')
    tap(mix_card, "更多")
    tap(mix_card, "作品操作")
    tap(dialog, "保存音色")
    expect(dialog.locator(".ref-clip")).to_have_count(2)
    dialog.get_by_label("音色名称").fill("组合旁白")
    dialog.locator("#ref-editor-text").fill("校对后的原话。")
    with page.expect_response(lambda r: r.url.endswith("/api/draft") and
                              r.request.post_data_json["refId"] == mix_id) as saved:
        tap(dialog, "保存音色")
    assert saved.value.ok

    page.reload()
    phone(page)
    expect(root.locator('#personal-options [aria-pressed="true"]')).to_have_text("组合旁白")
    root.locator('[data-page="clone"]').click()
    root.locator("#clear-clone").click()
    root.locator("#saved-clone").click()
    tap(dialog, "组合旁白")
    check_reopen(root, "校对后的原话。")
    expect(root.locator("#clone-asr")).to_be_enabled()
    root.locator('[data-page="edit"]').click()
    expect(root.locator("#edit-text")).to_be_disabled()
    def import_edit(ms):
        pick_audio(page, "edit", "声音素材.wav", recording(16000,ms,120))
    import_edit(13000)
    expect(root.locator("#edit-player input")).to_have_attribute("max","13000")
    expect(root.locator("#edit-text")).to_have_value("")
    root.locator("#edit-text").fill("这是导入的原话。")
    root.locator("#edit-percent").fill("135")
    assert not root.locator("#edit-percent").evaluate("el=>el.validity.valid")
    with page.expect_response(lambda r: r.url.endswith("/api/draft") and
                              r.request.post_data_json["edit"]["speed"]==93) as saved:
        root.locator("#edit-percent").fill("93")
    assert saved.value.ok
    page.goto("/?page=edit")
    phone(page,"#edit-page")
    expect(root.locator('[data-page="edit"]')).to_have_attribute("aria-current","page")
    expect(root.locator("#edit-text")).to_have_value("这是导入的原话。")
    expect(root.locator("#edit-speed")).to_have_value("93")
    import_edit(61000)
    expect(dialog).to_have_accessible_name("裁剪至 60 秒内")
    expect(dialog.get_by_label("终点",exact=True)).to_have_value("60000")
    tap(dialog,"应用裁剪")
    expect(root.locator("#edit-player input")).to_have_attribute("max","60000")
    expect(root.locator("#edit-text")).to_have_value("")
    check_width(root,"#edit-page .audio-sources",".edit-rate",".voice-nav")
    check_android_ui(page)
    check_preset_upgrade(page)
    assert not errors, errors


def check_preset_upgrade(page):
    url=page.url
    origin=url.split("/",3)[:3]
    origin="/".join(origin)
    response=page.request.post(origin+"/api/rhythmLibrary",headers={"Origin":origin},data={
        "rows":[{"id":5,"hidden":False},{"id":1,"hidden":False},
                {"id":6,"name":"我的语气","speed":108,"style":"轻松","hidden":False}],
    })
    assert response.ok
    page.evaluate("""() => localStorage.setItem("voice.presets.description", JSON.stringify([
        ["清亮女声","年轻女声，音色明亮，语气亲切，语速轻快。",true],
        ["温柔旁白","柔和的女声，轻声讲述，语速稍慢，带一点笑意。"],
        ["我的音色","温和自然。"]
    ]))""")
    page.goto(origin+"/")
    root=phone(page)
    root.locator('[data-page="design"]').click()
    expect(root.locator("#design-presets button")).to_have_text([
        "清亮女声","沉稳男声","软萌萝莉","高冷御姐","知性女声","纪录片男声","我的音色",
    ])
    root.locator("#manage-design-presets").click()
    dialog=root.locator("#voice-dialog")
    tap(dialog.get_by_role("group",name="知性女声",exact=True),"隐藏")
    tap(dialog,"关闭")
    root.locator('[data-page="edit"]').click()
    options=root.locator("#presets")
    expect(options.get_by_role("button",name="我的语气",exact=True)).to_be_visible()
    root.locator("#rhythm-link").click()
    expect(dialog.get_by_role("group",name="吐槽",exact=True)).to_be_visible()
    tap(dialog.get_by_role("group",name="吐槽",exact=True),"删除")
    tap(dialog,"确认删除")
    tap(dialog,"关闭")
    page.reload()
    phone(page)
    root.locator('[data-page="edit"]').click()
    expect(options.get_by_role("button",name="吐槽",exact=True)).to_have_count(0)
    expect(options.get_by_role("button",name="实测推荐",exact=True)).to_have_count(1)
    root.locator('[data-page="design"]').click()
    expect(root.locator("#design-presets button")).to_have_text([
        "清亮女声","沉稳男声","软萌萝莉","高冷御姐","纪录片男声","我的音色",
    ])


if __name__ == "__main__":
    deps = Path(os.environ.get("ANDROID_HOME", "D:/X86/AndroidSDK")).parent / "AndroidData/Jisheng/lite-dev/testpackages"
    with tempfile.TemporaryDirectory() as directory, PreviewServer(("127.0.0.1", 0), Preview) as server:
        python_path = os.environ.get("JISHENG_PREVIEW_PYTHON_PATH") or (deps if deps.is_dir() else None)
        server.workspace = Workspace(Path(directory), python_path)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with patch.object(server.workspace, "launch", side_effect=ValueError("测试不启动推理")) as launch, sync_playwright() as pw:
                browser = pw.chromium.launch(headless=True, executable_path=os.environ.get("JISHENG_BROWSER"),
                                             args=["--mute-audio"])
                try:
                    page = browser.new_page(base_url=f"http://127.0.0.1:{server.server_port}/",
                                            viewport={"width": 1200, "height": 842})
                    check(page)
                finally:
                    browser.close()
                launch.assert_not_called()
        finally:
            server.shutdown()
            thread.join()
    print("窄屏、预设升级与重载、组合录音时长与顺序、取消编辑、音色复用、模拟安卓导入进度、失败重试和详情返回通过。")
