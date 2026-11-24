package at.freudenthaler.kieselstein.addon.zentrale;

import java.io.IOException;
import java.io.Serializable;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Properties;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Der Ordner {@code addons/pakete/}: Wer ein Addon installieren will, legt die
 * Datei (z. B. {@code shopify-import-0.3.1.war}) dort hinein – heruntergeladen,
 * aus Gitea, per Mail –, und die Verwaltung bietet sie zum Installieren an.
 *
 * Installieren gibt es nur in Entwicklung und Test. In die Produktion kommt ein
 * Addon weiterhin nur über „Ausrollen" aus der vorigen Stufe; dort zeigt die
 * Verwaltung den Ordner nur an.
 */
final class Pakete {

    private Pakete() {
    }

    /** Der Ordner – je Addon-Server einer, auch wenn in der Entwicklung ein Mitglied aktiv ist. */
    static Path ordner() {
        String p = System.getProperty("kieselstein.addons.pakete", "");
        return p.isBlank() ? AddonOrdner.addons().resolve("pakete") : Path.of(p);
    }

    static boolean installierbar() {
        return !"produktion".equals(Freigabe.stufe());
    }

    static List<Paket> alle() {
        Path o = ordner();
        if (!Files.isDirectory(o)) {
            return List.of();
        }
        try (Stream<Path> s = Files.list(o)) {
            return s.filter(p -> p.getFileName().toString().endsWith(".war") && Files.isRegularFile(p))
                    .map(Pakete::lesen)
                    .sorted((a, b) -> a.titel.compareToIgnoreCase(b.titel) != 0 ? a.titel.compareToIgnoreCase(b.titel)
                            : Versionen.vergleichen(b.version, a.version))
                    .collect(Collectors.toList());
        } catch (IOException e) {
            return List.of();
        }
    }

    static Paket lesen(Path datei) {
        Properties p = AddonOrdner.angaben(datei);
        String version = p.getProperty("version", "");
        return new Paket(datei.getFileName().toString(), name(datei.getFileName().toString(), p.getProperty("name"), version),
                p.getProperty("titel", ""), version, p.getProperty("beschreibung", ""));
    }

    /**
     * Der Addon-Name eines Pakets: aus addon.properties ({@code name=}), sonst der
     * Dateiname ohne „.war" und ohne angehängte Version („shopify-import-0.3.1.war"
     * → „shopify-import"). Null, wenn daraus kein gültiger Name wird.
     */
    static String name(String datei, String angegeben, String version) {
        String n = angegeben != null && !angegeben.isBlank() ? angegeben.trim()
                : datei.endsWith(".war") ? datei.substring(0, datei.length() - 4) : datei;
        if ((angegeben == null || angegeben.isBlank()) && version != null && !version.isBlank() && n.endsWith("-" + version)) {
            n = n.substring(0, n.length() - version.length() - 1);
        }
        n = n.replaceFirst("-v?\\d+(\\.\\d+)+(-[A-Za-z0-9.]+)?$", "");
        return n.matches("[a-z0-9][a-z0-9-]*") && !AddonOrdner.ZENTRALE.equals(n) ? n : null;
    }

    /** Ein Paket aus dem Ordner installieren (oder ein installiertes Addon damit ersetzen). */
    static String installieren(String datei, String wer) throws IOException, InterruptedException {
        if (!installierbar()) {
            throw new IllegalStateException("In der Produktion wird nicht aus Paketen installiert – dorthin nur über „Ausrollen“.");
        }
        Path p = ordner().resolve(datei).normalize();
        if (!p.getParent().equals(ordner().normalize()) || !Files.isRegularFile(p)) {
            throw new IllegalArgumentException("Paket nicht gefunden: " + datei);
        }
        Paket k = lesen(p);
        if (k.name == null) {
            throw new IllegalArgumentException(datei + " ist kein Addon-Paket (kein gültiger Name).");
        }
        if (k.version.isEmpty()) {
            throw new IllegalArgumentException(datei + " ist kein Addon-Paket (WEB-INF/classes/addon.properties fehlt).");
        }
        Path war = AddonOrdner.war(k.name);
        if (Files.isDirectory(war)) {
            throw new IllegalStateException(k.name + " läuft im Live-Modus aus dem Editor – dort zuerst beenden.");
        }
        String vorher = Files.exists(war) ? AddonOrdner.version(war) : null;
        AddonOrdner.archivieren(k.name);
        AddonOrdner.einsetzen(k.name, p);
        AddonOrdner.verlauf(wer, vorher == null ? "installiert aus Paket " + datei : "aus Paket " + datei + " (vorher " + vorher + ")",
                k.name, k.version);
        boolean ok = AddonOrdner.wartenBisGestartet(k.name, 120);
        if (!ok) {
            throw new IllegalStateException(k.titel() + " " + k.version + " startet nicht – Protokoll in der Zentrale ansehen"
                    + (vorher == null ? "." : "; „Zurück auf " + vorher + "“ setzt den alten Stand wieder ein."));
        }
        return k.titel() + " " + k.version + (vorher == null ? " ist installiert und läuft." : " läuft (vorher " + vorher + ").");
    }

    /** Ein Paket im Ordner, verglichen mit dem, was installiert ist. */
    static final class Paket implements Serializable {
        private static final long serialVersionUID = 1L;
        final String datei;
        final String name;
        final String titel;
        final String version;
        final String beschreibung;

        Paket(String datei, String name, String titel, String version, String beschreibung) {
            this.datei = datei;
            this.name = name;
            this.titel = titel == null || titel.isBlank() ? (name == null ? datei : name) : titel;
            this.version = version == null ? "" : version;
            this.beschreibung = beschreibung == null ? "" : beschreibung;
        }

        String titel() { return titel; }
    }

    /** Versionen wie 0.2.10 richtig vergleichen (nicht als Text). */
    static final class Versionen {
        private Versionen() {
        }

        static int vergleichen(String a, String b) {
            String[] x = (a == null ? "" : a).split("[.-]");
            String[] y = (b == null ? "" : b).split("[.-]");
            for (int i = 0; i < Math.max(x.length, y.length); i++) {
                String p = i < x.length ? x[i] : "0";
                String q = i < y.length ? y[i] : "0";
                int c;
                if (p.matches("\\d+") && q.matches("\\d+")) {
                    c = Long.compare(Long.parseLong(p), Long.parseLong(q));
                } else {
                    c = p.compareTo(q);
                }
                if (c != 0) {
                    return c;
                }
            }
            return 0;
        }
    }
}
