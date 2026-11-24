#!/usr/bin/env bash
# Addon-Server starten. Liest config/addon-server.conf.
#   start.sh              im Vordergrund (z. B. für einen Dienst)
#   start.sh --hintergrund   losgelöst, Ausgabe nach logs/start.out
set -euo pipefail
ADDONS=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
source "$ADDONS/config/addon-server.conf"

laeuft() { pgrep -f -- "-Dkieselstein.addons.server=$ADDONS " >/dev/null || pgrep -f -- "-Dkieselstein.addons.dir=$ADDONS " >/dev/null; }

if [ "${1:-}" = "--hintergrund" ]; then
  if laeuft; then
    echo "läuft bereits"
    exit 0
  fi
  setsid nohup bash "$ADDONS/start.sh" > "$ADDONS/logs/start.out" 2>&1 < /dev/null &
  echo "gestartet"
  exit 0
fi

# Java wie Kieselstein auf diesem Server (1.1.x: Java 11, 2.x: Java 21) – die Addons sind
# für Java 11 gebaut und laufen mit beiden. Reihenfolge: Einstellung ADDON_JDK, das Java
# des laufenden Kieselstein, ein JDK neben Kieselstein, ~/.kieselstein/jdk, java im Pfad.
JDK=${ADDON_JDK:-}
if [ -z "$JDK" ]; then
  # nur das Kieselstein neben diesem Addon-Server (andere, z. B. in Containern, laufen mit ihrem eigenen Java)
  KS_DIST="$(dirname "$ADDONS")/dist/"
  KS_JAVA=$(ps -eo args= | awk -v ks="$KS_DIST" '$1 ~ /\/bin\/java$/ && /kieselstein-standalone\.xml/ && index($0, ks) { print $1; exit }')
  [ -x "$KS_JAVA" ] && JDK=$(dirname "$(dirname "$KS_JAVA")")
fi
[ -n "$JDK" ] || JDK=$(ls -d "$ADDONS"/../dist/jdk* "$ADDONS"/../jdk* 2>/dev/null | head -1 || true)
[ -n "$JDK" ] || JDK=$(ls -d "$HOME"/.kieselstein/jdk/*jdk21* 2>/dev/null | head -1 || true)
[ -n "$JDK" ] && export JAVA_HOME="$JDK"
NAECHSTE=${NAECHSTE_STUFE_URL:-${PRODUKTION_URL:-}}

# Mitglied (nur in der Entwicklung): Addons, Einstellungen und Protokolle aus
# mitglieder/<id>/ statt aus diesem Ordner. Die Zentrale kommt immer aus dem
# Basiskit dieses Servers. Ohne MITGLIED bleibt alles wie bisher.
DATEN=$ADDONS
if [ -n "${MITGLIED:-}" ]; then
  [ "${STUFE:-test}" = "entwicklung" ] || { echo "MITGLIED gibt es nur in der Entwicklung (STUFE=${STUFE:-test})." >&2; exit 1; }
  DATEN="$ADDONS/mitglieder/$MITGLIED"
  [ -f "$DATEN/mitglied.conf" ] || { echo "Mitglied $MITGLIED: $DATEN/mitglied.conf fehlt." >&2; exit 1; }
  mkdir -p "$DATEN"/{deployments,archiv,config,logs}
  cp "$ADDONS/config/kieselstein-version" "$DATEN/config/" 2>/dev/null || true
  if [ -f "$ADDONS/deployments/zentrale.war" ] && ! cmp -s "$ADDONS/deployments/zentrale.war" "$DATEN/deployments/zentrale.war"; then
    rm -f "$DATEN/deployments/zentrale.war".{deployed,failed,undeployed,skipdeploy}
    cp "$ADDONS/deployments/zentrale.war" "$DATEN/deployments/.zentrale.war.neu"
    mv "$DATEN/deployments/.zentrale.war.neu" "$DATEN/deployments/zentrale.war"
  fi
  NAECHSTE=$(sed -n 's/^NAECHSTE_STUFE_URL=//p' "$DATEN/mitglied.conf")
fi
export JAVA_OPTS="-Xms64m -Xmx1024m -Djava.awt.headless=true -Djava.net.preferIPv4Stack=true -Dfile.encoding=UTF8 \
 -Dkieselstein.addons.server=$ADDONS \
 -Dkieselstein.addons.deployments=$DATEN/deployments \
 -Dkieselstein.addons.dir=$DATEN \
 -Dkieselstein.addons.pakete=$ADDONS/pakete \
 -Dkieselstein.addons.mitglied=${MITGLIED:-} \
 -Dkieselstein.addons.stufe=${STUFE:-test} \
 -Dkieselstein.server=${KIESELSTEIN_SERVER:-localhost:8080} \
 -Dkieselstein.addons.naechste=$NAECHSTE \
 -Djboss.server.log.dir=$ADDONS/logs"
exec "$ADDONS/server/bin/standalone.sh" -c addon-standalone.xml -b 0.0.0.0 \
  -Djboss.socket.binding.port-offset="${PORT_VERSATZ:-200}"
