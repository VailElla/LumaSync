# Naming & Trademark Compliance Guide (`StrobeKit`)

## 1. General Rule

All public identifiers — repository name, app display name, bundle ID, Swift package/target names, source filenames, symbols, documentation headings, UI labels, screenshots, and release notes — MUST remain **free of third-party camera and lighting brand trademarks**.

## 2. Neutral Adapter Identifiers

| Spec ID | Transport Class | Notes |
|---|---|---|
| `ProtocolProfileA` | Encrypted Mesh Proxy + ADV Bearer (`0x1828` / `0x2A`) | Do not use vendor names in Swift types or filenames |
| `ProtocolProfileB` | Plaintext GATT + CRC-16/XMODEM (`0xFEE9`) | Do not use vendor names in Swift types or filenames |
| `ProtocolProfileC` | Framed `0x55 0xAA` Modbus CRC-16 / legacy XOR | Do not use vendor names in Swift types or filenames |
| `ProtocolProfileD` | Mesh Proxy 4-byte MIC + 11B luminance pulse | User-supplied keys only |
| `ProtocolProfileE` | Connectionless BLE Advertising (`0x004E`) | Distinguish `AD 0xFF` vs mobile UUID list |
| `SerialBridgeV1` | UART `0xF0` framed bridge (`115200 8N1`) | Enforce `LEN <= 16` |

Compatibility documentation may include a single, clearly separated nominative interoperability table only after maintainer legal review.

## 3. Outbound Asset & Word Checks

Before any remote push or public release:

1. Verify zero forbidden binaries, archives, manuals, reverse-engineering databases, or secrets are tracked (`*.bin`, `*.dfu`, `*.exe`, `*.zip`, `*.pdf`, `*.idb`, `*.key`, `*.pem`, `.env`).
2. Run any local private denylist check configured outside the repository (never commit private wordlists to git).
3. Verify zero GPL-licensed code snippets or lookup tables have entered the clean-room tree.
4. Confirm `Package.swift` resolves only Apache-2.0 / MIT / BSD / PSF-compatible dependencies.
