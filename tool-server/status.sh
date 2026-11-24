#!/usr/bin/env bash
# Stand dieses Tool-Servers in einer Zeile je Angabe – für die VS-Code-Erweiterung.
TOOLS=$(cd "$(dirname "$0")" && pwd)
conf() { sed -n "s/^$1=//p" "$TOOLS/config/tool-server.conf" 2>/dev/null; }
echo "basiskit=$(cat "$TOOLS/config/basiskit-version" 2>/dev/null)"
echo "kieselstein=$(cat "$TOOLS/config/kieselstein-version" 2>/dev/null)"
echo "stufe=$(conf STUFE)"
echo "versatz=$(conf PORT_VERSATZ)"
if pgrep -f -- "-Dkieselstein.tools.server=$TOOLS " >/dev/null || pgrep -f -- "-Dkieselstein.tools.dir=$TOOLS " >/dev/null; then echo "laeuft=ja"; else echo "laeuft=nein"; fi
# Mitglieder (nur Entwicklung): welches aktiv ist; die Tools sind dann die des Mitglieds
M=$(conf MITGLIED)
echo "mitglied=$M"
DATEN=$TOOLS
if [ -n "$M" ] && [ -d "$TOOLS/mitglieder/$M" ]; then
  DATEN="$TOOLS/mitglieder/$M"
  echo "naechste=$(sed -n 's/^NAECHSTE_STUFE_URL=//p' "$DATEN/mitglied.conf" 2>/dev/null)"
else
  echo "naechste=$(conf NAECHSTE_STUFE_URL)"
fi
for w in "$DATEN"/deployments/*.war; do
  [ -e "$w" ] || continue
  n=$(basename "$w" .war)
  z=startet
  [ -e "$w.deployed" ] && z=laeuft
  [ -d "$w" ] && [ -e "$w.deployed" ] && z=live
  [ -e "$w.failed" ] && z=fehler
  { [ -e "$w.skipdeploy" ] || [ -e "$w.undeployed" ]; } && z=abgeschaltet
  echo "tool=$n:$z"
done
# Pakete, die zum Installieren bereitliegen
for p in "$TOOLS"/pakete/*.war; do
  [ -f "$p" ] && echo "paket=$(basename "$p")"
done
