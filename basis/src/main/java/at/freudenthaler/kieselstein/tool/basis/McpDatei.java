package at.freudenthaler.kieselstein.tool.basis;

import jakarta.json.JsonObject;
import jakarta.json.JsonValue;

/**
 * Eine Datei als Ergebnis eines MCP-Werkzeugs, etwa ein Angebot als PDF.
 *
 * Geht als „eingebettete Ressource" an den Assistenten (MCP: type resource,
 * blob in Base64), dazu ein kurzes JSON mit dem, was der Assistent wissen soll.
 * Was der Assistent damit macht – ablegen, anzeigen, versenden – entscheidet er.
 */
public final class McpDatei {

    private final String name;
    private final String mimeType;
    private final byte[] inhalt;
    private final JsonObject info;

    public McpDatei(String name, String mimeType, byte[] inhalt, JsonObject info) {
        this.name = name;
        this.mimeType = mimeType;
        this.inhalt = inhalt;
        this.info = info == null ? JsonValue.EMPTY_JSON_OBJECT : info;
    }

    public String getName() {
        return name;
    }

    public String getMimeType() {
        return mimeType;
    }

    public byte[] getInhalt() {
        return inhalt;
    }

    public JsonObject getInfo() {
        return info;
    }
}
