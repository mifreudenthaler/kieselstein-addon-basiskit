# Basiskit – technische Notizen

Alles, was man braucht, um ein Kieselstein-Tool zu bauen, zu testen und auszurollen:
Tool-Server, Basisschicht, Toolbox, Vorlage, VS-Code-Erweiterung und Dokumentation.

## Stufen und Installation

- Kette: **Test → Produktion**, auf Wunsch zusätzlich **Entwicklung** davor. VS Code lädt Tools nur in die erste
  Stufe; jeder weitere Schritt ist „In … ausrollen" in der Toolbox der vorigen Stufe (signiert, mit Rückfall).
- Installationspaket: `./gradlew paket` → `build/paket/kieselstein-basiskit-<version>.tar.gz`
  (einrichten.sh, start.sh, stopp.sh, status.sh, module.xml, toolbox.war, VERSION).
- Eingerichtet wird über die VS-Code-Erweiterung (`vscode-erweiterung/`, Seitenleiste „Kieselstein-Tools"),
  von Hand ginge es so: `bash einrichten.sh <kieselstein-ordner> --stufe test --naechste-stufe http://erp-prod:8280`.
  Die Kieselstein-Client-Bibliotheken kommen aus `dist/clients` der Installation selbst.
- Nachträglich eine Stufe einrichten (z. B. Test neben einer laufenden Entwicklung): Server eintragen,
  „Basiskit einrichten" – die Vorstufe bekommt dabei Adresse und gemeinsamen Schlüssel der neuen Stufe
  (`NAECHSTE_STUFE_URL`, `config/freigabe.schluessel`), ihr Tool-Server startet nur bei einer Änderung neu.
- Tool-Projekte liegen standardmäßig unter `tools/projekte/<name>` der ersten Stufe, jedes mit eigenem
  Git-Repository; `server/`, `deployments/`, `archiv/`, `config/` und `logs/` gehören dem Tool-Server.

## Windows-Server

Dieselben Schritte gibt es als PowerShell, fuer Server ohne Bash (`einrichten.ps1`, `start.ps1`,
`stopp.ps1`, `status.ps1`, `dienst.ps1`; im Installationspaket neben den `.sh`-Fassungen):

```powershell
.\einrichten.ps1 C:\kieselstein -Stufe test -KieselsteinServer erp-test:8080 -PortVersatz 300
.\start.ps1 -Hintergrund        # http://<rechner>:8380/
.\dienst.ps1 einrichten         # beim Rechnerstart mitstarten (Administrator)
```

Unterschiede zur Bash-Fassung: WildFly kommt als ZIP statt als tar.gz, der Client wird mit dem
mitgelieferten `tar.exe` entpackt (Windows 10 bzw. Server 2019 und neuer), laufende Prozesse werden
ueber die Befehlszeile in `Win32_Process` erkannt statt ueber `pgrep`, und statt eines Dienstes
richtet `dienst.ps1` eine geplante Aufgabe beim Rechnerstart ein. Die Ausgabe von `status.ps1` ist
Zeile fuer Zeile dieselbe wie die von `status.sh`, damit die Erweiterung sie lesen kann.

Die VS-Code-Erweiterung spielt bisher nur ueber SSH und Bash ein; auf Windows wird der Ordner
einmal kopiert und `einrichten.ps1` dort ausgefuehrt.

## Aufbau

- `tool-server/` – richtet neben einer Kieselstein-Installation den Ordner `tools/` ein
  (WildFly 41.0.0 aus dem offiziellen Archiv, ab Basiskit 1.0 für Kieselstein 2.1 mit Java 25 und Jakarta EE 11;
  Kieselstein bis 2.0 bleibt auf Basiskit 0.x mit WildFly 26, eigene Konfiguration, Kieselstein-Schnittstellen
  als Modul `kieselstein.client`, Start- und Stoppskript):

  ```
  tool-server/einrichten.sh ~/.kieselstein/versionen/2.0.0 ~/.kieselstein/clients/2.0.0/lib
  ~/.kieselstein/versionen/2.0.0/tools/start.sh      # http://<rechner>:8280/
  ```

- `basis/` – die Basisschicht: Weg zu Kieselstein (`Kieselstein.fassade`, `Kieselstein.rufe`),
  Anmeldung und Rechte (`Sitzung`, Rechte über TheJudgeFac am Server).
- `basis/` bringt auch den gemeinsamen Rahmen im Kieselstein-Design mit
  (`/basiskit/rahmen.xhtml`, Farben aus dem Kieselstein-Logo) und `Liste` für Kieselstein-Listen
  über den FastLaneReader – dieselben Spalten, Status und Einschränkungen wie im Client.
- `toolbox/` – die Toolbox (PrimeFaces): Anmeldung mit Kieselstein-Benutzer, Startseite
  mit den installierten Tools (Titel/Beschreibung aus `WEB-INF/classes/tool.properties` des Tools),
  Stufe Test/Produktion, Rechteprobe.
- `toolbox/` Verwaltung (`/verwaltung.xhtml`, oben rechts verlinkt, nur mit LP_SYSTEM_CUD):
  Reiter Tools (Karten mit Test/Produktion-Vergleich, neu starten, abschalten, Einstellungen,
  In Produktion ausrollen …), Ressourcen (je Tool Anfragen, Dauer davon Kieselstein, Rechenzeit,
  Speicher mit Anteil, langsamste Anfragen, Tool-Server, Speicheraufnahme), Protokolle (alle Tools
  plus Fehler/Warnungen des Tool-Servers, filterbar) und Verlauf (`tools/config/verlauf.log`).
- Einstellungen: Jedes Tool beschreibt sie in `src/main/resources/einstellungen.properties`
  (titel, hilfe, art text/zahl/schalter/auswahl/geheim, vorgabe, min/max, werte). Die Verwaltung
  zeigt daraus ein Formular und prüft die Eingaben; gespeichert werden nur Abweichungen in
  `tools/config/<tool>.properties`. Im Tool: `Einstellungen.fuer("auftraege").zahl("zeilen_je_seite")`.
- Messung und Protokoll (automatisch über `META-INF/web-fragment.xml` der Basisschicht):
  `tools/logs/messung/<tool>.tsv` (je Minute, 24 h), `tools/logs/tools/<tool>.log`.
  Eigene Einträge: `Protokoll.info/warnung/fehler(...)`. Schutz: höchstens
  `max_gleichzeitige_anfragen` (Vorgabe 25) gleichzeitig, darüber 503.
  Freigabe Test → Produktion: Die Test-Toolbox schickt das laufende WAR (Byte für Byte) an die
  Produktions-Toolbox (`PRODUKTION_URL`), signiert mit HMAC über `config/freigabe.schluessel`
  (bei der Einrichtung einmal von Test nach Produktion kopieren). Die Produktion prüft Stufe,
  Signatur, Zeit (±10 min) und Prüfsumme, legt das laufende Paket ins Archiv, setzt das neue ein
  und fällt bei gescheitertem Start von selbst auf das vorige zurück. „Zurück auf …" in der
  Produktions-Verwaltung. Die Toolbox selbst wird nicht über die Freigabe getauscht.
- `auftraege/` – erstes Tool: alle Aufträge mit aktuellem Status, seitenweise wie im Client
  (FastLaneReader, Anwendungsfall Auftrag), Leserecht AUFT_AUFTRAG_R.

- MCP für KI-Assistenten (`McpServlet`, `McpWerkzeug`): Ein Tool leitet von `McpServlet` ab, meldet
  Werkzeuge an (`McpWerkzeug.lesend/schreibend(name, beschreibung, kieselsteinRecht)`) und hängt das Servlet
  mit `@WebServlet("/mcp")` ein. Gesprochen wird JSON-RPC per POST (MCP „Streamable HTTP", ohne Ereignisstrom).
  Anmeldung je Aufruf: `Authorization: Basic <benutzer:kennwort>` (Mandant optional `X-Kieselstein-Mandant`,
  Sprache `X-Kieselstein-Sprache`, Vorgabe de-AT) oder `Bearer <Sitzungsschlüssel>` einer bestehenden Anmeldung;
  15 Minuten zwischengespeichert. Ohne das Kieselstein-Recht sieht der Benutzer das Werkzeug nicht.
  Schreibende Werkzeuge sind ab Werk gesperrt; Freigabe je Werkzeug über die Einstellung `mcp_<werkzeug>`
  (im `einstellungen.properties` des Tools beschreiben). Jeder Aufruf steht im Protokoll, schreibende als Warnung.
- `Liste.filter(...)` mit `Liste.mandant`, `Liste.gleich`, `Liste.enthaelt` – dieselben Filter wie die Suchfelder im Client.

Anmeldung einmal für alle: Die Toolbox meldet bei Kieselstein an und legt den Sitzungsschlüssel
in das Cookie `KS_TOOL_SITZUNG` (Pfad `/`). Jedes Tool holt damit dieselbe Anmeldung über
`TheClientFac.theClientFindByUserLoggedIn` ab, wie die REST-Schnittstelle. Abmelden macht den
Schlüssel bei Kieselstein ungültig, für alle Tools zugleich.

  ```
  ./gradlew :toolbox:war      # JAVA_HOME auf ein JDK 21
  ```

Warum die Kieselstein-Schnittstellen ein Modul sind und nicht im Tool liegen: Das ejb-jar
enthält auch die Beans. Läge es im WAR, würde WildFly die Kieselstein-Fachlogik im Tool selbst
starten wollen. Die Datenobjekte ziehen weitere Bibliotheken nach sich, deshalb nimmt das Modul
vorerst alle Client-Bibliotheken außer dem, was WildFly selbst mitbringt (grober Zwischenstand, ~300 MB).

## Stand

- `durchstich/` – Schritt 1: von außen über remote+http anmelden, eine Fassade lesen,
  ein Recht am Server abfragen (TheJudgeFac), abmelden. Schreibt nichts.

  ```
  durchstich/lauf.sh localhost:8080 Admin <kennwort> [mandant] [recht]
  ```

  Braucht die Client-Bibliotheken der Kieselstein-Version (Vorgabe: ~/.kieselstein/clients/2.0.0/lib)
  und ein JDK 21.

  Ergebnis am 21.10.2026 gegen einen lokalen Kieselstein 2.0.0 mit Testdaten:

  ```
  Anmeldung     ok  (848 ms) Benutzer Admin|tool-durchstich|, Mandant 001
  Fassade lesen ok  (27 ms) Mandant 001: Beispiel GmbH
  Recht am Server ok (6 ms) LP_DARF_PREISE_SEHEN_VERKAUF: ja
  Abmeldung     ok
  ```

  Ein falsches Kennwort weist der Server mit EJBExceptionLP ab.

  Wichtig für die Basisschicht: Die Anmeldung erwartet den Benutzer als `name|rechner|`,
  das Kennwort als MD5 über Name + Kennwort und die Client-Version (hier `2.0.0`).
  Nachgeschlagen wird wie im Client: `lpserver/ejb/<Schnittstelle>Bean!<voller Name>`.
