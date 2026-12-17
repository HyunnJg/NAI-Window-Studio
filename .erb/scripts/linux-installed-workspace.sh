#!/usr/bin/env bash
set -euo pipefail

# Start a fresh graphical login and unlock only the runner's temporary keyring.
export XDG_CURRENT_DESKTOP=XFCE
session_root="$(mktemp -d)"
export XDG_DATA_HOME="$session_root/data"
export XDG_RUNTIME_DIR="$session_root/run"
export XDG_CONFIG_HOME="$session_root/config"
mkdir -m 700 "$XDG_DATA_HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME"
printf '%s' "studio-test-$RANDOM-$RANDOM" | gnome-keyring-daemon --unlock --components=secrets
xfce4-session >"$XDG_RUNTIME_DIR/session.log" 2>&1 &
desktop=$!
trap 'kill "$desktop" 2>/dev/null || true; rm -rf -- "$session_root"' EXIT
for _ in {1..50}; do
  if xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id'; then break; fi
  sleep 0.2
done
xprop -root _NET_SUPPORTING_WM_CHECK | grep 'window id'

# Launch via the installed application menu entry before attaching any test harness.
entry="$(dpkg-query -L sdstudio-hyunnjg | grep -E '^/usr/share/applications/[^/]+\.desktop$')"
gio launch "$entry"
window=''
for _ in {1..100}; do
  while read -r id _ pid _; do
    if [[ "$(readlink "/proc/$pid/exe")" == "$1/sdstudio-hyunnjg" ]]; then
      window="$id"
      app_pid="$pid"
      break
    fi
  done < <(wmctrl -lp)
  [[ -n "$window" ]] && break
  sleep 0.2
done
test -n "$window"
echo "Opened the installed workspace from $entry"
wmctrl -ic "$window"
for _ in {1..100}; do
  if ! kill -0 "$app_pid" 2>/dev/null; then break; fi
  sleep 0.2
done
if kill -0 "$app_pid" 2>/dev/null; then
  echo "Workspace process $app_pid did not exit after closing its window" >&2
  exit 1
fi
npm run smoke:package -- "$1" generation
npm run smoke:package -- "$1" generation-mcp
npm run smoke:package -- "$1" generation-mask-assist
