"""Exercise the mobile preview queue without starting a model or touching user data."""
import json
import shutil
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dev_preview import DemoWorkspace, LOG, Preview, SPEAKERS, Workspace


class QueueTests(unittest.TestCase):
    def workspace(self, cls):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        with patch("dev_preview.subprocess.run", return_value=Mock(returncode=0)):
            self.workspace_under_test = cls(Path(folder.name), None)
        self.addCleanup(self.workspace_under_test.release_model)
        return self.workspace_under_test

    def post(self, action, **payload):
        return self.workspace_under_test.dispatch(action, payload)

    def start(self, kind, **data):
        return self.post("start", kind=kind, data=data)["id"]

    def finished(self):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            result = self.post("queue")
            if not result["queue"]:
                return result
            time.sleep(.01)
        self.fail(result)

    def test_simultaneous_submissions_keep_acceptance_order(self):
        workspace = self.workspace(DemoWorkspace)
        started, release = threading.Event(), threading.Event()
        rendered = []

        def render(job, *args):
            rendered.append(job["id"])
            started.set()
            release.wait(5)
            job.update(state="ok", info="完成")

        with patch.object(workspace, "run_job", side_effect=render):
            self.start("tts", text="第一条")
            try:
                self.assertTrue(started.wait(2))
                with ThreadPoolExecutor(max_workers=6) as pool:
                    submitted = list(pool.map(lambda n: self.start("tts", text=str(n)), range(24)))
                accepted = [i["id"] for i in self.post("queue")["queue"]]
                self.assertCountEqual(accepted[1:], submitted)
                self.assertEqual(rendered, accepted[:1])
            finally:
                release.set()
            recent = self.finished()["recent"]
        self.assertEqual(rendered, accepted)
        self.assertEqual([i["id"] for i in recent], list(reversed(accepted[-20:])))

    def test_batch_validation_is_atomic(self):
        workspace = self.workspace(DemoWorkspace)
        workspace.PROCESS_SECONDS = .01
        form = dict(text="", autoLoad=True, voice=2, tuning={"seed": 4})
        with workspace.lock:
            first = self.start("design", description="清亮", text="队首")
            for texts in ([], None, "单条", ["一"]*101):
                with self.assertRaises(ValueError):
                    self.post("start", kind="tts", data=form, texts=texts)
            with self.assertRaisesRegex(ValueError, "只有配音"):
                self.post("start", kind="design", data=form, texts=["台词"])
            for invalid in ("。", "字"*1501, "句。"*101, None):
                with self.assertRaisesRegex(ValueError, "第 2 条"):
                    self.post("start", kind="tts", data=form, texts=["一", invalid, "三"])
            with self.assertRaisesRegex(ValueError, "第 11 条.*15000"):
                self.post("start", kind="tts", data=form, texts=["字"*1500]*10 + ["多"])
            self.assertEqual([item["id"] for item in self.post("queue")["queue"]], [first])
            result = self.post("start", kind="tts", data=form, texts=["一", "二", "三"])
            form["tuning"]["seed"] = 99
            self.assertEqual([item["text"] for item in result["queue"]], ["队首", "一", "二", "三"])
            self.assertEqual(result["id"], result["queue"][1]["id"])
        completed = self.finished()["recent"]
        self.assertEqual([item["text"] for item in completed], ["三", "二", "一", "队首"])
        saved = {item["id"]:item for item in self.post("state")["takes"]}
        for item in completed[:3]:
            self.assertEqual(saved[item["takeId"]]["tuning"]["seed"], 4)
            self.assertEqual(saved[item["takeId"]]["voice"], 2)

    def test_batch_accepts_15000_chinese_characters_over_http(self):
        workspace = self.workspace(DemoWorkspace)
        workspace.PROCESS_SECONDS = .001
        payload = dict(kind="tts", data={"text":"", "autoLoad":True}, texts=["字"*1500]*10)
        body = json.dumps(payload, ensure_ascii=False).encode()
        with ThreadingHTTPServer(("127.0.0.1", 0), Preview) as server:
            server.workspace = workspace
            origin = f"http://127.0.0.1:{server.server_port}"
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            request = Request(origin+"/api/start", data=body,
                              headers={"Origin":origin, "Content-Type":"application/json"})
            with urlopen(request, timeout=5) as response:
                result = json.load(response)["result"]
            thread.join(2)
        self.assertEqual(len(result["queue"]), 10)
        self.assertEqual(result["queue"][0]["id"], result["id"])
        self.assertEqual([item["state"] for item in self.finished()["recent"]], ["ok"]*10)

    def test_remove_and_cancel(self):
        workspace = self.workspace(DemoWorkspace)
        workspace.PROCESS_SECONDS = .01
        original = self.post("state")["takes"][0]["id"]
        # Hold the dispatch lock so the first task cannot finish during submission.
        with workspace.lock:
            active = self.start("design", description="明亮", text="取消当前")
            waiting = self.start("tts", text="移出等待")
            clone = self.start("clone", text="下一句", transcript="原话", refId=original)
            edit = self.start("edit", sourceId=original, speed=90, text="音频原话")
            state = self.post("state")
            self.assertEqual([i["id"] for i in state["queue"]], [active, waiting, clone, edit])
            self.assertEqual(state["job"], active)
            with self.assertRaisesRegex(ValueError, "任务已开始"):
                self.post("cancel", id=active, waiting=True)
            self.post("cancel", id=waiting, waiting=True)
            with self.assertRaisesRegex(ValueError, "当前任务"):
                self.post("delete", id=original)
            with self.assertRaisesRegex(ValueError, "当前任务"):
                self.start("asr", id=original)
            self.post("cancel", id=active)
        completed = self.finished()["recent"]
        self.assertEqual([(i["id"], i["state"]) for i in completed],
                         [(edit, "ok"), (clone, "ok"), (active, "cancelled"), (waiting, "cancelled")])
        self.assertEqual(len(self.post("state")["takes"]), len(state["takes"])+2)
        with workspace.lock:
            asr = self.start("asr", id=original)
            with self.assertRaisesRegex(ValueError, "当前任务"):
                self.start("tts", text="不应提交")
        self.assertEqual(self.finished()["recent"], completed)
        self.assertEqual(self.post("job", id=asr)["state"], "transcribed")

    @patch("dev_preview.dots_ready", return_value=True)
    @patch("dev_preview.fire_ready", return_value=True)
    @patch("dev_preview.MeanFlow")
    def test_fifo_snapshot_reload_and_error(self, engine, *_):
        workspace = self.workspace(Workspace)
        output = []
        def load(cli, path, threads, env, load_id):
            model = Mock(load_id=load_id, threads=threads, process=None)
            def speak(line, ref, transcript, seed, target):
                output.append((line, seed))
                shutil.copyfile(SPEAKERS/"0.wav", target)
            model.synthesize.side_effect = speak
            return model
        engine.side_effect = load
        with self.assertLogs(LOG, "ERROR"), patch.object(workspace, "run_command", side_effect=ValueError("模拟失败")):
            with workspace.lock:
                session = self.start("load")
                first = self.start("tts", text="一", loadId=session)
                tuning = {"seed": 2}
                second = self.start("tts", text="二", autoLoad=True, tuning=tuning)
                fail = self.start("design", text="三", description="失败")
                third = self.start("tts", text="四", autoLoad=True)
                tuning.update(seed=11, mfThreads=2)
                fourth = self.start("tts", text="五", autoLoad=True, tuning=tuning)
            result = self.finished()
        self.assertEqual([i["id"] for i in result["recent"]], [fourth, third, fail, second, first])
        self.assertEqual(output, [("一", "1234"), ("二", "2"), ("四", "1234"), ("五", "11")])
        self.assertEqual(engine.call_count, 3)
        self.assertEqual(result["loadId"], fourth)
        self.assertEqual(self.post("state")["loadId"], fourth)
        self.assertEqual(self.post("job", id=fail)["state"], "error")
        self.assertEqual(self.post("job", id=session)["state"], "loaded")

    @patch("dev_preview.dots_ready", return_value=True)
    @patch("dev_preview.MeanFlow")
    def test_cancel_running_waits_for_release(self, engine, *_):
        workspace = self.workspace(Workspace)
        started, killed = threading.Event(), threading.Event()
        process = Mock()
        process.poll.return_value = None
        process.kill.side_effect = killed.set
        def block(*args):
            started.set()
            killed.wait(3)
            raise InterruptedError()
        workspace.meanflow = Mock(load_id="current", threads="4", process=process)
        workspace.meanflow.synthesize.side_effect = block
        released = workspace.meanflow.close
        def reload(cli, path, threads, env, load_id):
            released.assert_called_once()
            model = Mock(load_id=load_id, threads=threads, process=None)
            model.synthesize.side_effect = lambda *args: shutil.copyfile(SPEAKERS/"0.wav", args[-1])
            return model
        engine.side_effect = reload
        first = self.start("tts", text="进行中", autoLoad=True)
        self.assertTrue(started.wait(2))
        second = self.start("tts", text="等待中", autoLoad=True)
        self.post("cancel", id=first)
        self.assertEqual([(j["id"],j["state"]) for j in self.finished()["recent"]],
                         [(second, "ok"), (first, "cancelled")])
        process.kill.assert_called_once()


if __name__ == "__main__":
    unittest.main()
