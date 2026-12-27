#!/usr/bin/env bash
# Create and dispose of an isolated, headless simulator. Never select a personal device.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 scripts/assets.py
out="$PWD/.build/ios-test"
mkdir -p "$out/Devices"
simulator() { xcrun simctl --set "$out/Devices" "$@"; }
device=$(simulator create LumaSync-Test "${LUMA_DEVICE:-iPhone 17}")
cleanup() {
  simulator shutdown "$device" >/dev/null 2>&1 || true
  simulator delete "$device"
}
trap cleanup EXIT
simulator boot "$device"
# iPadOS may keep its existing window shape when a multitasking app requests
# rotation. Give only this test build a fixed full-screen aspect ratio.
xcodebuild -quiet -project App/apple/LumaSync.xcodeproj -scheme LumaSync \
  -destination "generic/platform=iOS Simulator" -sdk iphonesimulator -derivedDataPath "$out" \
  -configuration Release INFOPLIST_KEY_UIRequiresFullScreen=YES CODE_SIGNING_ALLOWED=NO build
app="$out/Build/Products/Release-iphonesimulator/LumaSync.app"
if [[ ! -s "$app/Assets.car" ]]; then
  printf '%s\n' 'The simulator app is missing its compiled asset catalog.' >&2
  exit 1
fi
for icons in CFBundleIcons 'CFBundleIcons~ipad'; do
  if [[ $(plutil -extract "$icons.CFBundlePrimaryIcon.CFBundleIconName" raw "$app/Info.plist") != AppIcon ]]; then
    printf 'The simulator app is missing the AppIcon entry in %s.\n' "$icons" >&2
    exit 1
  fi
done
simulator bootstatus "$device" -b
bundle=io.github.vailella.lumasync
simulator install "$device" "$app"
data=$(simulator get_app_container "$device" "$bundle" data)
report="$data/Documents/self-test.json"
for orientation in portrait landscape; do
  simulator launch "$device" "$bundle" --self-test "--$orientation"
  for i in {1..60}; do
    if [[ -f "$report" ]]; then break; fi
    sleep 1
  done
  simulator io "$device" screenshot "$out/simulator-$orientation.png"
  mv "$report" "$out/self-test-$orientation.json"
  python3 - "$out/self-test-$orientation.json" "$orientation" <<'CHECK'
import json, sys
with open(sys.argv[1]) as report:
    result = json.load(report)
print(sys.argv[2], result)
assert result["ok"], result
width, height = result["size"]
assert (width > height) == (sys.argv[2] == "landscape"), result["size"]
CHECK
  simulator terminate "$device" "$bundle"
done
simulator uninstall "$device" "$bundle"
