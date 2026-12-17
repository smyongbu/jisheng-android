"""Isolated headless regression. Use --ui-only for controls or --studio for all three engines."""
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

from playwright.sync_api import Error, sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


def check_import_guide(root):
    guide = root.get_by_role("dialog", name="导入模型")
    expect(guide.get_by_role("button",name="选择模型文件",exact=True)).to_be_visible()
    expect(guide.get_by_role("button",name="扫描模型文件夹",exact=True)).to_be_visible()
    guide.get_by_role("button", name="关闭").click()


def close_model_picker(root):
    picker=root.get_by_role("dialog",name="文件",exact=True)
    expect(picker.get_by_role("button",name="模型",exact=True)).to_be_visible()
    picker.get_by_role("button",name="取消",exact=True).click()


def model_preview_check(page,root):
    toggle=page.get_by_role("group",name="模型状态")
    installed=toggle.get_by_role("button",name="有模型")
    missing=toggle.get_by_role("button",name="无模型")
    run=root.locator("#generate")
    installed.click()
    expect(run).to_have_text("提交任务")
    script=root.locator("#script").input_value()
    root.locator("#open-models").click()
    missing.click()
    expect(missing).to_have_attribute("aria-pressed","true")
    expect(installed).to_have_attribute("aria-pressed","false")
    cards=root.locator("#models > .model-card")
    expect(cards).to_have_count(4)
    for card in cards.all():
        expect(card).to_contain_text("未导入")
        card.get_by_role("button",name="选择模型文件",exact=True).click()
        close_model_picker(root)
    installed.click()
    expect(root.locator("#models-page")).to_be_visible()
    advanced=root.get_by_role("button",name="高级设置",exact=True)
    expect(advanced).to_have_count(4)
    for settings in advanced.all():
        settings.click()
        expect(root.locator("#dialog-body input[type=number]").first).to_be_editable()
        root.locator("#close-dialog").click()
    missing.click()
    root.locator("#section-back").click()
    expect(root.locator("#script")).to_have_value(script)
    expect(run).to_have_text("导入模型")
    run.click()
    check_import_guide(root)
    for key in ("design","clone","edit"):
        page.locator(f'[data-preview-action="{key}"]').click()
        expect(run).to_contain_text("导入")
        run.click()
        check_import_guide(root)
        installed.click()
        expect(run).to_have_text("提交任务")
        missing.click()
    page.locator('[data-preview-action="compose"]').click()
    installed.click()
    expect(run).to_have_text("提交任务")
    print("模型预览状态切换、导入说明、页面保留通过")


def open_works(root, scope):
    root.locator("#open-works").click()
    root.locator(f'[data-scope="{scope}"]').click()
    return root.locator("#takes [data-take-id]")


def submit_tts(page,root,timeout=1250000):
    run=root.locator("#generate")
    before=root.locator("#script").input_value()
    expect(run).to_have_text("提交任务")
    with page.expect_response("**/api/start") as pending:
        run.click()
    response=pending.value
    assert response.ok, response.text()
    request=response.request.post_data_json
    assert request["kind"]=="tts" and request["data"]["autoLoad"] is True
    assert request["data"]["text"]==before
    job_id=response.json()["result"]["id"]
    row=root.locator(f'#inline-queue [data-job-id="{job_id}"]')
    expect(row).to_be_visible()
    expect(row.get_by_role("button",name="声音编辑",exact=True)).to_be_visible()
    expect(root.locator("#script")).to_have_value(before)
    # The submit button stays available during loading and synthesis. Wait for this job's take.
    expect(row).to_have_count(0,timeout=timeout)
    status=page.request.post(response.url.removesuffix("start")+"job",data={"id":job_id},
                             headers={"Origin":page.evaluate("location.origin")}).json()["result"]
    assert status["state"]=="ok", status
    expect(root.locator("#compose-takes [data-take-id]").first).to_have_attribute("data-take-id",status["takeId"])
    expect(open_works(root,"compose").first).to_have_attribute("data-take-id",status["takeId"])
    root.locator("#section-back").click()
    return request["data"]


def navigation_check(page,root):
    tabs=root.locator(".voice-nav button")
    expect(tabs).to_have_text([re.compile("配音$"),"音色设计","声音克隆","配音风格"])
    expect(page.locator("[data-preview-action]")).to_have_count(4)
    for key,name in [("compose","配音"),("design","音色设计"),("clone","声音克隆"),("edit","声音编辑")]:
        page.locator(f'[data-preview-action="{key}"]').click()
        tab=root.locator(f'[data-page="{key}"]')
        for target,label in [("works","作品"),("models","模型")]:
            root.locator(".voice-header").get_by_role("button",name=label,exact=True).click()
            expect(tab).to_have_attribute("aria-current","page")
            expect(root.locator(".voice-page:visible")).to_have_id(target+"-page")
            if target=="models":
                expect(root.locator("#models > .model-card h2")).to_have_text(
                    ["DotTTS MeanFlow","DotTTS Edit","FireRedTTS3 Instruct","FireRedTTS3 Base"])
                expect(root.locator(".voice-nav")).to_be_hidden()
                expect(root.locator("#section-scope")).to_be_hidden()
                if key=="compose":
                    edit=root.locator("#models > .model-card").filter(has=page.get_by_role("heading",name="DotTTS Edit",exact=True))
                    edit.get_by_role("button",name="导入模型").click()
                    check_import_guide(root)
                assert page.evaluate("window.jishengCloseDialog()") is True
            else:
                expect(root.locator(".voice-nav")).to_be_hidden()
                expect(root.locator("#section-scope button")).to_have_text(["全部","配音","音色设计","声音克隆","声音编辑","素材"])
                expect(root.locator("#show-all")).to_have_attribute("aria-pressed","true")
                root.locator("#section-back").click()
            expect(root.locator(".voice-page:visible")).to_have_id(key+"-page")
            assert page.evaluate("window.jishengCloseDialog()") is False
    root.locator('[data-page="compose"]').click()
    settings = root.get_by_role("button",name="整段音色设置",exact=True)
    expect(settings.locator("svg")).to_be_visible()
    expect(settings).to_have_text("")
    settings.click()
    dialog = root.get_by_role("dialog", name="整段音色设置")
    expect(dialog).to_be_visible()
    dialog.get_by_role("button", name="男声 1", exact=True).click()
    expect(dialog.get_by_role("button", name="男声 1", exact=True)).to_have_attribute("aria-pressed","true")
    dialog.get_by_role("button", name="关闭").click()
    expect(root.locator("#voice-options").get_by_role("button", name="男声 1", exact=True)).to_have_attribute("aria-pressed","true")
    settings.click()
    expect(dialog.get_by_role("button", name="管理配音模型")).to_have_count(0)
    dialog.get_by_role("button", name="关闭").click()
    expect(dialog).to_be_hidden()
    root.locator("#open-models").click()
    expect(root.locator("#models-page")).to_be_visible()
    root.locator("#section-back").click()
    print("四个主入口、各页作品与模型、筛选、返回通过")


def input_check(page,root):
    dialog=root.locator("#voice-dialog")
    script=root.locator("#script")
    text="第一句。第二句！"
    with page.expect_file_chooser() as choose:
        root.locator("#import-script").click()
    choose.value.set_files({"name":"台词.txt","mimeType":"text/plain","buffer":text.encode()})
    expect(script).to_have_value(text)
    root.locator("#script-parts").click()
    dialog.get_by_label("第 2 句").fill("第二句改好了！")
    dialog.get_by_role("button",name="应用台词").click()
    expect(script).to_have_value("第一句。\n第二句改好了！")
    root.locator("#clear-script").click()
    dialog.get_by_role("button",name="确认",exact=True).click()
    expect(script).to_have_value("")
    audition=root.locator("#audition")
    with page.expect_response(lambda r: "/speakers/" in r.url) as response:
        audition.click()
    assert response.value.ok
    expect(audition).to_have_text("停止")
    audition.click()
    expect(audition).to_have_text("试听")
    expect(root.locator("#compose-page #rhythm-card")).to_have_count(0)
    expect(root.locator("#compose-pause")).to_have_count(0)
    root.locator('[data-page="clone"]').click()
    expect(root.locator("#clone-model-link")).to_contain_text("Instruct")
    select_clone_model(root,"Base")
    root.locator("#clone-language").click()
    dialog.get_by_role("searchbox").fill("粤语")
    dialog.get_by_role("button",name="粤语",exact=True).click()
    root.locator('[data-page="design"]').click()
    root.locator('[data-page="clone"]').click()
    expect(root.locator("#clone-model-link")).to_contain_text("Base")
    expect(root.locator("#clone-language-value")).to_have_text("粤语")
    root.locator("#clone-language").click()
    dialog.get_by_role("button",name="普通话",exact=True).click()
    select_clone_model(root,"Instruct")
    root.locator('[data-page="compose"]').click()
    print("台词导入、分句编辑、内置试听、克隆模型和语言切换通过")


def rhythm_settings_check(page,root,url):
    root.locator('[data-page="edit"]').click()
    options = root.locator("#presets")
    active = options.locator('[aria-pressed="true"]')
    summary = root.locator("#edit-prompt")
    defaults = ["轻快自然","沉稳从容"]
    expect(active).to_have_count(0)
    expect(summary).to_have_value("")
    expect(options.locator("button")).to_have_text(defaults)
    expect(options).to_have_css("display","flex")
    expect(options).to_have_css("flex-wrap","wrap")
    options.get_by_role("button",name="轻快自然",exact=True).click()
    expect(active).to_have_text("轻快自然")
    expect(summary).to_have_value("轻快自然")
    expect(root.locator("#edit-percent")).to_have_value("115")
    root.locator("#edit-speed").fill("96")
    expect(active).to_have_count(0)
    expect(root.locator("#edit-percent")).to_have_value("96")
    root.locator("#reset-rhythm").click()

    settings = root.get_by_role("button",name="配音风格设置",exact=True)
    expect(settings.locator("svg")).to_be_visible()
    expect(settings).to_have_text("")
    dialog = root.locator("#voice-dialog")
    def row(label):
        return dialog.get_by_role("group",name=label,exact=True)
    def tap(label,rhythm=None):
        parent = row(rhythm) if rhythm else dialog
        parent.get_by_role("button",name=label,exact=True).click()

    settings.click()
    expect(dialog).to_have_accessible_name("配音风格设置")
    expect(dialog.locator(".ref-tabs button")).to_have_text(["全部风格2","添加风格","隐藏风格"])
    expect(dialog.locator(".voice-library-row .voice-reorder")).to_have_count(2)
    expect(row("轻快自然")).to_contain_text("预设")
    expect(row("轻快自然").get_by_role("button",name="编辑")).to_have_count(0)
    tap("沉稳从容")
    expect(active).to_have_text("沉稳从容")
    expect(summary).to_have_value("沉稳从容")

    name = dialog.get_by_label("风格名称")
    speed = dialog.get_by_role("spinbutton",name="语速（%）")
    slider = dialog.get_by_role("slider",name="语速",exact=True)
    prompt = dialog.get_by_role("textbox",name="提示词")
    tap("添加风格")
    name.fill("轻柔旁白")
    prompt.fill("轻声讲述")
    slider.fill("95")
    expect(speed).to_have_value("95")
    speed.fill("131")
    tap("保存风格")
    expect(dialog.locator("#dialog-status")).to_contain_text("130")
    speed.fill("107")
    expect(slider).to_have_value("107")
    tap("保存风格")
    expect(active).to_have_text("轻柔旁白")
    expect(summary).to_have_value("轻声讲述")
    tap("编辑","轻柔旁白")
    expect(speed).to_have_value("107")
    expect(prompt).to_have_value("轻声讲述")
    name.fill("睡前故事慢速旁白")
    speed.fill("96")
    prompt.fill("温柔、舒缓")
    tap("保存风格")
    expect(active).to_have_text("睡前故事慢速旁白")
    expect(summary).to_have_value("温柔、舒缓")
    row("睡前故事慢速旁白").locator(".voice-reorder").press("ArrowUp")
    expect(options.locator("button").nth(1)).to_have_text("睡前故事慢速旁白")
    tap("隐藏","轻快自然")
    expect(options.locator("button")).to_have_count(2)
    tap("关闭")
    page.goto(url+"demo/")
    root.locator('[data-page="edit"]').click()
    expect(options.locator("button")).to_have_text(["睡前故事慢速旁白",defaults[1]])
    expect(active).to_have_text("睡前故事慢速旁白")
    expect(summary).to_have_value("温柔、舒缓")

    settings.click()
    tap("隐藏风格")
    tap("显示","轻快自然")
    expect(options.locator("button")).to_have_count(3)
    tap("全部风格")
    tap("编辑","睡前故事慢速旁白")
    expect(speed).to_have_value("96")
    tap("取消")
    tap("删除","睡前故事慢速旁白")
    tap("确认删除")
    expect(options.locator("button")).to_have_text(defaults)
    tap("关闭")
    root.locator("#reset-rhythm").click()
    expect(active).to_have_count(0)
    print("风格直选、添加、修改、语速检查、排序、隐藏恢复、重载和删除通过")


def independent_edit_check(page, root, url):
    page.goto(url+"demo/")
    cards = open_works(root,"compose")
    expect(cards.first).to_be_visible()
    count = cards.count()
    root.locator("#section-back").click()
    run = root.locator("#generate")
    picker = root.get_by_role("dialog",name="文件",exact=True)
    dialog = root.locator("#voice-dialog")

    def import_model(filename, subdirectory=False):
        run.click()
        dialog.get_by_role("button",name="选择模型文件",exact=True).click()
        picker.get_by_role("button",name="模型",exact=True).click()
        if subdirectory:
            picker.get_by_role("button",name="扩展",exact=True).click()
        picker.get_by_role("button",name=filename,exact=True).click()
        expect(dialog).to_be_hidden()

    rhythm_settings_check(page,root,url)
    page.locator('[data-model-state="missing"]').click()
    expect(run).to_have_text("导入 DotTTS Edit")
    import_model("dots-tts-edit-q8_0.gguf",subdirectory=True)
    expect(run).to_have_text("提交任务")
    root.locator("#choose-edit").click()
    root.locator('[data-scope="design"]').click()
    source=root.locator("#takes [data-take-id]").first
    source_id=source.get_attribute("data-take-id")
    source_text=source.locator(".take-title").inner_text()
    source.get_by_role("button",name="选择此音频",exact=True).click()
    expect(root.locator("#edit-text")).to_have_value(source_text)
    root.locator("#presets").get_by_role("button",name="轻快自然",exact=True).click()
    with page.expect_request("**/demo/api/start") as pending:
        run.click()
    request=pending.value.post_data_json
    assert request["kind"]=="edit" and request["data"]["sourceId"]==source_id
    assert request["data"]["speed"]==115 and request["data"]["style"]=="轻快自然"
    assert "loadId" not in request["data"]
    expect(root.locator("#works-badge")).to_have_text("1",timeout=10000)
    results=open_works(root,"edit")
    expect(results).to_have_count(1,timeout=10000)
    assert results.first.get_attribute("data-take-id")!=source_id
    expect(results.first).to_contain_text("轻快自然 · 语速 115%")
    results.first.get_by_role("button",name="更多").click()
    results.first.get_by_role("button",name="作品操作").click()
    dialog.locator(".take-details summary").click()
    expect(dialog).to_contain_text("DotTTS Edit")
    dialog.locator("#close-dialog").click()
    root.locator("#section-back").click()
    root.locator("#import-edit").click()
    picker.get_by_role("button",name="男声样音.wav",exact=True).click()
    expect(root.locator("#edit-name")).to_have_text("男声样音.wav")
    expect(root.locator("#edit-text")).to_have_value("")
    root.locator("#edit-asr").click()
    dialog.get_by_role("button",name="填入原话",exact=True).click()
    expect(root.locator("#edit-text")).not_to_have_value("")
    root.locator("#edit-percent").fill("108")
    expect(root.locator("#edit-speed")).to_have_value("108")
    with page.expect_request("**/demo/api/start"):
        run.click()
    expect(run).to_have_text("提交任务")
    expect(root.locator('#inline-queue [data-state="running"]')).to_be_visible()
    running = root.locator('#inline-queue [data-state="running"]')
    running.get_by_role("button",name="取消",exact=True).click()
    expect(running).to_have_count(0)
    expect(run).to_have_text("提交任务")
    expect(root.locator("#works-badge")).to_be_hidden()
    run.click()
    expect(root.locator("#works-badge")).to_have_text("1",timeout=10000)
    expect(open_works(root,"edit")).to_have_count(2)
    root.locator("#section-back").click()
    root.locator('[data-page="compose"]').click()
    expect(run).to_have_text("导入模型")
    page.locator('[data-model-state="missing"]').click()
    import_model("dots-tts-mf-q8_0.gguf")
    root.locator("#script").fill("第一段。\n第二段。")
    settings=submit_tts(page,root,timeout=10000)
    assert not {"speed","style","edit"} & settings.keys()
    expect(open_works(root,"compose")).to_have_count(count+1,timeout=10000)
    cards.first.get_by_role("button",name="更多",exact=True).click()
    cards.first.get_by_role("button",name="编辑",exact=True).click()
    expect(root.locator("#edit-text")).to_have_value("第一段。\n第二段。")
    expect(run).to_have_text("导入 DotTTS Edit")
    page.locator('[data-model-state="installed"]').click()
    page.goto(url)
    expect(root.locator("#script")).to_have_value("")
    print("独立编辑、作品选取、导入音频、识别、取消与重新生成、分离配音模型通过")


def voice_library_check(page,root):
    # Exercise editing and adding voices from a saved four-voice library.
    origin=page.url.split("/",3)[:3]
    origin="/".join(origin)
    names=["女声 1","女声 2","男声 1","男声 2"]
    rows=[dict(id=i,name=name,hidden=False) for i,name in enumerate(names)]
    response=page.request.post(origin+"/api/voiceLibrary",headers={"Origin":origin},data={"lite":rows})
    assert response.ok
    page.reload()
    expect(root.locator("#voice-options button")).to_have_text(names)
    dialog = root.locator("#voice-dialog")
    options = root.locator("#voice-options button")
    def tap(name,voice=None):
        parent = dialog.get_by_role("group",name=voice,exact=True) if voice else dialog
        parent.get_by_role("button",name=name,exact=True).click()
    root.locator("#engine-link").click()
    expect(dialog.locator(".ref-tabs button")).to_have_text(["全部音色4","添加音色","隐藏音色"])
    expect(dialog.locator(".ref-actions")).to_have_count(0)
    tap("添加音色")
    expect(dialog.locator(".ref-actions button")).to_have_text(["上传音频","开始录音","从作品选"])
    expect(dialog.locator(".voice-library-row")).to_have_count(0)
    expect(dialog.get_by_role("button",name="添加内置音色")).to_have_count(0)
    expect(dialog.get_by_label("参考文本")).to_be_editable()
    tap("关闭")
    root.locator("#engine-link").click()
    tap("选择内置音色")
    dialog.get_by_label("基础音色").select_option(label="男声 5")
    dialog.get_by_label("音色名称").fill("测试讲解")
    tap("保存")
    expect(options.last).to_have_text("测试讲解")
    expect(options.last).to_have_attribute("aria-pressed","true")
    tap("关闭")
    root.locator("#engine-link").click()
    handle = dialog.get_by_role("group",name="测试讲解",exact=True).locator(".voice-reorder")
    start = handle.bounding_box()
    target = dialog.get_by_role("group",name="男声 2",exact=True).bounding_box()
    page.mouse.move(start["x"]+start["width"]/2,start["y"]+start["height"]/2)
    page.mouse.down()
    page.mouse.move(start["x"]+start["width"]/2,target["y"]+4,steps=12)
    expect(dialog.locator(".voice-dragging")).to_have_count(1)
    page.mouse.up()
    expect(options.nth(3)).to_have_text("测试讲解")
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
    tap("隐藏音色")
    tap("显示","女声 1")
    tap("全部音色")
    expect(options.first).to_have_text("女声 1")
    tap("关闭")
    root.locator("#script").fill("今天我们一起试试这款手机。")
    settings=submit_tts(page,root)
    assert settings["voice"]==11
    expect(open_works(root,"compose").first).to_contain_text("新品讲解")
    root.locator("#section-back").click()
    expect(root.locator("#compose-page")).to_be_visible()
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
    tap("添加音色")
    transcript.fill("这是一段录音原话。")
    tap("开始录音")
    expect(dialog.locator(".ref-time")).to_have_text("00:02",timeout=20000)
    tap("停止录音")
    expect(clips).to_have_count(1)
    expect(transcript).to_have_value("这是一段录音原话。")
    tap("播放")
    expect(dialog.get_by_role("button",name="暂停")).to_be_visible()
    tap("暂停")
    tap("移除")
    transcript.fill("")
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
    expect(dialog.get_by_role("button",name="合并音色",exact=True)).to_be_visible()
    expect(dialog.locator(".ref-tabs button")).to_have_text(["全部音色5","添加音色","隐藏音色"])
    expect(dialog.locator(".voice-library-row")).to_have_count(5)
    expect(dialog.locator(".ref-actions")).to_have_count(0)
    tap("关闭")
    page.reload()
    expect(root.locator("#personal-options button")).to_have_attribute("aria-pressed","true")
    root.locator("#script").fill("台词"*60)
    for voice in ("#voice-options button","#personal-options button"):
        root.locator(voice).first.click()
        expect(root.locator("#script-count")).to_have_text("120 / 1500")
        expect(root.locator("#rhythm-card")).to_be_hidden()
        expect(root.locator("#compose-pause")).to_have_count(0)
        expect(root.locator("#reference-controls")).to_be_hidden()
        expect(root.locator("#compose-page")).not_to_contain_text("FireRed")

    settings()
    tap("添加音色")
    tap("全部音色")
    personal=dialog.get_by_role("group",name="合并音色",exact=True)
    tap("编辑",personal)
    expect(clips).to_have_count(2)
    tap("移除",clips.nth(1))
    expect(clips).to_have_count(1)
    tap("保存音色")
    tap("隐藏",personal)
    expect(root.locator("#personal-options")).to_be_hidden()
    tap("隐藏音色")
    tap("显示",personal)
    tap("全部音色")
    tap("合并音色")
    tap("关闭")
    root.locator('[data-page="clone"]').click()
    tap("我的音色",root)
    tap("合并音色")
    expect(root.locator("#clone-transcript")).to_have_value(re.compile("手机"))
    print("模拟录音、上传、自动转录、片段裁剪排序和合并试听、保存回填通过")


def select_clone_model(root, model):
    picker = root.locator("#clone-model-link")
    picker.click()
    dialog = root.locator("#voice-dialog")
    dialog.get_by_role("button", name=re.compile(model, re.I)).click()
    expect(picker).to_contain_text(model)
    expect(dialog).to_be_hidden()


def studio_check(page,url):
    root=page.locator("#phoneApp")
    def go(name):
        root.locator(f'[data-page="{name}"]').click()
        expect(root.locator(f"#{name}-page")).to_be_visible()
    def play_and_check(key,kind):
        expect(root.locator("#inline-queue")).to_be_visible()
        expect(root.locator("#inline-queue")).to_be_hidden(timeout=930000)
        expect(root.locator(f"#{key}-takes [data-take-id]").first).to_contain_text(kind)
        card=open_works(root,key).first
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
    expect(root.locator("#clone-model-link")).to_contain_text("Instruct")
    root.locator("#generate").click()
    expect(root.locator("#activity")).to_contain_text("参考录音")
    go("design")
    root.locator("#description").fill("")
    root.locator("#generate").click()
    expect(root.locator("#activity")).to_contain_text("音色描述")
    root.get_by_role("button",name="清亮女声").click()
    root.locator("#example-text").click()
    original=root.locator("#design-text").input_value()
    # Wait for the new request so the preceding validation toast is not a job error.
    with page.expect_request(lambda r:r.url.endswith("/api/start")) as pending:
        root.locator("#generate").click()
    assert pending.value.post_data_json["kind"]=="design"
    first,wav=play_and_check("design","音色设计")
    first.get_by_role("button",name="更多",exact=True).click()
    first.get_by_role("button",name="用此音色克隆").click()
    expect(root.locator("#clone-transcript")).to_have_value(original)
    line="这款耳机很轻，戴着也很舒服。"
    root.locator("#clone-text").fill(line)
    with page.expect_request(lambda r:r.url.endswith("/api/start")) as pending:
        root.locator("#generate").click()
    assert pending.value.post_data_json["data"]["cloneModel"]=="instruct"
    card,copy=play_and_check("clone","声音克隆")
    assert copy!=wav
    root.locator("#section-back").click()
    go("clone")
    root.locator("#clear-clone").click()
    root.locator("#import-clone").click()
    root.locator("#browser-wave").set_input_files({"name":"试听参考.wav","mimeType":"audio/wav","buffer":wav})
    expect(root.locator("#clone-label")).to_contain_text("试听参考.wav")
    expect(root.locator("#clone-transcript")).to_have_value("")
    root.locator("#clone-asr").click()
    recognized=root.get_by_role("textbox",name="转录文本")
    expect(recognized).to_have_value(re.compile("今天.*手机"),timeout=60000)
    transcript=recognized.input_value()
    root.get_by_role("button",name="填入录音原话").click()
    expect(root.locator("#clone-transcript")).to_have_value(transcript)
    root.locator("#choose-clone").click()
    expect(root.locator("#show-all")).to_have_attribute("aria-pressed","true")
    cards=root.locator("#takes [data-take-id]")
    expect(cards).to_have_count(4)
    cards.filter(has_text="音色设计").get_by_role("button",name="用作参考音色").click()
    expect(root.locator("#clone-transcript")).to_have_value(original)
    open_works(root,"clone")
    expect(root.locator('[data-scope="clone"]')).to_have_attribute("aria-pressed","true")
    expect(cards).to_have_count(1)
    root.locator("#show-all").click()
    expect(cards).to_have_count(4)
    root.locator('[data-scope="clone"]').click()
    expect(cards).to_have_count(1)
    cards.get_by_role("button",name="更多").click()
    cards.get_by_role("button",name="作品操作").click()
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
    go("compose")
    print("设计试听、引用克隆、WAV 导入、原话转录、设置回填及草稿隔离通过")


def check(page, url):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    root = page.locator("#phoneFrame #phoneApp")
    expect(root).to_have_count(1)
    expect(root.locator("#voice-options button")).to_have_text([
        "女声 1","女声 2","男声 1","男声 2","女声 3","女声 4",
        "男声 3","男声 4","女声 5","女声 6","男声 5","男声 6",
    ],timeout=20000)
    assert len(page.frames) == 1
    expect(root.locator("#script")).to_be_editable()
    expect(root.locator("#compose-page #rhythm-card")).to_have_count(0)
    injected = page.evaluate("""() => {
        const node=document.querySelector('#script');
        const style=document.createElement('style');
        style.textContent='#phoneApp #script { outline-color: rgb(10, 20, 30); outline-style: solid }';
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
    model_preview_check(page,root)
    navigation_check(page,root)
    input_check(page,root)
    independent_edit_check(page,root,url)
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
    if "--ui-only" in sys.argv:
        assert not errors, errors
        return
    settings=submit_tts(page,root)
    assert not {"style","speed","pause","edit"} & settings.keys()
    assert settings["dots"] and not settings["fireVoice"]
    cards=open_works(root,"compose")
    card=cards.first
    expect(card).to_contain_text("女声 2")
    expect(card.get_by_role("button",name="调整风格",exact=True)).to_have_count(0)
    expect(card.get_by_role("button",name="播放",exact=True)).to_be_visible()
    take=card.get_attribute("data-take-id")
    response=page.request.get(url+"audio/"+take+".wav",headers={"Range":"bytes=0-43"})
    assert response.status==206 and response.body().startswith(b"RIFF") and len(response.body())==44
    with wave.open(io.BytesIO(response.body())) as audio:
        sample_rate=audio.getframerate()
        assert sample_rate in (24000,48000) and audio.getnchannels()==1
    card.get_by_role("button",name="播放",exact=True).click()
    expect(card.get_by_role("button",name="暂停",exact=True)).to_be_visible()
    card.get_by_role("button",name="暂停",exact=True).click()
    card.get_by_role("button",name="更多",exact=True).click()
    card.get_by_role("button",name="作品操作",exact=True).click()
    root.get_by_role("button",name="删除作品",exact=True).click()
    root.locator("#voice-dialog").get_by_role("button",name="取消",exact=True).click()
    expect(card).to_have_attribute("data-take-id",take)
    card.get_by_role("button",name="作品操作",exact=True).click()
    expect(root.locator("dialog[open]")).to_be_visible()
    root.get_by_role("button",name="音频分析",exact=True).click()
    expect(root.locator("#dialog-body")).to_contain_text(f"{sample_rate} Hz",timeout=20000)
    page.keyboard.press("Escape")
    expect(root.locator("dialog[open]")).to_have_count(0)
    card.get_by_role("button",name="裁剪",exact=True).click()
    expect(root.locator("canvas")).to_be_visible()
    root.get_by_role("button",name="另存为作品").click()
    expect(root.locator('[data-scope="material"]')).to_have_attribute("aria-pressed","true",timeout=30000)
    expect(cards).to_have_count(1)
    cards.first.get_by_role("button",name="更多",exact=True).click()
    cards.first.get_by_role("button",name="作品操作",exact=True).click()
    root.get_by_role("button",name="删除作品",exact=True).click()
    root.get_by_role("button",name="确认",exact=True).click()
    expect(cards).to_have_count(0)
    root.locator("#show-all").click()
    expect(cards).to_have_count(1)
    expect(card).to_have_attribute("data-take-id",take)
    card.get_by_role("button",name="更多",exact=True).click()
    card.get_by_role("button",name="作品操作",exact=True).click()
    root.get_by_role("button",name="加载配音设置",exact=True).click()
    expect(root.locator("#script")).to_have_value(script)
    expect(root.get_by_role("button",name="女声 2",exact=True)).to_have_attribute("aria-pressed","true")
    expect(root.locator("#rhythm-card")).to_be_hidden()
    page.reload()
    expect(root.locator("#script")).to_have_value(script)
    print("整段配音合成、试听、详情、分析、裁剪、删除和设置回填通过",flush=True)
    assert page.request.post(url+"api/state",data={}).status==403
    assert page.request.get(url+"ui/unknown.js").status==404
    if "--studio" in sys.argv:
        studio_check(page,url)
    voice_library_check(page,root)
    reference_check(page,root,page.request.get(url+"audio/"+take+".wav").body())
    assert not errors, errors


if __name__=="__main__":
    if "--ui-only" in sys.argv and "--studio" in sys.argv:
        raise SystemExit("请单独使用 --ui-only 或 --studio")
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
                page=browser.new_page(viewport={"width":1210,"height":900})
                try:
                    check(page,url)
                except Exception:
                    # Stop only this isolated test's job before its server exits. On Windows
                    # an orphaned CLI otherwise holds worker.log open and blocks cleanup.
                    headers={"Origin":url.rstrip("/")}
                    try:
                        state=page.request.post(url+"api/state",headers=headers,data={},timeout=3000)
                        job=state.json().get("result",{}).get("job")
                        if job:
                            page.request.post(url+"api/cancel",headers=headers,data={"id":job},timeout=3000)
                            time.sleep(.3)
                    except (Error,ValueError) as error:
                        print("回收测试任务失败",error,file=sys.stderr)
                    raise
                finally:
                    browser.close()
            if "--ui-only" in sys.argv:
                print("界面回归通过，未运行模型推理。")
            else:
                print("统一手机框、同文档批注、CSP、合成、试听、分析、裁剪、删除和设置回填通过。")
        finally:
            server.terminate()
            server.wait(timeout=8)
