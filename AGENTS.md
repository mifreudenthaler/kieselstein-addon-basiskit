# Kieselstein-Tool-Basiskit: Arbeit am Basiskit selbst

Stand: 25.11.2026. Widerspricht etwas hier dem Code, gilt der Code; korrigiere dann diese Datei im selben Commit.

Das Basiskit liefert alles, um Zusatzprogramme (Tools) für Kieselstein ERP zu bauen und beim Kunden zu betreiben: Tool-Server neben Kieselstein, Toolbox, Basisschicht (`basis/`), Vorlage für neue Tools (`tool-vorlage/`) und die Editor-Erweiterung (`vscode-erweiterung/`). Tools sprechen Kieselstein nur über dessen Fachlogik an, mit derselben Anmeldung und denselben Rechten wie der Client. Diese Datei gilt für die Arbeit am Basiskit; Regeln für einzelne Tools stehen in `tool-vorlage/AGENTS.md`.

## Regeln
- **Das Repository ist öffentlich** (`origin`). Keine Namen von Kunden, Personen oder interner Infrastruktur in Code, Tests, Doku oder Commit-Nachrichten; vor jedem Push danach suchen. Nach `origin` wird nur auf Michaels ausdrückliches Okay gepusht, bis dahin bleiben Commits lokal. Den Zweig `gitea-main` (alter Verlauf) nie veröffentlichen.
- **Abgeschottet:** Kieselstein läuft beim Kunden vor Ort. Überwachung, Protokolle und die Liste der Tools laufen nur über die Toolbox beim Kunden, nie über Dienste außerhalb.
- **Ein Tool = ein Projekt = ein Repository.** Die Vorlage ist `tool-vorlage/`; `vscode-erweiterung/bauen.sh` kopiert sie nach `vscode-erweiterung/projekt/` (nicht eingecheckt). Regeln für Tools nur in der Vorlage ändern und danach in die bestehenden Tool-Repos nachziehen.
- **Die Erweiterung stellt an Umgebungen nichts um**, weder Datenbank noch Mitglied.
- **Namen:** Tools, Toolbox, Ordner `tools/`, Pakete `at.freudenthaler.kieselstein.tool.*`, Einstellungen `kieselsteinTool.*`. „Addon" bleibt nur dort, wo alte Server gelesen werden.

## Versionen und Release
- Die Version steht in `build.gradle` (`basiskitVersion`) und in `vscode-erweiterung/package.json`; beide müssen zum Tag passen.
- Release: Tag `v<version>` pushen, `.github/workflows/release.yml` baut Toolbox, Installationspaket und Erweiterung. `install.sh`/`install.ps1` holen die Fassung von dort.
- **Windows-Server:** `tool-server/*.ps1` sind die PowerShell-Entsprechungen von einrichten, start, stopp, status
  und dazu `dienst.ps1` (geplante Aufgabe beim Rechnerstart). Aendert sich ein `.sh`, die `.ps1` nachziehen;
  die Ausgabe von `status.ps1` muss Zeile fuer Zeile der von `status.sh` entsprechen. Die Erweiterung spielt
  weiterhin nur ueber SSH und Bash ein.
- Server mit alter Fassung zieht `tool-server/umziehen.sh` um (Sicherung, `--zurueck`, `--nicht-starten`). Alte Tool-WARs laufen unter der neuen Fassung nicht.

## Testen
- Bauen: `vscode-erweiterung/bauen.sh` (Basiskit-Paket, Vorlage, VSIX).
- Erweiterung in echtem VS Code: `xvfb-run -a node vscode-erweiterung/test/lauf.js <projektordner> <einstellungen.json>`. Webviews bleiben kopflos leer ohne `--no-sandbox --use-gl=swiftshader --enable-unsafe-swiftshader`.
- Proben gegen lokale Kieselstein-Stufen (Entwicklung, Test, Produktion); Probe-Installationen nie in den Versionsordner des lokalen Kieselstein legen.

## Fallen
- Tool-Server ohne `DISPLAY` starten, sonst AWTError beim PDF-Druck.
- Das Kieselstein-Modul des Tool-Servers darf `xml-apis`/`stax-api` nicht enthalten; `tool-server/einrichten.sh` nimmt sie heraus.
- Serverfehler kommen oft als „Class does not extend stream superclass"; die echte Ursache steht in `kieselstein.out` des Kieselstein-Servers.
