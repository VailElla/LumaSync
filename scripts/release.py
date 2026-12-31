# SPDX-License-Identifier: Apache-2.0
"""Shared release identity and checks for the files shipped to users."""
import argparse
from contextlib import ExitStack
from dataclasses import dataclass
import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ANDROID = "{http://schemas.android.com/apk/res/android}"
GENERATED_WEB_FILES = {"engine.js", "legal.js"}
# Both native shells copy the entire web directory, including untracked files.
WEB_FILES = GENERATED_WEB_FILES | {
    "index.html", "appearance.js", "core.js", "follow.js",
    "session.js", "style.css", "transport.js", "ui.js", "wire.js", "fixtures.svg",
    "lumasync.svg", "lumasync-dark.svg", "lumasync-mono.svg", "lumasync-mask.svg",
    "light.webmanifest", "dark.webmanifest",
}


@dataclass(frozen=True)
class Release:
    version: str
    build: str
    identifier: str


def platform_release(root=ROOT):
    config = (root / "App/apple/App.xcconfig").read_text(encoding="utf-8")
    lines = [line.partition("//")[0].strip() for line in config.splitlines()]

    def setting(name):
        # Count declarations before parsing their values. A conditional or
        # empty override can change Xcode's result for just one platform.
        declarations = [line for line in lines if re.match(rf"{name}\b", line)]
        if len(declarations) == 1:
            value = re.fullmatch(rf"{name}\s*=\s*(\S+)", declarations[0])
            if value:
                return value[1]
        raise ValueError(f"App.xcconfig needs exactly one unconditional {name}")

    apple = Release(setting("MARKETING_VERSION"), setting("CURRENT_PROJECT_VERSION"),
                    setting("PRODUCT_BUNDLE_IDENTIFIER"))
    if not re.fullmatch(r"[1-9][0-9]{0,9}", apple.build) or int(apple.build) > 2100000000:
        raise ValueError("Invalid CURRENT_PROJECT_VERSION / Android versionCode")
    manifest = ET.parse(root / "App/android/AndroidManifest.xml").getroot()
    android = Release(manifest.get(ANDROID + "versionName"), manifest.get(ANDROID + "versionCode"),
                      manifest.get("package"))
    if android != apple:
        raise ValueError(f"Release mismatch in AndroidManifest.xml {android} and App.xcconfig {apple}")
    return apple


def metadata(*, root=ROOT, env=None):
    # --no-deps skips lockfile validation even when --locked is specified.
    command = ["cargo", "metadata", "--format-version", "1", "--locked"]
    try:
        data = subprocess.check_output(command, cwd=root / "rust", env=env)
    except FileNotFoundError as error:
        raise SystemExit("Install Rust and put cargo on PATH before checking the release.") from error
    packages = json.loads(data)["packages"]
    release = platform_release(root)
    local = [p for p in packages if p["source"] is None]
    if len(local) != 1 or local[0]["name"] != "lumasync":
        raise ValueError("Review required for unexpected local Cargo package")
    if local[0]["version"] != release.version:
        raise ValueError(f"Cargo.toml version must match platform version {release.version}")
    return release, packages


def check_web(folder, *, generating=False):
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError(f"Expected a regular asset directory at {folder}")
    present = {p.name for p in folder.iterdir()}
    optional = GENERATED_WEB_FILES if generating else set()
    if present | optional != WEB_FILES:
        raise ValueError(f"Missing or unexpected offline assets in {folder}")
    for name in present:
        path = folder / name
        if path.is_symlink() or not path.is_file() or (name not in optional and not path.stat().st_size):
            raise ValueError(f"Invalid offline asset {name}")


def publish(folder, sources, *, verify=None):
    """Replace staged files by name and undo earlier replacements on failure."""
    if not sources or len({source.name for source in sources}) != len(sources):
        raise ValueError("Expected distinct staged filenames")
    for source in sources:
        if source.is_symlink() or not source.is_file() or not source.stat().st_size:
            raise ValueError(f"Invalid staged file {source.name}")
        target = folder / source.name
        if target.is_symlink() or (target.exists() and not target.is_file()):
            raise ValueError(f"Invalid output {source.name}")

    with TemporaryDirectory(dir=sources[0].parent) as backup, ExitStack() as rollback:
        for source in sources:
            target = folder / source.name
            # The final rename needs no backup unless a post-check can still fail.
            if source == sources[-1] and verify is None:
                source.replace(target)
                break
            previous = Path(backup) / source.name
            if target.exists():
                shutil.copy2(target, previous)
            source.replace(target)
            if previous.exists():
                rollback.callback(previous.replace, target)
            else:
                rollback.callback(target.unlink)
        if verify is not None:
            verify(folder)
        rollback.pop_all()


def check_apple(app, release, *, mac=False, root=ROOT):
    contents = app / "Contents" if mac else app
    with (contents / "Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    actual = Release(info.get("CFBundleShortVersionString"), info.get("CFBundleVersion"),
                     info.get("CFBundleIdentifier"))
    if actual != release:
        raise ValueError(f"Unexpected release in {contents}/Info.plist: {actual}")
    folder = (contents / "Resources" if mac else contents) / "web"
    check_web(folder)
    for name in WEB_FILES:
        if (folder / name).read_bytes() != (root / "App/web" / name).read_bytes():
            raise ValueError(f"Stale {app.name} asset {name}")


def check_android(apk, badging, release, root=ROOT):
    package = re.search(r"^package: (.+)$", badging, re.M)
    fields = dict(re.findall(r"(\w+)='([^']*)'", package[1])) if package else {}
    actual = Release(fields.get("versionName"), fields.get("versionCode"), fields.get("name"))
    if actual != release:
        raise ValueError(f"Unexpected APK release: {actual}")
    if not re.search(r"^sdkVersion:'26'$", badging, re.M) or not re.search(r"^targetSdkVersion:'35'$", badging, re.M):
        raise ValueError("Expected APK minimum SDK 26 and target SDK 35")
    if "'android.permission.INTERNET'" in badging:
        raise ValueError("Unexpected Internet permission in offline APK")
    with zipfile.ZipFile(apk) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)) or not archive.read("classes.dex").startswith(b"dex\n"):
            raise ValueError("Duplicate APK entries or invalid classes.dex")
        if {n[7:] for n in names if n.startswith("assets/")} != WEB_FILES:
            raise ValueError("Missing or unexpected APK assets")
        for name in WEB_FILES:
            if archive.read("assets/" + name) != (root / "App/web" / name).read_bytes():
                raise ValueError(f"Stale APK asset {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    targets = parser.add_mutually_exclusive_group(required=True)
    targets.add_argument("--apple", nargs=2, type=Path, metavar=("MAC_APP", "IOS_APP"))
    targets.add_argument("--android", nargs=2, type=Path, metavar=("APK", "AAPT"))
    targets.add_argument("--publish", nargs="+", type=Path, metavar="PATH",
                         help="Output directory followed by verified staged files")
    args = parser.parse_args()
    if args.publish:
        publish(args.publish[0], args.publish[1:])
        raise SystemExit(0)
    expected = platform_release()
    if args.apple:
        mac_app, ios_app = args.apple
        check_apple(mac_app, expected, mac=True)
        check_apple(ios_app, expected)
        launcher = mac_app / "Contents/MacOS/LumaSync"
        version = subprocess.check_output([launcher, "--json", "--state", ":memory:", "version"], timeout=15)
        if json.loads(version) != {"ok": True, "result": expected.version}:
            raise SystemExit("Bundled launcher version mismatch")
    else:
        package, aapt = args.android
        output = subprocess.check_output([aapt, "dump", "badging", package], encoding="utf-8")
        check_android(package, output, expected)
    print(f"Verified {expected.identifier} {expected.version} ({expected.build})")
