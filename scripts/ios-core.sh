#!/bin/bash
# SPDX-License-Identifier: Apache-2.0
# The background callback cannot wait for a suspended web content process.
set -euo pipefail
[[ "$PLATFORM_NAME" == iphone* ]] || exit 0
export PATH="$HOME/.cargo/bin:$PATH"
cd "$SRCROOT/../../rust"
export CARGO_TARGET_DIR="$PROJECT_TEMP_DIR/ios-core"
export RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$PWD=/source"
libraries=()
for arch in $ARCHS; do
  case "$PLATFORM_NAME:$arch" in
    iphoneos:arm64) target=aarch64-apple-ios ;;
    iphonesimulator:arm64) target=aarch64-apple-ios-sim ;;
    iphonesimulator:x86_64) target=x86_64-apple-ios ;;
    *) echo "Unsupported iOS architecture $arch" >&2; exit 1 ;;
  esac
  cargo rustc --locked --release --lib --target "$target" --crate-type staticlib
  libraries+=("$CARGO_TARGET_DIR/$target/release/liblumasync.a")
done
lipo -create "${libraries[@]}" -output "$BUILT_PRODUCTS_DIR/liblumasync.a"
