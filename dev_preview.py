"""Serve the screenshots rendered by the native Android UI smoke test."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


SCREENS = Path(__file__).resolve().parent / "app" / "build" / "screens"
PAGES = {"first": "配音", "compose": "配音示例", "empty": "作品", "models": "模型"}
WIDTHS = {"780": "常规屏", "640": "小屏"}
CSS = """
:root{color-scheme:dark} body{background:#131920;color:#eff4fc;font:16px system-ui;margin:0}
header,main{max-width:900px;margin:auto;padding:16px} h1{font-size:24px;margin:0 0 8px}
p{color:#b3c2d3;line-height:1.5} nav{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
a{color:#c8dbff;text-decoration:none;border:1px solid #465569;padding:8px 12px;border-radius:8px}
a[aria-current]{background:#213f38;color:#a5f2cc} a:focus-visible{outline:2px solid #96b9ff}
figure{margin:0 auto;padding:7px;border:1px solid #465569;border-radius:24px;background:#1e2833}
img{display:block;width:100%;border-radius:17px} .regular{max-width:390px}.small{max-width:320px}
"""


def nav(options, active, query):
    return "".join(
        f'<a href="{query(key)}"{(" aria-current=true" if key == active else "")}>{label}</a>'
        for key, label in options.items()
    )


class Preview(BaseHTTPRequestHandler):
    def send_content(self, content_type, payload, status=200, cache="no-store"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'self'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.headers.get("Host") != "127.0.0.1:17894":
            self.send_error(400)
            return
        url = urlsplit(self.path)
        if url.path == "/preview.css":
            self.send_content("text/css; charset=utf-8", CSS.encode())
            return
        if url.path == "/screen.png":
            params = parse_qs(url.query)
            page = params.get("page", ["first"])[0]
            width = params.get("width", ["780"])[0]
            if page not in PAGES or width not in WIDTHS:
                self.send_error(404)
                return
            try:
                image = (SCREENS / f"{page}-{width}.png").read_bytes()
            except OSError:
                self.send_content("text/plain; charset=utf-8", "请先运行原生界面测试生成截图。".encode(), 503)
                return
            self.send_content("image/png", image)
            return
        if url.path != "/":
            self.send_error(404)
            return
        params = parse_qs(url.query)
        page = params.get("page", ["first"])[0]
        page = page if page in PAGES else "first"
        width = params.get("width", ["780"])[0]
        width = width if width in WIDTHS else "780"
        page_nav = nav(PAGES, page, lambda p: f"/?page={p}&amp;width={width}")
        width_nav = nav(WIDTHS, width, lambda w: f"/?page={page}&amp;width={w}")
        size = "regular" if width == "780" else "small"
        html = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>即声配音手机开发页</title><link rel="stylesheet" href="/preview.css">
<header><h1>即声配音手机开发页</h1>
<p>原生 Android 界面截图。可切换页面和屏幕尺寸，适合查看与标注。</p>
<nav aria-label="页面">{page_nav}</nav><nav aria-label="尺寸">{width_nav}</nav></header>
<main><figure class="{size}"><img src="/screen.png?page={page}&amp;width={width}" alt="{PAGES[page]} · {WIDTHS[width]}"></figure></main></html>"""
        self.send_content("text/html; charset=utf-8", html.encode())


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 17894), Preview) as server:
        print("http://127.0.0.1:17894/", flush=True)
        server.serve_forever()
