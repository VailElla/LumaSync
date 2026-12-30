<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="App/web/lumasync-dark.svg"><img src="App/web/lumasync.svg" width="96" height="96" alt=""></picture></p>
<h1 align="center">LumaSync</h1>

<p align="center">
<strong>English</strong> · <a href="README.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

Continuous lighting controls for **Windows · Android · iOS · macOS**

**0.1.6** · [Download the latest release](https://github.com/VailElla/LumaSync/releases/latest)

## Installation

- **Windows x64** — Extract the ZIP and run `LumaSync.exe`. Use a current browser that supports Web Bluetooth and Web Serial.
- **Android 8+** — Download the APK and install it manually on your device.
- **macOS 14+** — The universal DMG is not notarized by Apple. First verify the download source and compare the DMG’s SHA-256 with the value on the release page. If they match and you trust the source, open the DMG, drag LumaSync to **Applications**, then try opening it. If blocked, go to **System Settings → Privacy & Security** and choose **Open Anyway** for LumaSync only. Keep system-wide security protections enabled.
- **iOS 17+** — Source only. Generate the assets with `python3 -m pip install -r scripts/requirements-icons.txt` → `python3 scripts/assets.py` first. Open `App/apple/LumaSync.xcodeproj` in Xcode, select your signing team, then build and run on your device.

## First connection

Choose **Pair at power-on**. Switch on only the intended light, tap **Pair**, then try 5% brightness. Save only after you see a change. Direct control on iOS and macOS is experimental. Keep the app in the foreground. For an optional relay, select **Settings → Start relay** on a nearby Mac or Windows computer and **Pair via computer** on the Apple client. Keep the host window open. Mac uses the same experimental format, Windows uses manufacturer data.

Open a saved group to adjust the light. For dial control, install the LumaSync edition of the handheld firmware using LumaFlash, then turn on the handheld’s Bluetooth. Choose **Link a handheld controller**, connect and select its group. Adjust the modeling light on the handheld. Once the value changes here, choose **Start following** and check the lamp.

Turn on the light and Bluetooth. In **Devices**, choose **Find nearby devices** and select your controller. Choose **Read status**, then **Adjust light** to set the power, brightness and color temperature. With no connection, edits stay in a local draft.

A controller reply confirms receipt. Direct lamp control and the [handheld link](docs/specs/PANEL-LINK.md) still need a physical light test. See [Issue #2](https://github.com/VailElla/LumaSync/issues/2) for compatibility details.

## Architecture

The native CLI and the WebAssembly module share a Rust core. All four platforms use the same offline interface in English and Chinese. Platform adapters handle BLE and serial connections where supported. The Swift package serves only as an independent reference for contract tests.

LumaSync follows a clean-room process. Contributors write specifications separately from implementation. [LumaFlash](https://github.com/VailElla/LumaFlash), the companion GPL-3.0 firmware tool, is maintained independently.

## Reading guide

- [CLI guide](docs/CLI.md)
- [Architecture and build instructions](docs/architecture/CROSS-PLATFORM.md)
- [Lighting and exposure rules](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE profiles and serial bridge frames](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Clean-room rules for contributors](AGENTS.md)
- [Naming and trademark guidelines](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## License

[Apache-2.0](LICENSE) · [Attribution and provenance (NOTICE)](NOTICE) · [Legal notice and rights holder contact (LEGAL.md)](LEGAL.md)
