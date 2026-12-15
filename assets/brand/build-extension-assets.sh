#!/bin/sh
# Rebuilds the extension's brand files in extension/public/ from the files in this folder.
# Needs rsvg-convert (librsvg) and Python 3 with Pillow.
set -eu
cd "$(dirname "$0")"
PUB=../../extension/public
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

for s in 16 32 48 128; do cp "icon-$s.png" "$PUB/icon-$s.png"; done

# The horizontal logo for the settings and welcome pages: the wordmark without its background, trimmed.
for v in light dark; do
  sed 's#<rect width="1200" height="320" fill="[^"]*"/>##' "wordmark-$v.svg" > "$TMP/w.svg"
  rsvg-convert -h 284 "$TMP/w.svg" -o "$TMP/w.png"
  python3 -c "import sys; from PIL import Image; i=Image.open(sys.argv[1]); i.crop(i.getbbox()).save(sys.argv[2])" \
    "$TMP/w.png" "$TMP/w-$v.png"
done
cp "$TMP/w-light.png" "$PUB/brand/logo-horizontal.png"
cp "$TMP/w-dark.png" "$PUB/brand/logo-horizontal-dark.png"

rsvg-convert panel-background.svg -o "$PUB/brand/panel-wave.png"
rsvg-convert page-background.svg -o "$TMP/page.png"
python3 -c "import sys; from PIL import Image; Image.open(sys.argv[1]).convert('RGB').save(sys.argv[2], quality=85)" \
  "$TMP/page.png" "$PUB/brand/wave.jpg"
