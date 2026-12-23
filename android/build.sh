#!/usr/bin/env bash
# Builds the Frenskes GPX app (APK) with the plain Android SDK tools - no Gradle needed.
# Used by the GitHub workflow; GitHub's ubuntu runners have the Android SDK and Java 17.
#
# Environment:
#   ANDROID_HOME (or ANDROID_SDK_ROOT)   Android SDK
#   REPORT_EMAIL                         address the app mails to (required)
#   VERSION_CODE / VERSION_NAME          default 1 / 1.0
#   KEYSTORE_FILE, KEYSTORE_PASSWORD     signing key (alias "frenskes"); without them: debug key
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -d "$SDK" ] || { echo "Android SDK not found (ANDROID_HOME)"; exit 1; }
[ -n "${REPORT_EMAIL:-}" ] || { echo "REPORT_EMAIL is not set"; exit 1; }
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
PLAT="$(ls "$SDK/platforms" | grep -E '^android-[0-9]+$' | sort -V | tail -1)"
JAR="$SDK/platforms/$PLAT/android.jar"
TARGET="${PLAT#android-}"
VC="${VERSION_CODE:-1}"; VN="${VERSION_NAME:-1.0}"
echo "build-tools: $BT | platform: $PLAT | version $VN ($VC)"

rm -rf build && mkdir -p build/gen/be/frenskes/gpxmail build/classes build/dex
# config compiled into the app
python3 - "$REPORT_EMAIL" "$VN" > build/gen/be/frenskes/gpxmail/Config.java <<'PY'
import json, sys
print("package be.frenskes.gpxmail;\nfinal class Config {\n"
      f"    static final String EMAIL = {json.dumps(sys.argv[1])};\n"
      f"    static final String VERSION = {json.dumps(sys.argv[2])};\n}}")
PY

"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/base.apk -I "$JAR" --manifest AndroidManifest.xml --java build/gen \
  --min-sdk-version 24 --target-sdk-version "$TARGET" --version-code "$VC" --version-name "$VN" build/res.zip
javac --release 11 -encoding UTF-8 -classpath "$JAR" -d build/classes $(find src build/gen -name '*.java')
"$BT/d8" --release --min-api 24 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
cp build/base.apk build/unsigned.apk
(cd build/dex && zip -q -j ../unsigned.apk classes.dex)
"$BT/zipalign" -p -f 4 build/unsigned.apk build/aligned.apk

if [ -n "${KEYSTORE_FILE:-}" ]; then
  "$BT/apksigner" sign --ks "$KEYSTORE_FILE" --ks-key-alias frenskes --ks-pass env:KEYSTORE_PASSWORD \
    --out build/frenskes-gpx.apk build/aligned.apk
else
  echo "WARNING: no KEYSTORE_FILE, signing with a throw-away debug key (updates won't install over it)"
  keytool -genkeypair -keystore build/debug.jks -storepass android -keypass android -alias frenskes \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=debug" >/dev/null 2>&1
  "$BT/apksigner" sign --ks build/debug.jks --ks-key-alias frenskes --ks-pass pass:android \
    --out build/frenskes-gpx.apk build/aligned.apk
fi
"$BT/apksigner" verify build/frenskes-gpx.apk
echo "APK: android/build/frenskes-gpx.apk"
