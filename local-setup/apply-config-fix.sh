#!/bin/sh
# Give `mcp_servers.codex_app` a base definition in the user's Codex config.
#
# Why: the Codex desktop app sends `mcp_servers.codex_app.enabled_tools` as a
# per-thread config override. The app-server it spawns itself also receives the
# full server definition on argv (`-c mcp_servers.codex_app={command=...}`), so
# the partial override merges cleanly there. CCodex's long-running app-server
# (the remote-control daemon) never receives that base definition, so the
# override lands on an empty table with neither `command` nor `url`. Codex
# cannot infer a transport and fails the whole config load:
#
#   failed to load configuration: invalid transport in `mcp_servers.codex_app`
#
# The desktop app surfaces that as "could not resume this chat".
#
# This script writes the base definition into config.toml with `enabled = false`,
# so nothing is actually launched, and the app's own `-c` override still wins
# wherever it is passed (CLI overrides outrank config.toml).
#
# Idempotent. Safe to re-run.

set -eu

CODEX_HOME=${CODEX_HOME:-"$HOME/.codex"}
CONFIG="$CODEX_HOME/config.toml"

find_app_tools_dir() {
	for app in /Applications/ChatGPT.app /Applications/Codex.app; do
		dir="$app/Contents/Resources/plugins/openai-bundled/plugins/codex-app-tools"
		if [ -d "$dir" ]; then
			printf '%s\n' "$dir"
			return 0
		fi
	done
	return 1
}

if [ ! -f "$CONFIG" ]; then
	printf 'no config at %s — start the Codex app once, then re-run\n' "$CONFIG" >&2
	exit 1
fi

if grep -q '^\[mcp_servers\.codex_app\]' "$CONFIG"; then
	printf 'already present: [mcp_servers.codex_app] in %s\n' "$CONFIG"
	exit 0
fi

if ! TOOLS_DIR=$(find_app_tools_dir); then
	printf 'could not find the codex-app-tools plugin inside ChatGPT.app or Codex.app\n' >&2
	printf 'is the Codex desktop app installed?\n' >&2
	exit 1
fi

BACKUP="$CONFIG.pre-codex_app-fix-$(date +%Y%m%d-%H%M%S).bak"
cp -p "$CONFIG" "$BACKUP"
printf 'backup: %s\n' "$BACKUP"

cat >>"$CONFIG" <<EOF

# Added by ccodex local-setup/apply-config-fix.sh
# Base definition so the desktop app's partial override
# (mcp_servers.codex_app.enabled_tools) has something to merge into.
# enabled = false, so this server is never started from here; the app passes its
# own -c override where the tools are actually needed, and that override wins.
[mcp_servers.codex_app]
command = "$TOOLS_DIR/scripts/launch_codex_app_tools_mcp"
args = ["./server.mjs"]
cwd = "$TOOLS_DIR"
enabled = false
EOF

printf 'appended [mcp_servers.codex_app] to %s\n' "$CONFIG"

# Verify with a *stock* codex. Never `codex` from PATH: after `ccodex setup`
# that name resolves to the CCodex shim, whose doctor output is not the stock
# one, and the check would report a failure that isn't there.
find_stock_codex() {
	for app in /Applications/ChatGPT.app /Applications/Codex.app; do
		if [ -x "$app/Contents/Resources/codex" ]; then
			printf '%s\n' "$app/Contents/Resources/codex"
			return 0
		fi
	done
	for c in "${CCODEX_HOME:-$HOME/.ccodex}"/versions/*/node_modules/@openai/codex-darwin-arm64/vendor/*/bin/codex; do
		if [ -x "$c" ]; then
			printf '%s\n' "$c"
			return 0
		fi
	done
	return 1
}

if STOCK_CODEX=$(find_stock_codex); then
	printf '\nverifying with the app-style partial override...\n'
	# Match on the words only. The status glyph is multi-byte, and `.` in a C
	# locale matches one byte, so anchoring on it silently never matches.
	report=$("$STOCK_CODEX" -c 'mcp_servers.codex_app.enabled_tools=["fork_thread"]' doctor 2>&1 || true)
	if printf '%s\n' "$report" | grep -q 'could not be loaded'; then
		ok=0
	elif printf '%s\n' "$report" | grep -qE 'config[[:space:]]+loaded'; then
		ok=1
	else
		ok=0
	fi
	if [ "$ok" -eq 1 ]; then
		printf 'config loads with the partial override: OK\n'
	else
		printf 'config still does not load. Run for detail:\n' >&2
		printf '  %s doctor\n' "$STOCK_CODEX" >&2
		exit 1
	fi
else
	printf '\nno stock codex binary found; skipping verification\n'
fi
