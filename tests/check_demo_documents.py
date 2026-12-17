"""Exercise the demo TXT, WAV and save-as flows using an isolated demo workspace."""
import os
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_mobile_flows import Preview, tap


def check(page):
    page.set_default_timeout(7000)
    page.goto("/demo/")
    phone = page.locator("#phoneApp")
    picker = phone.get_by_role("dialog", name="文件", exact=True)
    dialog = phone.locator("#voice-dialog")
    native = []
    errors = []
    page.on("filechooser", lambda picker: native.append(picker))
    page.on("pageerror", lambda error: errors.append(error))
    expect(phone.locator("#compose-takes [data-take-id]").first).to_be_visible()
    before = phone.locator("#script").input_value()
    phone.locator("#import-script").click()
    expect(picker.get_by_role("button", name="参考录音.wav")).to_be_disabled()
    tap(picker, "取消")
    expect(phone.locator("#script")).to_have_value(before)
    phone.locator("#import-script").click()
    tap(picker, "示例台词.txt")
    tap(dialog, "替换")
    expect(phone.locator("#script")).to_have_value("清晨的第一班列车，正从远处驶来。\n欢迎收听今天的城市故事。")

    phone.locator('[data-page="clone"]').click()
    phone.locator("#import-clone").click()
    tap(picker, "男声样音.wav")
    expect(phone.locator("#clone-label")).to_contain_text("男声样音.wav")
    expect(phone.locator("#clone-page .script-tools, #clone-txt, #clone-script")).to_have_count(0)
    for field, limit in [("clone-transcript", 260), ("clone-text", 80)]:
        counter = phone.locator(f'#clone-page .voice-title output[for="{field}"]')
        phone.locator(f"#{field}").fill("测试")
        expect(counter).to_have_text(f"2 / {limit}")
    phone.locator("#edit-clone").click()
    existing_count = dialog.locator(".ref-clip").count()
    tap(dialog, "上传音频")
    tap(picker, "取消")
    expect(dialog.locator(".ref-clip")).to_have_count(existing_count)
    tap(dialog, "上传音频")
    tap(picker, "参考录音.wav")
    expect(dialog.locator(".ref-clip")).to_have_count(existing_count+1)
    tap(dialog, "导入 TXT")
    tap(picker, "示例台词.txt")
    expect(dialog.locator("#ref-editor-text")).to_have_value("清晨的第一班列车，正从远处驶来。\n欢迎收听今天的城市故事。")
    tap(dialog, "取消")

    # The saved document remains readable after refreshing even if the source take is deleted.
    phone.locator('[data-page="compose"]').click()
    phone.locator("#open-works").click()
    phone.locator('[data-scope="compose"]').click()
    card = phone.locator("#takes [data-take-id]").first
    source = card.get_attribute("data-take-id")
    tap(card, "更多")
    tap(card, "导出")
    picker.get_by_role("textbox", name="文件名").fill("另存测试")
    tap(picker, "保存")
    expect(phone.locator("#activity")).to_contain_text("另存测试.wav")
    original = page.request.get("/demo/audio/"+source+".wav").body()
    tap(card, "导出")
    picker.get_by_role("textbox", name="文件名").fill("另存测试.wav")
    tap(picker, "保存")
    alert = picker.get_by_role("alertdialog")
    tap(alert, "替换")
    expect(phone.locator("#activity")).to_contain_text("另存测试.wav")
    with page.expect_response("**/demo/api/delete"):
        tap(card, "作品操作")
        tap(dialog, "删除作品")
        tap(dialog, "确认")
    expect(phone.locator(f'#takes [data-take-id="{source}"]')).to_have_count(0)
    page.goto("/demo/")
    phone.locator("#open-works").click()
    phone.locator("#import-wave").click()
    with page.expect_response("**/demo/api/upload") as uploaded:
        tap(picker, "另存测试.wav")
    result = uploaded.value.json()["result"]
    assert result["text"]=="另存测试.wav"
    expect(phone.locator("#works-page [data-take-id='"+result["id"]+"']")).to_be_visible()
    assert page.request.get("/demo/audio/"+result["id"]+".wav").body()==original
    assert not native and not errors, (native,errors)


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as work, ThreadingHTTPServer(("127.0.0.1",0),Preview) as server:
        server.demo_lock=threading.Lock()
        server.demo=None
        server.demo_dir=Path(work)
        server.python_path=None
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            with sync_playwright() as playwright:
                browser=playwright.chromium.launch(headless=True,executable_path=os.getenv("JISHENG_BROWSER"))
                try:
                    page=browser.new_page(base_url=f"http://127.0.0.1:{server.server_port}/")
                    check(page)
                finally:
                    browser.close()
        finally:
            server.shutdown()
            thread.join()
    print("模拟 TXT/WAV 导入、编辑器取消恢复、另存覆盖和刷新后重导入通过")
