'use strict';
/*
 * Die Seite „Tool-Umgebungen": je Kunde eine Tabelle, Tools in den Zeilen, Lokal und
 * die Stufen der Kette in den Spalten, dazwischen die Knöpfe zum Weitergeben und Holen.
 *
 * modell() ist eine reine Funktion aus Umgebungen, Server-Zuständen und Projekten – sie
 * entscheidet, was „gleich" heißt und welche Knöpfe es gibt, und hat Tests. html()
 * macht daraus die Seite; Farben kommen aus dem Thema von VS Code.
 */
const NAME = { lokal: 'Lokal', entwicklung: 'Entwicklung', test: 'Test', produktion: 'Produktion' };

/** Gehört eine Archivdatei zu diesem Tool? (name.war.vor-…, name-0.3.0-….war, name-alt-….war) */
function archivVon(datei, name) {
  return datei === `${name}.war` || datei.startsWith(`${name}.war.`) || new RegExp(`^${name.replace(/[-.]/g, '\\$&')}-(\\d|alt)`).test(datei);
}

function kuerzen(t, n) {
  return t.length > n ? t.slice(0, n - 1).replace(/[\s,;:]+\S*$/, '') + ' …' : t;
}

function kurz(c) {
  return (c || '').replace(/\+$/, '');
}

/** Sind zwei Pakete derselbe Stand? Commit, wenn beide einen haben; sonst die Prüfsumme. */
function derselbe(a, b) {
  if (!a || !b) return false;
  if (a.commit && b.commit) return kurz(a.commit) === kurz(b.commit) && a.commit.endsWith('+') === b.commit.endsWith('+');
  if (a.sha && b.sha) return a.sha === b.sha;
  return false;
}

/**
 * @param umgebung   { kunde, server: [...] }
 * @param zustaende  Map stufe → Ergebnis von umgebungen.zustand()
 * @param projekte   Ergebnis von projekteFinden()
 * @param hilfe      { vergleich(projekt, commit), abstand(projekt, commit), toolboxLokal: {version} | null }
 */
function modell(umgebung, zustaende, projekte, hilfe) {
  const stufen = ['lokal', ...umgebung.server.map((x) => x.stufe)];
  const spalten = stufen.map((st) => {
    if (st === 'lokal') return { stufe: st, name: umgebung.server.some((x) => x.stufe === 'entwicklung') ? NAME.lokal : 'Entwicklung', ort: 'lokal, Projekte auf dieser Maschine', erreichbar: true };
    const srv = umgebung.server.find((x) => x.stufe === st);
    const z = zustaende.get(st) || { erreichbar: false, fehler: 'noch nicht geprüft' };
    return {
      stufe: st, name: NAME[st], ort: srv.ssh || 'diese Maschine', adresse: srv.adresse, erreichbar: z.erreichbar,
      fehler: z.erreichbar ? (z.alt ? 'noch nicht umgezogen (addons/zentrale)' : z.installiert ? (z.laeuft ? null : 'Toolbox läuft nicht') : 'Basiskit nicht eingerichtet') : z.fehler,
      stufeFalsch: z.erreichbar && z.stufe && z.stufe !== st ? z.stufe : null,
      alt: Boolean(z.erreichbar && z.alt),
      steht: Boolean(z.erreichbar && !z.alt && z.installiert && !z.laeuft),
      geprueft: z.geprueft || null, kieselstein: z.kieselstein || null,
    };
  });

  const namen = new Set(projekte.map((p) => p.name));
  for (const z of zustaende.values()) for (const n of Object.keys(z.tools || {})) if (n !== 'toolbox') namen.add(n);

  const zeilen = [];
  // Toolbox zuerst: kommt mit dem Basiskit, nicht aus einem Projekt
  zeilen.push(zeile('toolbox', true));
  for (const n of [...namen].sort()) zeilen.push(zeile(n, false));
  return { kunde: umgebung.kunde, ausServerliste: Boolean(umgebung.ausServerliste), ordner: hilfe.ordner || null, spalten, zeilen };

  /** Läuft das Tool auf dieser Maschine (Server ohne SSH oder localhost, nicht Produktion)? Dann dessen Adresse. */
  function lokalLaeuft(name) {
    for (const srv of umgebung.server) {
      const hier = !srv.ssh || /@(localhost|127\.0\.0\.1)$/.test(srv.ssh);
      const z = zustaende.get(srv.stufe);
      const a = z && z.erreichbar ? (z.tools || {})[name] : null;
      if (hier && srv.stufe !== 'produktion' && a && (a.zustand === 'laeuft' || a.zustand === 'live') && srv.adresse) return `${String(srv.adresse).replace(/\/+$/, '')}/${name}/`;
    }
    return null;
  }

  function zeile(name, istToolbox) {
    const p = istToolbox ? null : projekte.find((x) => x.name === name) || null;
    const zellen = stufen.map((st) => {
      if (st === 'lokal') {
        if (istToolbox) {
          const zl = hilfe.toolboxLokal;
          return zl ? { stufe: st, da: true, version: zl.version, text: 'Basiskit der Erweiterung', klasse: 'halt' } : { stufe: st, da: false, text: 'kein Paket', klasse: 'leer' };
        }
        if (!p) return { stufe: st, da: false, text: 'kein Projekt hier', klasse: 'leer' };
        return {
          stufe: st, da: true, version: p.version, commit: p.commit + (p.geaendert ? '+' : ''), code: true, url: lokalLaeuft(name),
          text: p.mitGit !== false ? kuerzen(p.log[0]?.text || '', 70) : p.herkunft ? `aus ${p.herkunft.zip}${p.herkunft.geholt ? `, geholt ${datum(Date.parse(p.herkunft.geholt))}` : ''}` : 'ohne Git, ohne Herkunft',
          klasse: 'halt', ohneKennung: p.mitGit !== false && !p.kennung,
          hinweis: p.mitGit === false ? (p.geaendert ? 'seit dem Entpacken geändert' : '') : !p.commit ? 'noch kein Commit – Stand nicht vergleichbar' : p.geaendert ? 'mit ungesicherten Änderungen' : (p.kennung ? '' : 'Bau schreibt noch keinen Commit ins Paket'),
        };
      }
      const z = zustaende.get(st);
      if (!z || !z.erreichbar) return { stufe: st, da: false, unbekannt: true, text: 'nicht erreichbar', klasse: 'weg' };
      const a = z.tools[name];
      const archiv = (z.archiv || []).filter((x) => archivVon(x.datei, name));
      if (!a) return { stufe: st, da: false, text: 'nicht installiert', klasse: 'leer', archiv };
      const srv = umgebung.server.find((x) => x.stufe === st);
      const url = srv.adresse ? `${String(srv.adresse).replace(/\/+$/, '')}/${name}/` : null;
      const zelle = { stufe: st, da: true, version: a.version, commit: a.commit, sha: a.sha, zeit: a.zeit, zustand: a.zustand, archiv, url };
      if (a.zustand === 'fehler') return { ...zelle, klasse: 'weg', text: 'Fehler beim Start' };
      if (a.zustand === 'abgeschaltet') return { ...zelle, klasse: 'leer', text: 'abgeschaltet' };
      if (a.zustand === 'startet') return { ...zelle, klasse: 'knapp', text: 'startet …' };
      if (a.zustand === 'live') return { ...zelle, klasse: 'knapp', text: 'Live-Modus' };
      if (istToolbox) {
        const zl = hilfe.toolboxLokal;
        const gleich = zl && zl.version === a.version;
        return { ...zelle, klasse: gleich ? 'halt' : 'knapp', text: gleich ? 'läuft, aktuell' : `läuft${zl ? `, Basiskit ${zl.version} verfügbar` : ''}` };
      }
      if (!a.commit && (!p || p.mitGit !== false)) return { ...zelle, klasse: 'knapp', text: 'läuft, ohne Kennung', ohneKennung: true };
      const v = p ? hilfe.vergleich(p, a.commit, a.version) : 'unbekannt';
      if (v === 'gleich') return { ...zelle, klasse: 'halt', text: 'läuft, wie Lokal' };
      if (v === 'aehnlich') return { ...zelle, klasse: 'knapp', text: 'läuft, Lokal hat Änderungen' };
      if (v === 'aelter' && p.mitGit === false) return { ...zelle, klasse: 'knapp', text: `läuft, älter als Lokal (${p.version})` };
      if (v === 'aelter') {
        const n = hilfe.abstand(p, a.commit);
        return { ...zelle, klasse: 'knapp', text: `läuft, ${n === null ? 'älter' : `${n} ${n === 1 ? 'Stand' : 'Stände'} älter`}` };
      }
      if (v === 'neuer') return { ...zelle, klasse: 'knapp', text: 'läuft, neuer als Lokal' };
      if (v === 'anders') return { ...zelle, klasse: 'knapp', text: 'läuft, anderer Zweig' };
      return { ...zelle, klasse: 'knapp', text: 'läuft, Stand nicht im Repo' };
    });

    // Knöpfe zwischen den Spalten
    const uebergaenge = [];
    for (let i = 0; i + 1 < zellen.length; i++) {
      const l = zellen[i];
      const r = zellen[i + 1];
      const lSp = spalten[i];
      const rSp = spalten[i + 1];
      const u = { von: l.stufe, nach: r.stufe, weiter: null, holen: null, gleich: false, gesperrt: null };
      if (l.da && r.da && (istToolbox ? l.version === r.version : derselbe(l, r) || (l.stufe === 'lokal' && r.klasse === 'halt'))) u.gleich = true;
      if (!rSp.erreichbar || (lSp.stufe !== 'lokal' && !lSp.erreichbar)) { uebergaenge.push(u); continue; }
      if (rSp.stufeFalsch) { u.gesperrt = `Server meldet sich als „${rSp.stufeFalsch}"`; uebergaenge.push(u); continue; }
      if (rSp.alt || lSp.alt) { u.gesperrt = 'erst auf Basiskit 0.3 umziehen'; uebergaenge.push(u); continue; }
      if (istToolbox) {
        // Basiskit kommt immer aus der Erweiterung, in jede Stufe
        if (l.stufe === 'lokal' && l.da && !u.gleich) u.weiter = `Basiskit ${l.version} → ${rSp.name}`;
      } else if (l.da && !u.gleich) {
        if (r.stufe === 'produktion' && l.stufe === 'lokal') u.gesperrt = 'In die Produktion nur aus dem Test';
        else if (r.stufe === 'produktion' && l.zustand !== 'laeuft') u.gesperrt = `→ ${rSp.name} erst, wenn es in ${lSp.name} läuft`;
        else u.weiter = `→ ${rSp.name}`;
      }
      if (!istToolbox && l.stufe !== 'lokal' && r.da && !u.gleich && r.zustand === 'laeuft') u.holen = `← aus ${rSp.name}`;
      uebergaenge.push(u);
    }
    // Basiskit auch dort anbieten, wo die Nachbarspalte schon gleich ist (z. B. Lokal = Test, Produktion älter)
    if (istToolbox && zellen[0].da) {
      for (let i = 1; i < uebergaenge.length; i++) {
        const r = zellen[i + 1];
        if (!uebergaenge[i].weiter && spalten[i + 1].erreichbar && !spalten[i + 1].alt && !spalten[i + 1].stufeFalsch && (!r.da || r.version !== zellen[0].version)) {
          uebergaenge[i].weiter = `Basiskit ${zellen[0].version} → ${spalten[i + 1].name}`;
        }
      }
    }
    // „hier": in mindestens einer Stufe dieser Umgebung installiert (oder im Archiv) – sonst nur auf dieser Maschine
    const hier = istToolbox || zellen.some((c) => c.stufe !== 'lokal' && (c.da || (c.archiv && c.archiv.length)));
    return { name, toolbox: istToolbox, hier, titel: istToolbox ? 'Toolbox' : name, untertitel: istToolbox ? 'Basiskit' : (p ? '' : 'nur am Server'), zellen, uebergaenge };
  }
}

function esc(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function uhr(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function datum(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  return d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Die ganze Seite. `zustand`: { kunden: [namen], aktiv, modell | null, laeuft: text | null,
 * meldungen: [{art, text}], laedt: bool }.
 */
function html(zustand, { nonce = '', csp = '' } = {}) {
  const m = zustand.modell;
  const kopf = `<div class="kopf"><h1>Toolbox</h1>
    <div class="kunden">${zustand.kunden.map((k) => `<button class="kunde${k === zustand.aktiv ? ' an' : ''}" data-tun="kunde" data-kunde="${esc(k)}">${esc(k)}</button>`).join('')}
      <button class="kunde neu" data-tun="eintragen">+ Umgebung</button>${m && !m.ausServerliste ? `<button class="kunde neu" data-tun="bearbeiten" title="Name und Server von ${esc(m.kunde)} ändern">${esc(m.kunde)} bearbeiten</button>` : ''}</div>
    <span class="geprueft">${zustand.laedt ? '<span class="dreher"></span> prüfe die Server …' : m ? `live geprüft <b>${uhr(Math.max(...m.spalten.map((x) => x.geprueft || 0)))}</b> · ${m.spalten.filter((x) => x.stufe !== 'lokal' && x.erreichbar).length} von ${m.spalten.length - 1} Servern erreichbar` : ''}
      <button class="still" data-tun="neu" title="Neu prüfen" ${zustand.laedt || zustand.laeuft ? 'disabled' : ''}>↻ Neu prüfen</button></span></div>`;
  if (zustand.bearbeiten) return seiteHtml(formular(zustand.bearbeiten, zustand).replace('__NONCE__', nonce), nonce, csp);
  const leer = !zustand.kunden.length
    ? `<div class="leer-hinweis"><p>Noch keine Umgebung eingetragen.</p><p>Eine Umgebung ist ein Kunde mit seinen Servern (Test, Produktion, auf Wunsch Entwicklung). Die Erweiterung zeigt, was dort läuft, und bringt Pakete hin – sie stellt an den Servern sonst nichts um.</p><button class="haupt" data-tun="eintragen">Umgebung eintragen</button></div>` : '';
  const laeuft = zustand.laeuft ? `<div class="laeuft"><span class="dreher"></span>${esc(zustand.laeuft)}${zustand.abbrechbar ? '<button class="still rechts" data-tun="abbrechen" title="Bau und Übertragung lassen sich abbrechen; ist das Paket schon getauscht, wird nur nicht mehr gewartet">Abbrechen</button>' : ''}</div>` : '';
  const meldungen = (zustand.meldungen || []).map((x) => `<div class="meldung ${esc(x.art)}">${esc(x.text)}</div>`).join('');
  let tabelle = '';
  if (m) {
    const kopfzeile = `<tr><th>Tool</th>${m.spalten.map((sp, i) => `${i ? '<th class="zw"></th>' : ''}<th class="${sp.erreichbar ? '' : 'aus'}">${esc(sp.name)}<span class="ort">${esc(sp.ort)}</span>${sp.kieselstein ? `<span class="ort">Kieselstein ${esc(sp.kieselstein)}</span>` : ''}${sp.fehler ? `<span class="ort warn">${esc(sp.fehler)}</span>` : ''}${sp.steht ? `<button class="haupt klein links" data-tun="serverStarten" data-stufe="${sp.stufe}" ${zustand.laeuft ? 'disabled' : ''}>Toolbox starten</button>` : ''}${sp.stufeFalsch ? `<span class="ort warn">meldet sich als „${esc(sp.stufeFalsch)}"</span>` : ''}</th>`).join('')}</tr>`;
    const reihe = (z) => `<tr class="${z.toolbox ? 'toolbox' : ''}"><td class="name">${esc(z.titel)}${z.untertitel ? `<small>${esc(z.untertitel)}</small>` : ''}</td>${z.zellen.map((c, i) => {
      const u = i ? z.uebergaenge[i - 1] : null;
      const zw = u ? `<td class="zw">${u.gleich ? '<span class="gleich" title="gleicher Stand">=</span>' : ''}${u.weiter ? `<button class="haupt klein" data-tun="weiter" data-tool="${esc(z.name)}" data-von="${u.von}" data-nach="${u.nach}" ${zustand.laeuft ? 'disabled' : ''}>${esc(u.weiter)}</button>` : ''}${u.holen ? `<button class="still klein" data-tun="holen" data-tool="${esc(z.name)}" data-von="${u.nach}" data-nach="${u.von}" ${zustand.laeuft ? 'disabled' : ''}>${esc(u.holen)}</button>` : ''}${u.gesperrt ? `<span class="gesperrt">${esc(u.gesperrt)}</span>` : ''}</td>` : '';
      const kennung = c.commit ? `<span class="c">${esc(c.commit)}</span>` : c.sha ? `<span class="c" title="Prüfsumme – das Paket trägt keinen Commit">#${esc(c.sha.slice(0, 7))}</span>` : '';
      const wahl = c.stufe !== 'lokal' && m.spalten.find((x) => x.stufe === c.stufe)?.erreichbar && !z.toolbox;
      return `${zw}<td class="zelle${wahl ? ' wahl' : ''}" ${wahl ? `data-tun="version" data-tool="${esc(z.name)}" data-stufe="${c.stufe}" title="Version wählen …"` : ''}>
        <div class="zeile1"><span class="p ${c.klasse}"></span>${c.version ? `<span class="v">${esc(c.version)}</span>` : ''}${kennung}${c.url && (c.zustand === 'laeuft' || c.stufe === 'lokal') ? `<a class="link" href="#" data-tun="link" data-url="${esc(c.url)}" title="${esc(c.url)}">öffnen ↗</a>` : ''}</div>
        <div class="t">${esc(c.text)}${c.zeit ? ` · seit ${datum(c.zeit)}` : ''}</div>${c.hinweis ? `<div class="t hinweis">${esc(c.hinweis)}</div>` : ''}${c.code ? `<button class="still mini" data-tun="projekt" data-tool="${esc(z.name)}" title="Den Quelltext in VS Code öffnen (neues Fenster)">Code öffnen</button>` : ''}${c.archiv && c.archiv.length ? `<div class="t">${c.archiv.length} im Archiv</div>` : ''}</td>`;
    }).join('')}</tr>`;
    const ohneTools = m.zeilen.length === 1;
    const ordnerZeile = `<div class="ordnerzeile"><span>Tools von ${esc(m.kunde)} liegen in <a href="#" data-tun="ordner" title="Ordner öffnen">${esc(m.ordner || '')}</a></span>
      <button class="still" data-tun="toolNeu" ${zustand.laeuft ? 'disabled' : ''} title="Ein neues Tool aus der Vorlage anlegen, im Ordner dieser Umgebung">Neues Tool</button>
      <button class="haupt" data-tun="toolDazu" ${zustand.laeuft ? 'disabled' : ''} title="Ein Tool als ZIP wählen, etwa aus GitLab heruntergeladen">+ Tool aus ZIP</button></div>`;
    const leerTools = ohneTools ? `<div class="leer-hinweis klein"><p><b>Noch kein Tool in ${esc(m.kunde)}.</b> Tool in GitLab als ZIP herunterladen, dann <a href="#" data-tun="toolDazu">+ Tool aus ZIP</a> und das ZIP wählen, oder mit <a href="#" data-tun="toolNeu">Neues Tool</a> eines anlegen. Es landet im Ordner oben und lässt sich mit → auf den Test bringen.</p></div>` : '';
    tabelle = `${ordnerZeile}<table>${kopfzeile}${m.zeilen.map(reihe).join('')}</table>${leerTools}
      <div class="legende"><span><i class="p halt"></i>gleicher Stand wie Lokal</span><span><i class="p knapp"></i>anderer Stand, startet oder ohne Kennung</span><span><i class="p weg"></i>Fehler oder nicht erreichbar</span><span><i class="p leer"></i>nicht installiert</span></div>
      <p class="notiz"><b>→</b> bringt den Stand von links nach rechts; das laufende Paket kommt vorher ins Archiv am Server. <b>←</b> holt ein Paket von rechts zurück, etwa um einen Produktionsstand im Test nachzustellen. Ein Klick auf eine Zelle wählt eine bestimmte Version: ein Paket aus dem Archiv, von einem anderen Server oder ein Commit aus dem Projekt. In die Produktion kommt nur, was im Test läuft.${m.ausServerliste ? ' <b>Diese Umgebung ist die bisherige Serverliste</b> – <a href="#" data-tun="uebernehmen">als Umgebung mit Kundennamen anlegen</a>.' : ''}</p>`;
  }
  return seiteHtml(`${kopf}${laeuft}${meldungen}${leer}${tabelle}`, nonce, csp);
}

function seiteHtml(inhalt, nonce, csp) {
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${csp} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);padding:14px 22px}
h1{font-size:1.5em;font-weight:600;margin:0}
.kopf{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:14px}
.kunden{display:flex;gap:6px;flex-wrap:wrap}
button{font:inherit;cursor:pointer;border:1px solid var(--vscode-button-border,transparent);border-radius:3px;padding:4px 10px}
button:disabled{opacity:.5;cursor:default}
.kunde{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
.kunde.an{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
.kunde.neu{background:transparent;color:var(--vscode-textLink-foreground)}
.haupt{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
.still{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
.klein{font-size:.88em;padding:3px 8px;white-space:nowrap;display:block;margin:2px auto}
.klein.links{margin:6px 0 0}
.mini{font-size:.85em;padding:2px 8px;margin-top:5px}
.geprueft{margin-left:auto;color:var(--vscode-descriptionForeground);display:flex;gap:10px;align-items:center}
.geprueft b{color:var(--vscode-foreground)}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-weight:600;padding:8px 10px;border-bottom:1px solid var(--vscode-panel-border);vertical-align:bottom}
th.aus{color:var(--vscode-errorForeground)}
.ort{display:block;font-weight:400;font-size:.85em;color:var(--vscode-descriptionForeground)}
.ort.warn{color:var(--vscode-errorForeground)}
td{padding:8px 10px;border-bottom:1px solid var(--vscode-panel-border);vertical-align:middle}
td.name{font-weight:600;width:170px}
td.name a{color:var(--vscode-textLink-foreground);text-decoration:none}
td.name a:hover{text-decoration:underline}
a.link{margin-left:auto;font-size:.85em;white-space:nowrap;color:var(--vscode-textLink-foreground);text-decoration:none}
td.name small{display:block;font-weight:400;color:var(--vscode-descriptionForeground)}
tr.toolbox td{background:var(--vscode-editor-inactiveSelectionBackground)}
td.zw{width:150px;text-align:center}
td.zelle.wahl{cursor:pointer}
td.zelle.wahl:hover{background:var(--vscode-list-hoverBackground)}
.zeile1{display:flex;align-items:center;gap:8px}
.v{font-weight:600;font-variant-numeric:tabular-nums}
.c{font-family:var(--vscode-editor-font-family);font-size:.9em;color:var(--vscode-descriptionForeground)}
.t{font-size:.88em;color:var(--vscode-descriptionForeground);margin-top:2px}
.t.hinweis{color:var(--vscode-editorWarning-foreground)}
.p{width:9px;height:9px;border-radius:50%;display:inline-block;flex:none}
.halt{background:var(--vscode-testing-iconPassed,#1F9D55)}
.knapp{background:var(--vscode-editorWarning-foreground,#E39A00)}
.weg{background:var(--vscode-errorForeground,#E0433E)}
.leer{background:var(--vscode-disabledForeground,#888);opacity:.5}
.gleich{color:var(--vscode-descriptionForeground);font-size:1.1em}
.gesperrt{display:block;font-size:.8em;color:var(--vscode-descriptionForeground)}
.legende{display:flex;gap:18px;margin:12px 0 6px;color:var(--vscode-descriptionForeground);font-size:.9em}
.legende span{display:flex;gap:6px;align-items:center}
.notiz{color:var(--vscode-descriptionForeground);font-size:.9em;max-width:900px;line-height:1.5}
.laeuft{padding:8px 12px;margin-bottom:10px;background:var(--vscode-editor-inactiveSelectionBackground);display:flex;gap:10px;align-items:center}
.meldung{padding:8px 12px;margin-bottom:8px;border-left:3px solid var(--vscode-testing-iconPassed,#1F9D55);background:var(--vscode-editor-inactiveSelectionBackground);white-space:pre-wrap}
.meldung.fehler{border-color:var(--vscode-errorForeground)}
.meldung.hinweis{border-color:var(--vscode-editorWarning-foreground,#E39A00)}
.laeuft .rechts{margin-left:auto}
.dreher{width:12px;height:12px;border:2px solid var(--vscode-descriptionForeground);border-top-color:transparent;border-radius:50%;display:inline-block;animation:d .8s linear infinite}
@keyframes d{to{transform:rotate(360deg)}}
.leer-hinweis{max-width:640px;line-height:1.5}
details.weitere{margin-top:14px}
.ordnerzeile{display:flex;align-items:center;gap:12px;margin:0 0 10px;color:var(--vscode-descriptionForeground)}
.ordnerzeile a{color:var(--vscode-textLink-foreground);text-decoration:none;font-family:var(--vscode-editor-font-family);font-size:.92em}
.ordnerzeile button:first-of-type{margin-left:auto}
.leer-hinweis.klein{margin-top:14px}
details.weitere summary{cursor:pointer;color:var(--vscode-descriptionForeground);padding:6px 0}
.form{max-width:980px}
.form h1{margin-bottom:4px}
.form .unter{color:var(--vscode-descriptionForeground);margin:0 0 18px;max-width:760px;line-height:1.5}
.form label{display:block;font-weight:600;margin-bottom:4px}
.form input,.form select{width:100%;box-sizing:border-box;padding:5px 7px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,var(--vscode-widget-border));border-radius:2px;font:inherit}
.form .kopfzeilen{display:flex;gap:16px;margin-bottom:20px}
.form .name{flex:1;max-width:420px}
.srv{display:grid;grid-template-columns:130px 1fr 1.7fr 80px 1.2fr;gap:10px;align-items:start;padding:12px 0;border-top:1px solid var(--vscode-panel-border)}
.srv .knopfzeile{grid-column:1/-1;display:flex;gap:8px;align-items:center}
.srv .ergebnis{font-size:.9em;color:var(--vscode-descriptionForeground)}
.srv .ergebnis.ok{color:var(--vscode-testing-iconPassed,#1F9D55)}
.srv .ergebnis.nein{color:var(--vscode-errorForeground)}
.ff{color:var(--vscode-errorForeground);font-size:.85em;margin-top:3px;min-height:0}
.hilfe{color:var(--vscode-descriptionForeground);font-size:.85em;margin-top:3px}
.fuss{display:flex;gap:8px;align-items:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--vscode-panel-border)}
.fuss .rechts{margin-left:auto}
.gefahr{background:transparent;color:var(--vscode-errorForeground)}
.ordner{display:flex;gap:6px}
</style></head><body>${inhalt}
<script nonce="${nonce}">
const vs = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: (m) => console.log('nachricht', JSON.stringify(m)) };
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-tun]');
  if (el && el.dataset.tun === 'link') e.stopPropagation();
  if (!el || el.disabled) return;
  vs.postMessage({ ...el.dataset });
});
</script></body></html>`;
}

const STUFEN_WAHL = [['test', 'Test'], ['produktion', 'Produktion'], ['entwicklung', 'Entwicklung']];

function serverZeile(v, i) {
  const wahl = STUFEN_WAHL.map(([w, n]) => `<option value="${w}"${v.stufe === w ? ' selected' : ''}>${n}</option>`).join('');
  return `<div class="srv" data-i="${i}">
    <div><label>Server</label><select data-feld="stufe">${wahl}</select><div class="ff" data-f="stufe"></div></div>
    <div><label>Rechner</label><input data-feld="ssh" value="${esc(v.ssh)}" placeholder="leer = diese Maschine"><div class="hilfe">benutzer@rechner (SSH)</div><div class="ff" data-f="ssh"></div></div>
    <div><label>Kieselstein-Ordner</label><div class="ordner"><input data-feld="kieselstein" value="${esc(v.kieselstein)}" list="gef-${i}" placeholder="/opt/kieselstein"><button class="still" data-form="suchen" type="button">Suchen</button></div><datalist id="gef-${i}"></datalist><div class="ff" data-f="kieselstein"></div></div>
    <div><label>Port</label><input data-feld="port" value="${esc(v.port)}" inputmode="numeric"><div class="ff" data-f="port"></div></div>
    <div><label>Adresse der Toolbox</label><input data-feld="adresse" value="${esc(v.adresse)}" placeholder="automatisch: http://rechner:port"><div class="hilfe">nur wenn sie anders erreichbar ist</div></div>
    <div class="knopfzeile"><button class="still" data-form="pruefen" type="button">Verbindung prüfen</button><button class="still" data-form="zugang" type="button" title="Einmal mit Passwort anmelden und den Schlüssel dieses Rechners hinterlegen – danach geht es ohne Passwort">Zugang einrichten</button><button class="still gefahr" data-form="weg" type="button">Server entfernen</button><span class="ergebnis"></span></div>
  </div>`;
}

/** Bearbeiten oder Anlegen einer Umgebung, im selben Fenster. */
function formular(e, zustand) {
  const neu = !e.alt;
  const vorlage = serverZeile({ stufe: 'test', ssh: '', kieselstein: '/opt/kieselstein', port: 8380, adresse: '' }, '__I__');
  const meldungen = (zustand.meldungen || []).map((x) => `<div class="meldung ${esc(x.art)}">${esc(x.text)}</div>`).join('');
  return `<div class="form">
  <h1>${neu ? 'Neue Umgebung' : `${esc(e.alt)} bearbeiten`}</h1>
  <p class="unter">Eine Umgebung sind die Server eines Kunden oder eines Teststands: Test und Produktion, auf Wunsch Entwicklung davor. Gespeichert wird nur in den Einstellungen von VS Code. Auf den Servern ändert sich dabei nichts.</p>
  ${meldungen}
  <div class="kopfzeilen"><div class="name"><label for="kunde">Name der Umgebung</label><input id="kunde" value="${esc(e.kunde)}" placeholder="z. B. Auberg"><div class="ff" data-f="kunde"></div></div>
  <div class="name"><label for="ordner">Tool-Ordner</label><input id="ordner" value="${esc(e.ordner || '')}" placeholder="automatisch: ~/Kieselstein-Tools/&lt;Name&gt;"><div class="hilfe">Hier liegen die Tools dieser Umgebung. Leer lassen passt fast immer.</div></div></div>
  <div id="server">${(e.server || []).map(serverZeile).join('')}</div>
  <div class="ff" data-f="allgemein"></div>
  <button class="still" data-form="dazu" type="button" style="margin-top:10px">+ Server</button>
  <div class="fuss">
    <button class="haupt" data-form="speichern" type="button">Speichern</button>
    <button class="still" data-form="abbrechen" type="button">Abbrechen</button>
    ${neu ? '' : `<button class="still gefahr rechts" data-form="loeschen" type="button">Umgebung ${esc(e.alt)} entfernen</button>`}
  </div>
  <template id="vorlage">${vorlage}</template>
</div>
<script nonce="__NONCE__">
(() => {
  const vs = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : { postMessage: (m) => console.log('nachricht', JSON.stringify(m)) };
  const alt = ${JSON.stringify(e.alt || null).replace(/</g, '\\u003c')};
  const zeilen = () => [...document.querySelectorAll('#server .srv')];
  const wert = (z) => Object.fromEntries([...z.querySelectorAll('[data-feld]')].map((x) => [x.dataset.feld, x.value.trim()]));
  const entwurf = () => ({ kunde: document.getElementById('kunde').value.trim(), ordner: document.getElementById('ordner').value.trim(), alt, server: zeilen().map(wert) });
  const ergebnis = (z, ok, text) => { const e = z.querySelector('.ergebnis'); e.className = 'ergebnis ' + (ok === null ? '' : ok ? 'ok' : 'nein'); e.textContent = text; };
  document.addEventListener('click', (ev) => {
    const k = ev.target.closest('[data-form]');
    if (!k) return;
    ev.preventDefault();
    const z = k.closest('.srv');
    const i = z ? zeilen().indexOf(z) : -1;
    const was = k.dataset.form;
    if (was === 'dazu') {
      const frei = ['test', 'produktion', 'entwicklung'].find((st) => !zeilen().some((x) => wert(x).stufe === st)) || 'test';
      const t = document.createElement('div');
      t.innerHTML = document.getElementById('vorlage').innerHTML.replace(/__I__/g, String(Date.now()));
      const neu = t.firstElementChild;
      neu.querySelector('[data-feld="stufe"]').value = frei;
      const vorher = zeilen().slice(-1)[0];
      if (vorher) { neu.querySelector('[data-feld="ssh"]').value = ''; neu.querySelector('[data-feld="port"]').value = wert(vorher).port || '8380'; }
      document.getElementById('server').appendChild(neu);
      neu.querySelector('[data-feld="ssh"]').focus();
    } else if (was === 'weg') {
      z.remove();
    } else if (was === 'pruefen') {
      ergebnis(z, null, 'prüfe …');
      vs.postMessage({ tun: 'formPruefen', i, server: wert(z) });
    } else if (was === 'zugang') {
      if (!wert(z).ssh) { ergebnis(z, false, 'Erst den Rechner eintragen (benutzer@rechner).'); return; }
      ergebnis(z, null, 'Im Terminal unten einmal das Passwort eingeben …');
      vs.postMessage({ tun: 'formZugang', i, server: wert(z) });
    } else if (was === 'suchen') {
      ergebnis(z, null, 'suche Kieselstein …');
      vs.postMessage({ tun: 'formSuchen', i, ssh: wert(z).ssh });
    } else {
      vs.postMessage({ tun: 'form-' + was, entwurf: entwurf() });
    }
  });
  window.addEventListener('message', ({ data }) => {
    if (data.art === 'feldfehler') {
      document.querySelectorAll('.ff').forEach((x) => { x.textContent = ''; });
      for (const [k, t] of Object.entries(data.fehler)) {
        const m = /^server\\.(\\d+)\\.(\\w+)$/.exec(k);
        const ziel = m ? zeilen()[Number(m[1])]?.querySelector('[data-f="' + m[2] + '"]') : document.querySelector('[data-f="' + k + '"]');
        if (ziel) ziel.textContent = t;
      }
    }
    const z = zeilen()[data.i];
    if (data.art === 'serverErgebnis' && z) ergebnis(z, data.ok, data.text);
    if (data.art === 'gefunden' && z) {
      const dl = z.querySelector('datalist');
      dl.innerHTML = '';
      for (const g of data.liste) { const o = document.createElement('option'); o.value = g.ordner; o.label = 'Kieselstein ' + g.version; dl.appendChild(o); }
      if (data.liste.length === 1) z.querySelector('[data-feld="kieselstein"]').value = data.liste[0].ordner;
      ergebnis(z, data.liste.length > 0, data.liste.length ? data.liste.map((g) => g.ordner + ' (' + g.version + ')').join(', ') : 'keine Kieselstein-Installation an den üblichen Orten');
    }
  });
})();
</script>`;
}

module.exports = { modell, html, archivVon, derselbe };
