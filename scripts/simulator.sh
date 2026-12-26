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
xcodebuild -quiet -project App/apple/LumaSync.xcodeproj -scheme LumaSync \
  -destination "generic/platform=iOS Simulator" -sdk iphonesimulator -derivedDataPath "$out" \
  -configuration Release CODE_SIGNING_ALLOWED=NO build
simulator bootstatus "$device" -b
app="$out/Build/Products/Release-iphonesimulator/LumaSync.app"
bundle=io.github.vailella.lumasync
simulator install "$device" "$app"
simulator launch "$device" "$bundle" --self-test
data=$(simulator get_app_container "$device" "$bundle" data)
report="$data/Documents/self-test.json"
for i in {1..60}; do
  if [[ -f "$report" ]]; then break; fi
  sleep 1
done
simulator io "$device" screenshot "$out/simulator.png"
cp "$report" "$out/self-test.json"
python3 - "$report" <<'PY'
import json,sys
result=json.load(open(sys.argv[1]))
print(result)
assert result["ok"]
PY
simulator terminate "$device" "$bundle"
simulator uninstall "$device" "$bundle"
