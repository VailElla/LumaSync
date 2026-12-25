# Planned CI Workflows

No executable workflows are enabled yet while `StrobeKit` is in Phase 0 (pure-document scaffold).

Planned gates when Swift implementation begins:

1. **Asset & Binary Gate**: Reject forbidden firmware binaries, vendor archives, PDFs, RE databases, and secret files.
2. **Optional Private Denylist Check**: Run via repository secret (`LOCAL_DENYLIST_TERMS`) without embedding restricted terms in public files.
3. **License Check**: Verify `Package.resolved` dependencies allow Apache-2.0 distribution (reject GPL/AGPL/SSPL).
4. **Swift Build & Spec Tests**: Run `swift test` on macOS (and Linux for `StrobeCore` + codec units of `StrobeBLE`).
