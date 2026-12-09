package at.freudenthaler.kieselstein.tool.basis;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Der Stand eines Tools im Live-Modus – für das automatische Neuladen im Browser.
 *
 * Im Live-Modus schreibt die Editor-Erweiterung nach jeder übernommenen
 * Änderung einen neuen Stand nach {@code tools/logs/live/<tool>.stand}. Der
 * Rahmen jeder Seite fragt hier jede Sekunde nach; ändert sich der Stand, lädt
 * die Seite neu. Ohne Live-Modus antwortet die Adresse mit 404, und der
 * Rahmen hört auf zu fragen. In der Produktion gibt es das nie.
 *
 * Eingebunden über META-INF/web-fragment.xml unter /basiskit/live.
 */
public class LiveStand extends HttpServlet {

    private static final long serialVersionUID = 1L;

    static Path datei(String tool) {
        return Path.of(System.getProperty("kieselstein.tools.dir", "."), "logs", "live", tool + ".stand");
    }

    /** Läuft dieses Tool im Live-Modus? */
    public static boolean aktiv() {
        return !"produktion".equalsIgnoreCase(Kieselstein.stufe()) && Files.exists(datei(Protokoll.tool()));
    }

    @Override
    protected void doGet(HttpServletRequest req, HttpServletResponse res) throws IOException {
        res.setHeader("Cache-Control", "no-store");
        if (!aktiv()) {
            res.sendError(404);
            return;
        }
        res.setContentType("text/plain; charset=UTF-8");
        res.getOutputStream().write(Files.readString(datei(Protokoll.tool()), StandardCharsets.UTF_8).trim().getBytes(StandardCharsets.UTF_8));
    }
}
