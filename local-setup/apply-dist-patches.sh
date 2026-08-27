#!/bin/sh
# Apply the paginated-history fix to an npm-installed CCodex.
#
# Only needed if you install CCodex from npm / the upstream installer, where the
# shipped `dist/` is prebuilt. If you build this fork from source instead
# (`npm run build`), the fix is already in `src/` and you do not need this.
#
# What it fixes: newer stock Codex app-servers reject
# `thread/read(includeTurns=true)` for threads stored in paginated form:
#
#   paginated threads do not support thread/read(includeTurns=true)
#
# CCodex 0.4.18 has no fallback for that, so opening such a chat fails. The
# patch adds one, reading the same history through `thread/turns/list` +
# `thread/items/list`.
#
# Idempotent: re-running detects an already-patched install and stops.

set -eu

CCODEX_HOME=${CCODEX_HOME:-"$HOME/.ccodex"}
DIST="$CCODEX_HOME/current/node_modules/@gkorepanov/ccodex/dist"
PATCHES=$(CDPATH='' cd -- "$(dirname -- "$0")/patches" && pwd)

if [ ! -d "$DIST" ]; then
	printf 'no CCodex dist at %s\n' "$DIST" >&2
	printf 'install it first: npm install -g @gkorepanov/ccodex && ccodex setup\n' >&2
	exit 1
fi

if grep -q "readStockThreadWithTurns" "$DIST/handoff/service.js" 2>/dev/null; then
	printf 'already patched: %s\n' "$DIST"
	exit 0
fi

PKG="$CCODEX_HOME/current/node_modules/@gkorepanov/ccodex"
SET="handoff/service.js:handoff-service.js.patch gateway/clientConnection.js:gateway-clientConnection.js.patch"

# Dry-run everything first, so a bad match cannot leave a half-patched install.
for pair in $SET; do
	if ! patch -p1 --dry-run -d "$PKG" <"$PATCHES/${pair#*:}" >/dev/null 2>&1; then
		printf 'patch does not apply to %s\n' "${pair%%:*}" >&2
		printf 'your CCodex version probably differs from 0.4.18 — nothing was changed\n' >&2
		exit 1
	fi
done

STAMP=$(date +%Y%m%d-%H%M%S)
for pair in $SET; do
	target=${pair%%:*}
	cp -p "$DIST/$target" "$DIST/$target.pre-paginated-hotfix-$STAMP"
	patch -p1 -d "$PKG" <"$PATCHES/${pair#*:}"
	printf 'patched %s (backup: %s.pre-paginated-hotfix-%s)\n' "$target" "$target" "$STAMP"
done

cat <<'EOF'

Done. Restart the Codex desktop app to pick it up.

Note: `ccodex update` replaces dist/ and reverts this. Re-run this script after
every update, or build this fork from source instead.
EOF
