# Kieselstein-Tool-Entwicklung (VS Code)

Für VS Code, Cursor und VSCodium. Seitenleiste **Kieselstein-Tools** (Symbol links): die Server der Kette mit dem Stand ihrer Toolbox.

## Beim Kunden einrichten

1. Editor installieren (VS Code, Cursor oder VSCodium), Erweiterung mit dem Befehl aus der Haupt-README installieren.
2. **Server eintragen** – Standard: **Test** und **Produktion**, zusätzlich auf Wunsch **Entwicklung**.
   Je Server: SSH-Zugang (`benutzer@rechner`, leer = diese Maschine), Kieselstein-Ordner (mit `dist/` und `data/`),
   Port-Versatz (200 → 8280) und die Adresse der Toolbox.
3. In der Seitenleiste steht dann z. B. „Toolbox nicht installiert". **Basiskit einrichten** spielt Tool-Server
   und Toolbox auf (WildFly wird bei Bedarf mitgebracht – Kundenserver brauchen kein Internet), stellt die Stufe ein,
   trägt die nächste Stufe ein, verteilt den gemeinsamen Freigabe-Schlüssel und startet den Tool-Server.
   Derselbe Befehl aktualisiert später auf eine neue Basiskit-Version.

## Tools

- **Neues Tool anlegen** – aus `vorlage/`
- **Tool bauen und in den Test laden** – lädt immer in die **erste Stufe**: Entwicklung, wenn eingetragen, sonst Test
- **Tests**, **Tool im Browser öffnen**, **Fassade nachschlagen**

Weiter geht ein Tool nur über **„In … ausrollen"** in der Verwaltung der Toolbox der vorigen Stufe – durch einen
Menschen. Die Erweiterung bringt in die Produktion nur das Basiskit, nie ein Tool. Protokolle und Messwerte stehen
in der Toolbox.

## Tool-Umgebungen

Befehl **Kieselstein: Tool-Umgebungen** (Symbol oben in der Seitenleiste): je Kunde eine Tabelle, Tools in den Zeilen,
**Lokal** (die Tool-Projekte auf dieser Maschine) und die Stufen seiner Kette in den Spalten.

- Umgebungen stehen in den Benutzereinstellungen unter `kieselsteinTool.umgebungen`
  (`[{ "kunde": "Auberg", "server": [{ "stufe": "test", "ssh": "root@…", "kieselstein": "/opt/kieselstein", "adresse": "http://…:8380" }] }]`),
  „+ Umgebung" fragt sie ab. Die Projekte für „Lokal" kommen aus den geöffneten Ordnern und `kieselsteinTool.projektOrdner`.
- Die Erweiterung schaut nur hin und bringt Pakete. Sie stellt an einer Umgebung sonst nichts um – keine Datenbank, keine
  Kieselstein-Version.
- Jede Zelle wird beim Öffnen und nach jeder Aktion frisch vom Server gelesen (Uhrzeit oben). Verglichen wird über den Commit,
  den der Bau in `tool.properties` schreibt (`commit=…`, „+" = mit ungesicherten Änderungen); ältere Pakete ohne Kennung
  nur über die Prüfsumme.
- **→ Stufe** bringt den Stand von links nach rechts, **← aus Stufe** holt ihn zurück, ein Klick auf eine Zelle wählt eine
  bestimmte Version (Commit aus dem Projekt, Paket aus dem Archiv oder aus einer anderen Stufe). Vor jedem Tausch kommt das
  laufende Paket nach `tools/archiv/<name>.war.vor-<anlass>-<zeit>`.
- In die Produktion nur aus dem Test und nur, was dort läuft; nie direkt von Lokal. Die Toolbox kommt mit dem Basiskit der
  Erweiterung (derselbe Weg wie „Basiskit einrichten").

Logik prüfen: `node test/umgebungen-test.js`.

## Bauen und prüfen

- `./bauen.sh` – Basiskit-Paket erzeugen, mitliefern, VSIX packen
- `xvfb-run -a node test/lauf.js <projektordner> <einstellungen.json>` – startet ein echtes VS Code und prüft
  Befehle, Seitenleiste, Laden in die erste Stufe, Einrichten und Schlüsselübernahme
  (braucht `@vscode/test-electron`, Pfad über `TEST_ELECTRON`)

Noch offen: Kundenserver mit Windows (Skripte als PowerShell-Fassung).
