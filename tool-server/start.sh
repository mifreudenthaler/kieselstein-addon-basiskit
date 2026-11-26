#!/usr/bin/env bash
# Tool-Server starten. Liest config/tool-server.conf.
#   start.sh              im Vordergrund (z. B. für einen Dienst)
#   start.sh --hintergrund   losgelöst, Ausgabe nach logs/start.out
set -euo pipefail
# Tool-Server ohne Bildschirm: ein geerbtes DISPLAY lässt die PDF-Erzeugung der Tools scheitern
unset DISPLAY
TOOLS=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
source "$TOOLS/config/tool-server.conf"

laeuft() { pgrep -f -- "-Dkieselstein.tools.server=$TOOLS " >/dev/null || pgrep -f -- "-Dkieselstein.tools.dir=$TOOLS " >/dev/null; }

if [ "${1:-}" = "--hintergrund" ]; then
  if laeuft; then
    echo "läuft bereits"
    exit 0
  fi
  setsid nohup bash "$TOOLS/start.sh" > "$TOOLS/logs/start.out" 2>&1 < /dev/null &
  echo "gestartet"
  exit 0
fi

# Java wie Kieselstein auf diesem Server (1.1.x: Java 11, 2.x: Java 21) – die Tools sind
# für Java 11 gebaut und laufen mit beiden. Reihenfolge: Einstellung TOOL_JDK, das Java
# des laufenden Kieselstein, ein JDK neben Kieselstein, ~/.kieselstein/jdk, java im Pfad.
JDK=${TOOL_JDK:-}
if [ -z "$JDK" ]; then
  # nur das Kieselstein neben diesem Tool-Server (andere, z. B. in Containern, laufen mit ihrem eigenen Java)
  KS_DIST="$(dirname "$TOOLS")/dist/"
  KS_JAVA=$(ps -eo args= | awk -v ks="$KS_DIST" '$1 ~ /\/bin\/java$/ && /kieselstein-standalone\.xml/ && index($0, ks) { print $1; exit }')
  [ -x "$KS_JAVA" ] && JDK=$(dirname "$(dirname "$KS_JAVA")")
fi
[ -n "$JDK" ] || JDK=$(ls -d "$TOOLS"/../dist/jdk* "$TOOLS"/../jdk* 2>/dev/null | head -1 || true)
[ -n "$JDK" ] || JDK=$(ls -d "$HOME"/.kieselstein/jdk/*jdk21* 2>/dev/null | head -1 || true)
[ -n "$JDK" ] && export JAVA_HOME="$JDK"
NAECHSTE=${NAECHSTE_STUFE_URL:-${PRODUKTION_URL:-}}

# Mitglied (nur in der Entwicklung): Tools, Einstellungen und Protokolle aus
# mitglieder/<id>/ statt aus diesem Ordner. Die Toolbox kommt immer aus dem
# Basiskit dieses Servers. Ohne MITGLIED bleibt alles wie bisher.
DATEN=$TOOLS
if [ -n "${MITGLIED:-}" ]; then
  [ "${STUFE:-test}" = "entwicklung" ] || { echo "MITGLIED gibt es nur in der Entwicklung (STUFE=${STUFE:-test})." >&2; exit 1; }
  DATEN="$TOOLS/mitglieder/$MITGLIED"
  [ -f "$DATEN/mitglied.conf" ] || { echo "Mitglied $MITGLIED: $DATEN/mitglied.conf fehlt." >&2; exit 1; }
  mkdir -p "$DATEN"/{deployments,archiv,config,logs}
  cp "$TOOLS/config/kieselstein-version" "$DATEN/config/" 2>/dev/null || true
  if [ -f "$TOOLS/deployments/toolbox.war" ] && ! cmp -s "$TOOLS/deployments/toolbox.war" "$DATEN/deployments/toolbox.war"; then
    rm -f "$DATEN/deployments/toolbox.war".{deployed,failed,undeployed,skipdeploy}
    cp "$TOOLS/deployments/toolbox.war" "$DATEN/deployments/.toolbox.war.neu"
    mv "$DATEN/deployments/.toolbox.war.neu" "$DATEN/deployments/toolbox.war"
  fi
  NAECHSTE=$(sed -n 's/^NAECHSTE_STUFE_URL=//p' "$DATEN/mitglied.conf")
fi
export JAVA_OPTS="-Xms64m -Xmx1024m -Djava.awt.headless=true -Djava.net.preferIPv4Stack=true -Dfile.encoding=UTF8 \
 -Dkieselstein.tools.server=$TOOLS \
 -Dkieselstein.tools.deployments=$DATEN/deployments \
 -Dkieselstein.tools.dir=$DATEN \
 -Dkieselstein.tools.pakete=$TOOLS/pakete \
 -Dkieselstein.tools.mitglied=${MITGLIED:-} \
 -Dkieselstein.tools.stufe=${STUFE:-test} \
 -Dkieselstein.server=${KIESELSTEIN_SERVER:-localhost:8080} \
 -Dkieselstein.tools.naechste=$NAECHSTE \
 -Djboss.server.log.dir=$TOOLS/logs"
exec "$TOOLS/server/bin/standalone.sh" -c tool-standalone.xml -b 0.0.0.0 \
  -Djboss.socket.binding.port-offset="${PORT_VERSATZ:-200}"
