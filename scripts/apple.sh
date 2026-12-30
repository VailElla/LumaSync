#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/.build/darwin"
project=App/apple/LumaSync.xcodeproj
python3 scripts/desktop.py darwin
swiftc App/apple/LampPublisher.swift tests/apple-broadcast.swift -o "$out/apple-broadcast"
"$out/apple-broadcast"
cargo rustc --locked --manifest-path rust/Cargo.toml --release --lib --crate-type staticlib
swiftc -D FOLLOW_SIMULATION -import-objc-header App/apple/Core.h App/apple/Follow.swift \
  tests/FollowSimulation.swift rust/target/release/liblumasync.a -o "$out/follow-test"
"$out/follow-test"
xcodebuild -quiet -project "$project" -scheme LumaSync -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$out/device" \
  CODE_SIGNING_ALLOWED=NO build
xcodebuild -quiet -project "$project" -scheme LumaSync -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath "$out/mac" \
  ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO CODE_SIGNING_ALLOWED=NO build
stage=$(mktemp -d "$out/package.XXXXXX")
trap 'rm -rf "$stage"' EXIT
app="$stage/LumaSync.app"
ditto "$out/mac/Build/Products/Release/LumaSync.app" "$app"
mkdir -p "$app/Contents/Helpers"
cp "$out/lumasync" "$app/Contents/Helpers/lumasync"
cp "$out/THIRD-PARTY.txt" "$app/Contents/Resources/"
test -s "$app/Contents/Resources/AppIcon.icns"
ios="$out/device/Build/Products/Release-iphoneos/LumaSync.app"
test -s "$ios/Assets.car"
python3 tests/artwork.py --catalogs "$app/Contents/Resources/Assets.car" "$ios/Assets.car"
test "$(plutil -extract UIBackgroundModes.0 raw "$ios/Info.plist")" = bluetooth-central
test "$(plutil -extract CFBundleIcons.CFBundlePrimaryIcon.CFBundleIconName raw "$ios/Info.plist")" = AppIcon
# Xcode 27 lipo accepts one architecture per verification.
for arch in arm64 x86_64; do
  lipo "$app/Contents/MacOS/LumaSync" -verify_arch "$arch"
  lipo "$app/Contents/Helpers/lumasync" -verify_arch "$arch"
done
codesign --force --sign - "$app/Contents/Helpers/lumasync"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/LumaSync" --json version
ln -s /Applications "$stage/Applications"
cp LICENSE NOTICE LEGAL.md "$stage/"
hdiutil create -quiet -ov -volname LumaSync -srcfolder "$stage" -format UDZO "$out/LumaSync-macOS.dmg"
hdiutil verify -quiet "$out/LumaSync-macOS.dmg"
