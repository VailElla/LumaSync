# Verification

Pull requests and pushes to main run three jobs. Linux checks the Rust, WebAssembly and Swift contracts, the browser UI, desktop sessions and publication rules. Windows tests the CLI and shared studio from the packaged executable. Android builds and checks an unsigned APK. Android release signing stays local.

Run macOS checks only on the local Mac. Do not add GitHub-hosted macOS runners. Run `swift test` locally before packaging. `bash scripts/apple.sh` simulates advertising, relay requests and background following without a radio, then builds the unsigned iOS target and universal macOS disk image. Run `python3 tests/cli.py .build/darwin/lumasync` for desktop smoke tests. With a simulator runtime installed, `bash scripts/simulator.sh` checks the WebKit bridge and both screen orientations on an isolated simulator.

See [build and verification commands](../../docs/architecture/CROSS-PLATFORM.md#apple).
