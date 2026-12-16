"""One private CPU MeanFlow process for the development preview."""
import base64
from contextlib import closing
from http.client import HTTPConnection, HTTPException
import json
import socket
import subprocess
import time


class MeanFlow:
    def __init__(self, cli, model, threads, environment, load_id):
        self.load_id = load_id
        self.threads = threads
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        command = [str(cli.with_name("audiocpp_server.exe")),
                   "--host", "127.0.0.1", "--port", str(self.port), "--no-ui",
                   "--model", str(model), "--model-id", load_id, "--family", "dots_tts",
                   "--task", "tts", "--backend", "cpu", "--threads", threads,
                   "--session-option", "dots_tts.mem_saver=true", "--idle-unload-ms", "240000"]
        self.process = subprocess.Popen(command, cwd=cli.parent, env=environment,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def close(self):
        if self.process.poll() is None:
            self.process.kill()
            self.process.wait(timeout=5)

    def wait_ready(self):
        deadline = time.monotonic() + 300
        while self.process.poll() is None:
            if time.monotonic() >= deadline:
                raise ValueError("加载 MeanFlow 超时，请检查可用内存后重试")
            try:
                with closing(HTTPConnection("127.0.0.1", self.port, timeout=2)) as client:
                    client.request("GET", "/v1/models")
                    response = client.getresponse()
                    if response.status == 200:
                        models = json.loads(response.read())["data"]
                        if any(item["id"] == self.load_id and item["loaded"] for item in models):
                            return
            except (OSError, HTTPException):
                pass
            time.sleep(0.15)
        raise ValueError("加载 MeanFlow 失败，请检查本机引擎和可用内存")

    def synthesize(self, text, reference, transcript, seed, target):
        if self.process.poll() is not None:
            raise ValueError("模型已释放，请重新加载")
        payload = {"model": self.load_id, "input": text, "response_format": "wav",
                   "seed": int(seed), "max_tokens": 384, "text_chunk_size": len(text),
                   "voice_ref": {"type": "base64", "data": base64.b64encode(reference.read_bytes()).decode()}}
        if transcript:
            payload["reference_text"] = transcript
        with closing(HTTPConnection("127.0.0.1", self.port, timeout=900)) as client:
            client.request("POST", "/v1/audio/speech", json.dumps(payload), {"Content-Type": "application/json"})
            response = client.getresponse()
            if response.status != 200:
                raise ValueError(f"MeanFlow 合成失败（HTTP {response.status}），请检查输入和可用内存")
            target.write_bytes(response.read(64 * 1024 * 1024))
