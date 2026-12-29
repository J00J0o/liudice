"""Optional phone launcher for browsers that do not run HTML file attachments.
Only the five game assets and service worker are served, only on this device.
No dependencies, shell invocation, remote software or network access required.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import webbrowser
import threading

ROOT = Path(__file__).resolve().parent
IP = "127.0.0.1"
PORT = 18742
URL = f"http://{IP}:{PORT}/"
TYPES = {
    "index.html": "text/html; charset=utf-8",
    "sw.js": "application/javascript; charset=utf-8",
    "saloon.webmanifest": "application/manifest+json",
    "saloon-180.png": "image/png",
    "saloon-192.png": "image/png",
    "saloon-512.png": "image/png"
}

class GamePage(BaseHTTPRequestHandler):
    def do_GET(self):
        host = self.headers.get("Host","")
        name = urlsplit(self.path).path[1:] or "index.html"
        if host not in (f"{IP}:{PORT}", f"localhost:{PORT}") or name not in TYPES:
            self.send_error(404)
            return
        try:
            data = (ROOT / name).read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", TYPES[name])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command == "GET":
            self.wfile.write(data)
    do_HEAD = do_GET

def open_game():
    try:
        webbrowser.open(URL)
    except Exception:
        pass

def main():
    if not all((ROOT/name).is_file() for name in TYPES):
        print("请先完整解压，将启动器和游戏文件保留在同一个文件夹。")
        return
    try:
        server = ThreadingHTTPServer((IP, PORT), GamePage)
    except OSError:
        print("本机端口已使用。如果游戏已启动，直接打开", URL)
        return
    print("落日骰馆 · 在这部手机的浏览器打开", URL, flush=True)
    print("只供本机读取游戏。游戏配对请使用房间里的邀请二维码。", flush=True)
    print("要退出启动器可停止脚本。", flush=True)
    threading.Timer(.5,open_game).start()
    try:
        with server:
            server.serve_forever()
    except KeyboardInterrupt:
        pass
if __name__ == "__main__":
    main()

