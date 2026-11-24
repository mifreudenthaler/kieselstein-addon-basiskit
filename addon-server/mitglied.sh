#!/usr/bin/env bash
# Mitglieder in der Entwicklung: je Mitglied ein Ordner mitglieder/<id>/ mit
# seinen Addons (deployments/), Einstellungen (config/) und Protokollen (logs/)
# und mitglied.conf (Name, Kieselstein-Datenbank, Test- und Produktionsserver).
#
#   mitglied.sh                  Liste: id|name|datenbank|aktiv
#   mitglied.sh zeigen <id>      mitglied.conf ausgeben
#   mitglied.sh anlegen <id>     Ordner anlegen (mitglied.conf von stdin, falls angegeben)
#   mitglied.sh umschalten <id>  Addon-Server auf das Mitglied umstellen; nennt es eine
#                                andere Datenbank, auch Kieselstein (Neustart, 1–2 Minuten)
#   mitglied.sh aus              ohne Mitglied (Addons aus addons/deployments wie früher)
#
# Nur auf einem Addon-Server der Stufe „entwicklung". Ausgabe in Zeilen „ART|Text"
# (SCHRITT, OK, INFO, FEHLER) für die VS-Code-Erweiterung.
set -uo pipefail
ADDONS=$(cd "$(dirname "$0")" && pwd)
KS=$(dirname "$ADDONS")
CONF="$ADDONS/config/addon-server.conf"
conf() { sed -n "s/^$1=//p" "$2" 2>/dev/null | tail -1; }
setzen() { # <datei> <schlüssel> <wert>
  if grep -q "^$2=" "$1"; then sed -i "s#^$2=.*#$2=$3#" "$1"; else echo "$2=$3" >> "$1"; fi
}
fehler() { echo "FEHLER|$*"; exit 1; }
gueltig() { [[ "$1" =~ ^[a-z0-9][a-z0-9-]{0,39}$ ]] || fehler "Ungültige Kennung „$1\" – nur a–z, 0–9 und Bindestrich."; }

[ "$(conf STUFE "$CONF")" = "entwicklung" ] || fehler "Mitglieder gibt es nur auf einem Addon-Server der Stufe Entwicklung (hier: $(conf STUFE "$CONF"))."
mkdir -p "$ADDONS/mitglieder"
AKTIV=$(conf MITGLIED "$CONF")

case "${1:-liste}" in
liste)
  for d in "$ADDONS"/mitglieder/*/; do
    [ -f "$d/mitglied.conf" ] || continue
    id=$(basename "$d")
    echo "$id|$(conf NAME "$d/mitglied.conf")|$(conf DATENBANK "$d/mitglied.conf")|$([ "$id" = "$AKTIV" ] && echo ja || echo nein)"
  done
  exit 0 ;;

zeigen)
  gueltig "${2:-}"
  cat "$ADDONS/mitglieder/$2/mitglied.conf" 2>/dev/null || fehler "Mitglied $2 gibt es nicht."
  exit 0 ;;

anlegen)
  gueltig "${2:-}"
  D="$ADDONS/mitglieder/$2"
  mkdir -p "$D"/{deployments,archiv,config,logs}
  if [ ! -t 0 ]; then
    tmp=$(mktemp "$D/.mitglied.conf.XXXX")
    cat > "$tmp"
    [ -s "$tmp" ] && mv "$tmp" "$D/mitglied.conf" || rm -f "$tmp"
  fi
  [ -f "$D/mitglied.conf" ] || printf 'NAME=%s\nDATENBANK=\nDOKUMENTE_DATENBANK=\nNAECHSTE_STUFE_URL=\n' "$2" > "$D/mitglied.conf"
  echo "OK|Mitglied $2 angelegt: $D"
  exit 0 ;;

aus|umschalten) ;;
*) fehler "Unbekannt: $1 (liste, zeigen, anlegen, umschalten, aus)" ;;
esac

# ------------------------------------------------------------------ umschalten
ZIEL=""
DB="" DOKDB=""
if [ "$1" = "umschalten" ]; then
  ZIEL=${2:-}
  gueltig "$ZIEL"
  M="$ADDONS/mitglieder/$ZIEL/mitglied.conf"
  [ -f "$M" ] || fehler "Mitglied $ZIEL gibt es nicht ($M fehlt)."
  DB=$(conf DATENBANK "$M")
  DOKDB=$(conf DOKUMENTE_DATENBANK "$M")
  [ -n "$DB" ] && [ -z "$DOKDB" ] && DOKDB="${DB}_DOKUMENTE"
  echo "SCHRITT|Auf $(conf NAME "$M") umschalten"
else
  echo "SCHRITT|Ohne Mitglied"
fi

exec 9>"$ADDONS/config/.mitglied.lock"
flock -n 9 || fehler "Es schaltet gerade schon jemand um."

# Kieselstein auf die Datenbank des Mitglieds – nur wenn es eine nennt und sie anders ist
KSCONF="$KS/kieselstein.conf"
JETZT_DB=$(conf MAIN_DB_NAME "$KSCONF")
JETZT_DOK=$(conf DOC_DB_NAME "$KSCONF")
KS_NEU=nein
if [ -n "$DB" ] && { [ "$DB" != "$JETZT_DB" ] || [ "$DOKDB" != "$JETZT_DOK" ]; }; then
  [ -f "$KSCONF" ] && [ -x "$KS/start.sh" ] && [ -x "$KS/stopp.sh" ] \
    || fehler "Kieselstein lässt sich hier nicht umschalten ($KSCONF, start.sh und stopp.sh werden gebraucht)."
  # Gibt es die Datenbanken? (nur wenn psql da ist – sonst merkt es der Start)
  if command -v psql >/dev/null; then
    H=$(conf MAIN_DB_HOST "$KSCONF") P=$(conf MAIN_DB_PORT "$KSCONF") U=$(conf MAIN_DB_USER "$KSCONF")
    for n in "$DB" "$DOKDB"; do
      r=$(PGPASSWORD=$(conf MAIN_DB_PASS "$KSCONF") PGCONNECT_TIMEOUT=5 psql -h "$H" -p "${P:-5432}" -U "$U" -d postgres -tAc \
        "SELECT 1 FROM pg_database WHERE datname = '$n'" 2>&1) || fehler "Datenbankserver nicht erreichbar: $r"
      [ "$r" = "1" ] || fehler "Die Datenbank $n gibt es auf $H nicht."
    done
  fi
  KS_NEU=ja
fi

echo "SCHRITT|Addon-Server anhalten"
bash "$ADDONS/stopp.sh" >/dev/null 2>&1 9>&- || fehler "Addon-Server hält nicht an."

if [ "$KS_NEU" = ja ]; then
  echo "SCHRITT|Kieselstein anhalten (bisher $JETZT_DB)"
  "$KS/stopp.sh" >/dev/null 2>&1 9>&- || fehler "Kieselstein hält nicht an."
  STEMPEL=$(date +%Y%m%d-%H%M%S)
  cp -p "$KSCONF" "$KS/data/kieselstein.conf.vor-mitglied-$STEMPEL"
  # Der Jackrabbit-Ordner gehört zur Dokumenten-Datenbank: je Datenbank einer
  if [ -d "$KS/data/jackrabbit" ] && [ "$DOKDB" != "$JETZT_DOK" ]; then
    rm -rf "$KS/data/jackrabbit-$JETZT_DOK"
    mv "$KS/data/jackrabbit" "$KS/data/jackrabbit-$JETZT_DOK"
    [ -d "$KS/data/jackrabbit-$DOKDB" ] && mv "$KS/data/jackrabbit-$DOKDB" "$KS/data/jackrabbit"
  fi
  sed -i "s/^MAIN_DB_NAME=.*/MAIN_DB_NAME=$DB/; s/^DOC_DB_NAME=.*/DOC_DB_NAME=$DOKDB/" "$KSCONF"
  echo "SCHRITT|Kieselstein mit $DB starten (1–2 Minuten)"
  OUT="$KS/data/kieselstein.out"
  [ -f "$OUT" ] && mv "$OUT" "$OUT.vorher"
  "$KS/start.sh" --hintergrund >/dev/null 2>&1 9>&-
  gestartet=nein
  for i in $(seq 1 120); do
    if grep -q 'WFLYSRV0025' "$OUT" 2>/dev/null; then gestartet=ja; break; fi
    grep -qE 'WFLYSRV0026|WFLYSRV0056' "$OUT" 2>/dev/null && break
    sleep 3
  done
  if [ "$gestartet" != ja ]; then
    echo "FEHLER|Kieselstein startet mit $DB nicht – zurück auf $JETZT_DB."
    "$KS/stopp.sh" >/dev/null 2>&1 9>&-
    cp -p "$KS/data/kieselstein.conf.vor-mitglied-$STEMPEL" "$KSCONF"
    if [ "$DOKDB" != "$JETZT_DOK" ] && [ -d "$KS/data/jackrabbit-$JETZT_DOK" ]; then
      [ -d "$KS/data/jackrabbit" ] && mv "$KS/data/jackrabbit" "$KS/data/jackrabbit-$DOKDB"
      mv "$KS/data/jackrabbit-$JETZT_DOK" "$KS/data/jackrabbit"
    fi
    "$KS/start.sh" --hintergrund >/dev/null 2>&1 9>&-
    bash "$ADDONS/start.sh" --hintergrund >/dev/null 2>&1 9>&-
    exit 1
  fi
  echo "OK|Kieselstein läuft mit $DB."
elif [ -n "$DB" ]; then
  echo "INFO|Kieselstein läuft schon mit $DB."
else
  echo "INFO|Das Mitglied nennt keine Datenbank – Kieselstein bleibt auf $JETZT_DB."
fi

setzen "$CONF" MITGLIED "$ZIEL"
echo "SCHRITT|Addon-Server starten"
bash "$ADDONS/start.sh" --hintergrund >/dev/null 2>&1 9>&- || fehler "Addon-Server startet nicht – Protokoll unter $ADDONS/logs."
echo "OK|Aktiv: ${ZIEL:-kein Mitglied}"
