"""Inspect mobile screens headlessly. Run python tests/check_mobile_ui.py --screenshots mobile-ui.

Only the development shell is resized. Production HTML, CSS, audio editing and browser
controls run against a temporary preview workspace. ASR and the microphone use fixtures.
"""
import argparse
import io
import json
import math
import os
import sys
import tempfile
import threading
import wave
from array import array
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import expect, sync_playwright

from check_mobile_flows import Preview, PreviewServer, Workspace, pick_audio, tap
from check_android_picker import check_import_session, check_model_picker, check_shared_picker


ROOT = Path(__file__).resolve().parents[1]
SIZES = ("320x568", "390x820")
LINE = "把清晨的阳光，装进这一杯咖啡。"
REF = "大家好，今天我们一起试试这款手机。"


def fixture_audio():
    # Vary the envelope so the waveform and the crop selection are visible in screenshots.
    samples = array("h",(int(8000*math.sin(i*.056)*math.sin(i*.00028)*math.sin(i*.00131))
                         for i in range(62400)))
    if sys.byteorder=="big":
        samples.byteswap()
    data = io.BytesIO()
    with wave.open(data,"wb") as wav:
        wav.setparams((1,2,24000,0,"NONE",""))
        wav.writeframes(samples.tobytes())
    return data.getvalue()


WAV = fixture_audio()


def seed(folder):
    """Use stable ids to target the same samples after sorting or switching filters."""
    design = dict(kind="design", name="音色设计", text=REF,
                  description="年轻女声，音色明亮，语气亲切，语速轻快。")
    clone = dict(kind="clone", name="声音克隆", text="午后的阳光洒在窗边，风也慢了下来。",
                 refId="101", transcript=REF, language="Chinese", cloneModel="instruct")
    compose = dict(text=LINE, dots=True, fireVoice=False, voice=1, refId="", transcript="",
                   speed=115, style="轻快自然", preset=1, pause=160)
    samples = [design, dict(clone, cloneModel="base"), clone, dict(compose, name="女声 2")]
    for index, sample in enumerate(samples, 101):
        (folder/f"{index}.wav").write_bytes(WAV)
        data = dict(sample, id=str(index), duration=2600, time=1797370000000+index*60000)
        (folder/f"{index}.json").write_text(json.dumps(data), encoding="utf-8")
    draft = dict(compose, text=LINE+"\n让一天从好心情开始。", design=design, clone=clone)
    (folder/"draft.json").write_text(json.dumps(draft), encoding="utf-8")
    voices = {"lite":[dict(id=i, name=name, hidden=i==4) for i,name in
                      enumerate(["女声 1", "女声 2", "男声 1", "男声 2", "女声 3"])],
              "dots":[dict(id="101", name="清亮旁白", transcript=REF, hidden=False)]}
    (folder/"voices.json").write_text(json.dumps(voices), encoding="utf-8")


# Remove preview chrome only. A real viewport and no CSS zoom preserve media queries
# and make the phone's client size equal to the logical dimensions under test.
SHELL = """
.preview-guide, .template-status, .android-gesture-bar {display:none!important}
.phone-stage {position:fixed!important;inset:0;padding:0!important;display:block!important}
#phoneFrame {zoom:1!important;display:block!important;min-width:0!important;width:100vw!important;
             height:100vh!important;aspect-ratio:auto!important;border:none!important;border-radius:0!important}
"""

# Check the topmost surface only. A long list is legal if a user can scroll to all its
# controls. Probe after scrolling each control, then restore the original scroll offsets.
INSPECT = """
root => {
  const picker = root.querySelector('.android-file-picker')?.shadowRoot;
  const surface = picker?.querySelector('[role="alertdialog"]') || picker?.querySelector('[role="dialog"]')
    || root.querySelector('dialog[open]') || root;
  const rect = el => el.getBoundingClientRect();
  const bounds = rect(root);
  const visible = el => el.getClientRects().length && el.checkVisibility({visibilityProperty:true});
  const nodes = [surface,...surface.querySelectorAll('*')].filter(visible);
  const describe = el => el.id ? '#'+el.id : el.localName+'.'+el.className+' '+
    (el.getAttribute('aria-label')||el.textContent||'').trim().slice(0,20);
  const problems = new Set();
  const offsets = nodes.filter(el=>el.scrollHeight>el.clientHeight || el.scrollWidth>el.clientWidth)
    .map(el=>[el,el.scrollTop,el.scrollLeft]);
  for (const [el] of offsets) {
    const style = getComputedStyle(el);
    if (el.scrollHeight>el.clientHeight && ['auto','scroll'].includes(style.overflowY)
        && style.scrollbarWidth!=='none')
      problems.add('显示桌面滚动条 '+describe(el));
  }
  for (const el of nodes) {
    if (!el.matches('dialog,main,div,header,section,nav,button,summary,details,article,fieldset,label,output')) continue;
    const delta = el.scrollWidth-el.clientWidth;
    // A touch target may extend into its parent's padding. Test clipping containers
    // and the actual screen edge, rather than treating all negative margins as overflow.
    const style = getComputedStyle(el);
    if (el.matches('#voice-grid,#design-presets,#audition-presets,.clone-language-list section')
        && (style.display!=='flex' || style.flexWrap!=='wrap'))
      problems.add('选项组未按内容换行 '+describe(el));
    if (el.id==='presets') {
      const rows = new Set([...el.children].map(button => rect(button).top));
      if (rows.size>2) problems.add('配音风格快捷区超过两行 '+describe(el));
    }
    if (el.matches('.library-options button') &&
        (style.flexGrow!=='0' || style.flexBasis!=='auto' || rect(el).width<44 || rect(el).height<44))
      problems.add('选项宽度或触控范围异常 '+describe(el));
    const clipped = style.overflowX!=='visible' || rect(el).right+delta > bounds.right+2;
    if (el.clientWidth && delta>2 && clipped && style.textOverflow!=='ellipsis')
      problems.add('横向溢出 '+delta+'px '+describe(el));
  }
  let checked=0;
  for (const el of nodes) {
    if (!el.matches('button,input,textarea,select,summary,a[href]') || el.disabled || el.closest('[inert]')) continue;
    checked++;
    el.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});
    // scrollIntoView can also pan overflow:hidden ancestors. A finger cannot scroll
    // the shell, so hit-test with the viewport fixed and only the inner lists moved.
    root.scrollTop=0;
    root.scrollLeft=0;
    const b=rect(el);
    if (b.left<bounds.left-1 || b.right>bounds.right+1 || b.width<1 || b.height<1)
      problems.add('控件越界 '+describe(el));
    const at = (x,y) => (picker || document).elementFromPoint(b.left+b.width*x,b.top+b.height*y);
    const hit = at(.5,.5);
    if (!el.contains(hit) && !el.contains(at(.5,.25)) && !el.contains(at(.5,.75)))
      problems.add('无法触达 '+describe(el)+' / '+(hit ? describe(hit) : '视口之外'));
    if (el.matches('button') && !(el.getAttribute('aria-label') || el.textContent.trim() || el.title))
      problems.add('无标签按钮 '+describe(el));
  }
  for(const [el,y,x] of offsets) {el.scrollTop=y;el.scrollLeft=x;}
  return {checked,problems:[...problems]};
}
"""


class Tour:
    def __init__(self, page, folder):
        self.page = page
        self.folder = folder
        self.root = page.locator("#phoneApp")
        self.dialog = self.root.locator("#voice-dialog")
        self.issues = []
        self.screens = {}
        self.library_positions = {}
        page.set_default_timeout(5000)
        page.on("pageerror", lambda e: self.issues.append(f"JS: {e}"))
        page.on("response", lambda r: self.issues.append(f"HTTP {r.status}: {r.url}") if r.status>=400 else None)
        page.route("**/speakers/*.wav", lambda r:r.fulfill(body=WAV,content_type="audio/wav"))
        # The actual Workspace.launch is also blocked at the server boundary.
        def mock_start(route):
            if route.request.post_data_json.get("kind")!="asr":
                self.issues.append("意外的生成请求")
                return route.abort()
            route.fulfill(json={"result":{"id":"sample-asr"}})
        page.route("**/api/start",mock_start)
        page.route("**/api/job",lambda r:r.fulfill(json={"result":{"state":"transcribed","info":LINE}}))

    def open(self):
        self.page.goto("/")
        self.page.add_style_tag(content=SHELL)
        expect(self.root.locator("#voice-options button").first).to_be_visible()
        self.page.evaluate("document.fonts.ready")
        box = self.root.bounding_box()
        for axis, expected in self.page.viewport_size.items():
            assert box[axis] == expected, (box, self.page.viewport_size)

    def view(self, name, target=None):
        if target:
            target.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        self.root.evaluate("el=>el.scrollTo(0,0)")
        self.page.evaluate("() => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        # Peak loading begins 100 ms after a player enters the viewport. Wait only for
        # visible sample players, including those inside nested scrolling containers.
        if self.root.locator(".sample-scrub:not(.has-peaks)").count():
            ready=self.root.evaluate("""root => new Promise(resolve=>{
                const parent=root.querySelector('dialog[open]') || root;
                const rows=parent.querySelectorAll('.sample-scrub:not(.has-peaks)');
                if(!rows.length) return resolve(true);
                const observer=new IntersectionObserver(entries=>{
                    observer.disconnect();
                    const shown=entries.filter(e=>e.isIntersecting).map(e=>e.target);
                    const deadline=performance.now()+2500;
                    function wait(){
                        if(shown.every(el=>!el.isConnected || el.querySelector('canvas'))) resolve(true);
                        else if(performance.now()>deadline) resolve(false);
                        else requestAnimationFrame(wait);
                    }
                    wait();
                });
                rows.forEach(el=>observer.observe(el));
            })""")
            if not ready:
                self.issues.append(name+" 可见播放器未显示波形")
        result = self.root.evaluate(INSPECT)
        self.screens[name] = result
        for issue in result["problems"]:
            self.issues.append(name+" "+issue)
        if self.folder:
            self.root.screenshot(path=self.folder/(name+".png"), animations="disabled", scale="device")

    def modal(self,name):
        expect(self.dialog).to_be_visible()
        self.view(name)
        tabs = self.dialog.locator(".voice-library-tools .ref-tabs")
        if tabs.count():
            title = self.dialog.locator("#dialog-title").inner_text()
            position = (self.dialog.bounding_box()["height"], tabs.bounding_box()["y"])
            initial = self.library_positions.setdefault(title, position)
            if position != initial:
                self.issues.append(f"{name} {title} 弹窗高度或标签位置变化 {initial} → {position}")

    def close(self):
        self.dialog.locator("#close-dialog").click()
        expect(self.root.locator(".phone-dialog-layer")).to_be_hidden()

    def jump(self,section):
        self.root.locator(f'[data-page="{section}"]').click()
        expect(self.root.locator(f"#{section}-page")).to_be_visible()

    def controls(self):
        root, dialog = self.root, self.dialog
        self.view("01-compose")
        expect(root.locator("#compose-page #rhythm-card")).to_have_count(0)
        expect(root.locator("#compose-pause")).to_have_count(0)
        expect(root.locator(".voice-nav")).to_be_visible()
        self.jump("edit")
        self.view("03-edit-empty")
        root.locator("#choose-edit").click()
        self.view("03-edit-picker")
        root.get_by_role("button",name="选择此音频",exact=True).first.click()
        expect(root.locator("#edit-speed")).to_be_visible()
        self.view("03-edit-source")
        root.locator("#rhythm-link").click()
        self.modal("04-styles")
        tap(dialog,"添加风格")
        self.modal("05-style-add")
        tap(dialog,"隐藏风格")
        self.modal("06-style-hidden")
        self.close()
        self.jump("compose")
        root.locator("#engine-link").click()
        self.modal("07-voices")
        tap(dialog,"隐藏音色")
        self.modal("08-hidden")
        tap(dialog,"全部音色")
        tap(dialog,"选择内置音色")
        self.modal("09-built-in")
        tap(dialog,"试听音色")
        tap(dialog,"停止")
        self.close()
        root.locator("#engine-link").click()
        tap(dialog,"添加音色")
        self.modal("10-personal")
        editor = dialog.locator(".ref-editor")
        expect(editor.locator(".ref-script-tools")).to_be_in_viewport(ratio=1)
        assert editor.evaluate("el=>el.scrollHeight===el.clientHeight"), "空白音色表单需要滚动"
        tap(dialog,"从作品选")
        self.modal("11-source")
        tap(dialog.locator(".ref-clip").first,"选用")
        self.modal("12-personal-clip")
        if self.page.viewport_size["height"] >= 740:
            assert editor.evaluate("el=>el.scrollHeight===el.clientHeight"), "单段参考音频需要滚动"
        self.close()
        self.view("13-inline",root.locator("#compose-takes"))
        expect(root.locator("#compose-takes [data-take-id]").first).to_be_visible()
        root.locator("#open-works").tap()
        root.locator('[data-scope="compose"]').tap()
        card = root.locator("#takes [data-take-id]").first
        tap(card,"更多")
        tap(card,"作品操作")
        tap(dialog,"删除作品")
        self.modal("14-inline-delete")
        tap(dialog,"取消")

    def design(self):
        self.jump("design")
        self.view("15-design")
        for key,label in [("design","16-presets"),("audition","17-auditions")]:
            self.root.locator(f"#manage-{key}-presets").click()
            self.modal(label)
            tap(self.dialog,"添加预设")
            self.modal(label+"-new")
            tap(self.dialog,"取消")
            tap(self.dialog,"隐藏预设")
            self.modal(label+"-hidden")
            tap(self.dialog,"全部预设")
            self.dialog.get_by_role("button",name="编辑",exact=True).first.click()
            self.modal(label+"-edit")
            tap(self.dialog,"取消")
            self.dialog.get_by_role("button",name="删除",exact=True).first.click()
            self.modal(label+"-delete")
            self.close()
        self.root.locator("#open-works").tap()
        self.root.locator('[data-scope="design"]').tap()
        results=self.root.locator("#takes")
        self.view("18-design-results",results)
        expect(results.locator(".take-action-panel")).to_be_hidden()
        results.locator(".take-title").tap()
        self.view("18-design-actions",results)
        results.locator(".take-play output").tap()
        expect(results.locator(".take-action-panel")).to_be_visible()
        results.locator(".take-description").tap()
        expect(results.locator(".take-action-panel")).to_be_hidden()
        tap(results,"更多")
        tap(results,"用此音色克隆")
        expect(self.root.locator("#clone-transcript")).to_have_value(REF)

    def clone(self):
        root, dialog = self.root, self.dialog
        self.jump("clone")
        self.view("19-clone")
        root.locator("#clone-model-link").click()
        self.modal("20-engines")
        expect(dialog.get_by_text("主要做声音克隆，优先试听 Base。")).to_be_visible()
        instruct=dialog.get_by_role("button",name="FireRedTTS3 Instruct")
        expect(instruct).to_contain_text("与「音色设计」共用，导入一次即可")
        base=dialog.get_by_role("button",name="FireRedTTS3 Base")
        expect(base).to_contain_text("根据参考录音和原话克隆")
        base.click()
        expect(root.locator("#clone-model-name")).to_contain_text("Base")
        root.locator("#clone-language").click()
        self.modal("21-languages")
        dialog.get_by_role("searchbox").fill("粤语")
        tap(dialog,"粤语")
        root.locator("#saved-clone").click()
        self.modal("22-library")
        tap(dialog,"清亮旁白")
        root.locator("#choose-clone").click()
        self.view("23-picker")
        tap(root.locator('#takes [data-take-id="101"]'),"用作参考音色")
        root.locator("#edit-clone").click()
        self.modal("24-reference")
        with self.page.expect_file_chooser() as choose:
            tap(dialog,"上传音频")
        choose.value.set_files({"name":"第二段.wav","mimeType":"audio/wav","buffer":WAV})
        expect(dialog.locator(".ref-clip")).to_have_count(2)
        self.modal("25-multi-clip")
        tap(dialog,"取消")
        root.locator("#clear-clone").click()
        self.view("26-empty-clone")
        root.locator("#open-works").tap()
        root.locator('[data-scope="clone"]').tap()
        card=root.locator("#takes [data-take-id]").first
        self.view("28-clone-result",card)
        card.locator(".take-title").tap()
        expect(card.locator(".take-action-panel")).to_be_visible()
        expect(root.locator("#takes .take-action-panel:visible")).to_have_count(1)
        expect(card.get_by_role("button",name="对比试听",exact=True)).to_have_count(0)

    def audio_sources(self):
        for target,extra in (("clone","我的音色"),("edit","从任务选")):
            self.jump(target)
            section=self.root.locator(f"#{target}-page")
            clear=section.locator(f"#clear-{target}")
            if clear.is_visible():
                clear.tap()
            actions=section.locator(".audio-sources")
            labels=["导入音频","录音","从作品选",extra]
            expect(actions.get_by_role("button")).to_have_text(labels)
            expect(actions.locator("svg:visible")).to_have_count(4)
            self.view(f"source-{target}-empty")
            filename="户外采访录音_20261217_第一段_原声备份.wav"
            pick_audio(self.page,target,filename,WAV)
            name=section.locator(".audio-source-heading .take-title")
            expect(name).to_have_text(filename)
            expect(actions.get_by_role("button")).to_have_text(["更换音频",*labels[1:]])
            expect(actions.locator("svg:visible")).to_have_count(0)
            expect(section.get_by_role("switch",name="降噪")).to_be_visible()
            self.view(f"source-{target}-selected")
            tap(actions,"录音")
            tap(self.dialog,"取消录音")
            expect(name).to_have_text(filename)
            clear.tap()
            expect(actions.get_by_role("button")).to_have_text(labels)
            expect(section.locator(".audio-original")).to_be_hidden()

    def recording(self):
        root, dialog = self.root, self.dialog
        self.jump("clone")
        self.page.evaluate("""() => {
            navigator.mediaDevices.getUserMedia = () => { throw Error("手机预览不能调用电脑麦克风"); };
        }""")
        root.locator("#record-clone").click()
        switch=dialog.get_by_role("switch",name="录音降噪")
        expect(switch).to_have_count(0)
        expect(dialog.get_by_role("progressbar")).to_have_attribute("max","12",timeout=10000)
        self.modal("27-recording-off")
        tap(dialog,"取消录音")
        expect(dialog).to_be_hidden()
        root.locator("#record-clone").click()
        expect(dialog.locator(".ref-time")).to_have_text("00:02",timeout=10000)
        with self.page.expect_response("**/api/upload") as uploaded:
            tap(dialog,"停止录音")
        assert uploaded.value.json().get("result",{}).get("id"), uploaded.value.text()
        expect(dialog).to_be_hidden()
        expect(root.locator("#clone-transcript")).to_have_value("大家好，欢迎收听今天的节目，我们一起看看这款手机。")
        switch=root.locator(".recording-source .audio-source-heading").get_by_role("switch",name="降噪")
        expect(switch).to_have_attribute("aria-checked","false")
        self.view("27-clone-denoise-off")
        root.locator("#clone-transcript").fill("这段是原话。")
        root.locator("#clone-text").fill("这段是新台词。")
        with self.page.expect_response("**/api/denoiseSave") as saved:
            switch.tap()
        assert saved.value.json().get("result",{}).get("id"), saved.value.text()
        expect(dialog).to_be_hidden()
        expect(switch).to_have_attribute("aria-checked","true")
        self.view("27-clone-denoise-on")
        for checked,name in (("false","模拟麦克风录音.wav"),("true","降噪录音")):
            switch.tap()
            expect(dialog).to_be_hidden()
            expect(switch).to_have_attribute("aria-checked",checked)
            expect(root.locator("#clone-label")).to_have_text(name)
            expect(root.locator("#clone-transcript")).to_have_value("这段是原话。")
            expect(root.locator("#clone-text")).to_have_value("这段是新台词。")
        root.locator("#clear-clone").tap()
        expect(root.locator("#denoise-clone")).to_be_hidden()

    def edit_recording(self):
        root, dialog = self.root, self.dialog
        self.jump("edit")
        root.locator("#record-edit").tap()
        expect(dialog).to_have_accessible_name("正在录音")
        expect(dialog.get_by_role("progressbar")).to_have_attribute("max","60")
        self.modal("29-edit-recording")
        tap(dialog,"取消录音")
        expect(dialog).to_be_hidden()
        root.locator("#record-edit").tap()
        expect(dialog.locator(".ref-time")).to_have_text("00:01",timeout=12000)
        with self.page.expect_response("**/api/upload") as uploaded:
            tap(dialog,"停止录音")
        assert uploaded.value.json().get("result",{}).get("id"), uploaded.value.text()
        expect(dialog).to_be_hidden()
        expect(root.locator("#edit-name")).to_contain_text("录音")
        expect(root.locator("#edit-text")).to_be_enabled()
        expect(root.locator("#edit-text")).to_have_value("大家好，欢迎收听今天的节目，我们一起看看这款手机。")
        expect(root.locator("#denoise-edit")).to_be_visible()
        self.view("29-edit-recorded")
        root.locator("#edit-player").get_by_role("button",name="播放").tap()
        expect(root.locator("#edit-player").get_by_role("button",name="暂停")).to_be_visible()

    def edit_denoise(self):
        root, dialog = self.root, self.dialog
        self.jump("edit")
        clear=root.locator("#clear-edit")
        if clear.is_visible():
            clear.tap()
        denoise=root.locator("#edit-original #denoise-edit")
        expect(denoise).to_have_attribute("role","switch")
        expect(denoise).to_be_hidden()
        audio=io.BytesIO()
        with wave.open(audio,"wb") as wav:
            wav.setparams((1,2,24000,0,"NONE",""))
            wav.writeframes(WAV[44:]*6)
        with self.page.expect_response("**/api/upload") as uploaded:
            pick_audio(self.page,"edit","采访.wav",audio.getvalue())
        source=uploaded.value.json()["result"]["id"]
        expect(root.locator("#edit-name")).to_have_text("采访.wav")
        expect(denoise).to_have_attribute("aria-checked","false")
        root.locator("#edit-text").fill(REF)
        root.locator("#edit-prompt").fill("亲切")
        player=root.locator("#edit-player")
        seek=player.locator("input[type=range]")
        seek.evaluate("el=>{el.value=3100;el.dispatchEvent(new Event('input'))}")
        denoise.tap()
        expect(denoise).to_have_attribute("aria-checked","true",timeout=15000)
        expect(dialog).to_be_hidden()
        expect(seek).to_have_attribute("max","15600")
        expect(seek).to_have_value("3100")
        expect(player.get_by_role("button",name="播放")).to_be_visible()
        assert self.page.request.get(f"/audio/{source}.wav").body()==audio.getvalue()
        self.view("29-edit-denoise-on")
        tap(player,"播放")
        expect(player.get_by_role("button",name="暂停")).to_be_visible()
        for checked,name in (("false","采访.wav"),("true","降噪录音")):
            denoise.tap()
            expect(denoise).to_have_attribute("aria-checked",checked)
            expect(dialog).to_be_hidden()
            expect(root.locator("#edit-name")).to_have_text(name)
            expect(player.get_by_role("button",name="暂停")).to_be_visible()
            assert int(seek.input_value())>=3000
            expect(root.locator("#edit-text")).to_have_value(REF)
            expect(root.locator("#edit-prompt")).to_have_value("亲切")
        clear.tap()
        expect(denoise).to_be_hidden()
        root.locator("#choose-edit").tap()
        root.locator('#takes [data-take-id="101"]').get_by_role("button",name="选择此音频").tap()
        denoise.tap()
        expect(denoise).to_have_attribute("aria-checked","true",timeout=15000)
        expect(dialog).to_be_hidden()
        expect(root.locator("#edit-text")).to_have_value(REF)

    def demo_recording(self):
        root, dialog = self.root, self.dialog
        self.jump("clone")
        self.page.evaluate("""() => {
            navigator.mediaDevices.getUserMedia=()=>{throw Error("模拟录音不应访问麦克风");};
        }""")
        state=lambda prefix: self.page.request.post(self.page.url.rstrip("/") + prefix + "/api/state",
          headers={"Origin":self.page.url.rstrip("/")},data={}).json()["result"]
        local_ids=[take["id"] for take in state("")["takes"]]
        # The desktop guide is hidden in this mobile-sized inspection.
        def scene(name):
            self.page.locator(f'[data-scene="{name}"]').evaluate("el=>el.click()")
        scene("recording")
        expect(dialog.locator(".ref-time")).to_have_text("00:04",timeout=15000)
        expect(dialog.get_by_role("progressbar")).to_have_attribute("max","12")
        scene("recorded")
        expect(root.locator("#clone-label")).to_have_text("带底噪的示例录音")
        count=len(state("/demo")["takes"])
        scene("denoise")
        expect(root.locator("#denoise-clone")).to_have_attribute("aria-checked","true")
        expect(dialog).to_be_hidden()
        count+=1
        scene("empty")
        expect(root.locator("#clone-label")).to_be_hidden()
        assert len(state("/demo")["takes"])==count
        sample=root.locator("#demo-clone-recording")
        expect(sample).to_be_visible(timeout=15000)
        sample.tap()
        expect(root.locator("#clone-label")).to_have_text("带底噪的示例录音")
        expect(root.locator("#clone-transcript")).not_to_have_value("")
        before=len(state("/demo")["takes"])
        root.locator("#record-clone").tap()
        expect(dialog.get_by_role("timer")).to_be_visible()
        tap(dialog,"取消录音")
        expect(dialog).to_be_hidden()
        assert len(state("/demo")["takes"])==before
        root.locator("#record-clone").tap()
        tap(dialog,"停止录音")
        expect(root.locator("#clone-label")).to_have_text("模拟麦克风录音.wav")
        expect(dialog).to_be_hidden()
        before+=2  # Original recording and its reusable denoised copy.
        for checked in ["true","false","true"]:
            switch=root.locator("#denoise-clone")
            switch.tap()
            expect(switch).to_have_attribute("aria-checked",checked)
            expect(dialog).to_be_hidden()
            assert len(state("/demo")["takes"])==before
        tap(root.locator("#clone-player"),"播放")
        expect(root.locator("#clone-player").get_by_role("button",name="暂停")).to_be_visible()
        expect(root.locator("#clone-label")).to_have_text("降噪录音")
        self.jump("edit")
        root.locator("#record-edit").tap()
        expect(dialog.get_by_role("timer")).to_be_visible()
        tap(dialog,"停止录音")
        expect(root.locator("#edit-name")).to_have_text("模拟麦克风录音.wav")
        expect(root.locator("#edit-text")).to_have_value("大家好，欢迎收听今天的节目，我们一起看看这款手机。")
        root.locator("#denoise-edit").tap()
        expect(root.locator("#denoise-edit")).to_have_attribute("aria-checked","true")
        expect(dialog).to_be_hidden()
        expect(root.locator("#edit-name")).to_have_text("降噪录音")
        expect(root.locator("#edit-text")).to_have_value("大家好，欢迎收听今天的节目，我们一起看看这款手机。")
        assert len(state("/demo")["takes"])==before+2
        assert [take["id"] for take in state("")["takes"]]==local_ids
        self.jump("clone")
        self.page.locator('[data-source="local"]').evaluate("el=>el.click()")
        expect(sample).to_be_hidden()

    def works(self):
        root, dialog = self.root, self.dialog
        self.jump("compose")
        root.locator("#open-works").tap()
        root.locator('[data-scope="compose"]').tap()
        card=root.locator("#takes [data-take-id]").first
        tap(card,"更多")
        tap(card,"作品操作")
        self.modal("30-details")
        dialog.locator(".take-details summary").tap()
        expect(dialog.locator(".take-details")).to_have_attribute("open","")
        self.view("31-expanded",dialog.locator(".take-details"))
        self.close()
        expect(root.locator('[data-scope="compose"]')).to_have_attribute("aria-pressed","true")
        root.locator("#show-all").click()
        self.view("32-works")
        expect(root.locator(".take-details:visible")).to_have_count(0)
        root.locator("#works-query").fill("午后")
        root.locator('[data-scope="design"]').click()
        expect(root.locator("#works-query")).to_have_value("午后")
        tap(root,"在全部作品中搜索")
        expect(root.locator("#works-count")).to_have_text("2 条")
        root.locator('[data-scope="clone"]').click()
        root.locator("#works-sort").click()
        tap(dialog,"最早在前")
        expect(root.locator("#takes [data-take-id]").first).to_have_attribute("data-take-id","102")
        root.locator("#show-all").click()
        root.locator("#works-query").fill("未匹配")
        self.view("33-empty-search")
        root.locator("#works-query").fill("")
        card=root.locator('#takes [data-take-id="104"]')
        expect(card.get_by_role("button",name="调整风格",exact=True)).to_have_count(0)
        tap(card,"播放")
        tap(card,"暂停")
        expect(card.locator(".take-action-panel")).to_be_hidden()
        tap(card,"更多")
        with self.page.expect_download() as result:
            tap(card,"导出")
        assert result.value.path().read_bytes()==WAV
        expect(card.get_by_role("button",name="转录",exact=True)).to_have_count(0)
        tap(card,"作品操作")
        self.modal("35-operations")
        tap(dialog,"音频分析")
        expect(dialog).to_contain_text("24000 Hz",timeout=25000)
        self.modal("36-analysis")
        self.close()
        with self.page.expect_response("**/api/peaks",timeout=25000):
            tap(card,"裁剪")
        dialog.get_by_label("终点").fill("1800")
        self.modal("37-trim")
        with self.page.expect_response("**/api/trim",timeout=25000) as trimmed:
            tap(dialog,"另存为作品")
        key=trimmed.value.json()["result"]["id"]
        expect(root.locator('[data-scope="material"]')).to_have_attribute("aria-pressed","true")
        copy=root.locator(f'#takes [data-take-id="{key}"]')
        tap(copy,"更多")
        tap(copy,"作品操作")
        tap(dialog,"删除作品")
        self.modal("38-delete")
        tap(dialog,"确认")
        expect(copy).to_have_count(0)
        root.locator('[data-scope="compose"]').click()
        tap(card,"更多")
        tap(card,"作品操作")
        tap(dialog,"加载配音设置")
        expect(root.locator("#script")).to_have_value(LINE)

    def models(self):
        root=self.root
        root.locator("#open-models").click()
        cards=root.locator("#models > .model-card")
        expect(cards).to_have_count(4)
        expect(root.locator(".voice-nav")).to_be_hidden()
        self.view("39-models")
        edit=cards.filter(has=self.page.get_by_role("heading",name="DotTTS Edit",exact=True))
        self.view("40-model-edit",edit)
        settings=root.locator("#models").get_by_role("button",name="高级设置",exact=True)
        expect(settings).to_have_count(4)
        for i in range(4):
            settings.nth(i).click()
            self.modal(f"41-advanced-{i+1}")
            self.close()
        self.page.locator('[data-model-state="missing"]').evaluate("el=>el.click()")
        expect(cards.first).to_contain_text("未导入")
        self.view("42-models-missing",cards.first)
        check_model_picker(self.page, self.root, self.view)
        check_shared_picker(self.page)
        check_import_session(self.page, self.root)

    def run(self):
        for group in (self.controls,self.design,self.clone,self.recording,self.edit_recording,self.edit_denoise,self.works,self.models,self.demo_recording,self.audio_sources):
            try:
                self.open()
                group()
            except Exception as error:
                self.issues.append(f"{group.__name__}: {str(error)[:750]}")
                if self.folder:
                    self.page.screenshot(path=self.folder/f"error-{group.__name__}.png")
        return {"screens":self.screens, "issues":self.issues}


def check(browser, size, folder):
    width,height=map(int,size.split("x"))
    path=folder/size if folder else None
    if path:
        path.mkdir(parents=True,exist_ok=True)
    deps=Path(os.getenv("ANDROID_HOME","D:/X86/AndroidSDK")).parent/"AndroidData/Jisheng/lite-dev/testpackages"
    python_path=os.getenv("JISHENG_PREVIEW_PYTHON_PATH") or (deps if deps.is_dir() else None)
    with tempfile.TemporaryDirectory() as work, PreviewServer(("127.0.0.1",0),Preview) as server:
        seed(Path(work))
        server.workspace=Workspace(Path(work),python_path)
        server.demo_dir=Path(work)/"demo"
        server.demo=None
        server.demo_lock=threading.Lock()
        server.python_path=python_path
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            with patch.object(server.workspace,"launch",side_effect=ValueError("UI 巡检禁止推理")) as launch:
                page=browser.new_page(base_url=f"http://127.0.0.1:{server.server_port}/",
                    viewport={"width":width,"height":height},device_scale_factor=2,
                    reduced_motion="reduce",is_mobile=True,has_touch=True)
                try:
                    report=Tour(page,path).run()
                finally:
                    page.close()
                launch.assert_not_called()
        finally:
            server.shutdown()
            thread.join()
    if path:
        (path/"report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    count=sum(s["checked"] for s in report["screens"].values())
    print(f"{size} · {len(report['screens'])} 个界面 · {count} 次控件检查 · {len(report['issues'])} 个问题",flush=True)
    for issue in report["issues"]:
        print("  "+issue,flush=True)
    return not report["issues"]


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screenshots",help="保存 2 倍图及巡检报告到 Android/logs 下的指定子目录")
    parser.add_argument("--size",choices=SIZES)
    args=parser.parse_args()
    dest=None
    if args.screenshots:
        logs=(ROOT/"logs").resolve()
        dest=(logs/args.screenshots).resolve()
        if dest.parent!=logs:
            parser.error("--screenshots 仅接受 logs 下一级子目录名")
        print(dest,flush=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True,executable_path=os.getenv("JISHENG_BROWSER"),
            args=["--mute-audio"])
        try:
            results=[check(browser,size,dest) for size in ([args.size] if args.size else SIZES)]
        finally:
            browser.close()
    sys.exit(0 if all(results) else 1)
