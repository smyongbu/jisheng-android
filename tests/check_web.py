"""Headless integration check against an isolated browser development workspace."""
import os
import io
import re
import wave
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


def navigation_check(page,root):
    tabs=root.locator(".voice-nav button")
    expect(tabs).to_have_text([re.compile("配音$"),"音色设计","声音克隆"])
    expect(page.locator("[data-preview-action]")).to_have_count(3)
    for key,name in [("compose","配音"),("design","音色设计"),("clone","声音克隆")]:
        page.locator(f'[data-preview-action="{key}"]').click()
        tab=root.locator(f'[data-page="{key}"]')
        for target,label in [("works","作品"),("models","模型")]:
            root.locator(".voice-header").get_by_role("button",name=label,exact=True).click()
            expect(tab).to_have_attribute("aria-current","page")
            expect(root.locator(".voice-page:visible")).to_have_id(target+"-page")
            expect(root.locator("#show-current")).to_have_text(name+label)
            expect(root.locator("#show-current")).to_have_attribute("aria-pressed","true")
            if target=="models":
                headings=root.locator("#models h2").all_text_contents()
                assert ("轻量中文" in headings)==(key=="compose"),headings
                assert ("中文转录" in headings)==(key!="design"),headings
                assert any("FireRed" in h for h in headings)==(key!="compose"),headings
                root.locator("#show-all").click()
                expect(root.locator("#models h2")).to_have_count(5)
                assert page.evaluate("window.jishengCloseDialog()") is True
            else:
                root.locator("#section-back").click()
            expect(root.locator(".voice-page:visible")).to_have_id(key+"-page")
            assert page.evaluate("window.jishengCloseDialog()") is False
    root.locator('[data-page="compose"]').click()
    settings = root.locator("#engine-link")
    expect(settings).to_have_text("设置")
    settings.click()
    dialog = root.get_by_role("dialog", name="整段音色设置")
    expect(dialog).to_be_visible()
    dialog.get_by_role("button", name="男声 1", exact=True).click()
    expect(dialog.get_by_role("button", name="男声 1", exact=True)).to_have_attribute("aria-pressed","true")
    dialog.get_by_role("button", name="关闭").click()
    expect(root.locator("#voice-options").get_by_role("button", name="男声 1", exact=True)).to_have_attribute("aria-pressed","true")
    settings.click()
    dialog.get_by_role("button", name="管理配音模型").click()
    expect(dialog).to_be_hidden()
    expect(root.locator("#models-page")).to_be_visible()
    root.locator("#section-back").click()
    print("三个主入口、各页作品与模型、筛选、返回通过")


def voice_library_check(page,root):
    dialog = root.locator("#voice-dialog")
    options = root.locator("#voice-options button")
    def tap(name,voice=None):
        parent = dialog.get_by_role("group",name=voice,exact=True) if voice else dialog
        parent.get_by_role("button",name=name,exact=True).click()
    root.locator("#engine-link").click()
    tap("添加音色")
    dialog.get_by_label("基础音色").select_option(label="男声 5")
    dialog.get_by_label("音色名称").fill("测试讲解")
    tap("保存")
    expect(options.last).to_have_text("测试讲解")
    expect(options.last).to_have_attribute("aria-pressed","true")
    tap("排序")
    tap("上移","测试讲解")
    expect(options.nth(3)).to_have_text("测试讲解")
    tap("完成排序")
    tap("编辑","测试讲解")
    dialog.get_by_label("基础音色").select_option(label="男声 6")
    dialog.get_by_label("音色名称").fill("女声 2")
    tap("保存")
    expect(dialog.locator("#dialog-status")).to_contain_text("同名")
    dialog.get_by_label("音色名称").fill("新品讲解")
    tap("保存")
    expect(options.nth(3)).to_have_text("新品讲解")
    expect(root.locator("#activity")).not_to_contain_text("同名")
    tap("隐藏","女声 1")
    expect(options).to_have_text(["女声 2","男声 1","新品讲解","男声 2"])
    tap("关闭")
    page.reload()
    expect(options).to_have_text(["女声 2","男声 1","新品讲解","男声 2"])
    expect(options.nth(2)).to_have_attribute("aria-pressed","true")
    root.locator("#engine-link").click()
    tap("显示","女声 1")
    expect(options.first).to_have_text("女声 1")
    tap("关闭")
    root.locator("#script").fill("今天我们一起试试这款手机。")
    with page.expect_request(lambda request: request.url.endswith("/api/start")) as pending:
        root.locator("#generate").click()
    assert pending.value.post_data_json["data"]["voice"]==11
    expect(root.locator("[data-take-id]").first).to_contain_text("新品讲解",timeout=120000)
    root.locator("#section-back").click()
    root.locator("#engine-link").click()
    tap("删除","新品讲解")
    tap("取消")
    expect(options).to_have_count(5)
    tap("删除","新品讲解")
    tap("确认删除")
    expect(options).to_have_count(4)
    expect(options.first).to_have_attribute("aria-pressed","true")
    tap("关闭")
    page.reload()
    expect(options).to_have_text(["女声 1","女声 2","男声 1","男声 2"])
    print("新增音色、排序、编辑、重名检查、显隐、重载、按编号合成和删除通过")


def reference_check(page,root,wav):
    dialog=root.locator("#voice-dialog")
    def tap(label,parent=dialog):
        parent.get_by_role("button",name=label,exact=True).click()
    def settings():
        root.locator("#engine-link").click()
    clips=dialog.locator(".ref-clip")
    transcript=dialog.locator("#ref-editor-text")
    settings()
    tap("开始录音")
    expect(dialog.locator(".ref-time")).to_have_text("00:02",timeout=20000)
    tap("停止录音")
    expect(clips).to_have_count(1)
    tap("播放")
    expect(dialog.get_by_role("button",name="暂停")).to_be_visible()
    tap("暂停")
    with page.expect_file_chooser() as choose:
        tap("导入 TXT")
    choose.value.set_files({"name":"录音.txt","mimeType":"text/plain","buffer":"录音原话".encode("gb18030")})
    expect(transcript).to_have_value("录音原话")
    tap("清除音频和文本")
    expect(transcript).to_have_value("")
    expect(clips).to_have_count(0)
    tap("开始录音")
    expect(dialog.locator(".ref-time")).to_be_visible()
    tap("取消录音")
    expect(transcript).to_be_visible()
    expect(clips).to_have_count(0)
    with page.expect_file_chooser() as choose:
        tap("上传音频")
    choose.value.set_files({"name":"原声.wav","mimeType":"audio/wav","buffer":wav})
    expect(clips).to_have_count(1)
    tap("自动转录")
    expect(transcript).to_have_value(re.compile("手机"),timeout=90000)
    tap("裁剪")
    expect(dialog.locator("canvas")).to_be_visible()
    assert page.evaluate("window.jishengCloseDialog()") is True
    expect(transcript).to_have_value(re.compile("手机"))
    tap("裁剪")
    dialog.get_by_label("终点").fill("1100")
    tap("应用裁剪")
    expect(clips).to_contain_text("1.1 秒",timeout=60000)
    tap("从作品选")
    tap("选用",clips.nth(1))
    expect(clips).to_have_count(2)
    tap("上移",clips.nth(1))
    expect(clips.first).to_contain_text("1. 原声.wav")
    tap("合并试听")
    expect(dialog.locator("#ref-mix-player button")).to_have_text("暂停",timeout=60000)
    tap("暂停")
    dialog.get_by_label("音色名称").fill("合并音色")
    tap("保存音色")
    expect(dialog.get_by_role("button",name="合并音色")).to_be_visible()
    tap("关闭")
    page.reload()
    expect(root.locator("#personal-options button")).to_have_attribute("aria-pressed","true")
    settings()
    tap("编辑")
    expect(clips).to_have_count(2)
    tap("移除",clips.nth(1))
    expect(clips).to_have_count(1)
    tap("保存音色")
    tap("隐藏")
    expect(root.locator("#personal-options")).to_be_hidden()
    tap("显示")
    tap("合并音色")
    tap("关闭")
    root.locator('[data-page="clone"]').click()
    tap("我的音色",root)
    tap("合并音色")
    expect(root.locator("#clone-transcript")).to_have_value(re.compile("手机"))
    print("模拟录音、上传、导入 TXT、自动转录、片段裁剪排序和合并试听、保存回填通过")


def studio_check(page,url):
    root=page.locator("#phoneApp")
    def go(name):
        root.locator(f'[data-page="{name}"]').click()
        expect(root.locator(f"#{name}-page")).to_be_visible()
    def play_and_check(count,kind):
        # Match the engine's 900 s timeout on a cold model load. Fail early on a service error.
        expect(root.locator("#works-page:visible, #activity.visual-error:visible")).to_be_visible(timeout=930000)
        assert root.locator("#works-page").is_visible(),root.locator("#activity").inner_text()
        cards=root.locator("[data-take-id]")
        expect(root.locator("#show-current")).to_have_text(kind+"作品")
        expect(cards).to_have_count(1)
        root.locator("#show-all").click()
        expect(cards).to_have_count(count)
        root.locator("#show-current").click()
        expect(cards).to_have_count(1)
        card=cards.first
        expect(card).to_contain_text(kind)
        card.get_by_role("button",name="播放",exact=True).click()
        card.get_by_role("button",name="暂停",exact=True).click()
        response=page.request.get(url+"audio/"+card.get_attribute("data-take-id")+".wav")
        with wave.open(io.BytesIO(response.body())) as audio:
            assert audio.getsampwidth()==2 and audio.getnchannels()==1
            assert 1<=audio.getnframes()/audio.getframerate()<=12
            print(kind,audio.getframerate(),audio.getnframes()/audio.getframerate(),flush=True)
        return card,response.body()
    go("clone")
    root.locator("#generate").click()
    expect(root.locator("#activity")).to_contain_text("参考录音")
    go("design")
    root.locator("#description").fill("")
    root.locator("#generate").click()
    expect(root.locator("#activity")).to_contain_text("音色描述")
    root.get_by_role("button",name="清亮女声").click()
    root.locator("#example-text").click()
    original=root.locator("#design-text").input_value()
    root.locator("#generate").click()
    first,wav=play_and_check(2,"音色设计")
    first.get_by_role("button",name="用此音色克隆").click()
    expect(root.locator("#clone-transcript")).to_have_value(original)
    line="这款耳机很轻，戴着也很舒服。"
    root.locator("#clone-text").fill(line)
    root.locator("#generate").click()
    card,copy=play_and_check(3,"声音克隆")
    assert copy!=wav
    card.get_by_role("button",name="转录",exact=True).click()
    transcription=root.get_by_role("textbox",name="转录文本")
    expect(transcription).to_be_visible(timeout=30000)
    assert "耳机" in transcription.input_value() and "手机" not in transcription.input_value()
    page.keyboard.press("Escape")
    go("clone")
    root.locator("#clear-clone").click()
    root.locator("#import-clone").click()
    root.locator("#browser-wave").set_input_files({"name":"试听参考.wav","mimeType":"audio/wav","buffer":wav})
    expect(root.locator("#clone-label")).to_contain_text("试听参考.wav")
    expect(root.locator("#clone-transcript")).to_have_value("")
    root.locator("#clone-asr").click()
    expect(root.get_by_role("textbox",name="转录文本")).to_have_value("大家好今天我们一起试试这款手机",timeout=30000)
    root.get_by_role("button",name="填入录音原话").click()
    expect(root.locator("#clone-transcript")).to_have_value("大家好今天我们一起试试这款手机")
    root.locator("#choose-clone").click()
    expect(root.locator("#section-scope")).to_be_hidden()
    expect(root.locator("[data-take-id]")).to_have_count(4)
    root.locator("[data-take-id]").nth(2).get_by_role("button",name="用作参考音色").click()
    expect(root.locator("#clone-transcript")).to_have_value(original)
    root.locator("#open-works").click()
    root.locator("[data-take-id]").get_by_role("button",name="更多").click()
    root.get_by_role("button",name="加载声音克隆设置").click()
    expect(root.locator("#clone-text")).to_have_value(line)
    go("design")
    expect(root.locator("#design-text")).to_have_value(original)
    go("compose")
    expect(root.locator("#script")).to_have_value("这款手机，用起来很方便。")
    page.reload()
    expect(root.locator("#script")).to_have_value("这款手机，用起来很方便。")
    go("clone")
    expect(root.locator("#clone-text")).to_have_value(line)
    expect(root.locator("#clone-transcript")).to_have_value(original)
    print("设计试听、引用克隆、WAV 导入、原话转录、设置回填及草稿隔离通过")


def check(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    root = page.locator("#phoneFrame #phoneApp")
    expect(root).to_have_count(1)
    expect(root.locator("#voice-options button")).to_have_count(4,timeout=20000)
    assert len(page.frames) == 1
    expect(root.locator("#script")).to_be_editable()
    expect(root.locator("#compose-page input[type=range]")).to_have_count(1)
    expect(root.locator("#speed")).to_be_visible()
    injected = page.evaluate("""() => {
        const node=document.querySelector('#script');
        const style=document.createElement('style');
        style.textContent='#script { outline-color: rgb(10, 20, 30); outline-style: solid }';
        document.head.append(style);
        node.setAttribute('style','border-top-color: rgb(70, 80, 90)');
        const css=getComputedStyle(node);
        const result=[css.outlineColor,css.borderTopColor];
        style.remove(); node.removeAttribute('style');
        return result;
    }""")
    assert injected == ["rgb(10, 20, 30)","rgb(70, 80, 90)"], injected
    assert not page.evaluate("""() => {
        const script=document.createElement('script');
        script.textContent='window.inlineRan=true'; document.head.append(script);
        script.remove(); return window.inlineRan === true;
    }""")
    expect(page.locator("#phoneFrame")).to_be_visible()
    navigation_check(page,root)
    page.locator("#previewSettings summary").click()
    page.locator("[data-ratio='20']").click()
    expect(page.locator("[data-ratio='20']")).to_have_attribute("aria-pressed","true")
    page.locator("#scaleSelect").select_option("75")
    assert page.locator("#phoneFrame").evaluate("node => Number(getComputedStyle(node).zoom)") == 0.75
    page.get_by_role("button", name="模型", exact=True).first.click()
    expect(root.locator("#page-title")).to_have_text("本地模型")
    page.get_by_role("button", name="配音", exact=True).first.click()
    script="这款手机，用起来很方便。"
    root.locator("#script").fill(script)
    root.get_by_role("button", name="女声 2", exact=True).click()
    root.get_by_role("button", name="科技新品", exact=True).click()
    expect(root.locator("#speed-value")).to_have_text("120%")
    with page.expect_request(lambda request: request.url.endswith("/api/start")) as pending:
        root.locator("#generate").click()
    settings = pending.value.post_data_json["data"]
    assert settings["speed"] == 120 and "pause" not in settings
    card=root.locator("[data-take-id]").first
    expect(card).to_contain_text("女声 2",timeout=120000)
    expect(card).to_contain_text("120%")
    expect(card.get_by_role("button",name="播放",exact=True)).to_be_visible()
    take=card.get_attribute("data-take-id")
    response=page.request.get(url+"audio/"+take+".wav",headers={"Range":"bytes=0-43"})
    assert response.status==206 and response.body().startswith(b"RIFF") and len(response.body())==44
    card.get_by_role("button",name="播放",exact=True).click()
    expect(card.get_by_role("button",name="暂停",exact=True)).to_be_visible()
    card.get_by_role("button",name="暂停",exact=True).click()
    card.get_by_role("button",name="更多",exact=True).click()
    expect(root.locator("dialog[open]")).to_be_visible()
    root.get_by_role("button",name="音频分析",exact=True).click()
    expect(root.locator("#dialog-body")).to_contain_text("24000 Hz",timeout=20000)
    page.keyboard.press("Escape")
    expect(root.locator("dialog[open]")).to_have_count(0)
    card.get_by_role("button",name="转录",exact=True).click()
    # The lightweight recognizer occasionally substitutes the first syllable at 120%.
    expect(root.get_by_role("textbox",name="转录文本")).to_have_value(re.compile("^[这各]款手机用起来很方便$"),timeout=60000)
    page.keyboard.press("Escape")
    expect(root.locator("dialog[open]")).to_have_count(0)
    card.get_by_role("button",name="裁剪",exact=True).click()
    expect(root.locator("canvas")).to_be_visible()
    root.get_by_role("button",name="另存为作品").click()
    expect(root.locator("[data-take-id]")).to_have_count(2,timeout=30000)
    root.locator("[data-take-id]").first.get_by_role("button",name="更多",exact=True).click()
    root.get_by_role("button",name="删除作品",exact=True).click()
    root.get_by_role("button",name="确认",exact=True).click()
    expect(root.locator("[data-take-id]")).to_have_count(1)
    card.get_by_role("button",name="更多",exact=True).click()
    root.get_by_role("button",name="加载配音设置",exact=True).click()
    expect(root.locator("#script")).to_have_value(script)
    expect(root.get_by_role("button",name="女声 2",exact=True)).to_have_attribute("aria-pressed","true")
    expect(root.locator("#speed-value")).to_have_text("120%")
    page.reload()
    expect(root.locator("#script")).to_have_value(script)
    assert page.request.post(url+"api/state",data={}).status==403
    assert page.request.get(url+"ui/unknown.js").status==404
    if "--studio" in sys.argv:
        studio_check(page,url)
    voice_library_check(page,root)
    reference_check(page,root,page.request.get(url+"audio/"+take+".wav").body())
    assert not errors, errors


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as work:
        with socket.socket() as candidate:
            candidate.bind(("127.0.0.1",0))
            port=candidate.getsockname()[1]
        url=f"http://127.0.0.1:{port}/"
        server=subprocess.Popen([sys.executable,"-X","utf8",str(ROOT/"dev_preview.py"),"--port",str(port),"--data",work])
        try:
            for _ in range(40):
                try:
                    with urlopen(url,timeout=1): break
                except OSError: time.sleep(.25)
            else: raise SystemExit("测试服务未启动")
            with sync_playwright() as playwright:
                browser=playwright.chromium.launch(headless=True,executable_path=os.environ.get("JISHENG_BROWSER"),
                    args=["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"])
                check(browser.new_page(viewport={"width":1210,"height":900}),url)
                browser.close()
            print("统一手机框、同文档批注、CSP、合成、试听、分析、转录、裁剪、删除和设置回填通过。")
        finally:
            server.terminate()
            server.wait(timeout=8)
