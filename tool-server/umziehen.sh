#!/usr/bin/env bash
# Umzug eines Servers von Basiskit 0.2.x („addons", „Zentrale") auf 0.3 („tools", „Toolbox").
#
#   umziehen.sh <kieselstein-ordner> --tools <ordner mit neu gebauten Tool-WARs>
#   umziehen.sh <kieselstein-ordner> --zurueck
#   --nicht-starten   nach dem Umzug nicht starten (z. B. Entwicklung, die gerade nicht läuft)
#
# Ablauf: Server anhalten · Sicherung (Einstellungen, Pakete, Skripte) als tar neben dem
# Kieselstein-Ordner · addons/ → tools/ · Einstellungen umbenennen · Basiskit 0.3 einrichten
# (Toolbox, Skripte, WildFly-Konfiguration) · jedes installierte Tool durch seinen Neubau
# ersetzen · starten und warten, bis alles läuft.
#
# Alte Tool-Pakete laufen unter 0.3 nicht (andere Systemeigenschaften und Anmeldung über die
# Toolbox); fehlt für ein installiertes Tool der Neubau, bricht der Umzug VOR jeder Änderung ab.
# Kieselstein selbst wird nicht angefasst. Ausgabe in Zeilen; die letzte beginnt mit OK oder FEHLER.
set -euo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
KS=${1:?Aufruf: umziehen.sh <kieselstein-ordner> --tools <ordner> | --zurueck}
shift
NEU="" ZURUECK="" STARTEN=1
while [ $# -gt 0 ]; do
  case "$1" in
    --tools) NEU=$(cd "$2" && pwd); shift 2 ;;
    --zurueck) ZURUECK=1; shift ;;
    --nicht-starten) STARTEN=""; shift ;;
    *) echo "Unbekannte Angabe: $1" >&2; exit 2 ;;
  esac
done
ALT="$KS/addons"
TOOLS="$KS/tools"
fehler() { echo "FEHLER: $*"; exit 1; }

# ---------------------------------------------------------------- zurück
if [ -n "$ZURUECK" ]; then
  SICH=$(ls -t "$KS"/tools-umzug-sicherung-*.tar.gz 2>/dev/null | head -1)
  [ -n "$SICH" ] || fehler "Keine Sicherung tools-umzug-sicherung-*.tar.gz unter $KS."
  [ -d "$TOOLS" ] || fehler "$TOOLS gibt es nicht – nichts zurückzunehmen."
  [ -e "$ALT" ] && fehler "$ALT gibt es schon."
  echo "Tool-Server anhalten …"
  bash "$TOOLS/stopp.sh" >/dev/null 2>&1 || true
  mv "$TOOLS" "$ALT"
  # Einstellungen, Pakete und Skripte wie vor dem Umzug; neue Dateien des Umzugs entfernen
  rm -rf "$ALT/deployments" "$ALT/config" "$ALT"/mitglieder/*/deployments "$ALT"/mitglieder/*/config
  rm -f "$ALT"/*.sh "$ALT/server/standalone/configuration/tool-standalone.xml"
  tar -xzf "$SICH" -C "$KS"
  echo "Zurückgesetzt aus $SICH. Starten: bash $ALT/start.sh --hintergrund"
  bash "$ALT/start.sh" --hintergrund >/dev/null 2>&1 || true
  echo "OK zurück auf addons/"
  exit 0
fi

# ---------------------------------------------------------------- prüfen, bevor etwas geändert wird
[ -n "$NEU" ] || fehler "--tools <ordner> fehlt (die neu gebauten Tool-WARs)."
[ -d "$ALT" ] || fehler "$ALT gibt es nicht – schon umgezogen oder falscher Ordner?"
[ -e "$TOOLS" ] && fehler "$TOOLS gibt es schon."
[ -f "$HIER/einrichten.sh" ] && [ -f "$HIER/VERSION" ] || fehler "Dieses Skript gehört ins entpackte Basiskit-Paket 0.3 (einrichten.sh und VERSION daneben)."
STUFE=$(sed -n 's/^STUFE=//p' "$ALT/config/addon-server.conf" 2>/dev/null | tail -1)
[ -n "$STUFE" ] || fehler "Keine Stufe in $ALT/config/addon-server.conf."
echo "Stufe: $STUFE · Basiskit bisher $(cat "$ALT/config/basiskit-version" 2>/dev/null || echo ?) → $(cat "$HIER/VERSION")"
fehlt=""
# Auf einem Entwicklungsserver hat jedes Mitglied eigene Pakete (mitglieder/<id>/deployments)
for w in "$ALT"/deployments/*.war "$ALT"/mitglieder/*/deployments/*.war; do
  [ -e "$w" ] || continue
  n=$(basename "$w")
  [ "$n" = "zentrale.war" ] && continue
  if [ -d "$w" ]; then fehlt+=" $n(Live-Modus)"; continue; fi
  [ -f "$NEU/$n" ] || fehlt+=" $(basename "$(dirname "$(dirname "$w")")")/$n"
done
[ -z "$fehlt" ] || fehler "Für diese installierten Tools fehlt der Neubau in $NEU:$fehlt"
for w in "$NEU"/*.war; do
  unzip -l "$w" 2>/dev/null | grep -q 'WEB-INF/classes/tool.properties' || python3 -c "import zipfile,sys; sys.exit(0 if 'WEB-INF/classes/tool.properties' in zipfile.ZipFile(sys.argv[1]).namelist() else 1)" "$w" \
    || fehler "$(basename "$w") ist kein Neubau für Basiskit 0.3 (tool.properties fehlt)."
done
frei=$(df -Pm "$KS" | awk 'NR==2 {print $4}')
[ "$frei" -gt 500 ] || fehler "Nur $frei MB frei unter $KS."

# ---------------------------------------------------------------- umziehen
echo "Tool-Server anhalten …"
bash "$ALT/stopp.sh" >/dev/null 2>&1 || true
for i in $(seq 1 30); do pgrep -f -- "-Dkieselstein.addons.dir=$ALT" >/dev/null || pgrep -f -- "-Dkieselstein.addons.server=$ALT" >/dev/null || break; sleep 1; done

ZEIT=$(date +%Y%m%d-%H%M%S)
SICH="$KS/tools-umzug-sicherung-$ZEIT.tar.gz"
echo "Sicherung: $SICH"
( cd "$KS" && tar -czf "$SICH" addons/config addons/deployments addons/start.sh addons/stopp.sh addons/status.sh \
    $( [ -f addons/mitglied.sh ] && echo addons/mitglied.sh ) \
    $( for m in addons/mitglieder/*/; do [ -d "$m" ] && echo "${m}config ${m}deployments ${m}mitglied.conf"; done ) 2>/dev/null )

mv "$ALT" "$TOOLS"
C="$TOOLS/config"
mv "$C/addon-server.conf" "$C/tool-server.conf"
sed -i 's/^ADDON_JDK=/TOOL_JDK=/; s#^\(NAECHSTE_STUFE_URL=.*\)/zentrale#\1/toolbox#; s/Addon-Server/Tool-Server/; s/Zentrale/Toolbox/' "$C/tool-server.conf"
[ -f "$C/zentrale.properties" ] && mv "$C/zentrale.properties" "$C/toolbox.properties"
# WildFly-Konfiguration neu aus der unveränderten standalone.xml (einrichten.sh legt sie an)
rm -f "$TOOLS/server/standalone/configuration/addon-standalone.xml"
# alte Toolbox und alte Skripte weg; einrichten.sh setzt die neuen
mv "$TOOLS/deployments/zentrale.war" "$TOOLS/archiv/zentrale-vor-umzug-$ZEIT.war" 2>/dev/null || true
rm -f "$TOOLS"/deployments/zentrale.war.* "$TOOLS"/{start,stopp,status,mitglied}.sh
for m in "$TOOLS"/mitglieder/*/; do
  [ -d "$m" ] || continue
  # die Toolbox kopiert start.sh je Mitglied selbst hinein; die alte Zentrale darf dort nicht mehr liegen
  rm -f "$m"deployments/zentrale.war "$m"deployments/zentrale.war.*
  [ -f "$m/config/addon-server.conf" ] && mv "$m/config/addon-server.conf" "$m/config/tool-server.conf"
  [ -f "$m/config/zentrale.properties" ] && mv "$m/config/zentrale.properties" "$m/config/toolbox.properties"
done

echo "Basiskit $(cat "$HIER/VERSION") einrichten …"
bash "$HIER/einrichten.sh" "$KS" --stufe "$STUFE" | sed 's/^OK/  eingerichtet:/'

for w in "$NEU"/*.war; do
  n=$(basename "$w")
  gesetzt=0
  for d in "$TOOLS/deployments" "$TOOLS"/mitglieder/*/deployments; do
    [ -f "$d/$n" ] || continue
    gesetzt=1
    wo=$([ "$d" = "$TOOLS/deployments" ] && echo "" || echo "-$(basename "$(dirname "$d")")")
    cp "$d/$n" "$TOOLS/archiv/$n$wo.vor-umzug-$ZEIT"
    cp "$w" "$d/.$n.neu"
    rm -f "$d/$n".{deployed,failed,undeployed,skipdeploy,dodeploy}
    mv "$d/.$n.neu" "$d/$n"
    touch "$d/$n.dodeploy"
    echo "  $n${wo:+ (Mitglied ${wo#-})} ersetzt (altes im Archiv)"
  done
  [ "$gesetzt" = 1 ] || echo "  $n war hier nicht installiert – übersprungen"
done

if [ -z "$STARTEN" ]; then echo "OK umgezogen (nicht gestartet): $TOOLS, Sicherung $SICH"; exit 0; fi
echo "Tool-Server starten …"
bash "$TOOLS/start.sh" --hintergrund >/dev/null 2>&1 || true
for i in $(seq 1 120); do
  sleep 2
  offen=0; kaputt=""
  MIT=$(sed -n 's/^MITGLIED=//p' "$TOOLS/config/tool-server.conf" | tail -1)
  D="$TOOLS/deployments"; [ -n "$MIT" ] && [ -d "$TOOLS/mitglieder/$MIT/deployments" ] && D="$TOOLS/mitglieder/$MIT/deployments"
  for w in "$D"/*.war; do
    [ -e "$w" ] || continue
    [ -e "$w.failed" ] && kaputt+=" $(basename "$w")"
    [ -e "$w.deployed" ] || offen=1
  done
  [ -n "$kaputt" ] && fehler "Gestartet, aber Fehler bei:$kaputt – Protokoll $TOOLS/logs/server.log; zurück mit: bash $0 $KS --zurueck"
  [ "$offen" = 0 ] && break
done
[ "$offen" = 0 ] || fehler "Nach 4 Minuten läuft noch nicht alles – $TOOLS/logs/server.log"
bash "$TOOLS/status.sh" || true
echo "OK umgezogen: $TOOLS, Sicherung $SICH"
