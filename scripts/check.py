# SPDX-License-Identifier: Apache-2.0
"""Review the tracked publication surface, including all localized links."""
import hashlib
import json
import re
import subprocess
from xml.etree import ElementTree as ET

import icon
from release import GENERATED_WEB_FILES, ROOT, WEB_FILES, metadata

MANIFESTS = {"App/web/light.webmanifest", "App/web/dark.webmanifest"}
ARTWORK = {"App/web/fixtures.svg", "App/web/lumasync-mask.svg"} | {"App/web/" + name for name in icon.MASTERS.values()}
LATEST = "https://github.com/VailElla/LumaSync/releases/latest"

# Only these reviewed, metadata-free icon and browser contact sheets
# may be published as binary files.
REVIEWED_SHEETS = {
    "docs/visual-review.png": "971345f26272cd0e8b0d5123c9c2b23990f400ad738a5c0c0d5c0b05f0ec3fef",
    "docs/appearance-review.png": "5fa96b4c6b5f8af13e892b1b44deb72684bb08cdf595722d885d752f7ce0d345",
}

TEXT_SUFFIXES = {
    ".swift", ".h", ".md", ".yml", ".py", ".js", ".css", ".html", ".cs", ".csproj",
    ".sh", ".xml", ".java", ".plist", ".mjs", ".rs", ".toml", ".lock", ".pbxproj",
    ".xcscheme", ".entitlements", ".xcconfig",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_svg(name, body):
    for element in ET.fromstring(body).iter():
        require(element.tag.split("}")[-1] in {
            "svg", "title", "defs", "linearGradient", "radialGradient", "stop", "clipPath",
            "path", "g", "circle", "filter", "feDropShadow", "ellipse", "rect", "use",
        }, f"Unexpected SVG element in {name}")
        for key, value in element.attrib.items():
            attr = key.split("}")[-1].lower()
            require(not attr.startswith("on"), f"SVG event handler in {name}")
            if attr == "href":
                require(value.startswith("#"), f"External SVG link in {name}")
            if "url(" in value.lower():
                require(re.fullmatch(r"url\(#[a-zA-Z]+\)", value), f"External SVG reference in {name}")


def check_manifest(name, body):
    manifest = json.loads(body)
    primary = icon.MASTERS["dark" if name.endswith("/dark.webmanifest") else "light"]
    require(manifest.get("id") == manifest.get("start_url") == "/", f"Invalid app identity in {name}")
    require(manifest.get("icons") == [
        {"src": primary, "type": "image/svg+xml", "sizes": "any", "purpose": "any"},
        {"src": "lumasync-mask.svg", "type": "image/svg+xml", "sizes": "any", "purpose": "monochrome"},
    ], f"Unexpected icon list in {name}")


def check_page(page, body, pages, files, version):
    require(set(re.findall('href="(.*?)"', body)) == pages - {page}, f"Incorrect language links in {page}")
    require(body.count("<strong>") == 1, f"Incorrect current language in {page}")
    versions = re.findall(r"^\*\*([^*\n]+)\*\* · \[[^\]\n]+\]\(([^)\n]+)\)[ \t]*$", body, re.M)
    require(versions == [(version, LATEST)], f"Expected version {version} and latest release link in {page}")
    for target in re.findall(r"\]\((.*?)\)", body):
        require(target.startswith("https://") or target in files, f"Invalid link in {page}")


def main():
    icon.check_android()
    release, _ = metadata()
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
    files = set(tracked.decode("utf-8").rstrip("\0").split("\0"))
    expected = {"App/web/" + name for name in WEB_FILES - GENERATED_WEB_FILES}
    require({p for p in files if p.startswith("App/web/")} == expected, "Unexpected tracked web assets")
    require(REVIEWED_SHEETS.keys() <= files, "Missing reviewed contact sheet")
    for name in sorted(files):
        path = ROOT / name
        require(not path.is_symlink() and path.is_file(), f"Expected regular file {name}")
        if name in REVIEWED_SHEETS:
            require(hashlib.sha256(path.read_bytes()).hexdigest() == REVIEWED_SHEETS[name], name)
            continue
        require(name in ARTWORK or name in MANIFESTS or name == "scripts/requirements-icons.txt"
                or path.suffix in TEXT_SUFFIXES or path.name in {".gitignore", ".gitkeep", "NOTICE", "LICENSE"},
                f"Unexpected publication file {name}")
        body = path.read_text(encoding="utf-8")
        if name in ARTWORK:
            check_svg(name, body)
        if name in MANIFESTS:
            check_manifest(name, body)
        require("\0" not in body, f"Binary data in {name}")
        require(not re.search(r"/Use[r]s/[^/]+/|/Volum[e]s/[^/]+/|gh[pousr]_[a-zA-Z0-9]{30}|BEGIN [A-Z ]*PRIVATE KEY-----", body),
                f"Private path or credential in {name}")
    pages = {p for p in files if p.startswith("README") and p.endswith(".md")}
    # The old Simplified Chinese URL mirrors the default page for existing links.
    alias = "README.zh-CN.md"
    require({"README.md", "README.en.md", alias} <= pages, "Missing README")
    require((ROOT / alias).read_bytes() == (ROOT / "README.md").read_bytes(), f"Stale {alias}")
    pages.remove(alias)
    require(len(pages) == 10, "Expected 10 README languages")
    for page in pages:
        check_page(page, (ROOT / page).read_text(encoding="utf-8"), pages, files, release.version)
    print(f"Checked {len(files)} files for LumaSync {release.version} ({release.build})")


if __name__ == "__main__":
    main()
