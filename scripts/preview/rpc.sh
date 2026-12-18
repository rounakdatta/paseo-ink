#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
preview_env node "$(dirname "$0")/rpc.mjs" "$@"
