# Verification

Pull requests and pushes to main run three jobs. Linux checks the Rust, WebAssembly and Swift contracts, the browser UI, CLI, desktop sessions, shell scripts and publication rules. Windows extracts the distributable ZIP and tests the CLI and shared studio from that copy. Android validates the compiled APK identity, SDK levels, offline assets, permissions and service declarations. Android release signing stays local.

Run `bash scripts/verify.sh` on Linux or macOS for the portable suite. It generates the WebAssembly and notice scripts before Rust compiles the desktop server that embeds them. It needs the Rust and Node prerequisites in the [build guide](../../docs/architecture/CROSS-PLATFORM.md#build-from-a-clean-checkout), Python 3.10+ and a free loopback port 43167.

The portable suite explicitly builds for the host even when Cargo defaults to another target. The desktop session tests use this host-specific binary by default. Set `LUMA_TEST_EXE` to test a different executable.

Run `python3 scripts/check.py` for tracked file and release checks. It compares the Cargo, Apple and Android versions, the native build numbers and every localized download link. Run `python3 -m unittest discover -s tests -p 'test_*.py'` for packaging regressions and `shellcheck -x scripts/*.sh tests/*.sh` for the shell scripts. The packaging tests use temporary fixtures and require no signing material. The web folder is shipped in full, so unexpected files there stop packaging.

For Android, set `ANDROID_HOME` or both `BUILD_TOOLS` and `ANDROID_JAR`. Run `bash scripts/android.sh` followed by `bash tests/android.sh`. The tests accept an optional APK path. Supply both signing variables for a signed build. Incomplete signing configuration fails before compilation.

Apple and Android packaging reject directories or symbolic links at the final DMG and APK filenames. If replacing the unsigned APK fails after the signed APK has been replaced, the build restores the previous signed APK or removes the new one on a first build.

Run macOS checks only on the local Mac. Do not add GitHub-hosted macOS runners. Run `swift test` locally before packaging. `bash scripts/apple.sh` simulates advertising, relay requests and background following without a radio, then builds the unsigned iOS target and universal macOS disk image. Run `python3 tests/cli.py .build/darwin/lumasync` for desktop smoke tests. With a simulator runtime installed, `bash scripts/simulator.sh` checks the WebKit bridge and both screen orientations on an isolated simulator.

See [build and verification commands](../../docs/architecture/CROSS-PLATFORM.md#apple).
