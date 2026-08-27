#!/bin/sh
# Find leftover `launchctl submit` repair jobs and the debris they leave behind.
#
# Background: a repair script run with `launchctl submit` gets KeepAlive
# semantics. A one-shot script therefore restarts forever. One such job, left
# over from an attempt to fix the "could not resume this chat" error, was
# looping every 10 seconds: copying thread_history_1.sqlite (6 MB a time),
# deleting the thread's projection rows, and SIGTERMing whichever CCodex stock
# app-server held the database. It made the original symptom much worse and was
# invisible in ~/Library/LaunchAgents, because submitted jobs have no plist.
#
# Read-only. It reports; it does not remove anything.

set -eu

CODEX_HOME=${CODEX_HOME:-"$HOME/.codex"}
found=0

printf '== submitted launchd jobs mentioning codex/ccodex/repair ==\n'
jobs=$(launchctl list 2>/dev/null | awk '$3 !~ /^com\.apple\./ { print $3 }' |
	grep -iE 'ccodex|codex.*repair|repair.*codex' || true)
if [ -n "$jobs" ]; then
	for label in $jobs; do
		case "$label" in
		dev.ccodex.*)
			printf '  %s (installed by CCodex itself — leave it)\n' "$label"
			;;
		*)
			found=1
			printf '  %s  <-- suspicious\n' "$label"
			launchctl print "gui/$(id -u)/$label" 2>/dev/null |
				sed -n 's/^[[:space:]]*\(program\|runs\|last exit code\) = /      \1 = /p'
			printf '      remove with: launchctl remove %s\n' "$label"
			;;
		esac
	done
else
	printf '  none\n'
fi

printf '\n== leftover thread-history backups in %s ==\n' "$CODEX_HOME"
count=$(find "$CODEX_HOME" -maxdepth 1 -name 'thread_history_*.sqlite.*.bak' 2>/dev/null | wc -l | tr -d ' ')
if [ "$count" -gt 0 ]; then
	size=$(find "$CODEX_HOME" -maxdepth 1 -name 'thread_history_*.sqlite.*.bak' -exec du -ch {} + 2>/dev/null |
		tail -1 | awk '{print $1}')
	printf '  %s files, %s total\n' "$count" "$size"
	if [ "$count" -gt 3 ]; then
		found=1
		printf '  <-- that many copies means something was looping\n'
		printf '  keep the oldest, drop the rest:\n'
		printf "    ls -t %s/thread_history_*.sqlite.*.bak | tail -n +2 | xargs rm -f\n" "$CODEX_HOME"
	fi
else
	printf '  none\n'
fi

printf '\n'
if [ "$found" -eq 1 ]; then
	printf 'Found something worth cleaning up.\n'
	exit 1
fi
printf 'Nothing suspicious.\n'
