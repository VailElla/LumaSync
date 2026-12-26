<h1 align="center">LumaSync</h1>

<p align="center">
<strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a><br>
<a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a>
</p>

Shared lighting controls for **Windows · Android · iOS · macOS**

## Phase 1

Swift reference libraries and hardware-free tests are available. Clients are in development. `swift test`

LumaSync follows a clean-room process. Contributors write specifications separately from implementation. [LumaFlash](https://github.com/VailElla/LumaFlash), the companion GPL-3.0 firmware tool, is maintained independently.

## Reading guide

- [Lighting and exposure rules](docs/specs/BUSINESS-RULES-SPEC.md)
- [BLE profiles and serial bridge frames](docs/specs/BLE-TRANSPORT-SPEC.md)
- [Windows · Android · iOS · macOS](docs/architecture/CROSS-PLATFORM.md)
- [Clean-room rules for contributors](AGENTS.md)
- [Naming and trademark guidelines](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md)

## Repository layout

| Path | Planned role |
| --- | --- |
| `App/` | App entry point and platform targets |
| `Packages/StrobeCore/` | Domain rules and state models |
| `Packages/StrobeBLE/` | BLE transport and profile adapters |
| `Packages/StrobeUI/` | Reusable SwiftUI views and controls |
| `Packages/StrobeTests/` | Unit tests and frame contract tests |
| `docs/specs/` | Functional and wire specifications |
| `docs/architecture/` | Module design and data flow |
| `docs/compliance/` | Naming and publication checks |
| `.github/workflows/` | CI checks |

## License

[Apache-2.0](LICENSE) · [Attribution and provenance (NOTICE)](NOTICE) · [Legal notice and rights holder contact (LEGAL.md)](LEGAL.md)
