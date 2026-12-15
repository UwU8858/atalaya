#!/bin/sh
# The guard in front of every Atalaya hook. It FAILS OPEN: with Atalaya off (no socket), switched off on
# purpose (ATALAYA_HOOKS=off), or without a Node new enough, it exits 0 at once, prints nothing and
# the terminal goes on as if this plugin did not exist.
S="${ATALAYA_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/atalaya}"
[ -S "$S/run/hooks.sock" ] || exit 0
[ "$ATALAYA_HOOKS" = off ] && exit 0
command -v node >/dev/null 2>&1 || exit 0
case "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" in
  2[4-9]|[3-9][0-9]) ;;
  *) exit 0 ;;
esac
# A checkout runs the TypeScript (Node 24 strips the types); the npm package ships only the compiled client.js, because
# Node will not run TypeScript from inside node_modules.
D="$(dirname "$0")"
[ -f "$D/client.ts" ] && C="$D/client.ts" || C="$D/client.js"
exec node --no-warnings "$C" "$@" 2>/dev/null
