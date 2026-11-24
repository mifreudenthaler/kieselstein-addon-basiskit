# Tool „__TITEL__" – Hinweise für Agenten

Dieses Tool läuft im Kieselstein-Tool-Server und ist mit dem Basiskit gebaut.

## Aufbau

Ein Tool = ein Projekt = ein Repository. Basisschicht als `basiskit/basis-<version>.jar`
(Quellen zum Nachlesen: `basiskit/basis-<version>-sources.jar`), Kieselstein-Schnittstellen unter
`.kieselstein-client/lib` (nicht im Repository, holt die Erweiterung vom Server).
Bauen `./gradlew war`, Tests `./gradlew test`. Läuft der Live-Modus, übernimmt die Erweiterung
jede geschriebene Datei von selbst – einfach Dateien ändern.

## Wo was hingehört

- Fachlogik: in `src/main/java/at/freudenthaler/kieselstein/tool/__PAKET__/`. Reine Logik ohne Kieselstein in eigene Klassen (wie `Texte`), damit sie Tests ohne Server haben.
- Seiten: `src/main/webapp/*.xhtml`, immer mit `template="/basiskit/rahmen.xhtml"`. Kein eigenes CSS, keine eigenen Farben.
- Beschreibung für die Toolbox: `src/main/resources/tool.properties` (titel, beschreibung).

## Was das Basiskit schon kann – benutzen, nicht nachbauen

- `Sitzung`: Anmeldung (kommt von der Toolbox), `hatRecht("…")` am Kieselstein-Server.
- `Kieselstein.fassade(XFac.class)` und `Kieselstein.rufe(() -> …)`: Aufrufe in die Kieselstein-Fachlogik.
- `Liste`: Listen wie im Client (FastLaneReader), z. B. `new Liste(QueryParameters.UC_ID_AUFTRAG, sitzung.getClient())`.
- `Einstellungen.fuer("__NAME__")`: Einstellungen dieser Installation. Jede Einstellung in `src/main/resources/einstellungen.properties` beschreiben (titel, hilfe, art, vorgabe) – die Toolbox macht daraus ein Formular. Nie undokumentierte Schlüssel verwenden.
- `Protokoll.info/warnung/fehler(...)`: Einträge im Protokoll des Tools (Toolbox → Verwaltung → Protokolle). Messung und Fehlerprotokoll passieren von selbst.

## Regeln

- **Nie SQL schreiben.** Lesen über Listen oder Fassaden, schreiben nur über Fassaden.
- **Jede Funktion prüft ein Kieselstein-Recht** (`sitzung.hatRecht`) – dasselbe, das der Client an der Stelle prüft. Im Kieselstein-Quellcode nachsehen, welches.
- **Wie Kieselstein es selbst macht:** im Quellcode die Fassade und Methode suchen, die der Client für den Vorgang benutzt (`kieselstein-client/.../delegate/*Delegate.java`).
- **Nur bis zum Test.** In die Produktion kommt ein Tool ausschließlich über „In … ausrollen" in der Toolbox der vorigen Stufe, durch einen Menschen.
