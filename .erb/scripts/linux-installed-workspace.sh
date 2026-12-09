#!/usr/bin/env bash
set -euo pipefail

# Start a fresh graphical login and unlock only the runner's temporary keyring.
export XDG_CURRENT_DESKTOP=XFCE
export XDG_DATA_HOME="$(mktemp -d)"
export XDG_RUNTIME_DIR="$(mktemp -d)"
export XDG_CONFIG_HOME="$(mktemp -d)"
printf '%s' "studio-test-$RANDOM-$RANDOM" | gnome-keyring-daemon --unlock --components=secrets
xfce4-session >"$XDG_RUNTIME_DIR/session.log" 2>&1 &
desktop=$!
trap 'kill "$desktop" 2>/dev/null || true' EXIT
for _ in {1..50}; do
  if xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id'; then break; fi
  sleep 0.2
done
xprop -root _NET_SUPPORTING_WM_CHECK | grep 'window id'
npm run smoke:package -- "$1" generation-mcp
