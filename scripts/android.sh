#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
set -euo pipefail
if [[ -n "${LUMA_KEYSTORE:-}" || -n "${LUMA_PASS_FILE:-}" ]]; then
    if [[ -z "${LUMA_KEYSTORE:-}" || -z "${LUMA_PASS_FILE:-}" ]]; then
        echo "Signing requires both LUMA_KEYSTORE and LUMA_PASS_FILE." >&2
        exit 1
    fi
    for input in "$LUMA_KEYSTORE" "$LUMA_PASS_FILE"; do
        if [[ ! -f "$input" || ! -r "$input" || ! -s "$input" ]]; then
            echo "Signing inputs must be readable, nonempty files." >&2
            exit 1
        fi
    done
    if [[ "$LUMA_KEYSTORE" != /* ]]; then LUMA_KEYSTORE="$PWD/$LUMA_KEYSTORE"; fi
    if [[ "$LUMA_PASS_FILE" != /* ]]; then LUMA_PASS_FILE="$PWD/$LUMA_PASS_FILE"; fi
fi
# shellcheck source=scripts/android-env.sh
source "$(dirname "$0")/android-env.sh"
require_android_tools aapt aapt2 d8 zipalign
if [[ -n "${LUMA_KEYSTORE:-}" ]]; then
    require_android_tools apksigner
fi
if [[ ! -s "$bt/core-lambda-stubs.jar" ]]; then
    echo "Missing core-lambda-stubs.jar in Android build tools." >&2
    exit 1
fi
work=$(mktemp -d "$out/package.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex" "$work/generated"
python3 scripts/assets.py --web-only
"$bt/aapt2" compile --dir App/android/res -o "$work/res.zip"
"$bt/aapt2" link -I "$jar" --manifest App/android/AndroidManifest.xml --java "$work/generated" -A App/web -o "$work/base.apk" "$work/res.zip"
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$bt/core-lambda-stubs.jar:$jar" -d "$work/classes" App/android/*.java "$work/generated/io/github/vailella/lumasync/R.java"
"$bt/d8" --lib "$jar" --min-api 26 --output "$work/dex" "$work/classes"/io/github/vailella/lumasync/*.class
(cd "$work/dex" && zip -q "$work/base.apk" classes*.dex)
apk="$work/unsigned.apk"
"$bt/zipalign" -f -p 4 "$work/base.apk" "$apk"
"$bt/zipalign" -c -p 4 "$apk"
"$bt/aapt2" dump resources "$apk" > "$work/resources.txt"
grep -Fq 'res/mipmap-anydpi-v26/ic_launcher.xml' "$work/resources.txt"
grep -Fq 'res/mipmap-anydpi-v33/ic_launcher.xml' "$work/resources.txt"
python3 scripts/release.py --android "$apk" "$bt/aapt"
packages=("$apk")
if [[ -n "${LUMA_KEYSTORE:-}" ]]; then
    signed="$work/LumaSync-Android.apk"
    "$bt/apksigner" sign --ks "$LUMA_KEYSTORE" --ks-pass "file:$LUMA_PASS_FILE" --ks-key-alias lumasync \
        --out "$signed" "$apk"
    "$bt/apksigner" verify --verbose "$signed"
    "$bt/zipalign" -c -p 4 "$signed"
    python3 scripts/release.py --android "$signed" "$bt/aapt"
    packages=("$signed" "$apk")
fi
python3 scripts/release.py --publish "$out" "${packages[@]}"
