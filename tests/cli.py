# SPDX-License-Identifier: Apache-2.0
"""Exercise the installed executable as an agent would. No hardware or user state."""
from contextlib import contextmanager
import json
from concurrent.futures import ThreadPoolExecutor
import pathlib
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from release import platform_release


@contextmanager
def server_process(exe, state, timeout):
    # A broken launcher can stay alive without printing a startup record.
    with subprocess.Popen([exe, "--json", "--state", state, "serve"], stdout=subprocess.PIPE) as server, \
            ThreadPoolExecutor(max_workers=1) as reader:
        try:
            line = reader.submit(server.stdout.readline, 65536).result(timeout=timeout)
            if not line:
                raise RuntimeError("Desktop server exited before announcing its URL")
            yield json.loads(line)
        finally:
            if server.poll() is None:
                server.terminate()
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait(timeout=5)


@contextmanager
def running_server(exe, state, timeout=10):
    # Parallel checkouts can overlap briefly. Never connect to the other process.
    deadline = time.monotonic() + timeout
    while True:
        with server_process(exe, state, deadline - time.monotonic()) as startup:
            if startup.get("ok") is True:
                url = startup["result"]["url"]
                if url != "http://127.0.0.1:43167/":
                    raise RuntimeError("Expected the desktop server on loopback port 43167")
                yield url
                return
            error = startup.get("error", "")
            if not (error.startswith("Unable to bind 127.0.0.1:43167:")
                    and error.endswith(("(os error 48)", "(os error 98)", "(os error 10048)"))):
                raise RuntimeError("Desktop server failed to start")
        if time.monotonic() + 0.2 >= deadline:
            raise RuntimeError("Loopback port 43167 is already in use")
        time.sleep(0.2)


def verify_windows_icon(exe):
    # Ask the same Windows shell API that provides the large and small Explorer icons.
    from ctypes import byref, c_void_p, c_wchar_p, windll
    for index in (0, 1):
        large, small = c_void_p(), c_void_p()
        count = windll.shell32.ExtractIconExW(c_wchar_p(exe), index, byref(large), byref(small), 1)
        try:
            assert count > 0 and large.value and small.value, "Missing Windows application icon"
        finally:
            for handle in (large, small):
                if handle.value:
                    windll.user32.DestroyIcon(handle)


def verify(exe):
    if not __debug__:
        raise SystemExit("CLI checks require Python assertions. Disable Python optimization.")
    if sys.platform == "win32":
        verify_windows_icon(exe)
    with tempfile.TemporaryDirectory() as tmp:
        state = pathlib.Path(tmp) / "测试 studio.json"
        count = 0
        def call(*args, fail=False, session=state):
            nonlocal count
            result = subprocess.run([exe, "--json", "--state", session, *args],
                                    capture_output=True, timeout=10, encoding="utf-8")
            count += 1
            assert result.returncode == (2 if fail else 0), (args, result)
            assert not result.stderr, result.stderr
            data = json.loads(result.stdout)
            assert data["ok"] is (not fail), (args, data)
            if fail:
                assert isinstance(data.get("error"), str) and data["error"] and "result" not in data
            else:
                assert "result" in data and "error" not in data
            return data.get("result")
        assert call("version") == platform_release().version
        # Disposable sessions cannot persist changes or overwrite a damaged studio.
        initial = call("group", "A", session=":memory:")
        assert call("group", "A", "manual=21", session=":memory:")["manual"] == 21
        assert call("group", "A", session=":memory:") == initial
        damaged = pathlib.Path(tmp) / "truncated.json"
        damaged.write_bytes(b'{"state":')
        call("status", session=damaged, fail=True)
        call("group", "A", "manual=55", session=damaged, fail=True)
        assert damaged.read_bytes() == b'{"state":'
        directory = pathlib.Path(tmp) / "directory"
        directory.mkdir()
        call("group", "A", "manual=55", session=directory, fail=True)
        assert call("group", "A") == initial
        call("group", "A", "manual=50000000", fail=True)
        assert call("group", "A") == initial
        assert call("devices") == []
        assert call("mock", "devices")[0]["id"] == "mock"
        assert call("panel", "decode", "F0BE080102010A01282B048B")["cct"] == 43
        assert call("panel", "decode", "F0BE080102020A01342A023A")["dim"] == 52
        call("panel", "decode", "F0BE", fail=True)
        def direct(*args, fail=False):
            return call("direct", "123456", "1", "7", *args, fail=fail)
        assert direct("pair")["packets"] == ["13FF4E007F6D3F650705FFFFFFFE101234560100"]
        assert direct("dim", "5") == {"status":"encoded","packets":["13FF4E007F6D3F65070512345601430001000500"],"nextSequence":8}
        assert direct("cct", "4600")["packets"] == ["13FF4E007F6D3F65070512345601460001320000"]
        assert direct("follow","10","F0BE080102010A01282B048B") == direct("cct", "4300")
        assert direct("follow","A","F0BE080102020A01342A023A") == direct("dim", "52")
        assert direct("follow","10","F0BE080102030A000541016C") == direct("off")
        assert direct("follow","11","F0BE080102010A01052E0712") == {"status":"ignored","packets":[],"nextSequence":7}
        wrap = call("direct","123456","1","255","follow","10","F0BE080102010A01052E0712")
        assert [int(p[16:18],16) for p in wrap["packets"]] == [255,0,1]
        assert [p[28:30] for p in wrap["packets"]] == ["41","46","43"] and wrap["nextSequence"] == 2
        direct("follow","10","F0BE",fail=True)
        direct("follow","10","F0BE080102020A01342A023B",fail=True)
        direct("dim","101",fail=True)
        direct("cct","46",fail=True)
        call("direct","1234","1","7","on",fail=True)
        call("--live","direct","dim","5",fail=True)
        settings = call("status")["settings"]
        assert settings["modeling"] and not settings["overdrive"] and not settings["low"]
        assert settings["ttl"] == "standard"
        call("dim", "5", fail=True)
        call("settings", "low=on", "overdrive=on", "continuous=on", "ttl=directEV")
        assert call("group", "A", "manual=100")["manual"] == 100
        assert call("group", "B", "manual=-9", "enabled=off")["manual"] == -9
        call("settings", "low=off", "overdrive=off")
        assert call("group", "A")["manual"] == 80
        b = call("group", "B")
        assert b["manual"] == 0 and not b["enabled"]
        call("group", "1", fail=True)
        assert call("shot", "A", "standard=22", "direct=3", "fec=-100")["energy"] == 0
        assert call("shot", "A", "direct=240", "fec=16")["energy"] == 255
        assert call("shot", "A", "direct=160", "fec=16", "applied=on")["energy"] == 160
        assert call("shot", "A")["path"] == "none"
        call("shot", "A", "phase=preflash", "direct=192")
        call("shot", "A", "phase=cancel", "direct=192")
        assert call("tcm", "A")["manual"] == 40
        call("tcm", "B", fail=True)
        call("settings", "standardOnly=on")
        assert call("shot", "B", "standard=152", "direct=0")["path"] == "standard"
        for scope, crc in [("include", "D5"), ("exclude", "75")]:
            flags = ["--scope", scope]
            # Same synthetic B1 as the Swift reference, with unknown raw fields.
            raw = "80FF0200F0FE"
            packet = "F0B106" + raw + crc
            assert call(*flags, "frame", "encode", "B1", raw)["frame"] == packet
            assert call(*flags, "frame", "decode", packet)["info"] == {
                "targetMask": 128, "chGrp": 255, "powerOn": 2, "dim": 0, "cct": 240, "mode": 254}
            call(*flags, "frame", "encode", "B1", "00"*256 + raw, fail=True)
            frame = call(*flags, "frame", "encode", "B1", "010001281E00")["frame"]
            assert call(*flags, "frame", "decode", frame)["payload"] == "010001281E00"
            assert call(*flags, "frame", "loop", frame)["frame"] == "F0B1"
            call(*flags, "frame", "decode", frame[:-2]+"FF", fail=True)
            call(*flags, "frame", "encode", "BA", "00"*13, fail=True)
        for cmd in ["B8", "B9", "BA"]:
            call("frame", "decode", "F0"+cmd, fail=True)
        for cct, frame in [(46, "F0B106400A01052E0132"), (65, "F0B106400A0105410170")]:
            assert call("--scope", "include", "frame", "decode", frame)["info"] == {
                "targetMask": 64, "chGrp": 10, "powerOn": 1, "dim": 5, "cct": cct, "mode": 1}
            call("--scope", "exclude", "frame", "decode", frame, fail=True)
        call("serial", "COM1", "F0B1", fail=True)
        assert call("light", "on=on", "mask=2", "gid=4")["rx"]["ack"]
        call("dim", "40")
        call("cct", "50")
        assert call("mock", "status")["light"] == "020401283200"
        call("hsi", "hue=256", "sat=80")
        assert call("fx", "fx=3", "variant=8")["rx"]["frame"] == "F0B2"
        assert call("mock", "status")["color"] == "000150030800"
        call("timeline", "add", "ms=7", fail=True)
        assert call("timeline", "add", "ms=500", "fade=on")["rx"]["frame"] == "F0B3"
        call("timeline", "play")
        assert call("mock", "query")["rx"]["payload"][8:10] == "01"
        call("timeline", "pause")
        call("timeline", "stop")
        first = call("preset", "save", "Look 1")
        second = call("preset", "save", "Look 1")
        call("preset", "confirm", first["token"], fail=True)
        assert not call("preset", "list")
        call("preset", "confirm", second["token"])
        call("timeline", "remove", "0")
        call("dim", "60")
        assert call("preset", "load", "Look 1")["light"]["dim"] == 40
        assert len(call("timeline", "list")) == 1
        call("preset", "delete", "Look 1")
        call("preset", "cancel")
        assert "Look 1" in call("preset", "list")
        token = call("preset", "delete", "Look 1")["token"]
        call("preset", "confirm", token)
        assert not call("preset", "list")
        call("dim", "256", fail=True)
        assert call("status")["light"]["dim"] == 40
        assert call("mock", "reset", "confirm")["settings"] == settings
        with ThreadPoolExecutor(max_workers=4) as pool:
            def change(i):
                return call("group", "ABCDEF"[i], "manual="+str(15+i))
            assert [v["manual"] for v in pool.map(change, range(6))] == list(range(15,21))
        assert [call("status")["groups"][k]["manual"] for k in "ABCDEF"] == list(range(15,21))
        call("--live", "bridge", "query", fail=True)
        call("profile", "C", "010203")
        call("profile", "Legacy", "010203", fail=True)
        for index in range(16):
            if index==0:
                call("settings","continuous=on")
            call("timeline", "add", "ms=5")
        call("timeline", "add", "ms=5", fail=True)
        call("mock","reset","confirm")
        with running_server(exe, state) as url:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            # Desktop replaces the deferred scripts with a single ordered bundle.
            scripts = ["engine.js", "core.js", "wire.js", "transport.js", "legal.js", "session.js", "ui.js"]
            for page in ["", "client.js", "appearance.js", "style.css", *scripts]:
                with opener.open(url+page, timeout=4) as resp:
                    payload = resp.read()
                    assert resp.status == 200 and len(payload) > 300, page
                    if not page:
                        assert payload.count(b'src="client.js"') == 1
                        assert all(f'src="{name}"'.encode() not in payload for name in scripts)
                    elif page == "client.js":
                        offset = 0
                        for name in scripts:
                            source = (ROOT / "App/web" / name).read_bytes()
                            offset = payload.index(source, offset) + len(source)
                    else:
                        assert payload == (ROOT / "App/web" / page).read_bytes(), page
            for page in ["lumasync.svg", "lumasync-dark.svg", "lumasync-mono.svg", "lumasync-mask.svg", "favicon.ico", "fixtures.svg"]:
                with opener.open(url+page, timeout=4) as resp:
                    assert resp.headers.get_content_type() == "image/svg+xml"
                    assert resp.read() == (pathlib.Path(__file__).resolve().parents[1] / "App/web" /
                                           ("lumasync.svg" if page == "favicon.ico" else page)).read_bytes()
            for scheme, suffix in [("light", ""), ("dark", "-dark")]:
                with opener.open(url + scheme + ".webmanifest", timeout=4) as resp:
                    assert resp.headers.get_content_type() == "application/manifest+json"
                    manifest = json.load(resp)
                    assert manifest["id"] == manifest["start_url"] == "/"
                    assert [item["src"] for item in manifest["icons"]] == [
                        f"lumasync{suffix}.svg", "lumasync-mask.svg"]
            for index, mode in enumerate(["auto", "light", "dark", "invalid"]):
                request = urllib.request.Request(url + "appearance", mode.encode(),
                    {"Origin": url.rstrip("/"), "X-LumaSync": "1"})
                with opener.open(request, timeout=4) as resp:
                    result = json.load(resp)
                    assert result["ok"] == (mode != "invalid")
                    if result["ok"]:
                        assert result["result"] == index
            def ui(**body):
                req = urllib.request.Request(url+"session",json.dumps(body).encode(),
                    {"Origin":url.rstrip("/"),"X-LumaSync":"1","Content-Type":"application/json"})
                with opener.open(req,timeout=5) as resp:
                    return json.load(resp)
            current = ui()["result"]
            call("group", "B", "manual=10")
            edit = {"path":["groups","A","manual"],"before":30,"after":22}
            snap = ui(since=current["revision"],changes=[edit])["result"]
            assert snap["state"]["groups"]["B"]["manual"] == 10
            assert call("group","A")["manual"] == 22
            call("group","A","manual=42")
            rejected = ui(changes=[edit])
            assert not rejected["ok"] and "Conflict" in rejected["error"]
            assert call("group","A")["manual"] == 42
            # A synthetic UI claims the connection. No physical port is opened.
            link = {"owner":"12"*16,"scope":"exclude"}
            assert ui(**link)["ok"]
            assert call("devices") == [{"id":"live","protocol":"SerialBridgeV1"}]
            call("--live","direct","dim","5",fail=True)
            queued = call("--live","bridge","query")
            assert queued["status"] == "queued"
            delivery = ui(**link)["result"]["delivery"]
            assert delivery["id"] == queued["id"]
            assert ui(**link)["result"]["delivery"] is None
            reply = call("--scope","exclude","frame","loop",delivery["tx"])
            receipt={"status":"acknowledged","response":reply["frame"],"id":delivery["id"]}
            assert ui(**link, receipt=receipt)["ok"]
            assert call("bridge","status")["last"]["status"] == "acknowledged"
            assert ui(**link,release=True)["ok"]
            assert not call("bridge","status")["ready"]
            # Automatic discovery uses the observed one-byte query in both clients.
            known = {"owner":"34"*16, "scope":"include", "detected":True}
            assert ui(**known)["ok"]
            assert call("--live","bridge","query")["tx"] == "F0B60100D8"
            query = ui(**known)["result"]["delivery"]
            receipt = {"status":"acknowledged","response":"F0B6","id":query["id"]}
            assert not ui(**known,receipt=receipt)["ok"]
            receipt["response"] = "F0B90C0207400001000001000A020345"
            assert ui(**known,receipt=receipt)["ok"]
            assert ui(**known, release=True)["ok"]
            assert call("devices") == []
            publisher = {"owner":"56"*16,"direct":True}
            assert ui(**publisher)["ok"]
            assert call("devices") == [{"id":"live","protocol":"ProfileE"}]
            call("--live","bridge","query",fail=True)
            call("--live","direct","pair",fail=True)
            revision = ui()["result"]["revision"]
            assert ui(reserve={"seed":255})["result"]["seq"] == 255
            assert ui(reserve={"seed":255})["result"]["seq"] == 0
            assert ui()["result"]["revision"] == revision
            for command,expected in [(("dim","5"),{"command":"dim","value":5}),
                                     (("cct","4600"),{"command":"temperature","value":4600}),
                                     (("on",),{"command":"on"}),(("off",),{"command":"off"})]:
                tx=call("--live","direct",*command)
                assert tx["status"]=="queued" and tx["intent"]==expected and "tx" not in tx
                item=ui(**publisher)["result"]["delivery"]
                assert item["id"]==tx["id"]
                ticket = {"owner":publisher["owner"], "id":item["id"]}
                assert not ui(reserve={"seed":4,"ticket":dict(ticket, owner=known["owner"])})["ok"]
                reserved = ui(reserve={"seed":4,"ticket":ticket})["result"]
                assert 0 < reserved["expiresAt"] <= item["expiresAt"]
                assert ui(**publisher)["result"]["delivery"] is None
                assert not ui(**publisher,receipt={"id":tx["id"],"status":"acknowledged","response":"F0B1"})["ok"]
                assert ui(**publisher,receipt={"id":tx["id"],"status":"advertised"})["ok"]
                assert call("bridge","status")["last"]["status"] == "advertised"
                assert not ui(reserve={"seed":4,"ticket":ticket})["ok"]
            assert ui(**known, release=True)["ok"]
            assert call("bridge","status")["direct"]
            call("--live","direct","off")
            late = ui(**publisher)["result"]["delivery"]
            assert ui(**publisher,release=True)["ok"]
            assert ui(owner="ab"*16,direct=True)["ok"]
            stale = {"owner":publisher["owner"],"id":late["id"]}
            assert not ui(reserve={"seed":4,"ticket":stale})["ok"]
            assert call("bridge","status")["last"]["status"] == "unknown"
            publisher = {"owner":"ab"*16,"direct":True}
            call("--live","direct","on")
            assert ui(**publisher,release=True)["ok"]
            assert call("bridge","status")["last"]["status"] == "expired"
            assert call("devices")==[]
            print(json.dumps({"checks":count,"mock":"passed","cli":"passed",
                              "desktop":"concurrency, conflict, shared device, telemetry and assets passed"}))

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 tests/cli.py EXECUTABLE")
    verify(str(pathlib.Path(sys.argv[1]).resolve()))
