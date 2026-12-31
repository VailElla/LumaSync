# SPDX-License-Identifier: Apache-2.0
"""Build the shared Rust module and offline legal viewer without network runtime access."""
import argparse
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import icon
import release

root = release.ROOT
web = root / "App/web"
crate = root / "rust"


def cargo_env(*flags):
    # Cargo splits RUSTFLAGS on spaces, including spaces in a home or checkout path.
    # A shared Cargo registry may live outside both. More specific mappings go last.
    home = Path.home()
    cargo = crate / (os.environ.get("CARGO_HOME") or home / ".cargo")
    rustup = crate / (os.environ.get("RUSTUP_HOME") or home / ".rustup")
    options = [f"--remap-path-prefix={home}=/home",
               f"--remap-path-prefix={root}=/source",
               f"--remap-path-prefix={cargo}=/cargo",
               f"--remap-path-prefix={rustup}=/rustup", *flags]
    return dict(os.environ, CARGO_TARGET_DIR=str(crate / "target"),
                CARGO_ENCODED_RUSTFLAGS="\x1f".join(options))


reviewed = {
    "MIT OR Apache-2.0", "Apache-2.0 OR MIT", "Unlicense OR MIT", "MIT",
    "(MIT OR Apache-2.0) AND Unicode-3.0",
}


def publish_web(docs, binary):
    # A failed second replacement must not pair new notices with an old module.
    with TemporaryDirectory(dir=web.parent) as tmp:
        legal, engine = Path(tmp) / "legal.js", Path(tmp) / "engine.js"
        legal.write_text("globalThis.legal = " + json.dumps(docs) + ";\n", encoding="utf-8")
        engine.write_text("globalThis.lumaWasm = '" + base64.b64encode(binary).decode() + "';\n", encoding="ascii")
        release.publish(web, [legal, engine], verify=release.check_web)


def build(*, apple_icons=False):
    release.check_web(web, generating=True)
    identity, packages = release.metadata(env=cargo_env())
    if apple_icons:
        icon.apple(root/"App/apple/Generated/Assets.xcassets")
    licenses = []
    for package in packages:
        if package["source"] is None:
            continue
        if package["license"] not in reviewed:
            raise ValueError("Review required for "+package["name"])
        folder = Path(package["manifest_path"]).parent
        names = {p.name.upper():p for p in folder.iterdir()}
        licenses.append(package["name"] + " " + package["version"])
        required = ["LICENSE-MIT"]
        if "Unicode-3.0" in package["license"]:
            required.append("LICENSE-UNICODE")
        for name in required:
            if name not in names or not names[name].stat().st_size:
                raise ValueError(f"Missing {name} for {package['name']}")
            licenses.append(names[name].read_text(encoding="utf-8"))
    sysroot = Path(subprocess.check_output(["rustc", "--print", "sysroot"], cwd=crate, text=True).strip())
    licenses.append("Rust standard library")
    for kind in ("MIT", "Apache-2.0", "LLVM-exception", "Unicode-3.0"):
        notice = sysroot / "share/doc/rust/licenses" / (kind + ".txt")
        if not notice.is_file() or not notice.stat().st_size:
            raise RuntimeError(f"Missing {notice.name}. Run rustup component add rust-docs")
        licenses.append(notice.read_text(encoding="utf-8"))
    docs = {name:(root/name).read_text(encoding="utf-8") for name in ["LICENSE", "NOTICE", "LEGAL.md"]}
    docs["Third-party notices"] = "\n\n".join(licenses)
    subprocess.run(["cargo","build","--locked","--release","--lib","--target","wasm32-unknown-unknown"],
                   check=True,cwd=crate,env=cargo_env())
    binary = (crate/"target/wasm32-unknown-unknown/release/lumasync.wasm").read_bytes()
    if not binary.startswith(b"\0asm\x01\0\0\0"):
        raise ValueError("Invalid WebAssembly module")
    publish_web(docs, binary)
    return identity, docs["Third-party notices"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web-only", action="store_true", help="Skip native Apple icon generation")
    args = parser.parse_args()
    build(apple_icons=sys.platform == "darwin" and not args.web_only)
