#!/bin/bash
# Double-click to open Be an Engineer Video Editor.
# Builds on first run (and after code changes), serves on localhost:5274, then
# opens the installed app, which has its own icon in the Dock and Launchpad.
# Before it is installed, it opens a Chrome window: click "Install" in the
# editor's left rail (or the install icon in the address bar) once.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
PORT=5274
URL="http://localhost:$PORT/"

[ -d node_modules ] || npm install || exit 1
if [ ! -f dist/index.html ] || [ -n "$(find src index.html public vite.config.ts -newer dist/index.html -print -quit)" ]; then
  echo "Building…"
  npm run build || exit 1
fi

if ! curl -sf "$URL" >/dev/null 2>&1; then
  nohup npx vite preview --port "$PORT" --strictPort > .preview.log 2>&1 &
  for _ in $(seq 1 40); do curl -sf "$URL" >/dev/null 2>&1 && break; sleep 0.25; done
fi

# The installed app is a Chrome app shim whose Info.plist points at our URL.
find_app() {
  for a in "$HOME/Applications/Chrome Apps.localized/"*.app "$HOME/Applications/"*.app; do
    [ -f "$a/Contents/Info.plist" ] || continue
    if /usr/libexec/PlistBuddy -c 'Print :CrAppModeShortcutURL' "$a/Contents/Info.plist" 2>/dev/null | grep -q "localhost:$PORT"; then
      echo "$a"
      return
    fi
  done
}

APP="$(find_app)"
if [ -n "$APP" ]; then
  open "$APP"
  exit 0
fi

CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE="$HOME/Library/Application Support/Be an Engineer Video Editor"
if [ -x "$CHROME" ]; then
  "$CHROME" --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --new-window "$URL" --window-size=1600,1000 >/dev/null 2>&1 &
else
  open "$URL"
fi
