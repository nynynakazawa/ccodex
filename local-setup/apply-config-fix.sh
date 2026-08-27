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

if command -v codex >/dev/null 2>&1; then
	printf '\nverifying with the app-style partial override...\n'
	if codex -c 'mcp_servers.codex_app.enabled_tools=["fork_thread"]' doctor 2>&1 |
		grep -qE '^[[:space:]]*.[[:space:]]*config[[:space:]]+loaded'; then
		printf 'config loads with the partial override: OK\n'
	else
		printf 'config still does not load — see: codex doctor\n' >&2
		exit 1
	fi
fi
