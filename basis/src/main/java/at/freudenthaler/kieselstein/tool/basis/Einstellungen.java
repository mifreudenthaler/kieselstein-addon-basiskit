package at.freudenthaler.kieselstein.tool.basis;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.io.StringReader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;

/**
 * Die Einstellungen eines Tools in dieser Installation.
 *
 * Was es einzustellen gibt, beschreibt das Tool selbst
 * ({@code einstellungen.properties}, siehe {@link Einstellung}); die Werte
 * dieser Installation liegen außerhalb des Pakets in
 * {@code tools/config/<tool>.properties}. Ein neues Paket ändert sie nicht,
 * Test und Produktion haben jeweils ihre eigenen. Gepflegt werden sie in der
 * Verwaltung der Toolbox, als Formular.
 *
 * Im Tool: {@code Einstellungen.fuer("auftraege").zahl("zeilen_je_seite")} –
 * ohne Angabe gilt die Vorgabe aus der Beschreibung.
 */
public final class Einstellungen {

    /** Was jedes Tool einstellen kann, ohne es selbst zu beschreiben. */
    public static final String ALLGEMEIN =
            "max_gleichzeitige_anfragen.titel=Höchstens gleichzeitige Anfragen\n"
            + "max_gleichzeitige_anfragen.hilfe=Werden es mehr, weist das Tool weitere Anfragen kurz ab. So kann ein Tool den Tool-Server nicht allein belegen.\n"
            + "max_gleichzeitige_anfragen.art=zahl\n"
            + "max_gleichzeitige_anfragen.min=1\n"
            + "max_gleichzeitige_anfragen.max=500\n"
            + "max_gleichzeitige_anfragen.vorgabe=25\n";

    private final String tool;
    private final Properties werte;
    private final Map<String, Einstellung> beschreibung;

    private Einstellungen(String tool, Properties werte, Map<String, Einstellung> beschreibung) {
        this.tool = tool;
        this.werte = werte;
        this.beschreibung = beschreibung;
    }

    /** Der Ordner config/ des Tool-Servers. */
    public static Path ordner() {
        return Path.of(System.getProperty("kieselstein.tools.dir", "."), "config");
    }

    public static Path datei(String tool) {
        if (!tool.matches("[a-z0-9][a-z0-9-]*")) {
            throw new IllegalArgumentException("Ungültiger Tool-Name: " + tool);
        }
        return ordner().resolve(tool + ".properties");
    }

    /** Die Einstellungen eines Tools – aus seiner eigenen Sicht (Beschreibung aus dem eigenen Paket). */
    public static Einstellungen fuer(String tool) {
        return new Einstellungen(tool, werteLesen(tool), beschreibungAusPaket());
    }

    /** Die eigene Beschreibung des Tools, aus dem Paket, plus die allgemeinen Einstellungen. */
    private static Map<String, Einstellung> beschreibungAusPaket() {
        Map<String, Einstellung> m = new LinkedHashMap<>();
        try {
            for (Einstellung e : Einstellung.lesen(new StringReader(ALLGEMEIN))) {
                m.put(e.getSchluessel(), e);
            }
            ClassLoader cl = Thread.currentThread().getContextClassLoader();
            try (InputStream in = cl == null ? null : cl.getResourceAsStream("einstellungen.properties")) {
                if (in != null) {
                    for (Einstellung e : Einstellung.lesen(new InputStreamReader(in, StandardCharsets.UTF_8))) {
                        m.put(e.getSchluessel(), e);
                    }
                }
            }
        } catch (IOException e) {
            Protokoll.warnung("Beschreibung der Einstellungen nicht lesbar: " + e.getMessage());
        }
        return m;
    }

    public static Properties werteLesen(String tool) {
        Properties p = new Properties();
        Path d = datei(tool);
        if (Files.exists(d)) {
            try (Reader r = Files.newBufferedReader(d, StandardCharsets.UTF_8)) {
                p.load(r);
            } catch (IOException e) {
                throw new IllegalStateException("Einstellungen von " + tool + " nicht lesbar", e);
            }
        }
        return p;
    }

    private String roh(String schluessel) {
        String w = werte.getProperty(schluessel);
        if (w != null && !w.isBlank()) {
            return w.trim();
        }
        Einstellung e = beschreibung.get(schluessel);
        return e == null ? null : e.getVorgabe();
    }

    /** Text – ohne eigenen Wert die Vorgabe aus der Beschreibung. */
    public String text(String schluessel) {
        String w = roh(schluessel);
        return w == null ? "" : w;
    }

    public String text(String schluessel, String vorgabe) {
        String w = werte.getProperty(schluessel);
        return w == null || w.isBlank() ? vorgabe : w.trim();
    }

    public int zahl(String schluessel) {
        return zahl(schluessel, 0);
    }

    public int zahl(String schluessel, int vorgabe) {
        try {
            String w = roh(schluessel);
            return w == null || w.isBlank() ? vorgabe : Integer.parseInt(w);
        } catch (NumberFormatException e) {
            return vorgabe;
        }
    }

    public boolean schalter(String schluessel) {
        return schalter(schluessel, false);
    }

    public boolean schalter(String schluessel, boolean vorgabe) {
        String w = roh(schluessel);
        return w == null || w.isBlank() ? vorgabe : w.equalsIgnoreCase("ja") || w.equalsIgnoreCase("true") || w.equals("1");
    }

    public String getTool() {
        return tool;
    }

    /**
     * Schreibt die Werte eines Tools. Leere Werte und Werte gleich der Vorgabe
     * werden nicht gespeichert – dann gilt die Vorgabe, auch wenn das Tool sie
     * später ändert. Werte ohne Beschreibung bleiben erhalten.
     */
    public static void speichern(String tool, List<Einstellung> beschreibung, Map<String, String> neu) throws IOException {
        Properties alt = werteLesen(tool);
        Map<String, String> behalten = new LinkedHashMap<>();
        List<String> bekannt = new ArrayList<>();
        for (Einstellung e : beschreibung) {
            bekannt.add(e.getSchluessel());
            String w = neu.get(e.getSchluessel());
            if (e.getArt() == Einstellung.Art.GEHEIM && (w == null || w.isEmpty())) {
                w = alt.getProperty(e.getSchluessel()); // leer gelassen = unverändert
            }
            if (w != null && !w.isBlank() && !w.trim().equals(e.getVorgabe())) {
                behalten.put(e.getSchluessel(), w.trim());
            }
        }
        for (String k : alt.stringPropertyNames()) {
            if (!bekannt.contains(k)) {
                behalten.put(k, alt.getProperty(k));
            }
        }
        Path d = datei(tool);
        Files.createDirectories(d.getParent());
        Path tmp = Files.createTempFile(d.getParent(), tool, ".tmp");
        try (Writer w = Files.newBufferedWriter(tmp, StandardCharsets.UTF_8)) {
            w.write("# Einstellungen von " + tool + " – gepflegt in der Verwaltung der Toolbox (" + LocalDateTime.now().withNano(0) + ")\n");
            w.write("# Nur Abweichungen von der Vorgabe stehen hier.\n");
            Properties p = new Properties();
            behalten.forEach(p::setProperty);
            java.io.StringWriter sw = new java.io.StringWriter();
            p.store(sw, null);
            for (String zeile : sw.toString().split("\n")) {
                if (!zeile.startsWith("#")) {
                    w.write(zeile + "\n");
                }
            }
        }
        Files.move(tmp, d, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
