package at.freudenthaler.kieselstein.addon.basis;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.lp.server.system.service.TheClientDto;

/**
 * Eine Ressource, die ein Addon über MCP anbietet – etwa „Angebot als PDF".
 *
 * Beschrieben wird sie mit einer Adressvorlage wie
 * {@code kieselstein://angebote/angebot/{nummer}.pdf}. Der Assistent (oder
 * eine Oberfläche) holt sie über {@code resources/read} – immer frisch aus
 * Kieselstein, mit der Anmeldung und den Rechten des Aufrufers. Zum Suchen
 * liefert {@link Vorschlaege} passende Werte, während jemand tippt
 * ({@code completion/complete}).
 *
 * Nichts davon wird außerhalb von Kieselstein gespeichert: Die Wahrheit über
 * ein Angebot liegt in Kieselstein, der Verweis ist nur die Adresse dorthin.
 */
public final class McpRessource {

    /** Liest die Ressource zu den Werten aus der Adresse. */
    @FunctionalInterface
    public interface Lesen {
        McpDatei lesen(Map<String, String> werte, TheClientDto client) throws Exception;
    }

    /** Vorschläge für eine Variable der Adresse, passend zum bisher Getippten. */
    @FunctionalInterface
    public interface Vorschlaege {
        List<Vorschlag> vorschlagen(String variable, String getippt, TheClientDto client) throws Exception;
    }

    /** Ein Vorschlag: der Wert für die Adresse, dazu Titel und eine Zeile Zusammenhang für die Anzeige. */
    public static final class Vorschlag {
        public final String wert;
        public final String titel;
        public final String beschreibung;

        public Vorschlag(String wert, String titel, String beschreibung) {
            this.wert = wert;
            this.titel = titel;
            this.beschreibung = beschreibung;
        }
    }

    private final String vorlage;
    private final String name;
    private final String titel;
    private final String beschreibung;
    private final String mimeType;
    private final String recht;
    private final Pattern muster;
    private final List<String> variablen = new java.util.ArrayList<>();
    private Lesen lesen;
    private Vorschlaege vorschlaege;

    public McpRessource(String vorlage, String name, String titel, String beschreibung, String mimeType, String recht) {
        this.vorlage = vorlage;
        this.name = name;
        this.titel = titel;
        this.beschreibung = beschreibung;
        this.mimeType = mimeType;
        this.recht = recht;
        StringBuilder re = new StringBuilder("^");
        Matcher m = Pattern.compile("\\{([a-z_]+)\\}").matcher(vorlage);
        int ab = 0;
        while (m.find()) {
            re.append(Pattern.quote(vorlage.substring(ab, m.start()))).append("([^/{}]+)");
            variablen.add(m.group(1));
            ab = m.end();
        }
        re.append(Pattern.quote(vorlage.substring(ab))).append("$");
        this.muster = Pattern.compile(re.toString());
    }

    public McpRessource lesen(Lesen l) {
        this.lesen = l;
        return this;
    }

    public McpRessource vorschlaege(Vorschlaege v) {
        this.vorschlaege = v;
        return this;
    }

    /** Die Adresse zu konkreten Werten, z. B. {@code adresse("nummer", "2026-1011")}. */
    public String adresse(String... paare) {
        String a = vorlage;
        for (int i = 0; i + 1 < paare.length; i += 2) {
            a = a.replace("{" + paare[i] + "}", java.net.URLEncoder.encode(paare[i + 1], java.nio.charset.StandardCharsets.UTF_8)
                    .replace("+", "%20"));
        }
        return a;
    }

    /** Passt die Adresse auf diese Vorlage? Dann die Werte, sonst null. */
    Map<String, String> werte(String uri) {
        Matcher m = muster.matcher(uri);
        if (!m.matches()) {
            return null;
        }
        Map<String, String> w = new LinkedHashMap<>();
        for (int i = 0; i < variablen.size(); i++) {
            w.put(variablen.get(i), java.net.URLDecoder.decode(m.group(i + 1), java.nio.charset.StandardCharsets.UTF_8));
        }
        return w;
    }

    String getVorlage() { return vorlage; }
    String getName() { return name; }
    String getTitel() { return titel; }
    String getBeschreibung() { return beschreibung; }
    String getMimeType() { return mimeType; }
    String getRecht() { return recht; }
    Lesen getLesen() { return lesen; }
    Vorschlaege getVorschlaege() { return vorschlaege; }
}
