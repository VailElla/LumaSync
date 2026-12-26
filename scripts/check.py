"""Review the tracked publication surface, including all localized links."""
import pathlib
import re
import subprocess

files = subprocess.check_output(["git", "ls-files", "-z"]).decode().strip("\0").split("\0")
for name in files:
    path = pathlib.Path(name)
    assert path.suffix in {".swift", ".md", ".yml", ".py", ".js", ".css", ".html", ".cs",
                           ".csproj", ".sh", ".xml", ".java", ".plist", ".mjs", ".rs", ".toml", ".lock", ".pbxproj", ".xcscheme", ".entitlements", ".xcconfig"} or path.name in {
                               ".gitignore", ".gitkeep", "NOTICE", "LICENSE"}, name
    body = path.read_text(encoding="utf-8")
    assert "\0" not in body
    assert not re.search(r"/Use[r]s/[^/]+/|/Volum[e]s/[^/]+/|gh[pousr]_[a-zA-Z0-9]{30}|BEGIN [A-Z ]*PRIVATE KEY-----", body), name
pages = {p for p in files if p.startswith("README") and p.endswith(".md")}
assert len(pages) == 10
for page in pages:
    body = pathlib.Path(page).read_text(encoding="utf-8")
    assert set(re.findall('href="(.*?)"', body)) == pages - {page}
    assert body.count("<strong>") == 1
    for target in re.findall(r"\]\((.*?)\)", body):
        assert target.startswith("https://") or target in files, target
