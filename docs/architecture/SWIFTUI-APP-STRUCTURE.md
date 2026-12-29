# SwiftUI Multi-Platform App Structure Plan (`LumaSync`)

> Historical Apple design. See [the current four-platform plan](CROSS-PLATFORM.md).
> Target platforms: iOS 17+ / macOS 14+ (shared Swift Package core).

---

## 1. Module Dependency Graph

```text
LumaSyncApp (iOS / macOS executable targets)
   └── StrobeUI (SwiftUI views, design system, accessibility, localization)
          ├── StrobeCore (pure Swift: models, D1–D3 rules, exposure/TCM math, presets)
          └── StrobeBLE (CoreBluetooth transport, scanner, ProtocolProfileA–E, SerialBridgeV1)
                 └── StrobeCore

StrobeTests (Swift Testing / XCTest, hardware-free)
   ├── tests StrobeCore (clamping, persistence, D1–D3, APEX-8 saturation, TCM rounding)
   └── tests StrobeBLE (codec framing, CRC-8/CRC-16, boundary & fuzz vectors)
```

### Dependency Constraints

- `StrobeCore` has **zero** Apple UI or Bluetooth imports (`Foundation` only) so it compiles and tests on a local Mac and in Linux CI.
- `StrobeBLE` depends on `CoreBluetooth` only behind an injectable `BLECentralTransport` protocol so every adapter is unit-testable with in-memory mocks.
- **No GPL/AGPL/SSPL packages** permitted in `Package.swift`.

---

## 2. Planned Directory Breakdown

| Path | Responsibility |
|---|---|
| `App/LumaSyncApp/` | App lifecycle, scene routing, dependency wiring, Keychain wrapper for user-provided keys |
| `App/Features/` | Screen-level flows: Device Discovery, Group Console, Continuous Lamp & FX, Timeline Editor, Scenes & Presets, Settings & Legal Notices |
| `App/Resources/` | Neutral icons, localization catalogs (`zh-Hans`, `en`), bundled `LICENSE`/`NOTICE`/`LEGAL.md` |
| `Packages/StrobeCore/` | `PowerLevel`, `ExposureMath`, `RangeLimits`, `GroupState`, `PresetStore`, `AutoReceiveSelector`, `TcmConverter`, `CapabilityProfile` |
| `Packages/StrobeBLE/` | `SerialBridgeV1`, `CrcAlgorithms`, `ProtocolProfileA`–`ProtocolProfileE`, `MockBLETransport`, `AdvertisingParser` |
| `Packages/StrobeUI/` | Shared group tiles, two-step destructive confirmation control, range-limit toggles, compact/regular adaptive layouts |
| `Packages/StrobeTests/` | Spec-driven tests mapped directly to sections in `docs/specs/` |

---

## 3. UI & Safety Design Requirements

- **Initial State**: `LOW` and `OD` toggles OFF; TTL transmit mode Standard; standalone continuous-light management OFF (hide when no continuous-light device is enabled).
- **Same-Class Consistency**: Group tiles, dimmer sliders, CCT controls, and mode toggles behave identically across all connected adapters.
- **Two-Step Confirmation**: Store, overwrite, and delete preset actions use explicit secondary confirmation controls positioned away from the initiating button.
- **About / Legal Screen**: Must display `LumaSync` copyright, Apache-2.0 license viewer, `NOTICE`, warranty disclaimer, and rights-holder contact entry.
