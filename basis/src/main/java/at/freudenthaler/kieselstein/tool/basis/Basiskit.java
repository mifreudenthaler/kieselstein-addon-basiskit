package at.freudenthaler.kieselstein.tool.basis;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import jakarta.servlet.ServletContextEvent;
import jakarta.servlet.ServletContextListener;

/**
 * Start und Ende eines Tools im Tool-Server.
 *
 * Merkt sich den Namen des Tools (aus dem Pfad: „/auftraege" → auftraege,
 * „/" → toolbox), lädt den früheren Messstand, sichert ihn jede Minute und
 * beim Beenden und vermerkt Start und Ende im Protokoll.
 *
 * Eingebunden über META-INF/web-fragment.xml der Basisschicht.
 */
public class Basiskit implements ServletContextListener {

    private static volatile int maxGleichzeitig = 25;
    private ScheduledExecutorService takt;
    private String tool;

    static int maxGleichzeitig() {
        return maxGleichzeitig;
    }

    @Override
    public void contextInitialized(ServletContextEvent e) {
        String pfad = e.getServletContext().getContextPath();
        tool = pfad == null || pfad.isEmpty() || "/".equals(pfad) ? "toolbox" : pfad.substring(1);
        Protokoll.tool(tool);
        Messung.laden(tool);
        einstellungenLesen();
        takt = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "basiskit-messung-" + tool);
            t.setDaemon(true);
            return t;
        });
        takt.scheduleAtFixedRate(() -> {
            Messung.sichern(tool);
            einstellungenLesen();
        }, 60, 60, TimeUnit.SECONDS);
        Protokoll.info("gestartet");
    }

    private void einstellungenLesen() {
        try {
            maxGleichzeitig = Math.max(1, Einstellungen.fuer(tool).zahl("max_gleichzeitige_anfragen", 25));
        } catch (RuntimeException ex) {
            maxGleichzeitig = 25;
        }
    }

    @Override
    public void contextDestroyed(ServletContextEvent e) {
        if (takt != null) {
            takt.shutdownNow();
        }
        Messung.sichern(tool);
        Protokoll.info("beendet");
    }
}
