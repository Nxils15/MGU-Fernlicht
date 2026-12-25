#!/bin/sh
# Startet den Hilfsdienst von Tacho Farben mit dem Node des Head Units.
# (BusyBox-sh-kompatibel; Datei muss LF-Zeilenenden haben.)
DIR="$(cd "$(dirname "$0")" && pwd)"

NODE="$(command -v node 2>/dev/null)"
if [ -z "$NODE" ]; then
  for c in /usr/bin/node /bin/node /usr/local/bin/node /opt/node/bin/node /opt/*/bin/node /var/opt/*/current/node; do
    if [ -x "$c" ]; then NODE="$c"; break; fi
  done
fi
if [ -z "$NODE" ]; then
  echo "tacho-probe: kein node gefunden" >&2
  exit 1
fi

exec "$NODE" "$DIR/tacho-probe.js" "$@"
