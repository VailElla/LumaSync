# Four-platform architecture

This design supersedes the [initial SwiftUI-only plan](SWIFTUI-APP-STRUCTURE.md). The Rust library in `rust/` supplies the domain model, exposure math, protocol framing and simulator. `scripts/assets.py` compiles that library to WebAssembly and embeds it as a local script. The desktop CLI links the same crate natively. The Swift packages remain independently testable references.

## Boundaries

| Component | Responsibility |
| --- | --- |
| `rust/src/domain.rs` | D1 selection, D2 bounds, signed APEX-8 arithmetic, TCM mapping, settings, scenes and steps |
| `rust/src/wire.rs` | SerialBridgeV1, telemetry, profile envelopes, simulator, Direct-EV properties |
| `rust/src/lib.rs` | Synchronous JSON calls on a reusable WebAssembly buffer after asynchronous startup |
| `rust/src/session.rs` | Desktop file lock, atomic replacement, per-field conflict handling and bridge delivery receipts |
| `App/web/` | English and Chinese offline views, two-step confirmations, per-group TCM history, transport adapters |
| `App/android/` | Local-only WebView, runtime permissions, GATT and manufacturer advertising |
| `App/apple/` | WKWebView, CoreBluetooth, macOS USB serial and desktop helper |
| `rust/src/server.rs` | Windows browser launch and loopback-only UI, fixed assets and same-origin studio API |

Desktop interfaces and [CLI](../CLI.md) read and edit one studio. Each transaction locks a stable sibling file, reads the current state, applies a typed command or a field-level change set and replaces the file atomically. CLI flash commands are never routed to a connected device implicitly. A user can share the current bridge in Devices for explicit `--live` commands. One UI claims the connection, drains a single pending request and records delivery and controller acknowledgement separately. A disconnected session expires. Commands are never replayed automatically after a disconnect.

Mobile clients keep settings, groups and scenes in private WebView storage. Mesh keys, addresses and connection details are excluded from snapshots. File import uses the system picker and a JSON object with `netKey` and `appKey` as two 32-character hexadecimal strings. Only import material you are authorized to use. Key bytes stay in session memory and are cleared when the user disconnects, changes profile, leaves the page or chooses Clear keys.

## Transport coverage

Simulator mode is the default. The serial editor uses explicit B0–B6 fields and displays ACKs and B8/B9/BA telemetry. Select the CRC scope for each physical bridge. Windows uses a compatible browser's Web Bluetooth and Web Serial APIs. macOS uses CoreBluetooth and `/dev/cu.*`. iOS and Android can connect to a BLE serial bridge with user-supplied GATT UUIDs. Grant device access only for your own hardware.

| Profile | Available in 0.1.1 | Verification boundary |
| --- | --- | --- |
| A / D | Mesh Proxy GATT, manual and file key import, complete externally authenticated PDUs | No automatic vendor application packet construction, IV sync or Mesh key use until layouts are verified |
| B | FEE9 GATT and little-endian XMODEM over a supplied body | Enter the complete characteristic UUID |
| C | A002 GATT, 55 AA and MODBUS framing, separate five-byte body plus legacy XOR | Select the correct write characteristic or enter both legacy UUIDs |
| E | Android manufacturer advertisement with explicit fields and observation of mobile UUID lists | Mobile UUID encoding is read-only. No inferred slider mapping |

[Issue #2](https://github.com/VailElla/LumaSync/issues/2) tracks missing independent captures, range semantics, bridge mappings and vendor envelopes. Simulated replies establish framing and UI behavior. Actual compatibility depends on verified device information.

## Build from a clean checkout

Use a current stable Rust toolchain (1.89 or later), Python 3.10+, Node 22 for browser contract tests, and platform tools below. Run commands from the repository root. Build output is ignored by Git.

```sh
rustup target add wasm32-unknown-unknown
rustup component add rust-docs
python3 scripts/assets.py
cargo test --manifest-path rust/Cargo.toml --locked
node --test tests/web.mjs
swift test
python3 scripts/check.py
```

The asset step generates `App/web/engine.js` and `App/web/legal.js`. On macOS this step also generates the Xcode app icon catalog in `App/apple/Generated/Assets.xcassets`. Repeat after changing the Rust library, artwork or license notices. Generated files stay local. The build checks the Cargo license allowlist and bundles attribution. The locked dependencies are available under MIT or Apache-2.0 terms, with the Unicode data notice included. No third-party app framework is required.

### Windows x64

Install the MSVC Rust toolchain and the Visual C++ build tools with a Windows SDK. The resource compiler embeds a multi-resolution icon in the executable. Run `python scripts/desktop.py windows`, then `python tests/cli.py .build/windows/LumaSync.exe`. The ZIP includes the executable, instructions and notices. Cross-compilation on macOS uses the `x86_64-pc-windows-gnullvm` Rust target with LLVM-MinGW on PATH (including its resource compiler) and the matching Cargo linker configured. No Rust installation is needed to run the package.

### Android

Use JDK 21, the Android SDK platform 35 and build tools 35.0.0, Bash and zip. Set `ANDROID_HOME` and run `bash scripts/android.sh`. The default output is `.build/android/unsigned.apk`. For release packaging, set `LUMA_KEYSTORE` to your private signing keystore with alias `lumasync` and `LUMA_PASS_FILE` to a private password file outside the repository. The script signs and verifies `LumaSync-Android.apk`. Keep the signing key for future updates. The minimum OS is Android 8 with a current system WebView supporting WebAssembly. No Internet permission is requested.

### Apple

After generating the assets, open `App/apple/LumaSync.xcodeproj`, select the LumaSync scheme, set your personal team for your own device and run. The minimum targets are iOS 17 and macOS 14. Personal deployment may require your own unique bundle identifier. No iOS package is published.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
bash scripts/apple.sh
python3 tests/cli.py .build/darwin/lumasync
bash scripts/simulator.sh
```

The packaging script builds the unsigned iOS device target and universal macOS app, embeds the CLI helper, applies an ad hoc signature and verifies the DMG. The DMG is not notarized. The simulator script uses Xcode's installed iOS runtime and a temporary device set under `.build`, installs and launches a simulator-only self-test, saves its JSON report and screenshot, then removes the test device. Set `LUMA_DEVICE` to a supported simulator model if needed.
