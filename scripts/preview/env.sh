# Sourced by the preview scripts: a throwaway Paseo with its web UI on, to try the plugin end to
# end without touching the daemon you use day to day, even when run from inside one.
INK_PREVIEW_DIR="${INK_PREVIEW_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/.dev/preview}"
INK_PREVIEW_PORT="${INK_PREVIEW_PORT:-7793}"
INK_PASEO_BIN="${INK_PASEO_BIN:-$(command -v paseo || true)}"
[ -x "$INK_PASEO_BIN" ] || { echo "Set INK_PASEO_BIN to a paseo >= 0.21.5 binary" >&2; exit 1; }
mkdir -p "$INK_PREVIEW_DIR/home" && chmod 700 "$INK_PREVIEW_DIR"
[ -s "$INK_PREVIEW_DIR/password" ] || (umask 077 && head -c 24 /dev/urandom | base64 > "$INK_PREVIEW_DIR/password")
preview_env() {
  env -u PASEO_AGENT_ID -u PASEO_AGENT_CWD -u PASEO_WORKSPACE_ID \
    PASEO_HOME="$INK_PREVIEW_DIR/home" \
    PASEO_LISTEN="127.0.0.1:$INK_PREVIEW_PORT" \
    PASEO_PASSWORD="$(cat "$INK_PREVIEW_DIR/password")" \
    PASEO_RELAY_ENABLED=false \
    PASEO_WEB_UI_ENABLED=true \
    PASEO_VOICE_MODE_ENABLED=false \
    PASEO_DICTATION_ENABLED=false \
    PASEO_INK_DEV_ALLOW_UNCLAIMED="${PASEO_INK_DEV_ALLOW_UNCLAIMED:-1}" \
    "$@"
}
