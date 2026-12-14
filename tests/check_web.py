"""Headless integration check against an isolated browser development workspace."""
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


def check(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    root = page.locator("#phoneFrame #phoneApp")
    expect(root).to_have_count(1)
    assert len(page.frames) == 1
    expect(root.locator("#script")).to_be_editable()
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
    root.locator("#generate").click()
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
    expect(root.get_by_role("textbox",name="转录文本")).to_have_value("这款手机用起来很方便",timeout=60000)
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
                browser=playwright.chromium.launch(headless=True,executable_path=os.environ.get("JISHENG_BROWSER"))
                check(browser.new_page(viewport={"width":1210,"height":900}),url)
                browser.close()
            print("统一手机框、同文档批注、CSP、合成、试听、分析、转录、裁剪、删除和设置回填通过。")
        finally:
            server.terminate()
            server.wait(timeout=8)
