#!/usr/bin/env bash
# Tool-Server anhalten – über die Verwaltungsschnittstelle, nur von dieser Maschine.
set -euo pipefail
TOOLS=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
source "$TOOLS/config/tool-server.conf"
laeuft() { pgrep -f -- "-Dkieselstein.tools.server=$TOOLS " >/dev/null || pgrep -f -- "-Dkieselstein.tools.dir=$TOOLS " >/dev/null; }
if ! laeuft; then
  echo "läuft nicht"
  exit 0
fi
JDK=${TOOL_JDK:-}
[ -n "$JDK" ] || JDK=$(ls -d "$TOOLS"/../dist/jdk* "$TOOLS"/../jdk* 2>/dev/null | head -1 || true)
[ -n "$JDK" ] || JDK=$(ls -d "$HOME"/.kieselstein/jdk/*jdk21* 2>/dev/null | head -1 || true)
[ -n "$JDK" ] && export JAVA_HOME="$JDK"
"$TOOLS/server/bin/jboss-cli.sh" --connect \
  --controller="localhost:$((9990 + ${PORT_VERSATZ:-200}))" --command=":shutdown" >/dev/null
for i in $(seq 1 30); do
  laeuft || { echo "angehalten"; exit 0; }
  sleep 1
done
echo "hält nicht an" >&2
exit 1
