#!/usr/bin/env bash
# Stand dieses Addon-Servers in einer Zeile je Angabe – für die VS-Code-Erweiterung.
ADDONS=$(cd "$(dirname "$0")" && pwd)
conf() { sed -n "s/^$1=//p" "$ADDONS/config/addon-server.conf" 2>/dev/null; }
echo "basiskit=$(cat "$ADDONS/config/basiskit-version" 2>/dev/null)"
echo "kieselstein=$(cat "$ADDONS/config/kieselstein-version" 2>/dev/null)"
echo "stufe=$(conf STUFE)"
echo "versatz=$(conf PORT_VERSATZ)"
if pgrep -f -- "-Dkieselstein.addons.server=$ADDONS " >/dev/null || pgrep -f -- "-Dkieselstein.addons.dir=$ADDONS " >/dev/null; then echo "laeuft=ja"; else echo "laeuft=nein"; fi
# Mitglieder (nur Entwicklung): welches aktiv ist; die Addons sind dann die des Mitglieds
M=$(conf MITGLIED)
echo "mitglied=$M"
DATEN=$ADDONS
if [ -n "$M" ] && [ -d "$ADDONS/mitglieder/$M" ]; then
  DATEN="$ADDONS/mitglieder/$M"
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
  echo "addon=$n:$z"
done
# Pakete, die zum Installieren bereitliegen
for p in "$ADDONS"/pakete/*.war; do
  [ -f "$p" ] && echo "paket=$(basename "$p")"
done
