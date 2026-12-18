#!/usr/bin/env bash
# Copies the working tree into the preview daemon and (re)installs it there.
set -euo pipefail
source "$(dirname "$0")/env.sh"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
plugin="$INK_PREVIEW_DIR/plugin"
rm -rf "$plugin" && mkdir -p "$plugin"
(cd "$repo" && git ls-files -co --exclude-standard | grep -v -E '^(node_modules|scripts|test)/' | tar -cf - -T -) | tar -xf - -C "$plugin"
config="$INK_PREVIEW_DIR/home/config.json"
if [ -f "$config" ] && ! grep -q '"pluginsEnabled": *true' "$config"; then
  node -e 'const f=process.argv[1],fs=require("fs");const c=JSON.parse(fs.readFileSync(f,"utf8"));c.pluginsEnabled=true;fs.writeFileSync(f,JSON.stringify(c,null,2));' "$config"
  echo "plugins switched on in the preview: restart scripts/preview/daemon.sh once" >&2
fi
run() { preview_env "$INK_PASEO_BIN" "$@" --home "$INK_PREVIEW_DIR/home"; }
run plugin remove ink >/dev/null 2>&1 || true
run plugin add "$plugin" | tail -1
