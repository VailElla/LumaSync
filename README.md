# StrobeKit

> **Provisional Working Title**: `StrobeKit` (verified available under `VailElla` with 0 global GitHub search hits on 2026-12-25; final repository name pending confirmation before publishing).

Independent, clean-room, Apache-2.0 SwiftUI lighting control application scaffold built on a strict **specification-and-implementation separation** architecture.

## Current Status

**Phase 0 — Scaffold & Pure-Document Specification Only**

- No business implementation code has been written yet.
- No GitHub repository has been created yet.
- All protocol descriptions and business rules live as clean-room Markdown specifications under `docs/`.

## Documents

- [AGENTS.md](AGENTS.md) — Clean-room isolation rules and license boundaries (mandatory for contributors and AI agents)
- [LEGAL.md](LEGAL.md) — Trademark neutrality, content boundaries, and rights-holder notice channel
- [NOTICE](NOTICE) — Apache-2.0 attribution and clean-room provenance notice
- [docs/specs/BUSINESS-RULES-SPEC.md](docs/specs/BUSINESS-RULES-SPEC.md) — Distilled lighting control & exposure business rules
- [docs/specs/BLE-TRANSPORT-SPEC.md](docs/specs/BLE-TRANSPORT-SPEC.md) — Clean-room BLE & bridge framing specification
- [docs/architecture/SWIFTUI-APP-STRUCTURE.md](docs/architecture/SWIFTUI-APP-STRUCTURE.md) — Planned SwiftUI & Swift Package layout
- [docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md](docs/compliance/NAMING-AND-TRADEMARK-GUIDE.md) — Vendor-neutral naming and outbound compliance rules

## Directory Layout

```text
StrobeKit/
├── App/                       # App entry & platform targets (placeholder)
├── Packages/
│   ├── StrobeCore/            # Pure domain rules & state models (placeholder)
│   ├── StrobeBLE/             # BLE transport & profile adapters (placeholder)
│   ├── StrobeUI/              # Reusable SwiftUI views & controls (placeholder)
│   └── StrobeTests/           # Spec-driven unit & frame contract tests (placeholder)
├── docs/
│   ├── specs/                 # Pure-document functional & wire specs
│   ├── architecture/          # Module & data-flow plan
│   └── compliance/            # Trademark-free naming & gate checklist
└── .github/workflows/         # Planned CI gates
```

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) and [LEGAL.md](LEGAL.md).
