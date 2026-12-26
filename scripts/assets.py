"""Build the shared Rust module and offline legal viewer without network runtime access."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys

import icon

root = Path(__file__).resolve().parents[1]
web = root / "App/web"
crate = root / "rust"
env = dict(os.environ)
env["CARGO_TARGET_DIR"] = str(crate / "target")
# Do not disclose local source paths in diagnostics included in distribution binaries.
env["RUSTFLAGS"] = " ".join(["--remap-path-prefix=" + str(Path.home()) + "=/home",
                             "--remap-path-prefix=" + str(root) + "=/source"])
reviewed = {
    "MIT OR Apache-2.0", "Apache-2.0 OR MIT", "Unlicense OR MIT", "MIT",
    "(MIT OR Apache-2.0) AND Unicode-3.0",
}

def build():
    if sys.platform == "darwin":
        icon.apple(root/"App/apple/Generated/Assets.xcassets")
    data = subprocess.check_output(["cargo","metadata","--format-version","1","--locked"],cwd=crate,env=env)
    licenses = []
    for package in json.loads(data)["packages"]:
        if package["source"] is None:
            continue
        if package["license"] not in reviewed:
            raise ValueError("Review required for "+package["name"])
        folder = Path(package["manifest_path"]).parent
        names = {p.name.upper():p for p in folder.iterdir()}
        licenses += [package["name"]+" "+package["version"], names["LICENSE-MIT"].read_text(encoding="utf-8")]
        if "Unicode-3.0" in package["license"]:
            licenses.append(names["LICENSE-UNICODE"].read_text(encoding="utf-8"))
    sysroot = Path(subprocess.check_output(["rustc","--print","sysroot"],text=True).strip())
    runtime = sysroot/"share/doc/rust"
    if not (runtime/"licenses/MIT.txt").exists():
        raise RuntimeError("Install rustup component add rust-docs")
    licenses += ["Rust standard library", (runtime/"licenses/MIT.txt").read_text(encoding="utf-8")]
    for kind in ("Apache-2.0","LLVM-exception","Unicode-3.0"):
        notice = runtime/"licenses"/(kind+".txt")
        if notice.exists():
            licenses.append(notice.read_text(encoding="utf-8"))
    docs = {name:(root/name).read_text(encoding="utf-8") for name in ["LICENSE", "NOTICE", "LEGAL.md"]}
    docs["Third-party notices"] = "\n\n".join(licenses)
    (web/"legal.js").write_text("globalThis.legal = " + json.dumps(docs) + ";\n",encoding="utf-8")
    subprocess.run(["cargo","build","--locked","--release","--lib","--target","wasm32-unknown-unknown"],
                   check=True,cwd=crate,env=env)
    binary = (crate/"target/wasm32-unknown-unknown/release/lumasync.wasm").read_bytes()
    (web/"engine.js").write_text("globalThis.lumaWasm = '"+base64.b64encode(binary).decode()+"';\n",encoding="ascii")
    return docs["Third-party notices"]

if __name__ == "__main__":
    build()
