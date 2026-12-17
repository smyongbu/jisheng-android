"""Exercise the shared queue against the isolated demo backend, without loading any model."""
import os
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_mobile_ui import INSPECT, SHELL, SIZES, Preview
from dev_preview import DemoWorkspace


class QueueDemo(DemoWorkspace):
    LOAD_SECONDS = .02
    PROCESS_SECONDS = .12

    def __init__(self, directory):
        super().__init__(directory, None)
        self.finish_load = threading.Event()
        self.started_tts = threading.Event()
        self.started = []

    def run_job(self, job, kind, meta, load_id, auto_load):
        # Keep the first two stages under test control, regardless of browser speed.
        self.started.append(job["id"])
        if kind == "load":
            if not self.finish_load.wait(30):
                raise TimeoutError("测试未完成模拟加载")
        elif meta["text"] == "取消这条配音。":
            self.started_tts.set()
            if not self.interrupt.wait(90):
                raise TimeoutError("测试未取消首条配音")
            return
        elif meta["text"] == "失败后继续。":
            job.update(state="error", info="模拟生成失败")
            return
        super().run_job(job, kind, meta, load_id, auto_load)


def check_touch_scroll(page, dialog):
    """Swipe through the long sheet in headless Chrome, keeping the header fixed."""
    body = dialog.locator("#task-queue")
    title = dialog.locator("#dialog-title")
    footer = dialog.locator("#open-batch")
    top = title.bounding_box()["y"]
    bottom = footer.bounding_box()["y"]
    bounds = body.bounding_box()
    assert body.evaluate("el => el.scrollHeight > el.clientHeight")
    session = page.context.new_cdp_session(page)
    try:
        for direction in (1, -1):
            for _ in range(3):
                for step in range(10):
                    y = .5 + direction * (.4 - .09 * step)
                    point = dict(x=bounds["x"]+75, y=bounds["y"]+bounds["height"]*y)
                    session.send("Input.dispatchTouchEvent", {
                        "type": "touchStart" if step == 0 else "touchMove", "touchPoints": [point]
                    })
                session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            edge = "el.scrollHeight-el.clientHeight-el.scrollTop" if direction == 1 else "el.scrollTop"
            page.wait_for_function(f"el => {edge} < 2", arg=body.element_handle())
            assert abs(title.bounding_box()["y"] - top) <= 1
            assert abs(footer.bounding_box()["y"] - bottom) <= 1
    finally:
        session.detach()


def check(page, demo):
    errors = []
    page.set_default_timeout(8000)
    page.on("pageerror", errors.append)
    root = page.locator("#phoneApp")
    run = root.locator("#generate")
    script = root.locator("#script")
    dialog = root.locator("#voice-dialog")
    queue = dialog.locator("#task-queue")

    def open_demo():
        # The preview replaces the legacy demo URL with '/' after each navigation.
        page.goto("/demo/")
        page.add_style_tag(content=SHELL)
        expect(root.locator("#voice-options button").first).to_be_visible()

    def submit(kind, control=run):
        with page.expect_response("**/demo/api/start") as response:
            control.tap()
        result = response.value.json()
        assert response.value.ok, result
        assert response.value.request.post_data_json["kind"] == kind
        return result["result"]["id"]

    def row(job_id):
        return queue.locator(f'[data-job-id="{job_id}"]')

    def check_layout():
        inspection = root.evaluate(INSPECT)
        assert not inspection["problems"], inspection

    open_demo()
    before = len(demo.state()["takes"])
    expect(run).to_have_text("加载模型")
    root.locator("#open-queue").tap()
    expect(queue).to_contain_text("暂无任务")
    check_layout()
    dialog.locator("#close-dialog").tap()
    script.fill("取消这条配音。")
    load = submit("load")
    active = submit("tts", root.locator("#queue-submit"))
    # With the page gone there is no JavaScript poller to start the next task.
    page.goto("about:blank")
    demo.finish_load.set()
    assert demo.started_tts.wait(5), "离开页面后未自动接续"
    open_demo()
    expect(run).to_have_text("加入队列")
    script.fill(" ")
    run.tap()
    expect(root.locator("#activity")).to_contain_text("请先输入台词")
    expect(root.locator("#queue-count")).to_have_text("1")
    script.fill("第一段旁白。")
    root.get_by_role("button", name="女声 1", exact=True).tap()
    first = submit("tts")
    root.locator('[data-page="design"]').tap()
    root.locator("#description").fill("活泼的年轻男声。")
    root.locator("#design-text").fill("第二段是设计试听。")
    design = submit("design")
    root.locator("#description").fill("改成低沉女声。")
    root.locator("#design-text").fill("失败后继续。")
    failed = submit("design")
    root.locator('[data-page="clone"]').tap()
    expect(root.locator("#clone-asr")).to_be_disabled()
    root.locator("#clone-text").fill("接着生成克隆。")
    clone = submit("clone")
    root.locator('[data-page="edit"]').tap()
    root.locator("#choose-edit").tap()
    root.get_by_role("button", name="选择此音频", exact=True).first.tap()
    root.locator("#edit-percent").fill("93")
    edit = submit("edit")
    root.locator("#edit-percent").fill("118")
    root.locator('[data-page="compose"]').tap()
    script.fill("最后换个声音。")
    root.get_by_role("button", name="男声 1", exact=True).tap()
    last = submit("tts")
    script.fill("移除这一条" + "长" * 1495)
    removed = submit("tts")
    check_layout()

    # Reopen the WebView with work already pending. It must restore the queue in order.
    open_demo()
    expect(run).to_have_text("加入队列")
    root.locator("#open-queue").tap()
    expect(dialog).to_have_accessible_name("任务队列")
    expect(row(active)).to_have_attribute("data-state", "running")
    waiting = queue.locator('[data-state="waiting"]')
    order = [first, design, failed, clone, edit, last]
    expect(waiting).to_have_count(len(order)+1)
    assert waiting.evaluate_all("rows => rows.map(r=>r.dataset.jobId)") == order + [removed]
    check_layout()
    check_touch_scroll(page, dialog)
    row(removed).get_by_role("button", name="移除", exact=True).tap()
    expect(waiting).to_have_count(len(order))
    expect(row(active)).to_have_attribute("data-state", "running")
    row(active).get_by_role("button", name="取消", exact=True).tap()
    expect(row(last)).to_have_attribute("data-state", "ok", timeout=12000)
    assert demo.started == [load, active, *order], demo.started
    for key in (active, removed):
        expect(row(key)).to_have_attribute("data-state", "cancelled")
    expect(row(failed)).to_have_attribute("data-state", "error")
    expect(row(failed)).to_contain_text("模拟生成失败")
    check_layout()

    row(design).get_by_role("button", name="查看", exact=True).tap()
    expect(dialog).to_be_hidden()
    cards = root.locator("#takes [data-take-id]")
    expect(cards).to_have_count(before+5)
    expect(cards.filter(has_text="第二段是设计试听。")).to_be_in_viewport()
    latest = list(reversed(demo.state()["takes"][:5]))
    assert [take["kind"] for take in latest] == ["tts", "design", "clone", "edit", "tts"]
    assert latest[0]["text"] == "第一段旁白。" and latest[0]["voice"] == 0
    assert latest[1]["description"] == "活泼的年轻男声。"
    assert latest[2]["text"] == "接着生成克隆。"
    assert latest[3]["speed"] == 93
    assert latest[4]["text"] == "最后换个声音。" and latest[4]["voice"] == 2
    for take in latest:
        expect(root.locator(f'#takes [data-take-id="{take["id"]}"]')).to_contain_text(take["text"])
    root.locator("#section-back").tap()
    expect(run).to_have_text("生成整段配音")
    expect(root.locator("#queue-count")).to_be_hidden()
    expect(script).to_have_value("移除这一条" + "长" * 1495)

    # Simulate a cold start, then send the whole batch in one operation.
    demo.release_model()
    open_demo()
    expect(run).to_have_text("加载模型")
    original = script.input_value()
    root.locator("#open-queue").tap()
    dialog.locator("#open-batch").tap()
    editor = dialog.locator("#batch-text")
    send = dialog.locator("#batch-submit")
    expect(editor).to_have_value(original)
    for invalid in ("  \n  ", "正常。\n……", "长"*1501, "另一行。\n"*101, ("长"*151+"\n")*100):
        editor.fill(invalid)
        expect(send).to_be_disabled()
    editor.fill(("  " + "长"*150 + "  \n")*100)
    expect(send).to_have_text("提交 100 项任务")
    expect(send).to_be_enabled()
    lines = ["清晨出发。", "第二站到了。", "到家啦。"]
    editor.fill("\n  " + "  \n\n   \n".join(lines) + "\n")
    expect(send).to_have_text("提交 3 项任务")
    check_layout()
    with page.expect_response("**/demo/api/start") as response:
        send.tap()
    result = response.value.json()
    assert response.value.ok, result
    form = response.value.request.post_data_json
    assert form["kind"] == "tts" and form["data"]["autoLoad"]
    assert form["texts"] == lines, form
    batch = result["result"]["queue"]
    assert [item["text"] for item in batch] == lines
    for item in batch:
        expect(row(item["id"])).to_have_attribute("data-state", "ok")
    dialog.locator("#close-dialog").tap()
    expect(script).to_have_value(original)
    state = demo.state()
    assert len(state["takes"]) == before + 8
    assert state["draft"]["text"] == original
    generated = list(reversed(state["takes"][:3]))
    assert [take["text"] for take in generated] == lines
    assert all(take["voice"] == 2 for take in generated)
    for line in lines:
        expect(root.locator("#compose-takes .take-title").filter(has_text=line)).to_have_count(1)
    assert not errors, errors


def run_size(browser, size):
    width, height = map(int, size.split("x"))
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(("127.0.0.1", 0), Preview) as server:
        server.demo = QueueDemo(Path(tmp))
        server.demo_lock = threading.Lock()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        page = browser.new_page(base_url=f"http://127.0.0.1:{server.server_port}/",
                                viewport={"width": width, "height": height},
                                is_mobile=True, has_touch=True, reduced_motion="reduce")
        try:
            check(page, server.demo)
        finally:
            page.close()
            server.demo.finish_load.set()
            server.demo.interrupt.set()
            server.shutdown()
            thread.join()
    print(f"{size} · 加载期间提交、四页排队、重开页面、移除、取消、失败接续、批量配音与作品快照通过。")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=os.getenv("JISHENG_BROWSER"),
                                     args=["--mute-audio"])
        try:
            for size in SIZES:
                run_size(browser, size)
        finally:
            browser.close()
