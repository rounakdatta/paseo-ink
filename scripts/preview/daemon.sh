#!/usr/bin/env bash
# Runs the preview daemon in the foreground (web UI on 127.0.0.1:$INK_PREVIEW_PORT). Boards it
# makes count as ready while unclaimed (PASEO_INK_DEV_ALLOW_UNCLAIMED=1): use sample systems only.
set -euo pipefail
source "$(dirname "$0")/env.sh"
preview_env "$INK_PASEO_BIN" daemon run --home "$INK_PREVIEW_DIR/home"
