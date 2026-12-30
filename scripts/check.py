"""Review the tracked publication surface, including all localized links."""
import hashlib
import pathlib
import re
import subprocess
from xml.etree import ElementTree as ET

import icon

icon.check_android()
artwork = {"App/web/lumasync.svg", "App/web/fixtures.svg"}

# Only these reviewed, metadata-free simulator and desktop contact sheets
# may be published as binary files.
reviewed_sheets = {
    "docs/visual-review.png": "6bec858745bb0d030f9838c6d72c4df1fe5f9838df7a107ff8eba7fd9581e912",
    "docs/appearance-review.png": "2ff84fbbeb71219c012aa7ff6ba04a7827163d351aa9bd77b59cbb74fc5db627",
}

files = subprocess.check_output(["git", "ls-files", "-z"]).decode().strip("\0").split("\0")
for name in files:
    path = pathlib.Path(name)
    if name in reviewed_sheets:
        assert hashlib.sha256(path.read_bytes()).hexdigest() == reviewed_sheets[name], name
        continue
    assert name in artwork or name == "scripts/requirements-icons.txt" or path.suffix in {".swift", ".h", ".md", ".yml", ".py", ".js", ".css", ".html", ".cs",
                           ".csproj", ".sh", ".xml", ".java", ".plist", ".mjs", ".rs", ".toml", ".lock", ".pbxproj", ".xcscheme", ".entitlements", ".xcconfig"} or path.name in {
                               ".gitignore", ".gitkeep", "NOTICE", "LICENSE"}, name
    body = path.read_text(encoding="utf-8")
    if name in artwork:
        for element in ET.fromstring(body).iter():
            assert element.tag.split("}")[-1] in {
                "svg", "title", "defs", "linearGradient", "radialGradient", "stop", "clipPath",
                "path", "g", "ellipse", "rect", "use",
            }, element.tag
            for key, value in element.attrib.items():
                assert not key.lower().startswith("on")
                if key.endswith("href"):
                    assert value.startswith("#"), name
                if "url(" in value:
                    assert re.fullmatch(r"url\(#[a-zA-Z]+\)", value), name
    assert "\0" not in body
    assert not re.search(r"/Use[r]s/[^/]+/|/Volum[e]s/[^/]+/|gh[pousr]_[a-zA-Z0-9]{30}|BEGIN [A-Z ]*PRIVATE KEY-----", body), name
pages = {p for p in files if p.startswith("README") and p.endswith(".md")}
# The old Simplified Chinese URL mirrors the default page for existing links.
alias = "README.zh-CN.md"
assert {"README.md", "README.en.md", alias} <= pages, pages
assert pathlib.Path(alias).read_bytes() == pathlib.Path("README.md").read_bytes(), alias
pages.remove(alias)
assert len(pages) == 10, pages
for page in pages:
    body = pathlib.Path(page).read_text(encoding="utf-8")
    assert set(re.findall('href="(.*?)"', body)) == pages - {page}, page
    assert body.count("<strong>") == 1
    for target in re.findall(r"\]\((.*?)\)", body):
        assert target.startswith("https://") or target in files, target
