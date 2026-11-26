// Logik der Seite „Tool-Umgebungen" ohne VS Code und ohne Server: node test/umgebungen-test.js
const assert = require('node:assert');
const u = require('../lib/umgebungen');
const seite = require('../lib/umgebungenSeite');

let n = 0;
const fall = (name, f) => { f(); n++; console.log('✔', name); };

fall('Zustand vom Server lesen', () => {
  const z = u.zustandLesen(['basiskit=0.2.9', 'stufe=test', 'laeuft=ja',
    'tool=versand|laeuft|87548c7c8337|0.1.0|d907894|1795437643',
    'tool=reset|fehler|aaaa|0.2.1||1795437643',
    'archiv=versand.war.vor-x-20261123-1645|1795437000|0.1.0|b895c80|1234567890ab',
    'ende=ja'].join('\n'));
  assert.equal(z.vollstaendig, true);
  assert.equal(z.tools.versand.commit, 'd907894');
  assert.equal(z.tools.reset.zustand, 'fehler');
  assert.equal(z.archiv[0].datei, 'versand.war.vor-x-20261123-1645');
});

fall('abgebrochene Antwort zählt nicht als vollständig', () => {
  assert.equal(u.zustandLesen('basiskit=0.2.9\ntool=x|laeuft|a|1|c|1').vollstaendig, false);
});

fall('Archivdateien dem richtigen Tool zuordnen', () => {
  assert.ok(seite.archivVon('versand.war.vor-sperre-20261120-1454', 'versand'));
  assert.ok(seite.archivVon('auftraege-0.3.0-20261021-140220.war', 'auftraege'));
  assert.ok(seite.archivVon('toolbox-alt-20261021-135950.war', 'toolbox'));
  assert.ok(!seite.archivVon('versand-extra.war', 'versand'));
  assert.ok(!seite.archivVon('shopify-import.war.vor-x', 'shop'));
});

fall('derselbe Stand: Commit vor Prüfsumme, Änderungen zählen', () => {
  assert.ok(seite.derselbe({ commit: 'abc1234', sha: '1' }, { commit: 'abc1234', sha: '2' }));
  assert.ok(!seite.derselbe({ commit: 'abc1234+' }, { commit: 'abc1234' }));
  assert.ok(seite.derselbe({ sha: 'x' }, { sha: 'x' }));
  assert.ok(!seite.derselbe({ commit: 'a' }, null));
});

const umgebung = { kunde: 'Probe', server: [
  { stufe: 'test', ssh: 'root@t', kieselstein: '/opt/k' },
  { stufe: 'produktion', ssh: 'root@p', kieselstein: '/opt/k' }] };
const projekt = { name: 'versand', version: '0.1.0', commit: 'd907894', geaendert: false, kennung: true, log: [{ commit: 'd907894', text: 'x' }] };
const hilfe = (v) => ({ vergleich: () => v, abstand: () => 2, toolboxLokal: { version: '0.2.9' } });
const zustand = (a) => ({ erreichbar: true, installiert: true, laeuft: true, stufe: null, tools: a, archiv: [], geprueft: 1 });

fall('Lokal neuer als Test: → Test; Test = Produktion: =', () => {
  const z = new Map([
    ['test', { ...zustand({ versand: { name: 'versand', zustand: 'laeuft', commit: 'b895c80', version: '0.1.0' } }), stufe: 'test' }],
    ['produktion', { ...zustand({ versand: { name: 'versand', zustand: 'laeuft', commit: 'b895c80', version: '0.1.0' } }), stufe: 'produktion' }]]);
  const m = seite.modell(umgebung, z, [projekt], hilfe('aelter'));
  const r = m.zeilen.find((x) => x.name === 'versand');
  assert.equal(r.zellen[1].text, 'läuft, 2 Stände älter');
  assert.equal(r.uebergaenge[0].weiter, '→ Test');
  assert.equal(r.uebergaenge[1].gleich, true);
  assert.equal(r.uebergaenge[1].weiter, null);
});

fall('nie direkt von Lokal in die Produktion, nie aus einem nicht laufenden Test', () => {
  const nurProd = { kunde: 'P', server: [{ stufe: 'produktion', ssh: 'x', kieselstein: '/k' }] };
  const m = seite.modell(nurProd, new Map([['produktion', { ...zustand({}), stufe: 'produktion' }]]), [projekt], hilfe('unbekannt'));
  const r = m.zeilen.find((x) => x.name === 'versand');
  assert.equal(r.uebergaenge[0].weiter, null);
  assert.match(r.uebergaenge[0].gesperrt, /nur aus dem Test/);
  const z = new Map([
    ['test', { ...zustand({ versand: { name: 'versand', zustand: 'fehler', commit: 'd907894', version: '0.1.0' } }), stufe: 'test' }],
    ['produktion', { ...zustand({}), stufe: 'produktion' }]]);
  const m2 = seite.modell(umgebung, z, [projekt], hilfe('gleich'));
  const r2 = m2.zeilen.find((x) => x.name === 'versand');
  assert.equal(r2.zellen[1].klasse, 'weg');
  assert.equal(r2.uebergaenge[1].weiter, null);
  assert.match(r2.uebergaenge[1].gesperrt, /erst, wenn es in Test läuft/);
});

fall('Produktion anders als Test: ← holen angeboten', () => {
  const z = new Map([
    ['test', { ...zustand({ versand: { name: 'versand', zustand: 'laeuft', commit: 'd907894', version: '0.1.0' } }), stufe: 'test' }],
    ['produktion', { ...zustand({ versand: { name: 'versand', zustand: 'laeuft', commit: 'b895c80', version: '0.1.0' } }), stufe: 'produktion' }]]);
  const m = seite.modell(umgebung, z, [projekt], hilfe('gleich'));
  const r = m.zeilen.find((x) => x.name === 'versand');
  assert.equal(r.uebergaenge[1].weiter, '→ Produktion');
  assert.equal(r.uebergaenge[1].holen, '← aus Produktion');
});

fall('nicht erreichbarer Server: keine Knöpfe, Zelle rot', () => {
  const z = new Map([['test', { erreichbar: false, fehler: 'Zeitüberschreitung', tools: {}, archiv: [] }]]);
  const m = seite.modell({ kunde: 'X', server: [umgebung.server[0]] }, z, [projekt], hilfe('gleich'));
  const r = m.zeilen.find((x) => x.name === 'versand');
  assert.equal(r.zellen[1].klasse, 'weg');
  assert.equal(r.uebergaenge[0].weiter, null);
  assert.equal(m.spalten[1].fehler, 'Zeitüberschreitung');
});

fall('Server meldet eine andere Stufe als eingetragen: gesperrt', () => {
  const z = new Map([['test', { ...zustand({}), stufe: 'produktion' }]]);
  const m = seite.modell({ kunde: 'X', server: [umgebung.server[0]] }, z, [projekt], hilfe('gleich'));
  assert.match(m.zeilen.find((x) => x.name === 'versand').uebergaenge[0].gesperrt, /meldet sich als/);
});

fall('Toolbox: Basiskit der Erweiterung in jede Stufe, auch hinter einer gleichen', () => {
  const z = new Map([
    ['test', { ...zustand({ toolbox: { name: 'toolbox', zustand: 'laeuft', version: '0.2.9' } }), stufe: 'test' }],
    ['produktion', { ...zustand({ toolbox: { name: 'toolbox', zustand: 'laeuft', version: '0.2.8' } }), stufe: 'produktion' }]]);
  const m = seite.modell(umgebung, z, [], hilfe('gleich'));
  const r = m.zeilen[0];
  assert.equal(r.uebergaenge[0].gleich, true);
  assert.equal(r.uebergaenge[1].weiter, 'Basiskit 0.2.9 → Produktion');
});

fall('Seite rendert ohne Umgebung und mit Umgebung', () => {
  assert.match(seite.html({ kunden: [], aktiv: null, modell: null }), /Umgebung eintragen/);
  const z = new Map([['test', { ...zustand({}), stufe: 'test' }]]);
  const h = seite.html({ kunden: ['X'], aktiv: 'X', modell: seite.modell({ kunde: 'X', server: [umgebung.server[0]] }, z, [projekt], hilfe('gleich')) });
  assert.match(h, /data-tun="weiter"/);
  assert.ok(!/undefined/.test(h.replace(/acquireVsCodeApi === 'function'/, '')));
});

fall('noch nicht umgezogener Server: auch das Basiskit wird nicht angeboten', () => {
  const z = new Map([
    ['test', { ...zustand({ toolbox: { name: 'toolbox', zustand: 'laeuft', version: '0.3.0' } }), stufe: 'test' }],
    ['produktion', { ...zustand({ toolbox: { name: 'toolbox', zustand: 'laeuft', version: '0.2.9' } }), stufe: 'produktion', alt: true }]]);
  const m = seite.modell(umgebung, z, [], { ...hilfe('gleich'), zentraleLokal: { version: '0.3.0' } });
  const r = m.zeilen[0];
  assert.equal(r.uebergaenge[1].weiter, null);
  assert.match(r.uebergaenge[1].gesperrt, /umziehen/);
});

const pf = require('../lib/umgebungPflege');
const auberg = { kunde: 'Auberg', server: [
  { stufe: 'produktion', ssh: 'root@192.168.8.18', kieselstein: '/opt/kieselstein', adresse: 'http://192.168.8.18:8380' },
  { stufe: 'test', ssh: 'root@192.168.8.19', kieselstein: '/opt/kieselstein', adresse: 'http://192.168.8.19:8380/' }] };

fall('Umgebung ins Formular: Kette sortiert, Port aus der Adresse, übliche Adresse leer', () => {
  const e = pf.formAus(auberg);
  assert.equal(e.alt, 'Auberg');
  assert.deepEqual(e.server.map((x) => x.stufe), ['test', 'produktion']);
  assert.equal(e.server[0].port, 8380);
  assert.equal(e.server[0].adresse, '');
  assert.equal(pf.formAus({ kunde: 'X', server: [{ stufe: 'test', ssh: '', kieselstein: '/k', adresse: 'https://tools.x.at', portVersatz: 200 }] }).server[0].adresse, 'https://tools.x.at');
});

fall('Entwurf prüfen: Name doppelt, Stufe doppelt, Port, leere Umgebung', () => {
  const alle = [auberg, { kunde: 'BGtech', server: [] }];
  const e = pf.formAus(auberg);
  assert.deepEqual(pf.pruefe(e, alle), {});
  assert.match(pf.pruefe({ ...e, kunde: 'BGtech' }, alle).kunde, /gibt es schon/);
  assert.match(pf.pruefe({ ...e, kunde: ' ' }, alle).kunde, /Namen/);
  const doppelt = { ...e, server: [e.server[0], { ...e.server[1], stufe: 'test' }] };
  assert.match(pf.pruefe(doppelt, alle)['server.1.stufe'], /gibt es schon/);
  assert.match(pf.pruefe({ ...e, server: [{ ...e.server[0], port: 8080 }] }, alle)['server.0.port'], /Kieselstein/);
  assert.match(pf.pruefe({ ...e, server: [] }, alle).allgemein, /mindestens/);
});

fall('Entwurf übernehmen: an alter Stelle, umbenannt, neu hinten, entfernen', () => {
  const liste = [auberg, { kunde: 'BGtech', server: [] }];
  const e = { ...pf.formAus(auberg), kunde: 'Auberg GmbH' };
  const neu = pf.uebernehmen(liste, e);
  assert.deepEqual(neu.map((x) => x.kunde), ['Auberg GmbH', 'BGtech']);
  assert.equal(neu[0].server[0].stufe, 'test');
  assert.equal(neu[0].server[0].portVersatz, 300);
  assert.equal(neu[0].server[0].adresse, 'http://192.168.8.19:8380');
  const dazu = pf.uebernehmen(liste, { kunde: 'MTE', alt: null, server: [{ stufe: 'test', ssh: '', kieselstein: '/opt/kieselstein', port: 8280, adresse: '' }] });
  assert.deepEqual(dazu.map((x) => x.kunde), ['Auberg', 'BGtech', 'MTE']);
  assert.deepEqual(pf.entfernen(liste, 'Auberg').map((x) => x.kunde), ['BGtech']);
});

fall('Versionen vergleichen, Tool-Ordner je Umgebung', () => {
  assert.equal(u.versionVergleich('0.1.10', '0.1.9'), 1);
  assert.equal(u.versionVergleich('0.2', '0.2.0'), 0);
  assert.equal(u.versionVergleich('1.0.0', '1.0.1'), -1);
  assert.equal(u.toolOrdner({ kunde: 'Auberg' }, '/basis'), '/basis/Auberg');
  assert.equal(u.toolOrdner({ kunde: 'A/B' }, '/basis'), '/basis/A-B');
  assert.equal(u.toolOrdner({ kunde: 'X', ordner: '/eigen' }, '/basis'), '/eigen');
});

fall('Tool aus einem GitLab-ZIP: entpacken, Herkunft, Änderung erkennen, ersetzen mit Sicherung', () => {
  const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { execFileSync } = require('node:child_process');
  const repo = '/srv/repos/kieselstein-tool-shopify-import';
  if (!fs.existsSync(repo)) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ziptest-'));
  const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const zip = path.join(tmp, 'kieselstein-tool-shopify-import-main.zip');
  execFileSync('git', ['-C', repo, 'archive', '--format=zip', `--prefix=kieselstein-tool-shopify-import-main-${sha}/`, '-o', zip, 'HEAD']);
  const ziel = path.join(tmp, 'Auberg');
  const e = u.zipEntpacken(zip, ziel);
  assert.equal(e.name, 'shopify-import');
  assert.equal(e.vorher, null);
  let p = u.projekteFinden([ziel])[0];
  assert.equal(p.mitGit, false);
  assert.equal(p.herkunft.commit, sha.slice(0, 7));
  assert.equal(p.geaendert, false);
  assert.equal(u.vergleich(p, '', p.version), 'gleich');
  assert.equal(u.vergleich(p, 'abc1234', '0.0.1'), 'aelter');
  fs.appendFileSync(path.join(p.ordner, 'README.md'), '\nlokal geändert\n');
  p = u.projekteFinden([ziel])[0];
  assert.equal(p.geaendert, true);
  assert.equal(u.vergleich(p, '', p.version), 'aehnlich');
  fs.mkdirSync(path.join(p.ordner, '.kieselstein-client', 'lib'), { recursive: true });
  const zweit = u.zipEntpacken(zip, ziel);
  assert.ok(zweit.vorher && fs.existsSync(zweit.vorher.alt), 'alte Fassung aufgehoben');
  assert.ok(fs.existsSync(path.join(zweit.ordner, '.kieselstein-client', 'lib')), 'Bibliotheken übernommen');
  assert.equal(u.projekteFinden([ziel])[0].geaendert, false);
  assert.ok(fs.statSync(path.join(zweit.ordner, 'gradlew')).mode & 0o100);
  // Git-Projekte (verknüpft) werden nie ersetzt
  const g = path.join(tmp, 'Git'); fs.mkdirSync(g); fs.symlinkSync(repo, path.join(g, 'shopify-import'));
  assert.equal(u.projekteFinden([g])[0].mitGit, true);
  assert.throws(() => u.zipEntpacken(zip, g), /Git-Projekt/);
  assert.throws(() => u.zipEntpacken(path.join(tmp, 'fehlt.zip'), ziel), /gibt es nicht/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

console.log(`${n} Fälle grün`);
