"""Package Windows x64 or the two-architecture macOS command-line helper."""
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile
import assets

root = assets.root
target = sys.argv[1]
if target not in ("windows","darwin"):
    raise SystemExit("Choose windows or darwin")
out = root/".build"/target
out.mkdir(parents=True,exist_ok=True)
(out/"THIRD-PARTY.txt").write_text(assets.build(),encoding="utf-8")
for path in ["LICENSE","NOTICE","LEGAL.md"]:
    shutil.copyfile(root/path,out/path)

def build(triple,name):
    subprocess.run(["cargo","build","--release","--bin","lumasync","--locked","--target",triple],
                   cwd=assets.crate,env=assets.env,check=True)
    binary = "lumasync.exe" if "windows" in triple else "lumasync"
    shutil.copy2(assets.crate/"target"/triple/"release"/binary,out/name)

if target=="windows":
    triple = "x86_64-pc-windows-msvc" if sys.platform=="win32" else "x86_64-pc-windows-gnullvm"
    assets.env["RUSTFLAGS"] += " -Ctarget-feature=+crt-static"
    if triple.endswith("gnullvm"):
        assets.env["RUSTFLAGS"] += " -Clink-arg=-static"
    build(triple,"LumaSync.exe")
    (out/"START.txt").write_text(
        "LumaSync 0.1.0\nExtract the ZIP and run LumaSync.exe. Leave its terminal open while using the UI.\n"
        "Use a current browser supporting Web Bluetooth or Web Serial for hardware access.\n"
        "Offline simulator by default. Close the terminal or use Ctrl+C to stop the local server.\n"
        "Command line: LumaSync.exe --json help\n"
        "Guide: https://github.com/VailElla/LumaSync/blob/main/docs/CLI.md\n",encoding="utf-8")
    with zipfile.ZipFile(out/"LumaSync-Windows-x64.zip","w",zipfile.ZIP_DEFLATED) as archive:
        for name in ["LumaSync.exe","START.txt","LICENSE","NOTICE","LEGAL.md","THIRD-PARTY.txt"]:
            archive.write(out/name,name)
else:
    build("aarch64-apple-darwin","lumasync-arm64")
    build("x86_64-apple-darwin","lumasync-x64")
    subprocess.run(["lipo","-create","lumasync-arm64","lumasync-x64","-output","lumasync"],cwd=out,check=True)
    subprocess.run(["codesign","--force","--sign","-","lumasync"],cwd=out,check=True)
