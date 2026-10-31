package at.freudenthaler.kieselstein.addon.basis;

import java.io.IOException;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import javax.json.Json;
import javax.json.JsonArrayBuilder;
import javax.json.JsonObject;
import javax.json.JsonObjectBuilder;
import javax.json.JsonReader;
import javax.json.JsonStructure;
import javax.json.JsonValue;
import javax.servlet.ServletException;
import javax.servlet.http.HttpServlet;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;

import com.lp.server.benutzer.service.LogonFac;
import com.lp.server.system.service.TheClientDto;
import com.lp.server.system.service.TheJudgeFac;

/**
 * MCP für ein Addon: Werkzeuge, die ein Sprachmodell aufrufen kann.
 *
 * Ein Addon leitet davon ab, meldet seine Werkzeuge an und hängt das Servlet
 * unter {@code /mcp} ein. Gesprochen wird „Streamable HTTP" ohne Strom:
 * JSON-RPC per POST, die Antwort kommt als JSON zurück.
 *
 * Anmeldung je Aufruf mit einem Kieselstein-Benutzer – derselbe Benutzer,
 * dieselben Rechte wie im Client:
 * <ul>
 *   <li>{@code Authorization: Basic <benutzer:kennwort>}, Mandant optional im Kopf
 *       {@code X-Kieselstein-Mandant} oder als {@code ?mandant=001}, Sprache optional
 *       {@code X-Kieselstein-Sprache} (Vorgabe de-AT)</li>
 *   <li>{@code Authorization: Bearer <Sitzungsschlüssel>} einer bestehenden Kieselstein-Anmeldung</li>
 * </ul>
 * Jedes Werkzeug nennt sein Kieselstein-Recht; ohne Recht sieht der Benutzer
 * das Werkzeug gar nicht. Verändernde Werkzeuge sind ab Werk gesperrt und
 * werden in der Verwaltung der Zentrale freigegeben ({@code mcp_<werkzeug>}).
 * Jeder Aufruf steht im Protokoll des Addons.
 */
public abstract class McpServlet extends HttpServlet {

    private static final long serialVersionUID = 1L;

    private static final String[] PROTOKOLLE = { "2025-06-18", "2025-03-26", "2024-11-05" };
    private static final long ANMELDUNG_GILT_MS = 15 * 60 * 1000L;

    private final Map<String, McpWerkzeug> werkzeuge = new LinkedHashMap<>();
    private final java.util.List<McpRessource> ressourcen = new java.util.ArrayList<>();
    private final Map<String, Anmeldung> anmeldungen = new ConcurrentHashMap<>();

    /** Der Name des Addons – für Einstellungen und Serverkennung, z. B. „angebote". */
    protected abstract String addon();

    /** Hier meldet das Addon seine Werkzeuge an: {@code w.put(...)} über {@link #anmelden}. */
    protected abstract void werkzeugeAnmelden();

    /** Version des Addons für die Serverkennung. */
    protected String version() {
        return "1";
    }

    /** Ein Satz für das Sprachmodell: wofür dieser Server da ist. */
    protected String anleitung() {
        return null;
    }

    /** Eine Ressource mit Adressvorlage anmelden (resources/read, auf Wunsch mit Vorschlägen beim Tippen). */
    protected final void anmelden(McpRessource r) {
        if (r.getLesen() == null) {
            throw new IllegalStateException("Ressource ohne Lesen: " + r.getVorlage());
        }
        ressourcen.add(r);
    }

    protected final void anmelden(McpWerkzeug w) {
        if (w.getAusfuehrung() == null) {
            throw new IllegalStateException("Werkzeug ohne Ausführung: " + w.getName());
        }
        werkzeuge.put(w.getName(), w);
    }

    @Override
    public void init() throws ServletException {
        super.init();
        werkzeugeAnmelden();
        Protokoll.info("MCP bereit: " + werkzeuge.size() + " Werkzeuge");
    }

    /** Ist das Werkzeug in dieser Installation freigegeben? Lesende ab Werk ja, schreibende nein. */
    private boolean freigegeben(McpWerkzeug w) {
        return Einstellungen.fuer(addon()).schalter("mcp_" + w.getName(), !w.isSchreibt());
    }

    @Override
    protected void doGet(HttpServletRequest req, HttpServletResponse resp) throws IOException {
        // Kein Ereignisstrom: Server-gesendete Nachrichten gibt es hier nicht.
        resp.setHeader("Allow", "POST");
        resp.sendError(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
    }

    @Override
    protected void doDelete(HttpServletRequest req, HttpServletResponse resp) {
        resp.setStatus(HttpServletResponse.SC_NO_CONTENT);
    }

    @Override
    protected void doPost(HttpServletRequest req, HttpServletResponse resp) throws IOException {
        req.setCharacterEncoding("UTF-8");
        TheClientDto client;
        try {
            client = anmeldungPruefen(req);
        } catch (Sitzung.AnmeldungAbgelehnt e) {
            resp.setHeader("WWW-Authenticate", "Basic realm=\"Kieselstein\", charset=\"UTF-8\"");
            resp.sendError(HttpServletResponse.SC_UNAUTHORIZED, e.getMessage());
            return;
        }
        if (client == null) {
            resp.setHeader("WWW-Authenticate", "Basic realm=\"Kieselstein\", charset=\"UTF-8\"");
            resp.sendError(HttpServletResponse.SC_UNAUTHORIZED, "Anmeldung mit Kieselstein-Benutzer erforderlich");
            return;
        }
        String benutzer = client.getBenutzername().split("\\|")[0].trim();
        Protokoll.benutzer(benutzer);
        try {
            JsonStructure eingang;
            try (Reader r = req.getReader(); JsonReader jr = Json.createReader(r)) {
                eingang = jr.read();
            } catch (RuntimeException e) {
                antworten(resp, fehler(JsonValue.NULL, -32700, "Kein gültiges JSON"));
                return;
            }
            if (eingang.getValueType() == JsonValue.ValueType.ARRAY) {
                JsonArrayBuilder alle = Json.createArrayBuilder();
                boolean etwas = false;
                for (JsonValue v : eingang.asJsonArray()) {
                    JsonObject a = bearbeiten(v.asJsonObject(), client, req);
                    if (a != null) {
                        alle.add(a);
                        etwas = true;
                    }
                }
                if (etwas) {
                    antworten(resp, alle.build());
                } else {
                    resp.setStatus(HttpServletResponse.SC_ACCEPTED);
                }
            } else {
                JsonObject a = bearbeiten(eingang.asJsonObject(), client, req);
                if (a == null) {
                    resp.setStatus(HttpServletResponse.SC_ACCEPTED);
                } else {
                    antworten(resp, a);
                }
            }
        } finally {
            Protokoll.benutzer(null);
        }
    }

    /** Eine JSON-RPC-Nachricht. Benachrichtigungen (ohne id) geben null zurück. */
    private JsonObject bearbeiten(JsonObject n, TheClientDto client, HttpServletRequest req) {
        JsonValue id = n.containsKey("id") ? n.get("id") : null;
        String methode = n.getString("method", "");
        JsonObject params = n.containsKey("params") && n.get("params").getValueType() == JsonValue.ValueType.OBJECT
                ? n.getJsonObject("params") : JsonValue.EMPTY_JSON_OBJECT;
        if (id == null) {
            return null; // notifications/initialized u. ä.
        }
        switch (methode) {
            case "initialize":
                return ergebnis(id, initialisieren(params));
            case "ping":
                return ergebnis(id, JsonValue.EMPTY_JSON_OBJECT);
            case "tools/list":
                return ergebnis(id, werkzeugListe(client));
            case "tools/call":
                return ergebnis(id, aufrufen(params, client));
            case "resources/list":
                return ergebnis(id, Json.createObjectBuilder().add("resources", Json.createArrayBuilder()).build());
            case "resources/templates/list":
                return ergebnis(id, vorlagenListe(client));
            case "resources/read":
                return ressourceLesen(id, params, client);
            case "completion/complete":
                return ergebnis(id, vervollstaendigen(params, client));
            default:
                return fehler(id, -32601, "Unbekannte Methode: " + methode);
        }
    }

    private JsonObject initialisieren(JsonObject params) {
        String gewuenscht = params.getString("protocolVersion", PROTOKOLLE[0]);
        String version = PROTOKOLLE[0];
        for (String p : PROTOKOLLE) {
            if (p.equals(gewuenscht)) {
                version = p;
            }
        }
        JsonObjectBuilder b = Json.createObjectBuilder()
                .add("protocolVersion", version)
                .add("capabilities", ressourcen.isEmpty()
                        ? Json.createObjectBuilder().add("tools", Json.createObjectBuilder().add("listChanged", false))
                        : Json.createObjectBuilder().add("tools", Json.createObjectBuilder().add("listChanged", false))
                                .add("resources", Json.createObjectBuilder().add("listChanged", false))
                                .add("completions", Json.createObjectBuilder()))
                .add("serverInfo", Json.createObjectBuilder()
                        .add("name", "kieselstein-" + addon())
                        .add("version", version()));
        if (anleitung() != null) {
            b.add("instructions", anleitung());
        }
        return b.build();
    }

    private JsonObject werkzeugListe(TheClientDto client) {
        JsonArrayBuilder liste = Json.createArrayBuilder();
        for (McpWerkzeug w : werkzeuge.values()) {
            if (!freigegeben(w) || !hatRecht(w.getRecht(), client)) {
                continue;
            }
            liste.add(Json.createObjectBuilder()
                    .add("name", w.getName())
                    .add("description", w.getBeschreibung())
                    .add("inputSchema", w.schema())
                    .add("annotations", Json.createObjectBuilder()
                            .add("readOnlyHint", !w.isSchreibt())
                            .add("destructiveHint", false)));
        }
        return Json.createObjectBuilder().add("tools", liste).build();
    }

    private JsonObject aufrufen(JsonObject params, TheClientDto client) {
        String name = params.getString("name", "");
        McpWerkzeug w = werkzeuge.get(name);
        if (w == null) {
            return werkzeugFehler("Unbekanntes Werkzeug: " + name);
        }
        if (!freigegeben(w)) {
            return werkzeugFehler("Das Werkzeug " + name + " ist in dieser Installation nicht freigegeben "
                    + "(Verwaltung der Addon-Zentrale, Addon " + addon() + ").");
        }
        if (!hatRecht(w.getRecht(), client)) {
            return werkzeugFehler("Dem Benutzer fehlt das Kieselstein-Recht " + w.getRecht() + ".");
        }
        JsonObject argumente = params.containsKey("arguments")
                && params.get("arguments").getValueType() == JsonValue.ValueType.OBJECT
                        ? params.getJsonObject("arguments") : JsonValue.EMPTY_JSON_OBJECT;
        long t0 = System.nanoTime();
        try {
            Object roh = w.getAusfuehrung().ausfuehren(new McpWerkzeug.Argumente(argumente), client);
            McpDatei datei = roh instanceof McpDatei ? (McpDatei) roh : null;
            McpVerweis verweis = roh instanceof McpVerweis ? (McpVerweis) roh : null;
            JsonValue ergebnis = datei != null ? datei.getInfo() : verweis != null
                    ? Json.createObjectBuilder(verweis.getInfo()).add("uri", verweis.getUri()).build() : (JsonValue) roh;
            long ms = (System.nanoTime() - t0) / 1_000_000;
            String eintrag = "MCP " + name + " (" + ms + " ms) " + kurz(argumente.toString());
            if (w.isSchreibt()) {
                Protokoll.warnung(eintrag); // Veränderungen sollen in der Zentrale auffallen
            } else {
                Protokoll.info(eintrag);
            }
            JsonArrayBuilder inhalt = Json.createArrayBuilder().add(Json.createObjectBuilder()
                    .add("type", "text").add("text", ergebnis.toString()));
            if (datei != null) {
                // MCP „eingebettete Ressource": die Datei selbst, Base64 im blob
                inhalt.add(Json.createObjectBuilder()
                        .add("type", "resource")
                        .add("resource", Json.createObjectBuilder()
                                .add("uri", "kieselstein://" + addon() + "/" + java.net.URLEncoder.encode(datei.getName(), StandardCharsets.UTF_8).replace("+", "%20"))
                                .add("mimeType", datei.getMimeType())
                                .add("blob", Base64.getEncoder().encodeToString(datei.getInhalt()))));
            }
            if (verweis != null) {
                // MCP resource_link: nur die Adresse – der Inhalt wird beim Öffnen frisch geholt
                inhalt.add(Json.createObjectBuilder()
                        .add("type", "resource_link")
                        .add("uri", verweis.getUri())
                        .add("name", verweis.getName())
                        .add("mimeType", verweis.getMimeType()));
            }
            JsonObjectBuilder b = Json.createObjectBuilder()
                    .add("content", inhalt)
                    .add("isError", false);
            if (ergebnis.getValueType() == JsonValue.ValueType.OBJECT) {
                b.add("structuredContent", ergebnis);
            }
            return b.build();
        } catch (McpWerkzeug.UngueltigeEingabe e) {
            return werkzeugFehler(e.getMessage());
        } catch (Exception | Error e) {
            // auch Error (etwa AWT ohne Bildschirm): der Assistent soll eine Antwort lesen, keine HTML-Fehlerseite
            Protokoll.fehler("MCP " + name + " gescheitert: " + kurz(argumente.toString()), e);
            return werkzeugFehler(meldung(e));
        }
    }

    // ------------------------------------------------------------- Ressourcen

    private JsonObject vorlagenListe(TheClientDto client) {
        JsonArrayBuilder liste = Json.createArrayBuilder();
        for (McpRessource r : ressourcen) {
            if (!hatRecht(r.getRecht(), client)) {
                continue;
            }
            liste.add(Json.createObjectBuilder()
                    .add("uriTemplate", r.getVorlage())
                    .add("name", r.getName())
                    .add("title", r.getTitel())
                    .add("description", r.getBeschreibung())
                    .add("mimeType", r.getMimeType()));
        }
        return Json.createObjectBuilder().add("resourceTemplates", liste).build();
    }

    private JsonObject ressourceLesen(JsonValue id, JsonObject params, TheClientDto client) {
        String uri = params.getString("uri", "");
        for (McpRessource r : ressourcen) {
            Map<String, String> werte = r.werte(uri);
            if (werte == null) {
                continue;
            }
            if (!hatRecht(r.getRecht(), client)) {
                return fehler(id, -32002, "Dem Benutzer fehlt das Kieselstein-Recht " + r.getRecht());
            }
            long t0 = System.nanoTime();
            try {
                McpDatei d = r.getLesen().lesen(werte, client);
                Protokoll.info("MCP lesen " + uri + " (" + (System.nanoTime() - t0) / 1_000_000 + " ms)");
                return ergebnis(id, Json.createObjectBuilder().add("contents", Json.createArrayBuilder()
                        .add(Json.createObjectBuilder()
                                .add("uri", uri)
                                .add("mimeType", d.getMimeType())
                                .add("blob", Base64.getEncoder().encodeToString(d.getInhalt())))).build());
            } catch (McpWerkzeug.UngueltigeEingabe e) {
                return fehler(id, -32002, e.getMessage());
            } catch (Exception | Error e) {
                Protokoll.fehler("MCP lesen " + uri + " gescheitert", e);
                return fehler(id, -32603, meldung(e));
            }
        }
        return fehler(id, -32002, "Unbekannte Ressource: " + uri);
    }

    /**
     * Vorschläge beim Tippen (completion/complete für eine Adressvorlage).
     * Neben den Werten ({@code values}, wie MCP sie kennt) gehen Titel und
     * Zusammenhang je Wert mit ({@code eintraege}) – andere Clients übergehen das.
     */
    private JsonObject vervollstaendigen(JsonObject params, TheClientDto client) {
        JsonObject ref = params.containsKey("ref") ? params.getJsonObject("ref") : JsonValue.EMPTY_JSON_OBJECT;
        JsonObject arg = params.containsKey("argument") ? params.getJsonObject("argument") : JsonValue.EMPTY_JSON_OBJECT;
        String vorlage = ref.getString("uri", "");
        JsonArrayBuilder werte = Json.createArrayBuilder();
        JsonArrayBuilder eintraege = Json.createArrayBuilder();
        int anzahl = 0;
        for (McpRessource r : ressourcen) {
            if (!r.getVorlage().equals(vorlage) || r.getVorschlaege() == null || !hatRecht(r.getRecht(), client)) {
                continue;
            }
            try {
                for (McpRessource.Vorschlag v : r.getVorschlaege().vorschlagen(arg.getString("name", ""), arg.getString("value", ""), client)) {
                    if (anzahl >= 100) {
                        break;
                    }
                    werte.add(v.wert);
                    eintraege.add(Json.createObjectBuilder()
                            .add("wert", v.wert)
                            .add("uri", r.adresse(arg.getString("name", ""), v.wert))
                            .add("titel", v.titel == null ? v.wert : v.titel)
                            .add("beschreibung", v.beschreibung == null ? "" : v.beschreibung));
                    anzahl++;
                }
            } catch (Exception e) {
                Protokoll.warnung("MCP Vorschläge " + vorlage + ": " + e.getMessage());
            }
        }
        return Json.createObjectBuilder().add("completion", Json.createObjectBuilder()
                .add("values", werte).add("total", anzahl).add("hasMore", false)
                .add("eintraege", eintraege)).build();
    }

    /** Die Begründung von Kieselstein, so kurz wie möglich. */
    private static String meldung(Throwable e) {
        Throwable t = e;
        String m = null;
        while (t != null) {
            if (t.getMessage() != null && !t.getMessage().isBlank()) {
                m = t.getMessage();
            }
            t = t.getCause() == t ? null : t.getCause();
        }
        return "Kieselstein meldet einen Fehler: " + (m == null ? e.getClass().getSimpleName() : kurz(m));
    }

    private static String kurz(String s) {
        return s.length() > 500 ? s.substring(0, 500) + " …" : s;
    }

    private static JsonObject werkzeugFehler(String text) {
        return Json.createObjectBuilder()
                .add("content", Json.createArrayBuilder().add(Json.createObjectBuilder()
                        .add("type", "text").add("text", text)))
                .add("isError", true).build();
    }

    private static JsonObject ergebnis(JsonValue id, JsonObject ergebnis) {
        return Json.createObjectBuilder().add("jsonrpc", "2.0").add("id", id).add("result", ergebnis).build();
    }

    private static JsonObject fehler(JsonValue id, int code, String text) {
        return Json.createObjectBuilder().add("jsonrpc", "2.0").add("id", id)
                .add("error", Json.createObjectBuilder().add("code", code).add("message", text)).build();
    }

    private static void antworten(HttpServletResponse resp, JsonStructure json) throws IOException {
        resp.setContentType("application/json");
        resp.setCharacterEncoding("UTF-8");
        resp.setHeader("Cache-Control", "no-store");
        resp.getWriter().write(json.toString());
    }

    // ------------------------------------------------------------- Anmeldung

    private static final class Anmeldung {
        final TheClientDto client;
        /** Selbst angemeldet (Basic) – nicht übernommen (Bearer), dann gehört sie uns und wird abgemeldet. */
        final boolean eigene;
        final long seit = System.currentTimeMillis();
        final Map<String, Boolean> rechte = new ConcurrentHashMap<>();

        Anmeldung(TheClientDto client, boolean eigene) {
            this.client = client;
            this.eigene = eigene;
        }

        boolean frisch() {
            return System.currentTimeMillis() - seit < ANMELDUNG_GILT_MS;
        }
    }

    private boolean hatRecht(String recht, TheClientDto client) {
        if (recht == null || recht.isBlank()) {
            return true;
        }
        Anmeldung a = null;
        for (Anmeldung x : anmeldungen.values()) {
            if (x.client == client) {
                a = x;
            }
        }
        Boolean ja = a == null ? null : a.rechte.get(recht);
        if (ja == null) {
            ja = Kieselstein.rufe(() -> Kieselstein.fassade(TheJudgeFac.class).hatRecht(recht, client));
            if (a != null) {
                a.rechte.put(recht, ja);
            }
        }
        return ja;
    }

    /** Die Kieselstein-Anmeldung zu diesem Aufruf, null ohne Angaben. */
    private TheClientDto anmeldungPruefen(HttpServletRequest req) {
        String kopf = req.getHeader("Authorization");
        if (kopf == null || kopf.isBlank()) {
            return null;
        }
        String mandant = req.getHeader("X-Kieselstein-Mandant");
        if (mandant == null) {
            mandant = req.getParameter("mandant");
        }
        String schluessel = hash(kopf + "|" + (mandant == null ? "" : mandant));
        Anmeldung a = anmeldungen.get(schluessel);
        if (a != null && a.frisch()) {
            return a.client;
        }
        TheClientDto client;
        if (kopf.regionMatches(true, 0, "Bearer ", 0, 7)) {
            client = Sitzung.abholen(kopf.substring(7).trim());
            if (client == null) {
                throw new Sitzung.AnmeldungAbgelehnt(new IllegalArgumentException("Sitzungsschlüssel ungültig"));
            }
        } else if (kopf.regionMatches(true, 0, "Basic ", 0, 6)) {
            String roh = new String(Base64.getDecoder().decode(kopf.substring(6).trim()), StandardCharsets.UTF_8);
            int i = roh.indexOf(':');
            if (i < 1) {
                throw new Sitzung.AnmeldungAbgelehnt(new IllegalArgumentException("Benutzer:Kennwort erwartet"));
            }
            client = Sitzung.logon(roh.substring(0, i), roh.substring(i + 1), mandant, sprache(req));
            if (a != null && a.eigene) {
                abmelden(a.client); // die abgelaufene Anmeldung bei Kieselstein aufräumen
            }
        } else {
            return null;
        }
        anmeldungen.put(schluessel, new Anmeldung(client, !kopf.regionMatches(true, 0, "Bearer ", 0, 7)));
        return client;
    }

    /**
     * Sprache der Anmeldung – wie die Zentrale de-AT, sonst Kopf X-Kieselstein-Sprache (z. B. de-DE).
     * Kieselstein braucht Land und Sprache: damit legt es etwa Artikeltexte an.
     */
    private static Locale sprache(HttpServletRequest req) {
        String s = req.getHeader("X-Kieselstein-Sprache");
        if (s != null && s.matches("[a-z]{2}[-_][A-Z]{2}")) {
            return new Locale(s.substring(0, 2), s.substring(3));
        }
        return new Locale("de", "AT");
    }

    private static void abmelden(TheClientDto client) {
        try {
            Kieselstein.fassade(LogonFac.class).logout(client);
        } catch (Exception e) {
            // Kieselstein räumt verwaiste Anmeldungen selbst auf.
        }
    }

    @Override
    public void destroy() {
        for (Anmeldung a : anmeldungen.values()) {
            if (a.eigene) {
                abmelden(a.client);
            }
        }
        anmeldungen.clear();
        super.destroy();
    }

    private static String hash(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(d);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
