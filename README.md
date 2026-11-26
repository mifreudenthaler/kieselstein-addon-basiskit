# Kieselstein-Tool-Entwicklung Basiskit

```bash
curl -fsSL https://raw.githubusercontent.com/mifreudenthaler/kieselstein-tool-basiskit/main/install.sh | bash
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/mifreudenthaler/kieselstein-tool-basiskit/main/install.ps1 | iex
```

Installiert die Erweiterung in **VS Code, Cursor und VSCodium** – in jeden Editor, der gefunden wird.

Das Basiskit macht es leicht, Zusatzprogramme (Tools) für Kieselstein ERP zu bauen und beim Kunden zu betreiben, ohne Kieselstein selbst anzufassen. Die Tools laufen in einem eigenen Tool-Server neben Kieselstein, sprechen Kieselstein nur über seine Fachlogik an, nutzen dieselbe Anmeldung und dieselben Rechte wie der Client und erscheinen gemeinsam in der Toolbox. Dort werden sie überwacht, eingestellt und von Stufe zu Stufe ausgerollt: Test → Produktion, auf Wunsch mit Entwicklung davor.

## Installation beim Kunden

- Editor installieren: VS Code, Cursor oder VSCodium
- Erweiterung installieren: Befehl oben im Terminal des Editors ausführen
- Seitenleiste „Kieselstein-Tools" → **Neue Umgebung**: Name (Kunde oder Teststand) und die Server Test und Produktion (Entwicklung optional), je Rechner, Kieselstein-Ordner und Port
- Je Server **Zugang einrichten**: einmal das SSH-Passwort im Terminal eingeben; der Schlüssel dieses Rechners wird hinterlegt (fehlt er, wird er angelegt), danach geht alles ohne Passwort. Das Passwort wird nirgends gespeichert
- In der Übersicht in der Zeile **Toolbox** mit → das Basiskit auf Test und Produktion bringen → Tool-Server und Toolbox werden installiert, verbunden und gestartet
- **+ Tool**: ein Tool als ZIP wählen (etwa aus GitLab heruntergeladen). Es landet im Tool-Ordner der Umgebung (Vorgabe `~/Kieselstein-Tools/<Umgebung>`), die alte Fassung bleibt unter `.alt/`; mit → wird es gebaut und auf den Test gebracht, die Kieselstein-Bibliotheken holt die Erweiterung beim ersten Mal selbst
- Toolbox im Browser öffnen, mit dem Kieselstein-Benutzer anmelden
- **Neues Tool anlegen**: jedes Tool ist ein eigenes Projekt mit eigenem Git-Repository (Basisschicht als Bibliothek darin), angelegt unter `tools/projekte/` der ersten Stufe
- Entwickeln im **Live-Modus** (Flamme im Editor): Seiten in rund 2 s, Java in rund 3 s im Browser, die Seite lädt von selbst neu
- Tool bauen und in den Test laden (Editor), in die Produktion über **In Produktion ausrollen** in der Toolbox

Neue Fassungen meldet die Erweiterung selbst. Technische Details: [docs/technik.md](docs/technik.md)
