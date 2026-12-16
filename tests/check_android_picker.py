"""Behavior contracts for the model picker and the shared Android document picker.

Run via tests/check_mobile_ui.py to use the isolated workspace at both phone sizes.
"""
from playwright.sync_api import expect


def click_button(parent, name):
    parent.get_by_role("button", name=name, exact=True).click()


def screen(page):
    return page.get_by_role("dialog", name="文件", exact=True)


def check_model_picker(page, root, inspect):
    cards = root.locator("#models > .model-card")
    card = cards.last
    chooser = screen(page)
    grant = page.get_by_role("alertdialog")
    native_pickers = []
    def on_native_picker(file_chooser):
        native_pickers.append(file_chooser)

    page.on("filechooser", on_native_picker)
    result = root.locator("#voice-dialog")

    # Start at the same primary action users encounter on the compose page.
    root.locator("#section-back").click()
    click_button(root, "导入模型")
    expect(result.get_by_role("button", name="扫描模型文件夹", exact=True)).to_be_visible()
    click_button(result, "选择模型文件")
    expect(chooser).to_be_visible()
    expect(grant).to_have_count(0)
    click_button(chooser, "取消")
    expect(root.locator("#generate")).to_have_text("导入模型")
    expect(result).to_be_visible()
    click_button(result, "关闭")
    root.locator("#open-models").click()

    click_button(card, "选择模型文件")
    expect(chooser).to_be_visible()
    bounds = root.bounding_box()
    panel = chooser.bounding_box()
    assert all(abs(bounds[key] - panel[key]) < 2 for key in bounds), (bounds, panel)
    inspect("43-model-file-picker")
    click_button(chooser, "取消")
    expect(card).to_contain_text("未导入")

    click_button(card, "扫描模型文件夹")
    expect(chooser.get_by_role("button",name="使用此文件夹",exact=True)).to_be_disabled()
    click_button(chooser, "返回")
    expect(chooser.get_by_role("button",name="使用此文件夹",exact=True)).to_be_disabled()
    click_button(chooser, "文档")
    click_button(chooser, "使用此文件夹")
    expect(grant).to_contain_text("文档")
    click_button(grant, "取消")
    expect(chooser.get_by_role("navigation", name="当前位置")).to_contain_text("文档")
    expect(result).to_be_hidden()
    click_button(chooser, "使用此文件夹")
    click_button(grant, "允许")
    expect(result).to_contain_text("未找到")
    click_button(result, "重新选择文件夹")
    click_button(chooser, "模型")
    click_button(chooser, "使用此文件夹")
    expect(grant).to_contain_text("模型")
    inspect("44-model-folder-grant")
    page.keyboard.press("Escape")
    expect(grant).to_be_hidden()
    expect(chooser).to_be_visible()
    click_button(chooser, "使用此文件夹")
    click_button(grant, "允许")
    expect(result).to_contain_text("fireredtts3-base-q8_0.gguf")
    expect(card).to_contain_text("未导入")
    click_button(result, "导入此模型")
    expect(card).to_contain_text("模拟已导入")
    expect(cards.first).to_contain_text("未导入")

    click_button(cards.first.locator(":scope > .voice-options"), "选择模型文件")
    click_button(chooser, "模型")
    click_button(chooser, "fireredtts3-base-q8_0.gguf")
    expect(result).to_contain_text("请选择 dots-tts-mf-q8_0.gguf")
    click_button(result, "重新选择文件")
    click_button(chooser, "模型")
    click_button(chooser, "dots-tts-mf-q8_0.gguf")
    expect(grant).to_have_count(0)
    expect(cards.first.locator(".voice-title output")).to_have_text("模拟已导入")
    edit = cards.filter(has=page.get_by_role("heading", name="DotTTS Edit", exact=True))
    expect(edit.locator("output")).to_have_text("未导入")
    expect(edit).not_to_contain_text("需先导入 MeanFlow")
    expect(page.locator('[data-model-state="missing"]')).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#modelPreviewHint")).to_contain_text("已模拟导入 2 个模型")
    for row in root.locator(".model-import-actions:visible").all():
        choose, scan = row.locator("button").all()
        assert abs(choose.bounding_box()["width"] - scan.bounding_box()["width"]) < 3
        assert scan.evaluate("""el => {
            const label = document.createRange();
            label.selectNodeContents(el);
            return label.getClientRects().length === 1;
        }""")
    inspect("45-meanflow-without-edit",edit)

    instructor = cards.filter(has=page.get_by_role("heading", name="FireRedTTS3 Instruct", exact=True))
    # Default preview replays the system prompt even with a previous grant.
    toggle = page.locator('[data-preview-toggle="askFolderAccess"]')
    expect(toggle).to_have_attribute("aria-pressed", "true")
    click_button(instructor, "扫描模型文件夹")
    click_button(chooser, "模型")
    click_button(chooser, "使用此文件夹")
    expect(grant).to_contain_text("要允许即声访问 模型 中的文件吗？")
    click_button(grant, "取消")
    click_button(chooser, "取消")
    expect(instructor).to_contain_text("未导入")
    toggle.evaluate("el=>el.click()")
    expect(toggle).to_have_attribute("aria-pressed", "false")
    # Reuse the previous tree grant across models; Instruct is in its child folder.
    click_button(instructor, "扫描模型文件夹")
    expect(result).to_contain_text("fireredtts3-instruct-q8_0.gguf")
    expect(chooser).to_have_count(0)
    expect(grant).to_have_count(0)
    expect(result).to_contain_text("扩展")
    click_button(result, "导入此模型")
    expect(instructor).to_contain_text("模拟已导入")
    assert not native_pickers, "The simulator opened a host file chooser"
    page.remove_listener("filechooser", on_native_picker)


def check_import_session(page, root):
    page.reload()
    root.locator("#open-models").click()
    card = root.locator("#models .model-card").first
    guide = root.locator("#voice-dialog")
    chooser = screen(page)
    expect(card).to_contain_text("模拟已导入")
    click_button(card, "导入模型")
    click_button(guide, "扫描模型文件夹")
    expect(guide).to_contain_text("dots-tts-mf-q8_0.gguf")
    expect(chooser).to_have_count(0)
    click_button(guide, "导入此模型")
    expect(guide).to_be_hidden()
    expect(card).to_contain_text("模拟已导入")

    # The second source starts with a fresh set of grants and installed models.
    page.locator('[data-source="demo"]').evaluate("el=>el.click()")
    expect(card).to_contain_text("未导入")
    click_button(card, "扫描模型文件夹")
    expect(chooser).to_be_visible()
    click_button(chooser, "取消")
    page.locator('[data-source="local"]').evaluate("el=>el.click()")
    expect(card).to_contain_text("模拟已导入")
    page.locator('[data-model-state="missing"]').evaluate("el=>el.click()")
    expect(card.locator(".voice-title output")).to_have_text("未导入")
    expect(page.locator('[data-model-state="missing"]')).to_have_attribute("aria-pressed", "true")


def check_shared_picker(page):
    """A different app mounts the component with its own files and callbacks."""
    launch = """({mode, initialPath=[]})=>{
      window.testPicked='pending';
      const root=document.querySelector('#phoneApp');
      const entries=[{name:'配乐',children:[{name:'现场',children:[
        {name:'片头.wav',value:'wave-07'},{name:'备注.txt',value:'note-01'},
        {name:'备选',children:[{name:'片头.wav',value:'wave-08'}]}
      ]},{name:'片头.wav',value:'outside-grant'}]}];
      AndroidFilePicker.open({root,appName:'音频剪辑',mode,entries,initialPath,
        accept:e=>e.name.endsWith('.wav'),suggestedName:'片头.wav',extension:'.wav'
      }).then(result=>{window.testPicked=result});
    }"""
    chooser = screen(page)
    confirm = page.get_by_role("alertdialog")
    page.evaluate(launch, {"mode":"file"})
    click_button(chooser, "配乐")
    click_button(chooser, "现场")
    excluded = chooser.get_by_role("button",name="备注.txt",exact=True)
    assert excluded.count()==0 or excluded.is_disabled()
    page.keyboard.press("Escape")
    expect(chooser.get_by_role("button",name="现场",exact=True)).to_be_visible()
    click_button(chooser, "现场")
    click_button(chooser, "片头.wav")
    page.wait_for_function("window.testPicked !== 'pending'")
    picked = page.evaluate("window.testPicked")
    assert picked["path"] == ["配乐","现场","片头.wav"] and picked["entry"]["value"] == "wave-07", picked

    page.evaluate(launch, {"mode":"directory","initialPath":["配乐","现场"]})
    click_button(chooser, "使用此文件夹")
    expect(confirm).to_contain_text("音频剪辑")
    click_button(confirm, "允许")
    page.wait_for_function("window.testPicked !== 'pending'")
    assert page.evaluate("window.testPicked.path") == ["配乐","现场"]
    matches = page.evaluate("""() => AndroidFilePicker.scanFiles(testPicked,
        entry => entry.name.endsWith('.wav')).map(file => [file.path,file.entry.value])""")
    assert sorted(matches) == sorted([
        [["配乐", "现场", "片头.wav"], "wave-07"],
        [["配乐", "现场", "备选", "片头.wav"], "wave-08"],
    ]), matches

    page.evaluate(launch, {"mode":"save","initialPath":["配乐","现场"]})
    name = chooser.get_by_role("textbox")
    expect(name).to_have_value("片头.wav")
    name.fill("../片头")
    click_button(chooser, "保存")
    expect(chooser.get_by_role("status")).to_contain_text("有效的文件名")
    name.fill("片头")
    click_button(chooser, "保存")
    click_button(confirm, "取消")
    expect(name).to_have_value("片头.wav")
    click_button(chooser, "保存")
    click_button(confirm, "替换")
    page.wait_for_function("window.testPicked !== 'pending'")
    assert page.evaluate("window.testPicked.entry.value") == "wave-07"

    page.evaluate(launch, {"mode":"save","initialPath":["配乐","现场"]})
    chooser.get_by_role("textbox").fill("新文件")
    click_button(chooser, "保存")
    page.wait_for_function("window.testPicked !== 'pending'")
    assert page.evaluate("[testPicked.path,testPicked.entry]") == [["配乐","现场","新文件.wav"],None]

    page.evaluate(launch, {"mode":"file"})
    expect(chooser).to_be_visible()
    page.keyboard.press("Escape")
    page.wait_for_function("window.testPicked === null")

    # Hosts can tear down the activity before the picker's stylesheet finishes loading.
    result = page.evaluate("""async () => {
      const root=document.querySelector('#phoneApp');
      const operation=AndroidFilePicker.open({root,mode:'file',entries:[]});
      AndroidFilePicker.cancel(root);
      return Promise.race([operation,new Promise(resolve=>setTimeout(()=>resolve('pending'),2000))]);
    }""")
    assert result is None, result

