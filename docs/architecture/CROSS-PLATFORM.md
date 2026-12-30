# Four-platform architecture

This design supersedes the [initial SwiftUI-only plan](SWIFTUI-APP-STRUCTURE.md). The Rust library in `rust/` supplies the continuous-light model, protocol framing and handheld event decoder. An isolated simulator and exposure reference functions support development and old studio files. `scripts/assets.py` compiles that library to WebAssembly and embeds it as a local script. The desktop CLI links the same crate natively. The Swift packages remain independently testable references.

## Boundaries

| Component | Responsibility |
| --- | --- |
| `rust/src/domain.rs` | D1 selection, D2 bounds, signed APEX-8 arithmetic, TCM mapping, settings, scenes and steps |
| `rust/src/wire.rs` | SerialBridgeV1, telemetry, panel events, profile envelopes and development fixtures |
| `rust/src/direct.rs` | Lamp addressing, white-light commands, experimental UUID codec and changed fields from the handheld |
| `rust/src/publisher.rs` | Native Windows advertising and optional encrypted Bluetooth relay |
| `rust/src/lib.rs` | Synchronous JSON calls on a reusable WebAssembly buffer after asynchronous startup |
| `rust/src/session.rs` | Desktop file lock, atomic replacement, per-field conflict handling and bridge delivery receipts |
| `App/web/` | English and Chinese offline views, two-step confirmations, connection guidance, separate light and panel adapters |
| `App/android/` | Local-only WebView, runtime permissions, GATT and manufacturer advertising |
| `App/apple/` | WKWebView, CoreBluetooth central and peripheral roles, macOS relay, USB serial and desktop helper |
| `rust/src/server.rs` | Windows browser launch and loopback-only UI, fixed assets and same-origin studio API |

Desktop interfaces and [CLI](../CLI.md) read and edit one studio. Each transaction locks a stable sibling file, reads the current state, applies a typed command or a field-level change set and replaces the file atomically. The interface starts disconnected. The CLI lists a physical bridge only when the user shares it. Development devices are listed with `mock devices`. A user can share the current bridge in Devices for explicit `--live` commands. One UI claims the connection, drains a single pending request and records delivery and controller acknowledgement separately. A disconnected session expires. Commands are never replayed automatically after a disconnect.

Mobile clients keep settings, groups and scenes in private WebView storage. Mesh keys, addresses and connection details are excluded from snapshots. File import uses the system picker and a JSON object with `netKey` and `appKey` as two 32-character hexadecimal strings. Only import material you are authorized to use. Key bytes stay in session memory and are cleared when the user disconnects, changes profile, leaves the page or chooses Clear keys.

## Appearance

Under **Settings → Appearance**, choose **Auto**, **Light** or **Dark**. Auto is the default. It follows manual and scheduled system changes while the app is open. The [desktop and compact comparison](../appearance-review.png) shows both system appearances in Chromium.

The display preference is separate from the shared studio, scene files and hardware state. Windows stores it in the browser profile at the fixed loopback origin. Apple uses app preferences and applies the override to each window. Android keeps it in private preferences and passes night-mode changes to the retained WebView. Returning to Auto releases the override. The page updates its palette and browser colors in place, keeping open menus, drafts and pending confirmations intact. The discovery illustration keeps its dark stage in either palette.

For local review, switch the system appearance with a language menu and then a scene confirmation open. Verify that the selection, typed name and pending decision survive. Pin each manual setting, switch the system to its opposite and relaunch. Return to Auto without changing the system again. Check that both the window and the page immediately take the opposite appearance, then repeat the live change. Use only simulated radio input for connected screens.

## Transport coverage

### White-light output without a controller

Windows and Android expose **Pair at power-on** for the [documented manufacturer format](../specs/BLE-TRANSPORT-SPEC.md#white-light-packets). The sender creates a three-byte ID unrelated to any Bluetooth address. The transmitter ID and confirmed lamp groups stay in the local app or browser profile, outside the CLI state file and scenes. On desktop the Rust session reserves the next sequence byte under the studio file lock, seeded from local storage on first use. Open windows therefore share one counter through rollover without exposing the address to the CLI. The app saves a group only after a user observes a brightness change. Beginning or resuming a session never turns on a lamp. A desktop window can opt in to sharing the selected group with `--live direct` commands.

The native [Windows publisher](https://learn.microsoft.com/en-us/uwp/api/windows.devices.bluetooth.advertisement.bluetoothleadvertisementpublisher) and [Android advertiser](https://developer.android.com/reference/android/bluetooth/le/BluetoothLeAdvertiser) receive a company ID and 16 manufacturer bytes separately. Brightness and temperature occupy the transmitter for 120 ms after advertising starts, including on the Windows relay. Power retains a 350 ms window and pairing lasts about 1.2 s. These are repeat windows chosen by the app, not guarantees of delivery. The Windows browser submits complete AD elements to `POST /broadcast` using the same loopback-only origin checks as the studio API. The OS handles the radio, independent of Web Bluetooth. The handheld connection in a browser still needs Web Bluetooth.

On iOS and macOS **Pair at power-on** uses the [experimental mobile profile](../specs/BLE-TRANSPORT-SPEC.md#experimental-mobile-transmitter-contract). [CoreBluetooth advertising](https://developer.apple.com/documentation/corebluetooth/cbperipheralmanager/startadvertising%28_%3A%29) accepts service UUIDs and a local name. Request nine short service UUIDs in order, with no name. Advertising is best effort. The API does not guarantee on-air ordering or delivery. The phone must stay in the foreground. The observed command fields alone do not verify the proposed pairing and address fields.

**Pair via computer** on Apple clients explicitly selects the encrypted GATT route. A nearby Mac or Windows computer with peripheral support can opt in under **Settings → Start relay**. Keep the host open. A Mac sends the same experimental UUID format as local Apple output. Windows sends the manufacturer format. No network port, automatic fallback or double transmission is involved.

| Relay field | Contract |
| --- | --- |
| GATT service | `a0788c80-c6fd-4c57-8d63-482fa2f3b913` |
| Write characteristic | `a0788c81-c6fd-4c57-8d63-482fa2f3b913`, encrypted, with response |
| Initial request | Single byte `00` to establish write access without transmitting a lamp command |
| Lamp request | Exactly one 20-byte white-light AD element, offset zero |
| Result | ATT success after the publisher completes. Invalid length or offset returns `0D`. Windows returns `80` for unsupported payload and `81` for publication failure. Mac uses standard ATT errors for invalid payload, busy and failed publication. |

The Apple client filters discovery by relay service and waits for the handshake response. The Windows relay accepts the documented pairing, power, ordinary brightness and white temperature operations. It serializes publications with the local app. After acquiring the radio it checks that the relay is still enabled, the originating GATT session is active and the request is under four seconds old. Radio requests run on their own thread so that a waiting publication cannot block a release or heartbeat. A successful write confirms publication, never an optical change.

On Mac, one peripheral manager owns the encrypted write characteristic and the advertising slot across windows. It rejects concurrent writes. For each accepted request the hosting WebView runs the same Rust white-light validation and UUID conversion as local direct output. The manager pauses discovery while advertising the command, then restores discovery before replying. Pairing runs for 1.2 seconds and ordinary commands for 350 ms after startup. A four-second watchdog, stop, host closure or power loss invalidates pending callbacks. The zero-byte-value handshake never sends a lamp command. CoreBluetooth exposes no per-write disconnect callback for this write-only service. A central disappearing after submission cannot recall a command.

Each opt-in creates a fresh owner token. The UI releases the previous token before claiming another. A live command can be dispatched once, to its original owner only. A release or four seconds without a heartbeat invalidates it. It also expires eight seconds after creation, even when the UI continues polling behind a slow write. The UI checks both the active group and connection again after reserving a sequence. The Windows publisher requires a per-write reservation for every UI source, including manual controls, pairing and the handheld. The UI revokes pending reservations on disconnect or a group change. Stopping a binding revokes only that binding's write. The server processes cancellations separately from the radio queue. Before starting the publisher it checks the reservation, sequence, deadline and any corresponding CLI ticket again. These cancellations affect pending writes only. They cannot recall a signal already on air.

The app updates only the fields changed on the handheld. It coalesces consecutive live slider and dial values by command, discards unsent live settings on a power-off event and keeps explicit button and CLI requests ordered. Stopping the binding, changing groups or disconnecting invalidates queued updates. The CLI reports `advertised` separately from conventional controller replies. See [desktop usage](../CLI.md#pairing-and-direct-white-light).

### Discoverable controllers

**Devices → Find nearby devices** starts a Bluetooth search. When a device provides the documented `FEC0` service with a writable `FEC7` and notifying `FEC8`, **Read status** sends `F0 B6 01 00 D8`. A valid `B9` reply enables the white-light editor. The observed output uses group A, mask 64 and mode 1 by default. Brightness is expressed in percent and temperature in units of 100 K. A controller acknowledgement confirms receipt only. Selecting an unsupported service shows the discovery result without sending a guessed command.

**Connect a controller** also supports manual setup and importing a local connection file. The following JSON example describes the observed Bluetooth transport. For custom devices, set `scope` to `include` or `exclude` according to whether their CRC includes the start byte. Omit `notify` only for a send-only link. This manual path exposes raw byte fields, so it is intended for controllers with known mappings.

```json
{"kind":"ble","scope":"include","service":"fec0","write":"fec7","notify":"fec8"}
```

Windows uses a compatible browser's Web Bluetooth and Web Serial APIs. macOS uses CoreBluetooth and `/dev/cu.*`. A macOS serial file can contain `{"kind":"serial","scope":"include","path":"/dev/cu.YOUR_PORT"}`. On Windows the browser prompts for a serial port. The iOS and Android adapters use Bluetooth.

**Link a handheld controller** opens a second connection for incoming changes. Select the output first, connect the handheld, select its group and choose **Start following**. Changing the input group or losing a link stops forwarding. See [the wire contract and hardware evidence](../specs/PANEL-LINK.md). The two device roles must use separate physical endpoints.

The output accepts one outstanding command at a time. Live white-light sliders and the dial share a single pending controller snapshot. Slider previews are spaced by at least 50 ms and release can flush the latest snapshot as soon as the controller is free. Editing a slider keeps the local draft intact even if an older reply arrives. Choosing **Apply to light** replaces any queued dial value with the manual setting. A dial turn after that click follows the manual write. Disconnecting discards waiting commands.

Manual packet construction for other profiles is under **Advanced · protocol tools** for manual interoperability work. They do not appear as discovered or verified lamps.

| Profile | Available in 0.1.6 | Verification boundary |
| --- | --- | --- |
| A / D | Mesh Proxy GATT, manual and file key import, complete externally authenticated PDUs | No automatic vendor application packet construction, IV sync or Mesh key use until layouts are verified |
| B | FEE9 GATT and little-endian XMODEM over a supplied body | Enter the complete characteristic UUID |
| C | A002 GATT, 55 AA and MODBUS framing, separate five-byte body plus legacy XOR | Select the correct write characteristic or enter both legacy UUIDs |
| E | Guided pairing, power, brightness, white temperature and handheld input on Windows/Android, experimental Apple local UUID publication or optional Mac/Windows relay | No lamp acknowledgements. Mobile pairing and address fields are unverified |

[Issue #2](https://github.com/VailElla/LumaSync/issues/2) tracks missing independent captures, range semantics, bridge mappings and vendor envelopes. The development fixtures test framing and interface behavior. Direct lamp changes and end-to-end handheld forwarding still require physical verification.

## Build from a clean checkout

Use a current stable Rust toolchain (1.89 or later), Python 3.10+, Node 22 for browser contract tests, and platform tools below. Run commands from the repository root. Build output is ignored by Git.

```sh
rustup target add wasm32-unknown-unknown
rustup component add rust-docs
# In a Python virtual environment on macOS or when packaging Windows
python3 -m pip install -r scripts/requirements-icons.txt
python3 scripts/assets.py
cargo test --manifest-path rust/Cargo.toml --locked
node --test tests/web.mjs
# Optional integration checks with an installed Chrome browser.
npm install --prefix .build/browser --no-save --ignore-scripts --no-package-lock --no-audit playwright-core@1.66.1
NODE_PATH="$PWD/.build/browser/node_modules" node --test tests/browser/*.mjs
swift test
python3 scripts/check.py
```

The optional browser tests use Playwright Core 1.66.1 (Apache-2.0, no runtime dependencies) as a test-only driver. The driver is excluded from app packages. Only the native radio interface is substituted. The browser uses the packaged HTML, event handlers and Rust module.

The asset step generates `App/web/engine.js` and `App/web/legal.js`. On macOS this step also generates the Xcode app icon catalog in `App/apple/Generated/Assets.xcassets`. Repeat after changing the Rust library, artwork or license notices. Generated files stay local. The build checks the Cargo license allowlist and bundles attribution. The locked dependencies are available under MIT or Apache-2.0 terms, with the Unicode data notice included. No third-party app framework is required.

### Artwork

[Compare the platform icons](../visual-review.png) and [review the offline screens](../appearance-review.png). Both sheets are free of device identifiers. Review changes before updating their digests in `scripts/check.py`.

The approved [light](../../App/web/lumasync.svg), [dark](../../App/web/lumasync-dark.svg) and [monochrome](../../App/web/lumasync-mono.svg) masters share a split optical ring and a central light. Keep the SVGs self-contained. The resvg-py renderer (MIT) and Pillow (MIT-CMU) are build tools only.

- Run `python3 scripts/icon.py --android` after editing a master. Android 8 and later use density-independent adaptive vectors with day and night resources. Android 13 and later can apply launcher colors to the monochrome layer. The 24 dp notification silhouette uses the same geometry. Run `python3 scripts/check.py` and `bash tests/android.sh` after packaging to verify source and APK resources.
- On macOS, `python3 scripts/assets.py` generates an app icon set with ten Mac frames and three full-bleed 1024 px iOS/iPadOS variants. Xcode 26 or later compiles the Mac Icon Composer document into native default, dark and tintable layers plus the legacy ICNS. The OS controls launcher appearance separately from the in-app display preference.
- The Windows executable embeds two icon groups covering 16–256 px. The interactive launcher updates its tray icon and dedicated console when the appearance changes. Click the tray icon to reopen the studio. A shared terminal keeps its own icon. The CLI and headless `serve` command do not create a tray icon.
- The desktop web UI switches its favicon and web app manifest with the selected palette. Both manifests use the same app ID. The [transparent mask](../../App/web/lumasync-mask.svg) preserves the ring and center when the OS supplies the color. An installed shortcut can keep the icon cached by the browser or shell.
- Run `python3 tests/artwork.py` with the icon tools installed to check the exports and save a comparison to `.build/visual/icons.png`.

### Windows x64

Install the MSVC Rust toolchain and the Visual C++ build tools with a Windows SDK. The resource compiler embeds a multi-resolution icon in the executable. Run `python scripts/desktop.py windows`, then `python tests/cli.py .build/windows/LumaSync.exe`. The ZIP includes the executable, instructions and notices. Cross-compilation on macOS uses the `x86_64-pc-windows-gnullvm` Rust target with LLVM-MinGW on PATH (including its resource compiler) and the matching Cargo linker configured. No Rust installation is needed to run the package.

### Android

The activity binds to a private service and displays its offline WebView. Selecting a peripheral or opening an advertiser promotes the service to [connectedDevice](https://developer.android.com/develop/background-work/services/fgs/service-types#connected-device). The service keeps both radios and the same WebAssembly runtime when the UI detaches. Bluetooth callbacks drive input and output. Short, timed CPU wake locks cover processing and retries. No lock is held for an idle session.

Tap the notification to return to the current session. **Stop** disconnects both channels, cancels pending retries and removes the notification. Closing just one channel leaves the other running. On Android 13 and newer, [denying notifications](https://developer.android.com/develop/ui/views/notifications/notification-permission) hides these controls from the drawer. Bluetooth can still run and the app retains its disconnect controls.

If an established GATT link drops, retry the selected device after 1, 2, 4, 8 and 16 seconds, with a 12-second deadline per attempt including discovery and subscription. A successful connection resets the retry budget. Follow the [panel disconnect rules](../specs/PANEL-LINK.md#android-session-lifetime) before sending again. Process termination ends the session.

After building, run `bash tests/android.sh` for the APK manifest checks and host-side permission and retry simulations. The browser suite uses mock native messages to exercise hidden-page input, advertising, output recovery and cancellation. These tests do not access physical devices or measure OS power management.

Use JDK 21, the Android SDK platform 35 and build tools 35.0.0, Bash and zip. Set `ANDROID_HOME` and run `bash scripts/android.sh`. The default output is `.build/android/unsigned.apk`. For release packaging, set `LUMA_KEYSTORE` to your private signing keystore with alias `lumasync` and `LUMA_PASS_FILE` to a private password file outside the repository. The script signs and verifies `LumaSync-Android.apk`. Keep the signing key for future updates. The minimum OS is Android 8 with a current system WebView supporting WebAssembly. No Internet permission is requested.

### Apple

On iOS, select a handheld, choose a bridge or confirmed lamp via the computer relay, then enable following. The two connections use the [Core Bluetooth central background mode](https://developer.apple.com/library/archive/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/CoreBluetoothBackgroundProcessingForIOSApps/PerformingTasksWhileYourAppIsInTheBackground.html). Both are GATT clients. For background or lock-screen use, select **Pair via computer** or a GATT controller. Experimental on-phone UUID advertising and its handheld binding end when leaving the foreground. Scans specify the selected service, including `FEC0` for handheld input. The system controls wake timing and may suspend the app between events. Force-quitting, turning Bluetooth off or losing the handheld can end the session.

The app delegate recreates the two managers using separate restoration identifiers. An active binding stores the system's opaque peripheral identifiers, GATT configuration, route and input history in local preferences. A restored handheld must match the selected peripheral. The app reattaches delegates and subscriptions before forwarding new input. The in-process JavaScriptCore context shares the stream parser with the page and uses a native build of the Rust core. A suspended or reloaded page never resends panel events. The app reserves one lamp sequence across manual and followed writes.

A temporary relay loss triggers an immediate connection to the same peripheral and up to three delayed retries. A fresh selected event can restart attempts. The relay must complete the encrypted handshake again before queued fields can drain. Each retains its original eight-second deadline. Already submitted writes, partial packets and pending commands are never restored from disk. Pause, a group change or disconnecting the session clears pending follow commands and the saved binding.

Run macOS checks only on the local Mac. Do not use GitHub-hosted macOS runners. GitHub Actions continues to check Linux (including the portable Swift tests), Windows and Android.

Select a full Xcode installation with both macOS and iOS platform support. If multiple versions are installed, set `DEVELOPER_DIR` in the current shell (for example, `export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`) to select one without changing the system default. From the repository root, install the Rust prerequisites once. The Xcode build phase selects the native library for each architecture.

```sh
rustup target add wasm32-unknown-unknown aarch64-apple-darwin x86_64-apple-darwin
rustup component add rust-docs
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
```

Run these checks in order. The packaging script generates the assets, simulates advertising and encrypted relay requests, then tests background following with JavaScriptCore and the Rust library. No physical phone or radio is required.

```sh
swift test
bash scripts/apple.sh
python3 tests/cli.py .build/darwin/lumasync
```

The packaging script builds the unsigned iOS device target and universal macOS app, embeds the CLI helper, applies an ad hoc signature and verifies the DMG. The DMG is not notarized.

With an iOS simulator runtime installed, run `bash scripts/simulator.sh` on the same Mac. The simulator script uses Xcode's installed iOS runtime and a temporary device set under `.build`, installs and launches a simulator-only self-test, checks both orientations, saves JSON reports and screenshots, then removes the test device. Set `LUMA_DEVICE` to a supported simulator model if needed. Only this orientation test build sets `UIRequiresFullScreen` so iPadOS will accept the requested aspect ratio. The regular app supports resizable windows.

For separate personal deployment after generating the assets, open `App/apple/LumaSync.xcodeproj`, select the LumaSync scheme, set your personal team for your own device and run. The minimum targets are iOS 17 and macOS 14. Personal deployment may require your own unique bundle identifier. No iOS package is published.
