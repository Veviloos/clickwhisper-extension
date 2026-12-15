#!/bin/bash
# SPDX-License-Identifier: Apache-2.0
# Copyright the project contributors. Licensed under the Apache License, Version 2.0
# (the "License"); you may not use this file except in compliance with the License.
# You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
# Undoes the install. Nothing is deleted for good: everything goes to the Trash (~/.Trash).
# Usage: ./uninstall.sh [--dry-run]
set -euo pipefail

DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1
run() { if [ $DRY = 1 ]; then echo "[dry-run] $*"; else "$@"; fi; }

LABEL="com.clickwhisper.bridge"
BASE="$HOME/clickwhisper"
TRASH="$HOME/.Trash"
STAMP="$(date +%Y%m%d-%H%M%S)"

to_trash() {
  [ -e "$1" ] || return 0
  run mkdir -p "$TRASH"
  local dest="$TRASH/$(basename "$1").$STAMP"
  while [ -e "$dest" ]; do dest="$dest.1"; done # never overwrite something already in the Trash
  run mv "$1" "$dest"
  echo "• Moved to Trash: $1"
}

run launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
to_trash "$HOME/Library/LaunchAgents/$LABEL.plist"
to_trash "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/$LABEL.json"

if [ -d "$BASE" ]; then
  ANSWER="n"
  [ $DRY = 1 ] || read -r -p "Move the folder $BASE to the Trash too (settings, token, logs, downloads)? [y/N] " ANSWER
  if [ "$ANSWER" = "y" ] || [ "$ANSWER" = "Y" ]; then to_trash "$BASE"; else echo "• Left $BASE as it was."; fi
fi
