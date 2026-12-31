#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Portable, hardware-free checks shared with Linux CI.
set -euo pipefail
CDPATH='' cd "$(dirname "$0")/.."
python3 scripts/check.py
python3 -m unittest discover -s tests -p 'test_*.py'

# The native server embeds both generated scripts at compile time.
python3 scripts/assets.py --web-only
node --test tests/*.mjs
cargo fmt --manifest-path rust/Cargo.toml --check
export CARGO_TARGET_DIR="$PWD/rust/target"
# A default cross target in Cargo config must not select a different test binary.
host=$(rustc --print host-tuple)
cargo test --locked --manifest-path rust/Cargo.toml --target "$host"
cargo build --locked --manifest-path rust/Cargo.toml --target "$host" --bin lumasync
python3 tests/cli.py "$CARGO_TARGET_DIR/$host/debug/lumasync"
