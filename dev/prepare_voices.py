"""Rebuild the extra four-speaker tables from the original sherpa-onnx Kokoro v1.1 release."""
import hashlib
import sys
from pathlib import Path


def prepare(source):
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != "e64a5a581d8c2a350d848f51c3121657cd83aa07ed6109172177345874a7244c":
        raise ValueError("请选择 kokoro-int8-multi-lang-v1_1 原版 voices.bin")
    dest = Path(__file__).resolve().parents[1] / "app/src/main/assets/lite"
    stride = 510 * 256 * 4
    for index, ids in enumerate(((3, 4, 58, 59), (5, 6, 60, 61), (7, 8, 62, 63))):
        table = b"".join(raw[i * stride:(i + 1) * stride] for i in ids)
        if index == 0:
            if table != (dest / "voices.bin").read_bytes():
                raise ValueError("当前内置音色顺序与原始文件不匹配")
            continue
        path = dest / f"voices-{index}.bin"
        path.write_bytes(table)
        print(path.name, hashlib.sha256(table).hexdigest())


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
