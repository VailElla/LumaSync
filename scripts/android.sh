#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sdk="${ANDROID_HOME:?Set ANDROID_HOME to an Android SDK with platform and build-tools 35}"
bt="${BUILD_TOOLS:-$sdk/build-tools/35.0.0}"
jar="${ANDROID_JAR:-$sdk/platforms/android-35/android.jar}"
out="$PWD/.build/android"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex" "$work/generated" "$out"
python3 scripts/assets.py
"$bt/aapt2" compile --dir App/android/res -o "$work/res.zip"
"$bt/aapt2" link -I "$jar" --manifest App/android/AndroidManifest.xml --java "$work/generated" -A App/web -o "$work/base.apk" "$work/res.zip"
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$bt/core-lambda-stubs.jar:$jar" -d "$work/classes" App/android/*.java "$work/generated/io/github/vailella/lumasync/R.java"
"$bt/d8" --lib "$jar" --min-api 26 --output "$work/dex" "$work/classes"/io/github/vailella/lumasync/*.class
(cd "$work/dex" && zip -q "$work/base.apk" classes.dex)
"$bt/zipalign" -f -p 4 "$work/base.apk" "$out/unsigned.apk"
"$bt/aapt2" dump resources "$out/unsigned.apk" > "$work/resources.txt"
grep -Fq 'res/mipmap-anydpi-v26/ic_launcher.xml' "$work/resources.txt"
grep -Fq 'res/mipmap-anydpi-v33/ic_launcher.xml' "$work/resources.txt"
if [[ -n "${LUMA_KEYSTORE:-}" ]]; then
    "$bt/apksigner" sign --ks "$LUMA_KEYSTORE" --ks-pass "file:$LUMA_PASS_FILE" --ks-key-alias lumasync \
        --out "$out/LumaSync-Android.apk" "$out/unsigned.apk"
    "$bt/apksigner" verify --verbose "$out/LumaSync-Android.apk"
fi
