package at.freudenthaler.kieselstein.tool.basis;

import java.io.StringReader;

import jakarta.json.Json;
import jakarta.json.JsonObject;
import jakarta.json.JsonValue;

import com.lp.server.system.service.TheClientDto;

/**
 * Ein Werkzeug, das ein Tool über MCP anbietet – etwa „angebot_ansehen".
 *
 * Jedes Werkzeug nennt das Kieselstein-Recht, das der aufrufende Benutzer
 * braucht (geprüft am Server, wie im Client), und ob es etwas verändert.
 * Verändernde Werkzeuge sind ab Werk abgeschaltet und werden in der
 * Verwaltung der Toolbox einzeln freigegeben (Einstellung {@code mcp_<name>}).
 *
 * Beispiel:
 * <pre>
 *   McpWerkzeug.lesend("kunde_ansehen", "Einen Kunden mit Adresse ansehen", "PART_KUNDE_R")
 *       .parameter("nummer", "integer", "Kundennummer", true)
 *       .ausfuehrung((a, client) -&gt; ...);
 * </pre>
 */
public final class McpWerkzeug {

    /**
     * Was das Werkzeug tut. Das Ergebnis ist JSON ({@link JsonValue}) für das
     * Sprachmodell oder eine {@link McpDatei}, etwa ein PDF.
     */
    @FunctionalInterface
    public interface Ausfuehrung {
        Object ausfuehren(Argumente argumente, TheClientDto client) throws Exception;
    }

    private final String name;
    private final String beschreibung;
    private final String recht;
    private final boolean schreibt;
    private final jakarta.json.JsonObjectBuilder eigenschaften = Json.createObjectBuilder();
    private final jakarta.json.JsonArrayBuilder pflicht = Json.createArrayBuilder();
    private Ausfuehrung ausfuehrung;

    private McpWerkzeug(String name, String beschreibung, String recht, boolean schreibt) {
        if (!name.matches("[a-z][a-z0-9_]{0,63}")) {
            throw new IllegalArgumentException("Ungültiger Werkzeugname: " + name);
        }
        this.name = name;
        this.beschreibung = beschreibung;
        this.recht = recht;
        this.schreibt = schreibt;
    }

    /** Ein Werkzeug, das nur liest. Ab Werk freigegeben. */
    public static McpWerkzeug lesend(String name, String beschreibung, String recht) {
        return new McpWerkzeug(name, beschreibung, recht, false);
    }

    /** Ein Werkzeug, das in Kieselstein etwas anlegt oder ändert. Ab Werk gesperrt. */
    public static McpWerkzeug schreibend(String name, String beschreibung, String recht) {
        return new McpWerkzeug(name, beschreibung, recht, true);
    }

    /** Ein einfacher Parameter: string, integer, number oder boolean. */
    public McpWerkzeug parameter(String name, String typ, String beschreibung, boolean erforderlich) {
        return parameter(name, Json.createObjectBuilder().add("type", typ).add("description", beschreibung).build(),
                erforderlich);
    }

    /** Ein Parameter mit eigenem JSON-Schema, etwa eine Liste von Positionen. */
    public McpWerkzeug parameter(String name, JsonObject schema, boolean erforderlich) {
        eigenschaften.add(name, schema);
        if (erforderlich) {
            pflicht.add(name);
        }
        return this;
    }

    /** Ein Parameter mit Schema als JSON-Text – für verschachtelte Angaben bequemer. */
    public McpWerkzeug parameterSchema(String name, String schemaJson, boolean erforderlich) {
        try (jakarta.json.JsonReader r = Json.createReader(new StringReader(schemaJson))) {
            return parameter(name, r.readObject(), erforderlich);
        }
    }

    public McpWerkzeug ausfuehrung(Ausfuehrung a) {
        this.ausfuehrung = a;
        return this;
    }

    public String getName() {
        return name;
    }

    public String getBeschreibung() {
        return beschreibung;
    }

    public String getRecht() {
        return recht;
    }

    public boolean isSchreibt() {
        return schreibt;
    }

    Ausfuehrung getAusfuehrung() {
        return ausfuehrung;
    }

    private JsonObject schema;

    /** Das Eingabeschema, wie MCP es in tools/list erwartet. */
    JsonObject schema() {
        if (schema == null) {
            schema = Json.createObjectBuilder()
                    .add("type", "object")
                    .add("properties", eigenschaften.build())
                    .add("required", pflicht.build())
                    .build();
        }
        return schema;
    }

    /** Die Argumente eines Aufrufs, mit Prüfung und verständlichen Fehlern für das Sprachmodell. */
    public static final class Argumente {
        private final JsonObject roh;

        Argumente(JsonObject roh) {
            this.roh = roh == null ? JsonValue.EMPTY_JSON_OBJECT : roh;
        }

        /** Argumente aus einem verschachtelten Objekt, etwa einer Position in einer Liste. */
        public static Argumente von(JsonObject roh) {
            return new Argumente(roh);
        }

        public JsonObject roh() {
            return roh;
        }

        public boolean hat(String name) {
            return roh.containsKey(name) && roh.get(name) != JsonValue.NULL;
        }

        public String text(String name) {
            if (!hat(name)) {
                return null;
            }
            JsonValue v = roh.get(name);
            return v.getValueType() == JsonValue.ValueType.STRING ? roh.getString(name) : v.toString();
        }

        public String textPflicht(String name) {
            String t = text(name);
            if (t == null || t.isBlank()) {
                throw new UngueltigeEingabe("Angabe fehlt: " + name);
            }
            return t;
        }

        public Integer ganzzahl(String name) {
            if (!hat(name)) {
                return null;
            }
            try {
                return new java.math.BigDecimal(text(name).trim()).intValueExact();
            } catch (RuntimeException e) {
                throw new UngueltigeEingabe(name + " muss eine ganze Zahl sein");
            }
        }

        public java.math.BigDecimal zahl(String name) {
            if (!hat(name)) {
                return null;
            }
            try {
                return new java.math.BigDecimal(text(name).trim().replace(',', '.'));
            } catch (RuntimeException e) {
                throw new UngueltigeEingabe(name + " muss eine Zahl sein");
            }
        }

        public Boolean ja(String name) {
            if (!hat(name)) {
                return null;
            }
            JsonValue v = roh.get(name);
            return v == JsonValue.TRUE || "true".equalsIgnoreCase(text(name)) || "ja".equalsIgnoreCase(text(name));
        }

        /** Ein Datum als JJJJ-MM-TT. */
        public java.time.LocalDate datum(String name) {
            if (!hat(name)) {
                return null;
            }
            try {
                return java.time.LocalDate.parse(text(name).trim());
            } catch (RuntimeException e) {
                throw new UngueltigeEingabe(name + " muss ein Datum im Format JJJJ-MM-TT sein");
            }
        }

        public jakarta.json.JsonArray liste(String name) {
            return hat(name) ? roh.getJsonArray(name) : JsonValue.EMPTY_JSON_ARRAY;
        }
    }

    /** Die Eingabe passt nicht – die Meldung geht so an das Sprachmodell zurück. */
    public static final class UngueltigeEingabe extends RuntimeException {
        private static final long serialVersionUID = 1L;

        public UngueltigeEingabe(String meldung) {
            super(meldung);
        }
    }
}
