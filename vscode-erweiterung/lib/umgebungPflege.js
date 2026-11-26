'use strict';
/*
 * Umgebungen anlegen, ändern, löschen – ohne VS Code, damit es Tests hat.
 *
 * Die Seite „Tool-Umgebungen" schickt den ganzen Entwurf einer Umgebung (Name und Server);
 * hier wird er geprüft und in die Liste der Einstellung kieselsteinTool.umgebungen
 * übernommen. Am Server ändert sich dabei nichts.
 */
const s = require('./server');
const f = require('./formular');

/** Port der Toolbox eines eingetragenen Servers: aus dem Versatz, sonst aus der Adresse. */
function portVon(srv) {
  if (srv.portVersatz !== undefined && srv.portVersatz !== null && srv.portVersatz !== '') return f.portAusVersatz(srv.portVersatz);
  const m = /:(\d+)(?:\/|$)/.exec(String(srv.adresse || ''));
  return m ? Number(m[1]) : 8280;
}

function rechner(ssh) {
  return ssh ? ssh.split('@').pop() : 'localhost';
}

/** Die übliche Adresse: http://rechner:port. Nur eine abweichende Adresse zeigt das Formular. */
function standardAdresse(ssh, port) {
  return `http://${rechner(ssh)}:${port}`;
}

/** Aus einer eingetragenen Umgebung die Werte für das Formular. */
function formAus(umgebung) {
  if (!umgebung) return { kunde: '', ordner: '', alt: null, server: [{ stufe: 'test', ssh: '', kieselstein: '/opt/kieselstein', port: 8380, adresse: '' }, { stufe: 'produktion', ssh: '', kieselstein: '/opt/kieselstein', port: 8380, adresse: '' }] };
  return {
    kunde: umgebung.kunde,
    ordner: umgebung.ordner || '',
    alt: umgebung.kunde,
    server: s.kette(umgebung.server || []).map((v) => {
      const port = portVon(v);
      const adresse = String(v.adresse || '').replace(/\/+$/, '');
      return { stufe: v.stufe, ssh: v.ssh || '', kieselstein: v.kieselstein || '', port, adresse: adresse && adresse !== standardAdresse(v.ssh, port) ? adresse : '' };
    }),
  };
}

/**
 * Prüft einen Entwurf. Fehler je Feld: { kunde, 'server.0.ssh', … } und `allgemein`.
 * @param alle  die eingetragenen Umgebungen (für doppelte Namen)
 */
function pruefe(entwurf, alle) {
  const fehler = {};
  const kunde = String(entwurf.kunde || '').trim();
  if (!kunde) fehler.kunde = 'Bitte einen Namen eingeben, meist den Kunden';
  else if ((alle || []).some((x) => x && x.kunde === kunde && x.kunde !== entwurf.alt)) fehler.kunde = `„${kunde}" gibt es schon`;
  const server = entwurf.server || [];
  if (!server.length) fehler.allgemein = 'Eine Umgebung braucht mindestens einen Server';
  server.forEach((v, i) => {
    const e = f.pruefeEingaben(v, server.filter((x, j) => j !== i).map((x) => ({ ...x, portVersatz: f.versatzAusPort(x.port) })));
    for (const [k, t] of Object.entries(e)) fehler[`server.${i}.${k}`] = t;
    if (server.findIndex((x) => x.stufe === v.stufe) !== i) fehler[`server.${i}.stufe`] = `${s.STUFEN_NAME[v.stufe] || v.stufe} gibt es schon in dieser Umgebung`;
  });
  return fehler;
}

/** Der gespeicherte Eintrag aus dem Entwurf (Server in Reihenfolge der Kette). */
function eintrag(entwurf) {
  const ordner = String(entwurf.ordner || '').trim();
  return { kunde: String(entwurf.kunde).trim(), ...(ordner ? { ordner } : {}), server: s.kette((entwurf.server || []).map((v) => f.eintrag(v))) };
}

/** Neue Liste der Umgebungen: Entwurf an der Stelle der alten (oder hinten), andere unverändert. */
function uebernehmen(liste, entwurf) {
  const neu = eintrag(entwurf);
  const alt = Array.isArray(liste) ? liste : [];
  const stelle = alt.findIndex((x) => x && x.kunde === (entwurf.alt || neu.kunde));
  if (stelle < 0) return [...alt, neu];
  return alt.map((x, i) => (i === stelle ? neu : x));
}

function entfernen(liste, kunde) {
  return (Array.isArray(liste) ? liste : []).filter((x) => x && x.kunde !== kunde);
}

module.exports = { portVon, standardAdresse, formAus, pruefe, eintrag, uebernehmen, entfernen };
