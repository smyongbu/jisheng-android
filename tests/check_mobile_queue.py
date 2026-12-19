"""Exercise the shared queue against the isolated demo backend, without loading any model."""
import os
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_mobile_ui import INSPECT, SHELL, SIZES, Preview
from dev_preview import DemoWorkspace, PreviewServer


class QueueDemo(DemoWorkspace):
    LOAD_SECONDS = .02
    PROCESS_SECONDS = .12

    def __init__(self, directory):
        super().__init__(directory, None)
        self.finish_load = threading.Event()
        self.started_tts = threading.Event()
        self.started = []

    def state(self):
        # Direct test reads must share the API lock with background draft saves.
        with self.lock:
            return super().state()

    def run_job(self, job, kind, meta, load_id, auto_load):
        # Keep the first two stages under test control, regardless of browser speed.
        self.started.append(job["id"])
        if kind == "tts" and meta["text"] == "冷启动配音。":
            if not self.finish_load.wait(30):
                raise TimeoutError("测试未完成模拟加载")
        elif kind == "tts" and meta["text"] == "取消这条配音。":
            self.started_tts.set()
            if not self.interrupt.wait(90):
                raise TimeoutError("测试未取消运行中的配音")
            return
        elif meta.get("text") == "失败后继续。":
            job.update(state="error", info="模拟生成失败")
            return
        super().run_job(job, kind, meta, load_id, auto_load)


def drag_task(page, row, distance, cancel=False):
    grip=row.locator(".task-grip")
    grip.scroll_into_view_if_needed()
    box=grip.bounding_box()
    session=page.context.new_cdp_session(page)
    try:
        for i in range(11):
            point=dict(x=box["x"]+box["width"]/2, y=box["y"]+box["height"]/2+distance*i/10)
            session.send("Input.dispatchTouchEvent", {
                "type":"touchMove" if i else "touchStart", "touchPoints":[point]
            })
        session.send("Input.dispatchTouchEvent", {"type":"touchCancel" if cancel else "touchEnd", "touchPoints":[]})
    finally:
        session.detach()


def check_touch_scroll(page, root):
    """The full list scrolls under a fixed page header."""
    body = root.locator(".voice-content")
    nav = root.locator(".voice-header")
    top = nav.bounding_box()["y"]
    bounds = body.bounding_box()
    assert body.evaluate("el => el.scrollHeight > el.clientHeight")
    session = page.context.new_cdp_session(page)
    try:
        for direction in (1, -1):
            for _ in range(8):
                for step in range(10):
                    y = .5 + direction * (.4 - .09 * step)
                    point = dict(x=bounds["x"]+75, y=bounds["y"]+bounds["height"]*y)
                    session.send("Input.dispatchTouchEvent", {
                        "type": "touchStart" if step == 0 else "touchMove", "touchPoints": [point]
                    })
                session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            edge = "el.scrollHeight-el.clientHeight-el.scrollTop" if direction == 1 else "el.scrollTop"
            page.wait_for_function(f"el => {edge} < 2", arg=body.element_handle())
            assert abs(nav.bounding_box()["y"] - top) <= 1
    finally:
        session.detach()


def check(page, demo):
    errors = []
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    root = page.locator("#phoneApp")
    run = root.locator("#generate")
    script = root.locator("#script")
    dialog = root.locator("#voice-dialog")
    queue = root.locator(".inline-takes:visible")
    inline = root.locator("#inline-queue")

    def open_demo():
        # The preview replaces the legacy demo URL with '/' after each navigation.
        page.goto("/demo/")
        page.add_style_tag(content=SHELL)
        expect(root.locator("#voice-options button").first).to_be_visible()

    def submit(kind):
        expect(run).to_have_text("提交任务")
        with page.expect_response("**/demo/api/start") as response:
            run.tap()
        result = response.value.json()
        assert response.value.ok, result
        request = response.value.request.post_data_json
        assert request["kind"] == kind
        if kind == "tts":
            assert request["data"]["autoLoad"] is True
        return result["result"]["id"]

    def row(job_id):
        return root.locator("#inline-queue").locator(f'[data-job-id="{job_id}"]')

    def check_layout():
        inspection = root.evaluate(INSPECT)
        assert not inspection["problems"], inspection

    open_demo()
    before = len(demo.state()["takes"])
    expect(run).to_have_text("提交任务")
    expect(root.locator("#queue-submit")).to_have_count(0)
    expect(inline.locator("[data-job-id]")).to_have_count(0)
    expect(root.locator("#open-queue")).to_have_count(0)
    expect(root.locator("#works-badge")).to_be_hidden()
    for key in ("design", "clone", "edit", "compose"):
        root.locator(f'[data-page="{key}"]').tap()
        expect(root.locator(f"#{key}-takes .voice-title h2")).to_have_text("最近作品")
        expect(queue.locator("[data-take-id]")).to_have_count(0 if key=="edit" else 2)
        if key=="edit":
            expect(queue.locator(".task-empty")).to_be_visible()
        check_layout()
        root.locator("#open-tasks").tap()
        expect(root.locator("#page-title")).to_have_text("任务列表")
        expect(root.locator("#tasks-summary")).to_have_text("暂无任务")
        expect(root.locator(".voice-nav")).to_be_hidden()
        expect(run).to_be_hidden()
        root.locator("#section-back").tap()
        expect(root.locator(f"#{key}-page")).to_be_visible()
    assert abs(run.bounding_box()["width"] - queue.bounding_box()["width"]) < 1
    check_layout()
    script.fill("冷启动配音。")
    cold = submit("tts")
    expect(inline.locator(f'[data-job-id="{cold}"]')).to_contain_text("冷启动配音。")
    expect(script).to_have_value("冷启动配音。")
    script.fill("取消这条配音。")
    active = submit("tts")
    expect(inline.locator("[data-job-id]")).to_have_count(2)
    # With the page gone there is no JavaScript poller to start the next task.
    page.goto("about:blank")
    demo.finish_load.set()
    assert demo.started_tts.wait(5), "离开页面后未自动接续"
    open_demo()
    expect(run).to_have_text("提交任务")
    assert demo.started == [cold, active]
    assert demo.state()["takes"][0]["text"] == "冷启动配音。"
    script.fill(" ")
    if run.is_enabled():
        run.tap()
    expect(inline.locator("[data-job-id]")).to_have_count(1)
    script.fill("第一段旁白。")
    root.get_by_role("button", name="女声 1", exact=True).tap()
    first = submit("tts")
    root.locator('[data-page="design"]').tap()
    expect(inline.locator("[data-job-id]")).to_have_count(2)
    root.locator("#description").fill("活泼的年轻男声。")
    root.locator("#design-text").fill("第二段是设计试听。")
    design = submit("design")
    root.locator("#description").fill("改成低沉女声。")
    root.locator("#design-text").fill("失败后继续。")
    failed = submit("design")
    root.locator('[data-page="clone"]').tap()
    expect(inline.locator("[data-job-id]")).to_have_count(2)
    expect(queue.locator("[data-take-id]")).to_have_count(1)
    expect(root.locator("#tasks-badge")).to_have_text("4")
    expect(root.locator("#clone-asr")).to_be_enabled()
    expect(root.locator("#clone-asr-hint")).to_be_hidden()
    root.locator("#clone-text").fill("接着生成克隆。")
    clone = submit("clone")
    root.locator('[data-page="edit"]').tap()
    expect(inline.locator("[data-job-id]")).to_have_count(3)
    expect(root.locator("#tasks-badge")).to_have_text("5")
    expect(root.locator("#works-badge")).to_have_text("1")
    root.locator("#choose-edit").tap()
    root.get_by_role("button", name="选择此音频", exact=True).first.tap()
    expect(root.locator("#works-badge")).to_be_hidden()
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
    expect(run).to_have_text("提交任务")
    order = [first, design, failed, clone, edit, last]
    rows = inline.locator("[data-job-id]")
    expect(rows).to_have_count(2)
    expect(root.locator("#tasks-badge")).to_have_text("8")
    expect(row(removed)).to_contain_text("排队第 7 项")
    expect(row(active)).to_have_attribute("data-state","running")
    expect(queue.locator("[data-take-id]")).to_have_count(1)
    queue.get_by_role("button",name="全部任务").tap()
    expect(root.locator("#tasks-summary")).to_have_text("1 项进行中 · 7 项等待中")
    expect(root.locator("#tasks-page [data-take-id]")).to_have_count(0)
    expect(rows).to_have_count(len(order)+2)
    assert rows.evaluate_all("rows => rows.map(r=>r.dataset.jobId)") == [active, *order, removed]
    assert demo.started == [cold, active]
    expect(dialog).to_be_hidden()
    expect(row(active)).to_have_attribute("data-state", "running")
    waiting = inline.locator('[data-state="waiting"]')
    expect(waiting).to_have_count(len(order)+1)
    assert waiting.evaluate_all("rows => rows.map(r=>r.dataset.jobId)") == order + [removed]
    check_layout()
    check_touch_scroll(page, root)
    expect(row(active).locator(".task-grip")).to_have_count(0)
    expect(inline.locator(".task-grip:visible")).to_have_count(len(order)+1)
    def ids():
        return rows.evaluate_all("rows => rows.map(r=>r.dataset.jobId)")
    drag_task(page,row(first),145,cancel=True)
    assert ids()==[active,*order,removed]
    with page.expect_response("**/demo/api/reorderQueue") as moved:
        drag_task(page,row(first),258)
    assert moved.value.ok and moved.value.request.post_data_json["step"]==2
    expect(row(first)).to_contain_text("排队第 3 项")
    expect(row(first).locator(".task-order")).to_be_hidden()
    assert ids()==[active,design,failed,first,clone,edit,last,removed]
    drag_task(page,row(first),-265)
    expect(row(first)).to_contain_text("排队第 1 项")
    assert ids()==[active,*order,removed]
    # A fast drag must not consume the next tap on the handle.
    row(first).locator(".task-grip").tap()
    expect(row(first).locator(".task-order")).to_be_visible()
    row(first).locator(".task-grip").tap()
    expect(row(first).locator(".task-order")).to_be_hidden()
    row(removed).get_by_role("button", name="移除", exact=True).tap()
    expect(waiting).to_have_count(len(order))
    expect(row(active)).to_have_attribute("data-state", "running")
    row(active).get_by_role("button", name="取消", exact=True).tap()
    expect(root.locator("#inline-queue")).to_be_hidden(timeout=12000)
    expect(root.locator("#tasks-summary")).to_have_text("暂无任务")
    expect(root.locator("#tasks-page [data-job-id], #tasks-page [data-take-id]")).to_have_count(0)
    root.locator("#section-back").tap()
    expect(root.locator("#tasks-badge")).to_be_hidden()
    ended = {item["id"]: item for item in demo.state()["recent"]}
    assert demo.started == [cold, active, *order], demo.started
    for key in (active, removed):
        assert ended[key]["state"] == "cancelled"
    assert ended[failed]["state"] == "error"
    assert ended[failed]["info"] == "模拟生成失败"
    check_layout()

    badge=root.locator("#works-badge")
    expect(badge).to_have_text("5")
    root.locator("#open-works").tap()
    expect(root.locator("#unread-count")).to_have_text("5 条未查看")
    expect(root.locator("#takes .take-new")).to_have_count(5)
    cards = root.locator("#takes [data-take-id]")
    expect(cards).to_have_count(before+6)
    root.locator('[data-scope="design"]').tap()
    expect(root.locator("#unread-count")).to_have_text("1 条未查看")
    cards.filter(has_text="第二段是设计试听。").locator(".take-title").tap()
    expect(root.locator("#works-unread")).to_be_hidden()
    root.locator("#show-all").tap()
    expect(root.locator("#unread-count")).to_have_text("4 条未查看")
    check_layout()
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
    expect(run).to_have_text("提交任务")
    expect(inline.locator("[data-job-id]")).to_have_count(0)
    expect(badge).to_have_text("4")
    queue.locator("[data-take-id]").first.get_by_role("button", name="播放", exact=True).tap()
    expect(queue.locator("[data-take-id]").first.locator(".take-new")).to_have_count(0)
    expect(badge).to_have_text("3")
    open_demo()
    expect(badge).to_have_text("3")
    root.locator("#open-works").tap()
    root.locator("#works-query").fill("第一段旁白")
    expect(root.locator("#unread-count")).to_have_text("1 条未查看")
    root.locator("#mark-read").tap()
    root.locator("#works-query").fill("")
    expect(root.locator("#unread-count")).to_have_text("2 条未查看")
    root.locator("#mark-read").tap()
    expect(root.locator("#works-unread")).to_be_hidden()
    root.locator("#section-back").tap()
    expect(badge).to_be_hidden()
    expect(script).to_have_value("移除这一条" + "长" * 1495)

    # Simulate a cold start, then send the whole batch in one operation.
    demo.release_model()
    open_demo()
    expect(run).to_have_text("提交任务")
    original = script.input_value()
    root.locator("#open-batch").tap()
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
    expect(dialog).to_be_hidden()
    expect(badge).to_have_text("3")
    expect(queue.locator("[data-take-id]")).to_have_count(3)
    expect(queue.locator(".take-title")).to_have_text(lines[::-1])
    expect(queue.locator(".take-new")).to_have_count(3)
    root.locator("#open-works").tap()
    expect(root.locator("#takes .take-new")).to_have_count(3)
    expect(script).to_have_value(original)
    state = demo.state()
    assert len(state["takes"]) == before + 9
    assert state["draft"]["text"] == original
    generated = list(reversed(state["takes"][:3]))
    assert [take["text"] for take in generated] == lines
    assert all(take["voice"] == 2 for take in generated)
    for line in lines:
        expect(root.locator("#takes .take-title").filter(has_text=line)).to_have_count(1)
    assert not errors, errors


def check_audio_while_rendering(page, demo):
    """A pending render must not block preparing the next clone or edit."""
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("filechooser", lambda _: errors.append("打开了系统文件选择器"))
    page.on("response", lambda r: errors.append(r.url) if r.status >= 400 else None)
    root = page.locator("#phoneApp")
    page.goto("/demo/")
    page.add_style_tag(content=SHELL)
    expect(root.locator("#voice-options button").first).to_be_visible()

    def submit(kind):
        with page.expect_response("**/demo/api/start") as response:
            root.locator("#generate").tap()
        result = response.value.json()["result"]
        assert result["queue"][-1]["kind"] == kind
        return result["id"]

    root.locator("#script").fill("冷启动配音。")
    first = submit("tts")
    root.locator('[data-page="clone"]').tap()
    root.locator("#clear-clone").tap()
    root.locator("#import-clone").tap()
    picker = root.get_by_role("dialog", name="文件", exact=True)
    picker.get_by_role("button", name="男声样音.wav").tap()
    expect(root.locator("#clone-label")).to_have_text("男声样音.wav")
    expect(root.locator("#clone-asr")).to_be_enabled()
    root.locator("#clone-asr").tap()
    dialog = root.locator("#voice-dialog")
    expect(dialog).to_have_accessible_name("核对录音原话")
    expect(root.locator("#inline-queue [data-job-id]").first).to_have_attribute("data-job-id",first)
    dialog.get_by_role("button",name="填入录音原话").tap()
    root.locator("#edit-clone").tap()
    expect(dialog.locator("#ref-editor-asr")).to_be_enabled()
    expect(dialog.locator("#ref-editor-asr-hint")).to_be_hidden()
    # A second sample leaves less time than the recorder's built-in sample.
    dialog.get_by_role("button",name="上传音频",exact=True).tap()
    picker.get_by_role("button",name="男声样音.wav").tap()
    expect(dialog.locator(".ref-clip")).to_have_count(2)
    remaining = dialog.locator("#ref-record-budget").inner_text()
    assert remaining.startswith("还可录 ") and 0 < float(remaining.split()[1]) < 2
    dialog.get_by_role("button",name="录音",exact=True).tap()
    expect(dialog.get_by_role("progressbar",name="录音进度")).to_have_attribute("max",remaining.split()[1])
    expect(dialog.locator(".ref-clip")).to_have_count(3,timeout=5000)
    expect(dialog.locator("#ref-record-budget")).to_contain_text("已无录音时长")
    expect(dialog.get_by_role("button",name="录音",exact=True)).to_be_disabled()
    expect(dialog.get_by_role("button",name="使用参考录音")).to_be_enabled()
    dialog.get_by_role("button",name="取消",exact=True).tap()
    root.locator("#denoise-clone").tap()
    expect(root.locator("#denoise-clone")).to_have_attribute("aria-checked", "true")
    root.locator("#clone-transcript").fill(demo.line)
    root.locator("#clone-text").fill("配音时导入录音并提交克隆。")
    clone = submit("clone")
    root.locator('[data-page="edit"]').tap()
    root.locator("#record-edit").tap()
    root.get_by_role("button", name="停止录音").tap()
    expect(root.locator("#edit-name")).to_have_text("模拟麦克风录音.wav")
    root.locator("#denoise-edit").tap()
    expect(root.locator("#denoise-edit")).to_have_attribute("aria-checked", "true")
    root.locator("#edit-percent").fill("93")
    edit = submit("edit")
    expect(root.locator("#tasks-badge")).to_have_text("3")
    assert demo.started == [first]
    assert [item["id"] for item in demo.state()["queue"]] == [first, clone, edit]
    # Changing the preview library must not merge the two queues or lose pending jobs.
    page.locator('[data-source="local"]').evaluate("el=>el.click()")
    expect(page.locator("#phoneFrame")).to_have_attribute("data-preview-source", "local")
    expect(root.locator("#tasks-badge")).to_be_hidden()
    page.locator('[data-source="demo"]').evaluate("el=>el.click()")
    expect(page.locator("#phoneFrame")).to_have_attribute("data-preview-source", "demo")
    expect(root.locator("#tasks-badge")).to_have_text("3")
    demo.finish_load.set()
    expect(root.locator("#tasks-badge")).to_be_hidden(timeout=12000)
    assert demo.started == [first, clone, edit]
    assert [item["state"] for item in demo.state()["recent"]] == ["ok"] * 3
    root.locator('[data-page="clone"]').tap()
    expect(root.locator("#clone-asr-hint")).to_be_hidden()
    expect(root.locator("#clone-asr")).to_be_enabled()
    assert not errors, errors


def check_inline_queue(page, demo):
    """Use the task cards below the form without opening the full queue."""
    errors = []
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    root = page.locator("#phoneApp")
    run = root.locator("#generate")
    script = root.locator("#script")
    inline = root.locator("#inline-queue")
    text = root.locator("#edit-text")
    dialog = root.locator("#voice-dialog")

    def row(job_id):
        return inline.locator(f'[data-job-id="{job_id}"]')

    def submit(line=None):
        if line is not None:
            script.fill(line)
        expect(run).to_have_text("提交任务")
        with page.expect_response("**/demo/api/start") as response:
            run.tap()
        assert response.value.ok, response.value.json()
        job = response.value.json()["result"]["id"]
        expect(row(job)).to_be_visible()
        expect(dialog).to_be_hidden()
        if line is not None:
            expect(script).to_have_value(line)
        return job

    page.goto("/demo/")
    page.add_style_tag(content=SHELL)
    expect(root.locator("#voice-options button").first).to_be_visible()
    before = len(demo.state()["takes"])
    active = submit("取消这条配音。")
    assert demo.started_tts.wait(5)
    button = run.bounding_box()
    assert inline.bounding_box()["y"] >= button["y"] + button["height"] - 1
    line = "写好一段新台词，选中等待中的任务，直接编辑它。"
    source = submit(line)
    removed = submit("待移除的台词。")
    expect(inline.locator("[data-job-id]")).to_have_count(2)
    expect(row(removed)).to_contain_text("排队第 2 项")
    root.locator("#open-tasks").tap()
    expect(row(active)).to_have_attribute("data-state", "running")
    expect(row(source)).to_have_attribute("data-state", "waiting")
    expect(row(active).get_by_role("button",name="上移",exact=True)).to_have_count(0)
    row(source).locator(".task-grip").tap()
    expect(row(source).get_by_role("button",name="上移",exact=True)).to_be_disabled()
    row(source).locator(".task-grip").tap()
    row(removed).locator(".task-grip").tap()
    with page.expect_response("**/demo/api/reorderQueue") as reordered:
        row(removed).get_by_role("button",name="上移",exact=True).tap()
    assert reordered.value.ok, reordered.value.text()
    expect(row(removed)).to_contain_text("排队第 1 项")
    expect(row(source)).to_contain_text("排队第 2 项")
    row(removed).get_by_role("button",name="下移",exact=True).tap()
    expect(row(removed)).to_contain_text("排队第 2 项")
    inspection = root.evaluate(INSPECT)
    assert not inspection["problems"], inspection
    row(removed).get_by_role("button", name="移除", exact=True).tap()
    expect(row(removed)).to_have_count(0)
    row(active).get_by_role("button", name="声音编辑", exact=True).tap()
    expect(text).to_have_value("取消这条配音。")
    expect(text).to_have_js_property("readOnly", True)
    selected = inline.locator(".task-selected")
    expect(selected).to_have_attribute("data-job-id", active)
    expect(dialog).to_be_hidden()
    row(source).locator("button.task-select").tap()
    expect(text).to_have_value(line)
    expect(text).to_have_js_property("readOnly", True)
    expect(selected).to_have_attribute("data-job-id", source)
    root.locator("#edit-percent").fill("96")
    edit = submit()
    expect(row(edit)).to_contain_text("等待原音频")
    assert demo.started == [active]
    row(active).get_by_role("button", name="取消", exact=True).tap()
    expect(inline.locator("[data-job-id]")).to_have_count(0, timeout=12000)
    expect(dialog).to_be_hidden()
    expect(text).to_have_value(line)
    expect(text).to_have_js_property("readOnly", False)
    expect(root.locator("#edit-player button").first).to_be_visible()
    assert demo.started == [active, source, edit]
    takes = demo.state()["takes"]
    assert len(takes) == before + 2
    edited, original = takes[:2]
    assert original["kind"] == "tts" and original["text"] == line
    assert edited["kind"] == "edit" and edited["sourceId"] == original["id"] and edited["speed"] == 96
    root.locator('[data-page="compose"]').tap()
    expect(script).to_have_value("待移除的台词。")
    expect(root.locator("#compose-takes [data-take-id]").first).to_have_attribute("data-take-id",original["id"])
    root.locator("#open-works").tap()
    root.locator('[data-scope="compose"]').tap()
    expect(root.locator("#takes .take-title").filter(has_text=line)).to_have_count(1)
    assert not errors, errors


def check_queued_edit(page, demo):
    """Submit edits before any audio exists. Never substitute the latest take for a source."""
    errors = []
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    root = page.locator("#phoneApp")
    queue = root.locator(".inline-takes:visible")
    dialog = root.locator("#voice-dialog")
    run = root.locator("#generate")
    text = root.locator("#edit-text")

    def row(job_id):
        return root.locator("#inline-queue").locator(f'[data-job-id="{job_id}"]')

    def check_layout():
        inspection = root.evaluate(INSPECT)
        assert not inspection["problems"], inspection

    def add_edit(source, script, speed):
        expect(dialog).to_be_hidden()
        expect(text).to_have_value(script)
        expect(text).to_have_js_property("readOnly", True)
        expect(root.locator("#edit-pending")).to_be_visible()
        expect(root.locator("#edit-asr")).to_be_hidden()
        expect(root.locator("#trim-edit")).to_be_hidden()
        root.locator("#edit-percent").fill(str(speed))
        expect(run).to_have_text("提交任务")
        with page.expect_response("**/demo/api/start") as response:
            run.tap()
        request = response.value.request.post_data_json
        assert request["kind"] == "edit"
        data = request["data"]
        assert data["sourceJobId"] == source and not data.get("sourceId"), data
        assert data["speed"] == speed
        assert response.value.ok, response.value.json()
        return response.value.json()["result"]["id"]

    page.goto("/demo/")
    page.add_style_tag(content=SHELL)
    expect(root.locator("#voice-options button").first).to_be_visible()
    before = len(demo.state()["takes"])
    # Keep the running job blocked while several edits are submitted. The two
    # successful sources share the same truncated preview and differ only at the end.
    prefix = "开场白，今天我们聊聊声音。" * 6
    lines = ["取消这条配音。", "失败后继续。", prefix+"原音。", prefix+"另一条。"]
    root.locator("#open-batch").tap()
    dialog.locator("#batch-text").fill("\n".join(lines))
    with page.expect_response("**/demo/api/start") as response:
        dialog.locator("#batch-submit").tap()
    jobs = response.value.json()["result"]["queue"]
    active, failed, source, other = (item["id"] for item in jobs)
    assert demo.started_tts.wait(5)
    root.locator("#open-tasks").tap()
    expect(row(active)).to_have_attribute("data-state", "running")
    expect(row(source)).to_have_attribute("data-state", "waiting")
    expect(row(source).get_by_role("button", name="声音编辑", exact=True)).to_be_visible()
    check_layout()
    row(active).get_by_role("button", name="声音编辑", exact=True).tap()
    check_layout()
    cancelled_edit = add_edit(active, lines[0], 86)
    root.locator("#open-tasks").tap()
    expect(row(cancelled_edit)).to_contain_text("等待原音频")
    row(failed).get_by_role("button", name="声音编辑", exact=True).tap()
    failed_edit = add_edit(failed, lines[1], 89)

    root.locator("#choose-queued-edit").tap()
    candidates = dialog.locator("#edit-job-list")
    expect(candidates.locator(f'button[data-job-id="{source}"]')).to_be_visible()
    check_layout()
    candidates.locator(f'button[data-job-id="{source}"]').tap()
    expect(dialog).to_be_hidden()
    expect(text).to_have_value(lines[2])
    root.locator("#edit-prompt").fill("轻松讲述")
    edit = add_edit(source, lines[2], 93)
    root.locator("#edit-percent").fill("119")
    root.locator("#edit-prompt").fill("温柔舒缓")
    root.locator('[data-page="compose"]').tap()
    root.locator("#script").fill("不相关的最后一个任务。")
    with page.expect_response("**/demo/api/start") as response:
        run.tap()
    last = response.value.json()["result"]["id"]
    root.locator('[data-page="edit"]').tap()
    expect(text).to_have_js_property("readOnly", True)
    root.locator("#open-tasks").tap()
    for job in (cancelled_edit, failed_edit, edit):
        expect(row(job)).to_have_attribute("data-state", "waiting")
        expect(row(job)).to_contain_text("等待原音频")
    check_layout()
    row(active).get_by_role("button", name="取消", exact=True).tap()
    expect(root.locator("#inline-queue")).to_be_hidden(timeout=12000)
    expect(root.locator("#tasks-summary")).to_have_text("暂无任务")
    expect(root.locator("#tasks-page [data-job-id], #tasks-page [data-take-id]")).to_have_count(0)
    root.locator("#section-back").tap()
    expect(root.locator("#tasks-badge")).to_be_hidden()
    ended = {item["id"]: item for item in demo.state()["recent"]}
    assert ended[active]["state"] == "cancelled"
    assert ended[failed]["state"] == "error"
    for job in (cancelled_edit, failed_edit):
        assert ended[job]["state"] == "skipped"
    expect(root.locator("#works-badge")).to_have_text("4")
    assert demo.started == [active, failed, source, other, edit, last], demo.started
    takes = demo.state()["takes"]
    assert len(takes) == before + 4
    target, decoy, result, tail = reversed(takes[:4])
    assert target["text"] == lines[2] and decoy["text"] == lines[3]
    assert result["kind"] == "edit" and result["sourceId"] == target["id"], result
    assert result["text"] == lines[2] and result["speed"] == 93 and result["style"] == "轻松讲述", result
    assert tail["text"] == "不相关的最后一个任务。"
    # The original is now playable. Keep edits made after the first submission.
    expect(root.locator("#edit-pending")).to_be_hidden()
    expect(root.locator("#edit-player button").first).to_be_visible()
    expect(text).to_have_value(lines[2])
    expect(text).to_have_js_property("readOnly", False)
    expect(root.locator("#edit-percent")).to_have_value("119")
    expect(root.locator("#edit-prompt")).to_have_value("温柔舒缓")
    with page.expect_response("**/demo/api/start") as response:
        run.tap()
    assert response.value.ok, response.value.json()
    data = response.value.request.post_data_json["data"]
    assert data["sourceId"] == target["id"] and not data.get("sourceJobId")
    expect(root.locator("#works-badge")).to_have_text("5")
    expect(queue.locator("[data-take-id]")).to_have_count(2)
    root.locator("#open-works").tap()
    root.locator('[data-scope="edit"]').tap()
    expect(root.locator("#takes .take-new")).to_have_count(2)
    expect(root.locator(f'#takes [data-take-id="{result["id"]}"]')).to_be_visible()
    assert not errors, errors


def check_legacy_preview(page, demo):
    """An already running preview can serve the new WebView with a single-job API."""
    dispatch = demo.dispatch
    calls = []

    def single_job(action, payload):
        if action == "start":
            assert not demo.jobs
            calls.append(payload["kind"])
            if payload["kind"] == "tts":
                assert payload["data"]["loadId"]
            if payload["kind"] == "edit":
                assert payload["data"]["sourceId"] and not payload["data"].get("sourceJobId")
        result = dispatch(action, payload)
        if action == "state":
            for key in ("queue", "recent", "supportsQueuedEdit"):
                result.pop(key, None)
        if action == "start":
            return {"id": result["id"]}
        return result

    demo.dispatch = single_job
    root = page.locator("#phoneApp")
    inline = root.locator("#inline-queue")
    page.goto("/demo/")
    expect(root.locator("#generate")).to_have_text("提交任务")
    root.locator("#script").fill("冷启动配音。")
    root.locator("#generate").tap()
    inline.locator(".task-select").tap()
    root.locator("#edit-percent").fill("109")
    root.locator("#generate").tap()
    expect(inline.locator("[data-job-id]")).to_have_count(2)
    expect(inline).to_contain_text("等待原音频")
    root.locator('[data-page="compose"]').tap()
    root.locator("#script").fill("旧预览排队顺序测试。")
    root.locator("#generate").tap()
    root.locator("#open-tasks").tap()
    extra=inline.locator(".task-row").filter(has_text="旧预览排队顺序测试。")
    expect(extra).to_contain_text("排队第 2 项")
    extra.locator(".task-grip").press("ArrowUp")
    expect(extra).to_contain_text("排队第 1 项")
    extra.get_by_role("button",name="移除",exact=True).tap()
    expect(extra).to_have_count(0)
    page.wait_for_function("""() => {
        const head = JSON.parse(sessionStorage.getItem("jisheng:legacy-queue:/demo")).pending[0];
        return head.phase === "tts" && head.remote;
    }""", timeout=8000)
    page.goto("/demo/")
    expect(inline.locator("[data-job-id]")).to_have_count(2)
    demo.finish_load.set()
    expect(inline).to_be_hidden(timeout=12000)
    expect(root.locator("#works-badge")).to_have_text("2")
    assert calls == ["load", "tts", "edit"]
    edited, original = demo.state()["takes"][:2]
    assert edited["sourceId"] == original["id"] and edited["speed"] == 109


def run_size(browser, size, scenario):
    width, height = map(int, size.split("x"))
    with tempfile.TemporaryDirectory() as tmp, PreviewServer(("127.0.0.1", 0), Preview) as server:
        if scenario is check_audio_while_rendering:
            server.workspace = DemoWorkspace(Path(tmp)/"local", None)
        server.demo = QueueDemo(Path(tmp)/"demo")
        server.demo_lock = threading.Lock()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        page = browser.new_page(base_url=f"http://127.0.0.1:{server.server_port}/",
                                viewport={"width": width, "height": height},
                                is_mobile=True, has_touch=True, reduced_motion="reduce")
        try:
            scenario(page, server.demo)
        finally:
            page.close()
            # A failed assertion may leave pending work that would outlive the temp folder.
            with server.demo.lock:
                for item in reversed(list(server.demo.jobs)):
                    if item.status["state"] == "busy":
                        server.demo.cancel(item.status["id"])
            server.demo.finish_load.set()
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=os.getenv("JISHENG_BROWSER"),
                                     args=["--mute-audio"])
        try:
            for size in SIZES:
                run_size(browser, size, check)
                print(f"{size} · 首次自动加载、四页排队、重开页面、移除、取消、失败接续、批量配音与作品快照、未查看计数与筛选已读通过。")
                run_size(browser, size, check_audio_while_rendering)
                print(f"{size} · 配音中导入、录音、降噪、克隆和编辑接续通过。")
                run_size(browser, size, check_inline_queue)
                print(f"{size} · 直接选中任务卡、移除、取消与预约编辑通过。")
                run_size(browser, size, check_queued_edit)
                print(f"{size} · 从队列与编辑页预约编辑、原音频绑定、异常跳过与后续接续通过。")
            run_size(browser, SIZES[-1], check_legacy_preview)
            print("旧预览自动加载、刷新恢复和编辑接续通过。")
        finally:
            browser.close()
