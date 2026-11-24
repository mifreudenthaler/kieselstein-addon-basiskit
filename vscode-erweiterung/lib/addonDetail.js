'use strict';
/*
 * Detailseite eines Addons: der Quellcode auf dieser Maschine und, über alle Umgebungen,
 * wo es in welcher Version läuft – mit Link auf die laufende Seite. html() ist eine reine
 * Funktion der Daten; Weitergeben passiert in der Übersicht „Addon-Umgebungen".
 */
const crypto = require('node:crypto');
const s = require('./server');
const u = require('./umgebungen');
const seite = require('./umgebungenSeite');

const NAME = { entwicklung: 'Entwicklung', test: 'Test', produktion: 'Produktion' };

function esc(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function datum(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: '2-digit' })} ${d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * @param d { name, zentrale, projekt | null, zentraleLokal | null,
 *            umgebungen: [{ kunde, aktiv, server: [{ stufe, adresse, ssh, zustand }] }], laedt, geprueft }
 */
function html(d, { nonce = '', csp = '' } = {}) {
  const p = d.projekt;
  const lokal = d.zentrale
    ? `<p>Kommt mit dem Basiskit der Erweiterung${d.zentraleLokal ? `, hier Version <b>${esc(d.zentraleLokal.version)}</b>` : ''}. Einrichten und aktualisieren in der Übersicht „Addon-Umgebungen".</p>`
    : p ? `<div class="quelle"><div><div class="v">${esc(p.version)} <span class="c">${esc(p.commit || '–')}${p.geaendert ? '+' : ''}</span></div>
        <div class="t">${esc(p.log[0]?.text || '')}</div><div class="t">${esc(p.ordner)}${p.geaendert ? ' · <span class="warn">mit ungesicherten Änderungen</span>' : ''}</div></div>
        <button class="haupt" data-tun="projekt">Quellcode öffnen</button></div>`
      : '<p class="t">Auf dieser Maschine liegt kein Projekt zu diesem Addon. Ordner mit Projekten stehen in der Einstellung „Projektordner".</p>';
  const zeilen = d.umgebungen.map((um) => {
    const zellen = um.server.map((srv) => {
      const z = srv.zustand;
      if (!z) return '<td><span class="dreher"></span></td>';
      if (!z.erreichbar) return `<td><span class="p weg"></span> <span class="t">nicht erreichbar</span></td>`;
      const a = z.addons[d.name];
      if (!a) return '<td><span class="p leer"></span> <span class="t">nicht installiert</span></td>';
      const url = srv.adresse ? `${String(srv.adresse).replace(/\/+$/, '')}/${d.name}/` : null;
      const gleich = p && a.commit && p.commit && a.commit.replace(/\+$/, '') === p.commit;
      const klasse = a.zustand === 'fehler' ? 'weg' : a.zustand === 'laeuft' ? (d.zentrale ? 'halt' : gleich ? 'halt' : 'knapp') : 'knapp';
      const text = { laeuft: 'läuft', fehler: 'Fehler beim Start', startet: 'startet …', abgeschaltet: 'abgeschaltet', live: 'Live-Modus' }[a.zustand] || a.zustand;
      return `<td><div class="zeile1"><span class="p ${klasse}"></span><span class="v">${esc(a.version)}</span><span class="c">${esc(a.commit || '#' + (a.sha || '').slice(0, 7))}</span>
        ${url && a.zustand === 'laeuft' ? `<a href="#" data-tun="link" data-url="${esc(url)}" title="${esc(url)}">öffnen ↗</a>` : ''}</div>
        <div class="t">${esc(text)}${gleich ? ', wie Lokal' : ''}${a.zeit ? ` · seit ${datum(a.zeit)}` : ''}</div></td>`;
    });
    const spalten = ['entwicklung', 'test', 'produktion'].map((st) => {
      const i = um.server.findIndex((x) => x.stufe === st);
      if (i >= 0) return zellen[i];
      // ohne eigenen Entwicklungsserver ist der Quellcode hier die Entwicklung
      if (st === 'entwicklung' && p) return `<td><div class="zeile1"><span class="p halt"></span><span class="v">${esc(p.version)}</span><span class="c">${esc(p.commit || '–')}${p.geaendert ? '+' : ''}</span></div><div class="t">lokal</div></td>`;
      return '<td class="t">–</td>';
    });
    return `<tr><td class="kunde">${esc(um.kunde)}${um.aktiv ? '<small>aktiv</small>' : ''}</td>${spalten.join('')}
      <td><button class="still klein" data-tun="uebersicht" data-kunde="${esc(um.kunde)}">Übersicht</button></td></tr>`;
  }).join('');
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${csp} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);padding:14px 22px;max-width:1100px}
h1{font-size:1.6em;margin:0 0 2px}
h2{font-size:1.05em;margin:22px 0 8px;font-weight:600}
.unter{color:var(--vscode-descriptionForeground);margin-bottom:14px;display:flex;gap:14px;align-items:center}
button{font:inherit;cursor:pointer;border:1px solid var(--vscode-button-border,transparent);border-radius:3px;padding:5px 12px}
.haupt{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
.still{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
.klein{font-size:.88em;padding:3px 8px}
.quelle{display:flex;gap:20px;align-items:center;justify-content:space-between;padding:10px 12px;background:var(--vscode-editor-inactiveSelectionBackground)}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-weight:600;padding:6px 10px;border-bottom:1px solid var(--vscode-panel-border)}
td{padding:8px 10px;border-bottom:1px solid var(--vscode-panel-border);vertical-align:middle}
td.kunde{font-weight:600;width:150px}
td.kunde small{display:block;font-weight:400;color:var(--vscode-descriptionForeground)}
.zeile1{display:flex;align-items:center;gap:8px}
.v{font-weight:600;font-variant-numeric:tabular-nums}
.c{font-family:var(--vscode-editor-font-family);font-size:.9em;color:var(--vscode-descriptionForeground)}
.t{font-size:.9em;color:var(--vscode-descriptionForeground)}
.warn{color:var(--vscode-editorWarning-foreground)}
a{color:var(--vscode-textLink-foreground);text-decoration:none;margin-left:auto;white-space:nowrap}
.p{width:9px;height:9px;border-radius:50%;display:inline-block;flex:none}
.halt{background:var(--vscode-testing-iconPassed,#1F9D55)}.knapp{background:var(--vscode-editorWarning-foreground,#E39A00)}
.weg{background:var(--vscode-errorForeground,#E0433E)}.leer{background:var(--vscode-disabledForeground,#888);opacity:.5}
.dreher{width:11px;height:11px;border:2px solid var(--vscode-descriptionForeground);border-top-color:transparent;border-radius:50%;display:inline-block;animation:d .8s linear infinite}
@keyframes d{to{transform:rotate(360deg)}}
</style></head><body>
<h1>${esc(d.zentrale ? 'Zentrale' : d.name)}</h1>
<div class="unter">${d.zentrale ? 'Basiskit: Addon-Server und Zentrale' : 'Kieselstein-Addon'}${d.laedt ? ' · <span class="dreher"></span> prüfe die Server …' : d.geprueft ? ` · live geprüft ${new Date(d.geprueft).toLocaleTimeString('de-AT')}` : ''}
  <button class="still klein" data-tun="neu" ${d.laedt ? 'disabled' : ''}>↻ Neu prüfen</button></div>
<h2>Quellcode</h2>${lokal}
<h2>Wo es läuft</h2>
${d.umgebungen.length ? `<table><tr><th>Umgebung</th><th>Entwicklung</th><th>Test</th><th>Produktion</th><th></th></tr>${zeilen}</table>
<p class="t">Grün: gleicher Stand wie der Quellcode hier. Weitergeben und andere Versionen wählen in der Übersicht der Umgebung.</p>` : '<p class="t">Noch keine Umgebung eingetragen.</p>'}
<script nonce="${nonce}">
const vs = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: (m) => console.log(JSON.stringify(m)) };
document.addEventListener('click', (e) => { const el = e.target.closest('[data-tun]'); if (el && !el.disabled) { e.preventDefault(); vs.postMessage({ ...el.dataset }); } });
</script></body></html>`;
}

/** Je Addon ein Fenster; die Server aller Umgebungen werden parallel und frisch gefragt. */
class AddonDetail {
  constructor(vscode, h) {
    this.vscode = vscode;
    this.h = h; // { umgebungen(), aktiv(), projekte(), zentraleLokal(), projektOeffnen(name), uebersicht(kunde) }
    this.fenster = new Map();
  }

  async oeffnen(name) {
    const vscode = this.vscode;
    let f = this.fenster.get(name);
    if (f) {
      f.panel.reveal();
    } else {
      const panel = vscode.window.createWebviewPanel('kieselsteinAddon.addon', name === 'zentrale' ? 'Zentrale' : name, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      f = { panel, daten: null };
      this.fenster.set(name, f);
      panel.onDidDispose(() => this.fenster.delete(name));
      panel.webview.onDidReceiveMessage((m) => {
        if (m.tun === 'link') vscode.env.openExternal(vscode.Uri.parse(m.url));
        else if (m.tun === 'projekt') this.h.projektOeffnen(name);
        else if (m.tun === 'uebersicht') this.h.uebersicht(m.kunde);
        else if (m.tun === 'neu') this.pruefen(name).catch(() => {});
      });
    }
    await this.pruefen(name);
  }

  zeichnen(name) {
    const f = this.fenster.get(name);
    if (!f) return;
    f.panel.webview.html = html(f.daten, { nonce: crypto.randomBytes(12).toString('hex'), csp: f.panel.webview.cspSource });
  }

  async pruefen(name) {
    const f = this.fenster.get(name);
    const aktiv = this.h.aktiv();
    const umgebungen = this.h.umgebungen().map((um) => ({ kunde: um.kunde, aktiv: um.kunde === aktiv, server: um.server.map((srv) => ({ ...srv, zustand: null })) }));
    f.daten = {
      name, zentrale: name === 'zentrale', projekt: this.h.projekte().find((p) => p.name === name) || null,
      zentraleLokal: this.h.zentraleLokal(), umgebungen, laedt: true, geprueft: null,
    };
    this.zeichnen(name);
    await Promise.all(umgebungen.flatMap((um) => um.server.map(async (srv) => {
      srv.zustand = await u.zustand(srv);
      this.zeichnen(name);
    })));
    f.daten.laedt = false;
    f.daten.geprueft = Date.now();
    this.zeichnen(name);
  }
}

module.exports = { AddonDetail, html, NAME, s, seite };
