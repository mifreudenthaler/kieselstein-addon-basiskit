package at.freudenthaler.kieselstein.tool.toolbox;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.inject.Named;

import com.lp.server.system.service.MandantDto;
import com.lp.server.system.service.MandantFac;

import at.freudenthaler.kieselstein.tool.basis.Kieselstein;
import at.freudenthaler.kieselstein.tool.basis.KieselsteinVersion;
import at.freudenthaler.kieselstein.tool.basis.Sitzung;

/**
 * Die Startseite der Toolbox: wer angemeldet ist, welche Tools installiert
 * sind, und – als Probe der Rechte-Brücke – was der Benutzer darf.
 */
@Named
@RequestScoped
public class Startseite {

    /** Das Recht, mit dem man Tools verwalten und freigeben darf (Entscheidung 21.10.2026). */
    static final String RECHT_VERWALTEN = at.freudenthaler.kieselstein.tool.basis.Rahmen.RECHT_VERWALTEN;

    @Inject
    Sitzung sitzung;

    private MandantDto mandant;

    public String getStufe() {
        return Kieselstein.stufe();
    }

    public boolean isTest() {
        return !"produktion".equalsIgnoreCase(getStufe());
    }

    public String getKieselsteinServer() {
        return Kieselstein.server();
    }

    public String getKieselsteinVersion() {
        return KieselsteinVersion.lesen();
    }

    public String getMandantName() {
        if (mandant == null && sitzung.isAngemeldet()) {
            mandant = Kieselstein.rufe(() -> Kieselstein.fassade(MandantFac.class)
                    .mandantFindByPrimaryKey(sitzung.getMandant(), sitzung.getClient()));
        }
        return mandant == null || mandant.getPartnerDto() == null ? sitzung.getMandant()
                : mandant.getPartnerDto().formatFixName1Name2();
    }

    public boolean isDarfVerwalten() {
        return sitzung.hatRecht(RECHT_VERWALTEN);
    }

    /** Installiert ist, was im Deployments-Ordner liegt und von WildFly gestartet wurde. */
    public List<Tool> getTools() {
        String ordner = System.getProperty("kieselstein.tools.deployments");
        if (ordner == null) {
            return List.of();
        }
        try (Stream<Path> dateien = Files.list(Path.of(ordner))) {
            return dateien.filter(p -> p.toString().endsWith(".war"))
                    .map(p -> Tool.aus(p))
                    .filter(a -> !"toolbox".equals(a.getName()))
                    .sorted((a, b) -> a.getTitel().compareToIgnoreCase(b.getTitel()))
                    .collect(Collectors.toList());
        } catch (IOException e) {
            return List.of();
        }
    }

    /**
     * Ein installiertes Tool, wie es im Deployments-Ordner liegt.
     *
     * Titel, Beschreibung und Version stehen im Tool selbst, in
     * WEB-INF/classes/tool.properties – so beschreibt sich jedes Tool, ohne
     * dass die Toolbox es kennen muss.
     */
    public static final class Tool {
        private final String name;
        private final String pfad;
        private final String zustand;
        private final java.util.Properties angaben;

        Tool(String name, String pfad, String zustand, java.util.Properties angaben) {
            this.name = name;
            this.pfad = pfad;
            this.zustand = zustand;
            this.angaben = angaben;
        }

        static Tool aus(Path war) {
            String datei = war.getFileName().toString();
            String name = datei.substring(0, datei.length() - 4);
            boolean live = Files.isDirectory(war);
            String zustand = Files.exists(war.resolveSibling(datei + ".failed")) ? "Fehler beim Start"
                    : live && Files.exists(war.resolveSibling(datei + ".deployed")) ? "läuft (Live-Modus)"
                    : Files.exists(war.resolveSibling(datei + ".deployed")) ? "läuft"
                    : Files.exists(war.resolveSibling(datei + ".failed")) ? "Fehler beim Start"
                    : Files.exists(war.resolveSibling(datei + ".undeployed")) ? "abgeschaltet"
                    : "startet";
            java.util.Properties angaben = ToolOrdner.angaben(war);
            if (angaben.isEmpty()) try (java.util.zip.ZipFile zip = new java.util.zip.ZipFile(war.toFile())) {
                java.util.zip.ZipEntry e = zip.getEntry("WEB-INF/classes/tool.properties");
                if (e != null) {
                    try (java.io.Reader r = new java.io.InputStreamReader(zip.getInputStream(e), java.nio.charset.StandardCharsets.UTF_8)) {
                        angaben.load(r);
                    }
                }
            } catch (IOException e) {
                // ohne Beschreibung anzeigen
            }
            return new Tool(name, "toolbox".equals(name) ? "/" : "/" + name + "/", zustand, angaben);
        }

        public String getName() { return name; }
        public String getTitel() { return angaben.getProperty("titel", name); }
        public String getBeschreibung() { return angaben.getProperty("beschreibung", ""); }
        public String getVersion() { return angaben.getProperty("version", "?"); }
        public String getPfad() { return pfad; }
        public String getZustand() { return zustand; }
        public boolean isLaeuft() { return zustand.startsWith("läuft"); }
        public boolean isLive() { return zustand.endsWith("(Live-Modus)"); }
    }
}
