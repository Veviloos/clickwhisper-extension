#!/bin/bash
# SPDX-License-Identifier: Apache-2.0
# Copyright the project contributors. Licensed under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with the License.
# You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
# Εγκατάσταση της γέφυρας (όνομα έργου: project.json) (macOS, χωρίς sudo, idempotent).
# Χρήση: ./install.sh [--dry-run]
# Προαιρετικά: NODE_BIN=/πλήρες/path/node  OWNER_ID=123  (αλλιώς ρωτά)
set -euo pipefail

DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1
run() { if [ $DRY = 1 ]; then echo "[dry-run] $*"; else "$@"; fi; }
say() { echo "• $*"; }

SRC="$(cd "$(dirname "$0")" && pwd)"
PROJECT="$(sed -n 's/.*"name": *"\([^"]*\)".*/\1/p' "$SRC/project.json")"
BASE="$HOME/clickwhisper"
LABEL="com.clickwhisper.bridge"
NM_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
NM_FILE="$NM_DIR/$LABEL.json"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
KEY="$BASE/extension-key.pem"

if [ "$(uname)" != "Darwin" ]; then
  if [ $DRY = 1 ]; then echo "! Όχι macOS· συνεχίζω μόνο επειδή είναι --dry-run"; else echo "Μόνο για macOS."; exit 1; fi
fi
[ "$(id -u)" = 0 ] && { echo "Μην το τρέχεις με sudo/root."; exit 1; }

# Node με ΑΠΟΛΥΤΟ path (το Chrome και το launchd δεν έχουν το PATH σου)
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
case "$NODE_BIN" in /*) ;; *) echo "Δεν βρέθηκε node. Δες docs/install.el.md (βήμα 3, Node) ή δώσε NODE_BIN=/πλήρες/path/node"; exit 1;; esac
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || { echo "Χρειάζεται Node 22+ (βρέθηκε $NODE_MAJOR)."; exit 1; }
say "$PROJECT · Node: $NODE_BIN (v$NODE_MAJOR)"

# 1. Φάκελοι
run mkdir -p "$BASE/bridge" "$BASE/run" "$BASE/logs" "$BASE/downloads"
run chmod 700 "$BASE" "$BASE/run" "$BASE/logs"

# 2. Αρχεία γέφυρας
run cp "$SRC/bridge.mjs" "$SRC/native-host.mjs" "$SRC/project.json" "$BASE/bridge/"
HOST_SH="$BASE/bridge/native-host.sh"
if [ $DRY = 1 ]; then echo "[dry-run] γράφω $HOST_SH (exec $NODE_BIN native-host.mjs)"; else
  printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE_BIN" "$BASE/bridge/native-host.mjs" > "$HOST_SH"
  chmod 700 "$HOST_SH"
fi

# 3. Κλειδί επέκτασης -> σταθερό ID (το "key" μπαίνει στο manifest.json της επέκτασης)
if [ -f "$KEY" ]; then say "Υπάρχει ήδη κλειδί επέκτασης, το κρατάω."
elif [ $DRY = 1 ]; then echo "[dry-run] παράγω RSA-2048 στο $KEY"
else
  (umask 077; "$NODE_BIN" -e '
    const c=require("crypto");
    const {privateKey}=c.generateKeyPairSync("rsa",{modulusLength:2048});
    require("fs").writeFileSync(process.argv[1], privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
  ' "$KEY")
fi
EXT_ID="(θα υπολογιστεί)"
if [ -f "$KEY" ]; then
  read -r EXT_ID PUB_B64 < <("$NODE_BIN" -e '
    const c=require("crypto");
    const der=c.createPublicKey(require("fs").readFileSync(process.argv[1])).export({type:"spki",format:"der"});
    const id=[...c.createHash("sha256").update(der).digest("hex").slice(0,32)].map(h=>String.fromCharCode(97+parseInt(h,16))).join("");
    console.log(id, der.toString("base64"));
  ' "$KEY")
  if [ $DRY = 0 ]; then
    printf '%s\n' "$PUB_B64" > "$BASE/extension-manifest-key.txt"
    printf '%s\n' "$EXT_ID" > "$BASE/extension-id.txt"
  fi
fi
say "Extension ID: $EXT_ID"

# 4. Native messaging manifest (μόνο αυτό το ID)
run mkdir -p "$NM_DIR"
if [ $DRY = 1 ]; then echo "[dry-run] γράφω $NM_FILE (allowed_origins: chrome-extension://$EXT_ID/)"; else
  "$NODE_BIN" -e '
    const [file, hostPath, id] = process.argv.slice(1);
    require("fs").writeFileSync(file, JSON.stringify({
      name: "com.clickwhisper.bridge", description: process.argv[4] + " bridge",
      path: hostPath, type: "stdio", allowed_origins: [`chrome-extension://${id}/`]
    }, null, 2) + "\n");
  ' "$NM_FILE" "$HOST_SH" "$EXT_ID" "$PROJECT"
fi

# 5. config.json και secrets.env (0600)
if [ ! -f "$BASE/config.json" ]; then
  if [ $DRY = 1 ]; then echo "[dry-run] θα ρωτούσα το Telegram user ID και θα έγραφα config.json"; else
    OWNER="${OWNER_ID:-}"
    [ -n "$OWNER" ] || read -r -p "Το Telegram user ID σου (μόνο αριθμοί): " OWNER
    [[ "$OWNER" =~ ^[0-9]+$ ]] || { echo "Άκυρο ID."; exit 1; }
    (umask 077; printf '{\n  "owner_id": %s,\n  "model": "sonnet",\n  "allowlist": [],\n  "limits": { "maxMinutes": 15, "maxUsd": 1, "maxSteps": 50 }\n}\n' "$OWNER" > "$BASE/config.json")
  fi
fi
if [ ! -f "$BASE/secrets.env" ]; then
  if [ $DRY = 1 ]; then echo "[dry-run] θα ρωτούσα το token του bot (κρυφά) και θα έγραφα secrets.env"; else
    TOKEN="${TELEGRAM_BOT_TOKEN:-}"
    [ -n "$TOKEN" ] || { read -r -s -p "Token του ΝΕΟΥ bot από τον BotFather (δεν φαίνεται όσο γράφεις): " TOKEN; echo; }
    [[ "$TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || { echo "Το token δεν μοιάζει σωστό."; exit 1; }
    (umask 077; printf 'TELEGRAM_BOT_TOKEN=%s\n' "$TOKEN" > "$BASE/secrets.env")
    unset TOKEN
  fi
fi
for f in "$BASE/config.json" "$BASE/secrets.env"; do
  if [ -f "$f" ]; then
    MODE="$(stat -c '%a' "$f" 2>/dev/null || stat -f '%Lp' "$f")"
    if [ "$MODE" != "600" ]; then say "$f είχε $MODE → 600"; run chmod 600 "$f"; fi
  fi
done

# 6. LaunchAgent
run mkdir -p "$HOME/Library/LaunchAgents"
if [ $DRY = 1 ]; then echo "[dry-run] γράφω $PLIST (KeepAlive, RunAtLoad, ThrottleInterval 10)"; else
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE_BIN</string><string>$BASE/bridge/bridge.mjs</string></array>
  <key>WorkingDirectory</key><string>$BASE</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$BASE/logs/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$BASE/logs/launchd.err.log</string>
</dict>
</plist>
EOF
fi

if [ -f "$BASE/config.json" ] && [ -f "$BASE/secrets.env" ]; then
  run launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  run launchctl bootstrap "gui/$(id -u)" "$PLIST"
  say "Η γέφυρα ξεκίνησε (log: $BASE/logs/bridge.log)"
fi

echo
say "Βάλε στο manifest.json της επέκτασης:  \"key\": \"$(cat "$BASE/extension-manifest-key.txt" 2>/dev/null || echo '...')\""
say "(Το ίδιο υπάρχει στο $BASE/extension-manifest-key.txt.) Το ID πρέπει να βγει: $EXT_ID"
