# SPDX-License-Identifier: Apache-2.0
"""Build and publication contracts. No platform SDK, hardware or signing inputs."""
from concurrent.futures import TimeoutError
from contextlib import nullcontext
from functools import partial
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import assets
import check
import desktop
import release
from cli import running_server


class BuildChecks(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="LumaSync test ")
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "离线 构建"
        self.root.mkdir()
        self.identity = release.platform_release()

    def test_check_from_outside_checkout_with_optimization(self):
        result = subprocess.run([sys.executable, "-O", ROOT / "scripts/check.py"], cwd=self.root,
                                check=True, capture_output=True, text=True, timeout=120)
        self.assertIn(self.identity.version, result.stdout)

    @unittest.skipIf(os.name == "nt", "Bash entry points run on Unix")
    def test_build_entry_points_ignore_cdpath(self):
        # A different checkout on CDPATH must not supply scripts or receive outputs.
        other = self.root / "other"
        (other / "scripts").mkdir(parents=True)
        tools = self.root / "bin"
        tools.mkdir()
        (tools / "dirname").symlink_to(shutil.which("dirname"))
        probe = tools / "python3"
        probe.write_text("#!/bin/sh\npwd -P\nexit 23\n", encoding="ascii")
        probe.chmod(0o700)
        # Only dirname and the probe are available. Stop before any native tools.
        env = dict(os.environ, CDPATH=str(other), PATH=str(tools))
        for script in ("verify.sh", "apple.sh", "simulator.sh"):
            with self.subTest(script=script):
                result = subprocess.run([shutil.which("bash"), "scripts/" + script], cwd=ROOT,
                                        env=env, capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 23, result.stderr)
                self.assertEqual(result.stdout.strip(), str(ROOT))

    def test_stale_cargo_lock_rejected_without_rewriting_it(self):
        crate = self.root / "rust"
        (crate / "src").mkdir(parents=True)
        (crate / "src/lib.rs").touch()
        manifest = crate / "Cargo.toml"
        manifest.write_text('[package]\nname = "lumasync"\nversion = "1.0.0"\nedition = "2021"\n', encoding="ascii")
        subprocess.run(["cargo", "generate-lockfile", "--offline"], cwd=crate, check=True)
        lock = crate / "Cargo.lock"
        original = lock.read_bytes()
        manifest.write_bytes(manifest.read_bytes().replace(b"1.0.0", b"1.0.1"))
        capture = partial(subprocess.check_output, stderr=subprocess.PIPE)
        with patch.object(subprocess, "check_output", capture):
            with self.assertRaises(subprocess.CalledProcessError) as raised:
                release.metadata(root=self.root)
        self.assertIn(b"--locked", raised.exception.stderr)
        self.assertEqual(lock.read_bytes(), original)

    def test_platform_release_mismatch(self):
        apple = Path("App/apple/App.xcconfig")
        android = Path("App/android/AndroidManifest.xml")
        for name in (apple, android):
            (self.root / name).parent.mkdir(parents=True)
            shutil.copyfile(ROOT / name, self.root / name)
        self.assertEqual(release.platform_release(self.root), self.identity)
        for name, old, new in [
            (android, 'versionName="', 'versionName="9'),
            (android, 'versionCode="', 'versionCode="9'),
            (android, 'package="', 'package="other.'),
            (apple, 'CURRENT_PROJECT_VERSION = ', 'CURRENT_PROJECT_VERSION = 0'),
            (apple, 'MARKETING_VERSION = ', 'MARKETING_VERSION = 1\nMARKETING_VERSION = '),
        ]:
            with self.subTest(field=old):
                original = (ROOT / name).read_text(encoding="utf-8")
                (self.root / name).write_text(original.replace(old, new, 1), encoding="utf-8")
                with self.assertRaises(ValueError):
                    release.platform_release(self.root)
                shutil.copyfile(ROOT / name, self.root / name)

    def test_xcconfig_comments_and_version_overrides(self):
        for name in ("App/apple/App.xcconfig", "App/android/AndroidManifest.xml"):
            (self.root / name).parent.mkdir(parents=True)
            shutil.copyfile(ROOT / name, self.root / name)
        config = self.root / "App/apple/App.xcconfig"
        original = config.read_text(encoding="utf-8")
        commented = original.replace(f"MARKETING_VERSION = {self.identity.version}",
                                     f"MARKETING_VERSION = {self.identity.version} // public version")
        config.write_text(commented + "\n// CURRENT_PROJECT_VERSION = 123\n", encoding="utf-8")
        self.assertEqual(release.platform_release(self.root), self.identity)
        for override in ("MARKETING_VERSION = 9.9.9 // override",
                         "CURRENT_PROJECT_VERSION = ",
                         "PRODUCT_BUNDLE_IDENTIFIER[sdk=iphone*] = other.app"):
            with self.subTest(override=override):
                config.write_text(original + "\n" + override + "\n", encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "App.xcconfig"):
                    release.platform_release(self.root)

    def test_cargo_version_and_unreviewed_local_dependencies(self):
        package = {"name": "lumasync", "version": self.identity.version, "source": None}
        for packages in ([dict(package, version="wrong")], [package, dict(package, name="unreviewed")]):
            with patch.object(subprocess, "check_output", return_value=json.dumps({"packages": packages})):
                with self.assertRaises(ValueError):
                    release.metadata()

    def test_stale_download_version_or_destination(self):
        body = (ROOT / "README.md").read_text(encoding="utf-8")
        pages = {p.name for p in ROOT.glob("README*.md")} - {"README.zh-CN.md"}
        for old, new in [(self.identity.version, "0.0.0-stale"), (check.LATEST, check.LATEST + "/old")]:
            with self.assertRaisesRegex(ValueError, "latest release"):
                check.check_page("README.md", body.replace(old, new), pages, set(), self.identity.version)

    def test_manifest_identity_and_local_icons(self):
        name = "App/web/dark.webmanifest"
        original = json.loads((ROOT / name).read_text(encoding="utf-8"))
        for field in ("id", "start_url", "icons"):
            changed = dict(original, **{field: "/wrong"})
            with self.assertRaises(ValueError):
                check.check_manifest(name, json.dumps(changed))

    def test_cargo_paths_are_single_arguments(self):
        registry = self.root.parent / "shared cache"
        toolchains = self.root.parent / "shared toolchains"
        with patch.object(assets, "root", self.root), patch.object(Path, "home", return_value=self.root.parent), \
                patch.dict(os.environ, CARGO_HOME=str(registry), RUSTUP_HOME=str(toolchains)):
            env = assets.cargo_env("-Ctarget-feature=+crt-static")
        self.assertEqual(env["CARGO_ENCODED_RUSTFLAGS"].split("\x1f"), [
            f"--remap-path-prefix={self.root.parent}=/home", f"--remap-path-prefix={self.root}=/source",
            f"--remap-path-prefix={registry}=/cargo", f"--remap-path-prefix={toolchains}=/rustup",
            "-Ctarget-feature=+crt-static",
        ])

    def test_missing_notices_stop_before_asset_generation(self):
        with patch.object(release, "metadata", return_value=(self.identity, [])), \
                patch.object(subprocess, "check_output", return_value=str(self.root)):
            licenses = self.root / "share/doc/rust/licenses"
            licenses.mkdir(parents=True)
            for name in ("MIT", "Apache-2.0", "LLVM-exception"):
                (licenses / (name + ".txt")).write_bytes(b"notice")
            with self.assertRaisesRegex(RuntimeError, "Unicode-3.0"):
                assets.build()

    def test_windows_zip_contains_only_current_deliverables(self):
        required = {"LICENSE", "NOTICE", "LEGAL.md", "THIRD-PARTY.txt", "LumaSync.exe"}
        for name in required | {"unexpected.txt"}:
            (self.root / name).write_bytes(b"payload")
        desktop.windows_zip(self.root, self.identity.version)
        package = self.root / "LumaSync-Windows-x64.zip"
        with zipfile.ZipFile(package) as archive:
            self.assertEqual(set(archive.namelist()), required | {"START.txt"})
            self.assertEqual(archive.read("START.txt").decode().splitlines()[0], "LumaSync " + self.identity.version)
        original = package.read_bytes()
        (self.root / "THIRD-PARTY.txt").write_bytes(b"")
        with self.assertRaises(ValueError):
            desktop.windows_zip(self.root, self.identity.version)
        self.assertEqual(package.read_bytes(), original)

    def web(self):
        folder = self.root / "App/web"
        folder.mkdir(parents=True)
        for name in release.WEB_FILES:
            (folder / name).write_text(name, encoding="utf-8")
        return folder

    def test_invalid_web_tree_stops_before_generation(self):
        web = self.web()
        with patch.object(assets, "web", web), patch.object(release, "metadata") as metadata:
            for name in ("extra.txt", "core.js", "engine.js"):
                with self.subTest(name=name):
                    path = web / name
                    path.unlink(missing_ok=True)
                    if name != "core.js":
                        path.mkdir()
                    with self.assertRaisesRegex(ValueError, "offline asset"):
                        assets.build()
                    metadata.assert_not_called()
                    if path.is_dir():
                        path.rmdir()
                    if name in release.WEB_FILES:
                        path.write_text(name, encoding="utf-8")
                    self.assertEqual((web / "legal.js").read_bytes(), b"legal.js")

    def test_generated_files_optional_only_during_build(self):
        web = self.web()
        for name in release.GENERATED_WEB_FILES:
            (web / name).unlink()
        release.check_web(web, generating=True)
        with self.assertRaises(ValueError):
            release.check_web(web)
        with patch.object(assets, "web", web):
            assets.publish_web({"NOTICE": "test"}, b"wasm")
        release.check_web(web)
        self.assertIn(b"test", (web / "legal.js").read_bytes())
        self.assertIn(b"d2FzbQ==", (web / "engine.js").read_bytes())

    def test_second_asset_write_failure_restores_previous_pair(self):
        web = self.web()
        replace = Path.replace

        def fail_engine(path, target):
            if path.name == "engine.js":
                self.assertIn(b"new", (web / "legal.js").read_bytes())
                raise PermissionError("engine busy")
            return replace(path, target)

        for clean in (False, True):
            with self.subTest(clean=clean), patch.object(assets, "web", web), \
                    patch.object(Path, "replace", fail_engine):
                if clean:
                    for name in release.GENERATED_WEB_FILES:
                        (web / name).unlink()
                before = {p.name: p.read_bytes() for p in web.iterdir()}
                with self.assertRaisesRegex(PermissionError, "engine busy"):
                    assets.publish_web({"NOTICE": "new"}, b"wasm")
                self.assertEqual({p.name: p.read_bytes() for p in web.iterdir()}, before)

    def test_failed_web_validation_restores_both_scripts(self):
        web = self.web()
        before = {name: (web / name).read_bytes() for name in release.GENERATED_WEB_FILES}
        with patch.object(assets, "web", web), patch.object(release, "check_web",
                                                           side_effect=ValueError("invalid assets")):
            with self.assertRaisesRegex(ValueError, "invalid assets"):
                assets.publish_web({"NOTICE": "new"}, b"wasm")
        self.assertEqual({name: (web / name).read_bytes() for name in before}, before)

    def test_package_publication_rejects_directory_destinations(self):
        stage = self.root / "staging"
        stage.mkdir()
        for names in (["LumaSync-macOS.dmg"], ["LumaSync-Android.apk", "unsigned.apk"]):
            with self.subTest(names=names):
                sources = [stage / name for name in names]
                for source in sources:
                    source.write_bytes(b"new")
                for name in names[:-1]:
                    (self.root / name).write_bytes(b"previous")
                conflict = self.root / names[-1]
                conflict.mkdir()
                command = [sys.executable, ROOT / "scripts/release.py", "--publish", self.root, *sources]
                result = subprocess.run(command, capture_output=True, timeout=10)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(b"Invalid output", result.stderr)
                self.assertEqual(list(conflict.iterdir()), [])
                self.assertTrue(all(p.is_file() for p in sources))
                for name in names[:-1]:
                    self.assertEqual((self.root / name).read_bytes(), b"previous")
                conflict.rmdir()
                subprocess.run(command, check=True, timeout=10)
                for name in names:
                    self.assertEqual((self.root / name).read_bytes(), b"new")

    def test_android_second_replace_failure_rolls_back_first_apk(self):
        stage = self.root / "staging"
        stage.mkdir()
        signed, unsigned = stage / "LumaSync-Android.apk", stage / "unsigned.apk"
        previous = self.root / signed.name
        previous.write_bytes(b"old signed")
        (self.root / unsigned.name).write_bytes(b"old unsigned")
        signed.write_bytes(b"new signed")
        unsigned.write_bytes(b"new unsigned")
        replace = Path.replace

        def fail_unsigned(path, target):
            if path == unsigned:
                self.assertEqual(previous.read_bytes(), b"new signed")
                raise PermissionError("unsigned APK busy")
            return replace(path, target)

        with patch.object(Path, "replace", fail_unsigned):
            with self.assertRaisesRegex(PermissionError, "unsigned APK busy"):
                release.publish(self.root, [signed, unsigned])
        self.assertEqual(previous.read_bytes(), b"old signed")
        self.assertEqual((self.root / unsigned.name).read_bytes(), b"old unsigned")

    def test_apple_bundle_identity_stale_and_untracked_assets(self):
        source = self.web()
        for mac in (False, True):
            app = self.root / ("mac.app" if mac else "ios.app")
            contents = app / "Contents" if mac else app
            folder = (contents / "Resources" if mac else contents) / "web"
            shutil.copytree(source, folder)
            info = {"CFBundleVersion": self.identity.build, "CFBundleShortVersionString": self.identity.version,
                    "CFBundleIdentifier": self.identity.identifier}
            plist = contents / "Info.plist"
            plist.write_bytes(plistlib.dumps(info))
            release.check_apple(app, self.identity, mac=mac, root=self.root)
            for name in ("engine.js", "scratch.txt"):
                (folder / name).write_bytes(b"unexpected")
                with self.assertRaises(ValueError):
                    release.check_apple(app, self.identity, mac=mac, root=self.root)
                (folder / name).unlink()
                if (source / name).exists():
                    shutil.copyfile(source / name, folder / name)
            plist.write_bytes(plistlib.dumps(dict(info, CFBundleVersion="0")))
            with self.assertRaisesRegex(ValueError, "Info.plist"):
                release.check_apple(app, self.identity, mac=mac, root=self.root)

    def test_android_apk_identity_permissions_and_packaged_bytes(self):
        web = self.web()
        apk = self.root / "unsigned.apk"
        badging = (f"package: name='{self.identity.identifier}' versionCode='{self.identity.build}' "
                   f"versionName='{self.identity.version}'\nsdkVersion:'26'\ntargetSdkVersion:'35'\n")
        with zipfile.ZipFile(apk, "w") as archive:
            archive.writestr("classes.dex", b"dex\n035\0")
            for path in web.iterdir():
                archive.write(path, "assets/" + path.name)
        release.check_android(apk, badging, self.identity, self.root)
        for wrong in (badging.replace("versionName=", "other="), badging.replace("versionCode=", "other="),
                      badging.replace(":'26'", ":'25'"), badging.replace(":'35'", ":'34'"),
                      badging + "uses-permission: name='android.permission.INTERNET'"):
            with self.assertRaises(ValueError):
                release.check_android(apk, wrong, self.identity, self.root)
        (web / "legal.js").write_bytes(b"updated")
        with self.assertRaisesRegex(ValueError, "Stale APK"):
            release.check_android(apk, badging, self.identity, self.root)
        with zipfile.ZipFile(apk, "a") as archive:
            archive.writestr("assets/untracked.txt", b"extra")
        with self.assertRaisesRegex(ValueError, "unexpected APK assets"):
            release.check_android(apk, badging, self.identity, self.root)

    @unittest.skipIf(os.name == "nt", "Bash packaging runs on Unix")
    def test_android_partial_signing_configuration_never_builds_unsigned(self):
        for name in ("LUMA_PASS_FILE", "LUMA_KEYSTORE"):
            env = dict(os.environ, LUMA_PASS_FILE="", LUMA_KEYSTORE="")
            env[name] = "unused-placeholder"
            result = subprocess.run(["bash", ROOT / "scripts/android.sh"], cwd=self.root,
                                    env=env, capture_output=True, text=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("both LUMA_KEYSTORE and LUMA_PASS_FILE", result.stderr)
            self.assertNotIn(env[name], result.stderr)

    @unittest.skipIf(os.name == "nt", "Bash packaging runs on Unix")
    def test_android_relative_inputs_from_outside_checkout(self):
        sdk = Path("test sdk")
        jar = sdk / "platforms/android-35/android.jar"
        (self.root / jar).parent.mkdir(parents=True)
        (self.root / jar).write_bytes(b"stub")
        tools = sdk / "build-tools/35.0.0"
        (self.root / tools).mkdir(parents=True)
        # Reach aapt using the supplied tools path. A searchable directory
        # named aapt2 must fail preflight before compilation or signing.
        aapt = self.root / tools / "aapt"
        aapt.write_text("#!/bin/sh\nexit 1\n", encoding="ascii")
        aapt.chmod(0o700)
        (self.root / tools / "aapt2").mkdir()
        for script in ("scripts/android.sh", "tests/android.sh"):
            for overrides in ({"ANDROID_HOME": str(sdk)}, {"ANDROID_SDK_ROOT": str(sdk)},
                              {"ANDROID_JAR": str(jar), "BUILD_TOOLS": str(tools)}):
                with self.subTest(script=script, inputs=overrides):
                    env = dict(os.environ, ANDROID_HOME="", ANDROID_SDK_ROOT="", BUILD_TOOLS="",
                               ANDROID_JAR="", LUMA_KEYSTORE="", LUMA_PASS_FILE="")
                    env.update(overrides)
                    if script == "scripts/android.sh":
                        env.update(LUMA_KEYSTORE=str(jar), LUMA_PASS_FILE=str(jar))
                    result = subprocess.run(["bash", ROOT / script], cwd=self.root, env=env,
                                            capture_output=True, text=True, timeout=5)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("Missing Android SDK tool aapt2.", result.stderr)
                    self.assertNotIn(str(jar), result.stderr)

    @unittest.skipIf(os.name == "nt", "Uses a temporary POSIX executable")
    def test_hung_or_silent_server_fails_promptly(self):
        exe = self.root / "silent"
        for command, error in [("exec sleep 30", TimeoutError), ("exit 2", RuntimeError)]:
            exe.write_text("#!/bin/sh\n" + command + "\n", encoding="ascii")
            exe.chmod(0o700)
            with self.assertRaises(error), running_server(exe, self.root / "test.json", timeout=0.5):
                self.fail("Unexpected startup result")

    def test_server_retries_only_temporary_port_conflicts(self):
        url = "http://127.0.0.1:43167/"
        ready = {"ok": True, "result": {"url": url}}
        busy = {"ok": False, "error": "Unable to bind 127.0.0.1:43167: busy (os error 48)"}
        with patch("cli.server_process", side_effect=[nullcontext(busy), nullcontext(ready)]), \
                patch("cli.time.sleep") as sleep:
            with running_server("test", "state") as actual:
                self.assertEqual(actual, url)
            sleep.assert_called_once()
        for record, reason in [(busy, "already in use"), ({"ok": False}, "failed to start"),
                               ({"ok": True, "result": {"url": url + "wrong"}}, "loopback port")]:
            with self.subTest(reason=reason), patch("cli.server_process", return_value=nullcontext(record)) as start:
                with self.assertRaisesRegex(RuntimeError, reason), running_server("test", "state", timeout=0.1):
                    self.fail("Unexpected startup result")
                start.assert_called_once()


if __name__ == "__main__":
    unittest.main()
