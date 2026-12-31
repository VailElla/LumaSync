#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Both Android entry points resolve inputs before switching to the checkout.
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$sdk" && ( -z "${BUILD_TOOLS:-}" || -z "${ANDROID_JAR:-}" ) ]]; then
    echo "Set ANDROID_HOME or both BUILD_TOOLS and ANDROID_JAR for Android SDK 35." >&2
    exit 1
fi
bt="${BUILD_TOOLS:-$sdk/build-tools/35.0.0}"
jar="${ANDROID_JAR:-$sdk/platforms/android-35/android.jar}"
if [[ "$bt" != /* ]]; then bt="$PWD/$bt"; fi
if [[ "$jar" != /* ]]; then jar="$PWD/$jar"; fi
if [[ ! -f "$jar" || ! -s "$jar" || ! -r "$jar" ]]; then
    echo "Missing Android SDK platform. Install platforms;android-35 or set ANDROID_JAR." >&2
    exit 1
fi
CDPATH='' cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
out="$PWD/.build/android"
mkdir -p "$out"

require_android_tools() {
    local tool
    for tool in "$@"; do
        if [[ ! -f "$bt/$tool" || ! -x "$bt/$tool" ]]; then
            echo "Missing Android SDK tool $tool. Install build-tools;35.0.0 or set BUILD_TOOLS." >&2
            exit 1
        fi
    done
}
