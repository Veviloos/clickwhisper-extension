#!/usr/bin/env bash
# Builds the signed Android app: web build → Capacitor sync → Gradle release → release/Clickwhisper-<version>.apk.
# Needs: Node 24+ (Capacitor CLI), JDK 21, ANDROID_HOME (default /opt/android-sdk), ImageMagick `convert` for the icons,
# and the release key outside the repo: CW_KEYSTORE (default /home/claude/keys/clickwhisper-android.jks) with its
# password in CW_KEYSTORE_PASSWORD or in the file CW_KEYSTORE_PASSWORD_FILE (default …/android-keystore.txt).
set -euo pipefail
cd "$(dirname "$0")/.."
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
export CW_KEYSTORE="${CW_KEYSTORE:-/home/claude/keys/clickwhisper-android.jks}"
if [ -z "${CW_KEYSTORE_PASSWORD:-}" ]; then
  CW_KEYSTORE_PASSWORD="$(cat "${CW_KEYSTORE_PASSWORD_FILE:-$(dirname "$CW_KEYSTORE")/android-keystore.txt}")"
fi
export CW_KEYSTORE_PASSWORD
[ -f "$CW_KEYSTORE" ] || { echo "No release key at $CW_KEYSTORE" >&2; exit 1; }

VERSION="$(node -p "require('./package.json').version")"
IFS=. read -r MA MI PA <<<"${VERSION%%-*}"
CODE=$((MA * 10000 + MI * 100 + PA))

# Launcher icons from scripts/icon.png: the dark rounded square (100…924 of 1024) is the adaptive foreground on #111214.
RES=android/app/src/main/res
SQ="$(mktemp --suffix=.png)"
convert scripts/icon.png -crop 824x824+100+100 +repage -background '#111214' -flatten "$SQ"
for d in mdpi:1 hdpi:1.5 xhdpi:2 xxhdpi:3 xxxhdpi:4; do
  n="${d%%:*}"; s="${d##*:}"
  # 0.72: the orange dot stays inside the 66dp circle that launchers may crop the 108dp foreground to.
  fg=$(awk "BEGIN{print int(108*$s)}"); inner=$(awk "BEGIN{print int(108*$s*0.72)}"); ic=$(awk "BEGIN{print int(48*$s)}")
  convert "$SQ" -resize "${inner}x${inner}" -background '#111214' -gravity center -extent "${fg}x${fg}" "$RES/mipmap-$n/ic_launcher_foreground.png"
  convert scripts/icon.png -resize "${ic}x${ic}" "$RES/mipmap-$n/ic_launcher.png"
  convert "$SQ" -resize "${ic}x${ic}" \( +clone -alpha transparent -fill white -draw "circle $((ic/2)),$((ic/2)) $((ic/2)),0" \) -compose DstIn -composite "$RES/mipmap-$n/ic_launcher_round.png"
done
rm -f "$SQ"
sed -i 's|<color name="ic_launcher_background">#[0-9A-Fa-f]*</color>|<color name="ic_launcher_background">#111214</color>|' "$RES/values/ic_launcher_background.xml"

npx vite build --mode android # Android CSP, mermaid in dist/vendor (vite.config.mts)
npx cap sync android
(cd android && ./gradlew --no-daemon -q assembleRelease -PcwVersionName="$VERSION" -PcwVersionCode="$CODE")

mkdir -p release
OUT="release/Clickwhisper-$VERSION.apk"
cp android/app/build/outputs/apk/release/app-release.apk "$OUT"
"$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)/apksigner" verify "$OUT"
npx vite build # dist/ back to the Mac version (the Mac package uses it)
echo "APK: $OUT ($(du -h "$OUT" | cut -f1))"
