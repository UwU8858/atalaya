#!/bin/sh
# The guard in front of every Atalaya hook. It FAILS OPEN: with Atalaya off (no socket), switched off on
# purpose (ATALAYA_HOOKS=off), or without a Node new enough, it exits 0 at once, prints nothing and
# the terminal goes on as if this plugin did not exist.
#
# One thing it does say, and only to the dashboard: when Atalaya IS running but this terminal's Node is missing or older
# than 24, it leaves a one-line note in Atalaya's own state folder (run/needs-node.<session id>), so the dashboard can tell
# the person "this terminal cannot be answered: update Node" instead of just never answering. Nothing is printed.
S="${ATALAYA_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/atalaya}"
[ -S "$S/run/hooks.sock" ] || exit 0
[ "$ATALAYA_HOOKS" = off ] && exit 0
N=
case "$CLAUDE_CODE_SESSION_ID" in
  ""|*[!0-9a-fA-F-]*) ;;
  *) [ "${#CLAUDE_CODE_SESSION_ID}" -le 64 ] && N="$S/run/needs-node.$CLAUDE_CODE_SESSION_ID" ;;
esac
note() { [ -n "$N" ] && (umask 077; printf '%s\n' "$1" > "$N") 2>/dev/null; }
command -v node >/dev/null 2>&1 || { note none; exit 0; }
V="$(node -p 'process.versions.node' 2>/dev/null)"
case "${V%%.*}" in
  2[4-9]|[3-9][0-9]) [ -n "$N" ] && rm -f "$N" 2>/dev/null ;;
  *) note "${V:-none}"; exit 0 ;;
esac
# Any Node 24 is enough HERE (the hook client is small); the `atalaya` command itself asks for 24.11 ("engines").
# A checkout runs the TypeScript (Node 24 strips the types); the npm package ships only the compiled client.js, because
# Node will not run TypeScript from inside node_modules.
D="$(dirname "$0")"
[ -f "$D/client.ts" ] && C="$D/client.ts" || C="$D/client.js"
exec node --no-warnings "$C" "$@" 2>/dev/null
