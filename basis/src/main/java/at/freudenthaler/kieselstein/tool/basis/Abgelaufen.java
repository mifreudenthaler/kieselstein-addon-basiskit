package at.freudenthaler.kieselstein.tool.basis;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Statt der Fehlerseite „Ansicht konnte nicht wiederhergestellt werden": Ist der Stand einer
 * Seite abgelaufen (Sitzung vorbei, Tool-Server neu gestartet, neues Paket), lädt die Seite
 * einfach neu – mit GET, also ohne das alte Formular noch einmal zu schicken. Gilt für
 * Formulare ohne Ajax (z. B. die Anmeldung); Ajax-Knöpfe fängt der Rahmen ab.
 *
 * Eingebunden über META-INF/web-fragment.xml als Fehlerseite für ViewExpiredException.
 * Antwortet auf jede Methode, weil der Fehler meist bei einem POST entsteht.
 */
public class Abgelaufen extends HttpServlet {

    private static final long serialVersionUID = 1L;

    @Override
    protected void service(HttpServletRequest req, HttpServletResponse res) throws IOException {
        // Als Fehlerseite (Weiterleitung im Server) steht im Browser noch die Adresse der Seite – die neu laden.
        // Direkt aufgerufen (PrimeFaces leitet bei Formularen ohne Ajax hierher um): zurück, woher man kam.
        boolean alsFehlerseite = req.getAttribute("jakarta.servlet.error.request_uri") != null;
        String ziel = alsFehlerseite ? null : zurueck(req);
        String laden = ziel == null ? "location.replace(location.href)" : "location.replace(" + js(ziel) + ")";
        res.setStatus(HttpServletResponse.SC_OK);
        res.setHeader("Cache-Control", "no-store");
        res.setContentType("text/html");
        res.setCharacterEncoding(StandardCharsets.UTF_8.name());
        res.getWriter().write("<!DOCTYPE html><html lang=\"de\"><head><meta charset=\"utf-8\"><title>Kieselstein</title>"
                + "<script>" + laden + ";</script></head>"
                + "<body style=\"font-family:'Segoe UI',Arial,sans-serif;color:#1d2a30;margin:3rem\">"
                + "<p>Die Seite war abgelaufen und wird neu geladen …</p>"
                + "<p><a href=\"#\" onclick=\"" + laden.replace("\"", "&quot;") + ";return false\">Neu laden</a></p></body></html>");
    }

    /** Die Seite, von der man kam – nur auf diesem Server und nie diese Seite selbst; sonst die Startseite. */
    static String zurueck(HttpServletRequest req) {
        String referer = req.getHeader("Referer");
        try {
            if (referer != null) {
                java.net.URI u = new java.net.URI(referer);
                boolean hier = u.getHost() != null && u.getHost().equalsIgnoreCase(req.getServerName())
                        && (u.getPort() == -1 ? ("https".equalsIgnoreCase(u.getScheme()) ? 443 : 80) : u.getPort()) == req.getServerPort();
                String pfad = u.getRawPath() == null || u.getRawPath().isEmpty() ? "/" : u.getRawPath();
                if (hier && !pfad.endsWith("/basiskit/abgelaufen")) {
                    // ;jsessionid=… weg – die alte Sitzung gibt es nicht mehr
                    pfad = pfad.replaceAll(";jsessionid=[^/?]*", "");
                    return pfad + (u.getRawQuery() == null ? "" : "?" + u.getRawQuery());
                }
            }
        } catch (java.net.URISyntaxException e) {
            // unbrauchbarer Referer – Startseite
        }
        return "/";
    }

    /** Als JavaScript-Zeichenkette, sicher auch innerhalb von HTML. */
    static String js(String s) {
        StringBuilder b = new StringBuilder("'");
        for (char c : s.toCharArray()) {
            if (Character.isLetterOrDigit(c) || "/?&=._-~%:+,".indexOf(c) >= 0) {
                b.append(c);
            } else {
                b.append(String.format("\\u%04x", (int) c));
            }
        }
        return b.append("'").toString();
    }
}
