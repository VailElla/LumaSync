"""Package Windows x64 or the two-architecture macOS command-line helper."""
from pathlib import Path
import hashlib
import os
import shutil
import subprocess
import sys
import zipfile
import assets
import icon

root = assets.root
target = sys.argv[1]
if target not in ("windows","darwin"):
    raise SystemExit("Choose windows or darwin")
out = root/".build"/target
out.mkdir(parents=True,exist_ok=True)
(out/"THIRD-PARTY.txt").write_text(assets.build(),encoding="utf-8")
for path in ["LICENSE","NOTICE","LEGAL.md"]:
    shutil.copyfile(root/path,out/path)

def windows_resource():
    artwork = out / "LumaSync.ico"
    icon.windows(artwork)
    dark = out / "LumaSync-dark.ico"
    icon.windows(dark, "dark")
    (out / "LumaSync.rc").write_text('1 ICON "LumaSync.ico"\n2 ICON "LumaSync-dark.ico"\n', encoding="ascii")
    # A changed filename tells Cargo to relink an otherwise unchanged executable.
    key = hashlib.sha256(artwork.read_bytes() + dark.read_bytes()).hexdigest()[:12]
    if sys.platform == "win32":
        compiler = shutil.which("rc.exe")
        if not compiler:
            kits = Path(os.environ["ProgramFiles(x86)"]) / "Windows Kits/10/bin"
            candidates = sorted(kits.glob("10.*/x64/rc.exe"))
            if not candidates:
                raise SystemExit("Install the Windows SDK resource compiler (rc.exe)")
            compiler = candidates[-1]
        resource = out / f"app-{key}.res"
        command = [compiler, "/nologo", "/fo", resource.name, "LumaSync.rc"]
    else:
        resource = out / f"app-{key}.o"
        command = ["x86_64-w64-mingw32-windres", "LumaSync.rc", "-O", "coff", "-o", resource.name]
    subprocess.run(command, cwd=out, check=True)
    return resource


def build(triple,name):
    command = ["cargo","rustc","--release","--bin","lumasync","--locked","--target",triple]
    if target == "windows":
        command.extend(["--", "-C", "link-arg=" + str(windows_resource())])
    subprocess.run(command, cwd=assets.crate,env=assets.env,check=True)
    binary = "lumasync.exe" if "windows" in triple else "lumasync"
    shutil.copy2(assets.crate/"target"/triple/"release"/binary,out/name)

if target=="windows":
    triple = "x86_64-pc-windows-msvc" if sys.platform=="win32" else "x86_64-pc-windows-gnullvm"
    assets.env["RUSTFLAGS"] += " -Ctarget-feature=+crt-static"
    if triple.endswith("gnullvm"):
        assets.env["RUSTFLAGS"] += " -Clink-arg=-static"
    build(triple,"LumaSync.exe")
    (out/"START.txt").write_text(
        "LumaSync 0.1.6\nExtract the ZIP and run LumaSync.exe. Leave its terminal open while using the UI.\n"
        "Choose Pair at power-on for direct control with a Bluetooth LE adapter. Enable the relay in Settings to forward commands from a nearby Apple device.\n"
        "For a handheld controller use a recent browser with Web Bluetooth support.\n"
        "The app starts disconnected. Choose Devices to find your lighting controller. Close the terminal or use Ctrl+C to stop the local server.\n"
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
