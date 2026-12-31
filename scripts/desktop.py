# SPDX-License-Identifier: Apache-2.0
"""Package Windows x64 or the two-architecture macOS command-line helper."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import os
import shutil
import subprocess
import sys
import zipfile
import assets
import icon

root = assets.root


def windows_resource(out):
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
            kits = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Windows Kits/10/bin"
            candidates = sorted(kits.glob("10.*/x64/rc.exe"))
            if not candidates:
                raise SystemExit("Install the Windows SDK resource compiler (rc.exe)")
            compiler = candidates[-1]
        resource = out / f"app-{key}.res"
        command = [compiler, "/nologo", "/fo", resource.name, "LumaSync.rc"]
    else:
        resource = out / f"app-{key}.o"
        compiler = shutil.which("x86_64-w64-mingw32-windres")
        if not compiler:
            raise SystemExit("Install LLVM-MinGW and add its bin directory to PATH")
        command = [compiler, "LumaSync.rc", "-O", "coff", "-o", resource.name]
    subprocess.run(command, cwd=out, check=True)
    return resource


def build(out, triple, name):
    command = ["cargo", "rustc", "--release", "--bin", "lumasync", "--locked", "--target", triple]
    flags = []
    if "windows" in triple:
        flags.append("-Ctarget-feature=+crt-static")
        if triple.endswith("gnullvm"):
            flags.append("-Clink-arg=-static")
        command.extend(["--", "-C", "link-arg=" + str(windows_resource(out))])
    subprocess.run(command, cwd=assets.crate, env=assets.cargo_env(*flags), check=True)
    binary = "lumasync.exe" if "windows" in triple else "lumasync"
    shutil.copy2(assets.crate / "target" / triple / "release" / binary, out / name)


def windows_zip(out, version):
    (out / "START.txt").write_text(
        f"LumaSync {version}\nExtract the ZIP and run LumaSync.exe. Leave its terminal open while using the UI.\n"
        "Choose Pair at power-on for direct control with a Bluetooth LE adapter. Enable the relay in Settings to forward commands from a nearby Apple device.\n"
        "For a handheld controller use a recent browser with Web Bluetooth support.\n"
        "The app starts disconnected. Choose Devices to find your lighting controller. Close the terminal or use Ctrl+C to stop the local server.\n"
        "Command line: LumaSync.exe --json help\n"
        "Guide: https://github.com/VailElla/LumaSync/blob/main/docs/CLI.md\n", encoding="utf-8")
    files = ["LumaSync.exe", "START.txt", "LICENSE", "NOTICE", "LEGAL.md", "THIRD-PARTY.txt"]
    with TemporaryDirectory(dir=out) as tmp:
        package = Path(tmp) / "LumaSync-Windows-x64.zip"
        with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
            for name in files:
                archive.write(out / name, name)
        with zipfile.ZipFile(package) as archive:
            if archive.namelist() != files or archive.testzip() or any(not entry.file_size for entry in archive.infolist()):
                raise ValueError("Incomplete Windows package")
        package.replace(out / package.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=("windows", "darwin"))
    target = parser.parse_args().target
    out = root / ".build" / target
    out.mkdir(parents=True, exist_ok=True)
    release, notices = assets.build(apple_icons=target == "darwin")
    (out / "THIRD-PARTY.txt").write_text(notices, encoding="utf-8")
    for path in ["LICENSE", "NOTICE", "LEGAL.md"]:
        shutil.copyfile(root / path, out / path)
    if target == "windows":
        triple = "x86_64-pc-windows-msvc" if sys.platform == "win32" else "x86_64-pc-windows-gnullvm"
        build(out, triple, "LumaSync.exe")
        windows_zip(out, release.version)
    else:
        build(out, "aarch64-apple-darwin", "lumasync-arm64")
        build(out, "x86_64-apple-darwin", "lumasync-x64")
        subprocess.run(["lipo", "-create", "lumasync-arm64", "lumasync-x64", "-output", "lumasync"],
                       cwd=out, check=True)
        subprocess.run(["codesign", "--force", "--sign", "-", "lumasync"], cwd=out, check=True)


if __name__ == "__main__":
    main()
