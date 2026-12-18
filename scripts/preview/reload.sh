#!/usr/bin/env bash
# Puts the working tree into the installed preview copy and reloads it, keeping its data.
set -euo pipefail
source "$(dirname "$0")/env.sh"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
plugin="$INK_PREVIEW_DIR/plugin"
(cd "$repo" && git ls-files -co --exclude-standard | grep -v -E '^(node_modules|scripts|test)/' | tar -cf - -T -) | tar -xf - -C "$plugin"
preview_env "$INK_PASEO_BIN" plugin reload ink --home "$INK_PREVIEW_DIR/home" | tail -1
