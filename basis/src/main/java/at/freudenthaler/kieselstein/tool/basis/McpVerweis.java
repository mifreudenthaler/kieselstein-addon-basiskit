package at.freudenthaler.kieselstein.tool.basis;

import jakarta.json.JsonObject;
import jakarta.json.JsonValue;

/**
 * Ein Verweis auf eine Ressource als Ergebnis eines Werkzeugs (MCP: resource_link).
 *
 * Statt einer Datei geht nur die Adresse zurück; wer sie öffnet, holt den
 * Inhalt frisch aus Kieselstein. So entstehen keine Kopien außerhalb.
 */
public final class McpVerweis {

    private final String uri;
    private final String name;
    private final String mimeType;
    private final JsonObject info;

    public McpVerweis(String uri, String name, String mimeType, JsonObject info) {
        this.uri = uri;
        this.name = name;
        this.mimeType = mimeType;
        this.info = info == null ? JsonValue.EMPTY_JSON_OBJECT : info;
    }

    public String getUri() { return uri; }
    public String getName() { return name; }
    public String getMimeType() { return mimeType; }
    public JsonObject getInfo() { return info; }
}
