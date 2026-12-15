#!/bin/bash
# SPDX-License-Identifier: Apache-2.0
# Copyright the project contributors. Licensed under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with the License.
# You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
# Installs the bridge (project name: project.json) on macOS, without sudo, idempotent.
# Usage: ./install.sh [--dry-run]
# Optional: NODE_BIN=/full/path/to/node  OWNER_ID=123  TELEGRAM_BOT_TOKEN=...  (otherwise it asks)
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
  if [ $DRY = 1 ]; then echo "! Not macOS; going on only because this is --dry-run"; else echo "This only runs on macOS."; exit 1; fi
fi
[ "$(id -u)" = 0 ] && { echo "Don't run this with sudo or as root."; exit 1; }

# Node by ABSOLUTE path (Chrome and launchd don't have your PATH)
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
case "$NODE_BIN" in /*) ;; *) echo "Node not found. See docs/install.el.md (step 3, Node) or pass NODE_BIN=/full/path/to/node"; exit 1;; esac
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || { echo "Needs Node 22+ (found $NODE_MAJOR)."; exit 1; }
say "$PROJECT · Node: $NODE_BIN (v$NODE_MAJOR)"

# 1. Folders
run mkdir -p "$BASE/bridge" "$BASE/run" "$BASE/logs"
# Task files go to ~/Downloads/clickwhisper, which Chrome creates on the first one.
run chmod 700 "$BASE" "$BASE/run" "$BASE/logs"

# 2. Bridge files
run cp "$SRC/bridge.mjs" "$SRC/native-host.mjs" "$SRC/project.json" "$BASE/bridge/"
HOST_SH="$BASE/bridge/native-host.sh"
if [ $DRY = 1 ]; then echo "[dry-run] write $HOST_SH (exec $NODE_BIN native-host.mjs)"; else
  printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE_BIN" "$BASE/bridge/native-host.mjs" > "$HOST_SH"
  chmod 700 "$HOST_SH"
fi

# 3. Extension key -> stable ID (the "key" goes into the extension's manifest.json)
if [ -f "$KEY" ]; then say "Extension key already exists, keeping it."
elif [ $DRY = 1 ]; then echo "[dry-run] generate RSA-2048 key at $KEY"
else
  (umask 077; "$NODE_BIN" -e '
    const c=require("crypto");
    const {privateKey}=c.generateKeyPairSync("rsa",{modulusLength:2048});
    require("fs").writeFileSync(process.argv[1], privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
  ' "$KEY")
fi
EXT_ID="(computed on a real run)"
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

# 4. Native messaging manifest (this ID only)
run mkdir -p "$NM_DIR"
if [ $DRY = 1 ]; then echo "[dry-run] write $NM_FILE (allowed_origins: chrome-extension://$EXT_ID/)"; else
  "$NODE_BIN" -e '
    const [file, hostPath, id] = process.argv.slice(1);
    require("fs").writeFileSync(file, JSON.stringify({
      name: "com.clickwhisper.bridge", description: process.argv[4] + " bridge",
      path: hostPath, type: "stdio", allowed_origins: [`chrome-extension://${id}/`]
    }, null, 2) + "\n");
  ' "$NM_FILE" "$HOST_SH" "$EXT_ID" "$PROJECT"
fi

# 5. config.json and secrets.env (0600); existing files are left alone.
# A paste can arrive as an empty Enter first, so an empty answer is asked again (3 tries).
if [ ! -f "$BASE/config.json" ]; then
  if [ $DRY = 1 ]; then echo "[dry-run] would ask for your Telegram user ID and write config.json"; else
    OWNER="${OWNER_ID:-}"
    for _ in 1 2 3; do
      [ -n "$OWNER" ] && break
      read -r -p "Your Telegram user ID (digits only): " OWNER || true
      OWNER="${OWNER//[[:space:]]/}"
    done
    [ -n "$OWNER" ] || { echo "No user ID given, stopping. Run ./install.sh again when you have it."; exit 1; }
    [[ "$OWNER" =~ ^[0-9]+$ ]] || { echo "That ID isn't valid (digits only)."; exit 1; }
    (umask 077; printf '{\n  "owner_id": %s,\n  "model": "sonnet",\n  "allowlist": [],\n  "limits": { "maxMinutes": 15, "maxUsd": 1, "maxSteps": 50 }\n}\n' "$OWNER" > "$BASE/config.json")
  fi
fi
if [ ! -f "$BASE/secrets.env" ]; then
  if [ $DRY = 1 ]; then echo "[dry-run] would ask for the bot token (hidden) and write secrets.env"; else
    TOKEN="${TELEGRAM_BOT_TOKEN:-}"
    for _ in 1 2 3; do
      [ -n "$TOKEN" ] && break
      read -r -s -p "Token of your NEW bot from BotFather (hidden while you type): " TOKEN || true
      echo
      TOKEN="${TOKEN//[[:space:]]/}"
    done
    [ -n "$TOKEN" ] || { echo "No token given, stopping. Run ./install.sh again when you have it."; exit 1; }
    [[ "$TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] || { echo "That token doesn't look right."; exit 1; }
    (umask 077; printf 'TELEGRAM_BOT_TOKEN=%s\n' "$TOKEN" > "$BASE/secrets.env")
    unset TOKEN
  fi
fi
for f in "$BASE/config.json" "$BASE/secrets.env"; do
  if [ -f "$f" ]; then
    MODE="$(stat -c '%a' "$f" 2>/dev/null || stat -f '%Lp' "$f")"
    if [ "$MODE" != "600" ]; then say "$f had $MODE, set to 600"; run chmod 600 "$f"; fi
  fi
done

# 6. LaunchAgent
run mkdir -p "$HOME/Library/LaunchAgents"
if [ $DRY = 1 ]; then echo "[dry-run] write $PLIST (KeepAlive, RunAtLoad, ThrottleInterval 10)"; else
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
  # bootout returns before the old agent is gone; bootstrapping too early fails with "5: Input/output error".
  for _ in 1 2 3 4 5 6 7 8 9 10; do launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break; sleep 1; done
  run launchctl bootstrap "gui/$(id -u)" "$PLIST"
  say "Bridge started (log: $BASE/logs/bridge.log)"
fi

echo
say "Put this in the extension's manifest.json:  \"key\": \"$(cat "$BASE/extension-manifest-key.txt" 2>/dev/null || echo '...')\""
say "(It is also in $BASE/extension-manifest-key.txt.) The extension ID should come out as: $EXT_ID"
