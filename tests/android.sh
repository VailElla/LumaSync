#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
apk="${1:-}"
if [[ -n "$apk" && "$apk" != /* ]]; then
    apk="$PWD/$apk"
fi
# shellcheck source=scripts/android-env.sh
source "$(dirname "$0")/../scripts/android-env.sh"
require_android_tools aapt aapt2
apk="${apk:-$out/unsigned.apk}"
python3 scripts/release.py --android "$apk" "$bt/aapt"
work=$(mktemp -d "$out/tests.XXXXXX")
trap 'rm -rf "$work"' EXIT
javac -encoding UTF-8 -cp "$jar" -d "$work" App/android/{GattRecovery,BluetoothPermissions}.java tests/android/*.java
for suite in GattRecoveryTest BluetoothPermissionsTest; do
    java -ea -cp "$work" "io.github.vailella.lumasync.$suite"
done

"$bt/aapt" dump xmltree "$apk" AndroidManifest.xml > "$work/manifest"
for name in FOREGROUND_SERVICE FOREGROUND_SERVICE_CONNECTED_DEVICE POST_NOTIFICATIONS WAKE_LOCK BLUETOOTH_CONNECT BLUETOOTH_SCAN BLUETOOTH_ADVERTISE; do
    grep -Fq "\"android.permission.$name\"" "$work/manifest"
done
# Check the compiled service entry. 0x10 is FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE.
sed -n '/E: service /,/E: activity /p' "$work/manifest" > "$work/service"
grep -Fq '".BluetoothService"' "$work/service"
grep -Eq 'android:exported.*\)0x0$' "$work/service"
grep -Eq 'android:foregroundServiceType.*\)0x10$' "$work/service"

# Verify the packaged launcher layers, including the themed API 33 mask.
for api in 26 33; do
    "$bt/aapt" dump xmltree "$apk" "res/mipmap-anydpi-v$api/ic_launcher.xml" > "$work/icon"
    grep -Fq 'E: foreground' "$work/icon"
    grep -Fq 'E: background' "$work/icon"
    if [[ $api == 33 ]]; then
        grep -Fq 'E: monochrome' "$work/icon"
    fi
done
"$bt/aapt2" dump resources "$apk" > "$work/resources"
for layer in mark mark_background; do
    grep -Eq "res/drawable-night(-v8)?/$layer\.xml" "$work/resources"
done
