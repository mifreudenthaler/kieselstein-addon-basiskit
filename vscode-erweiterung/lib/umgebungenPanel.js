'use strict';
/*
 * Das Fenster „Tool-Umgebungen" in VS Code: zeigt je Kunde, was auf seinen Servern läuft,
 * und bringt Pakete von links nach rechts (oder zurück). Jede Aktion fragt vorher nach,
 * sichert das laufende Paket ins Archiv und prüft danach den Server neu.
 *
 * Eingetragen werden Umgebungen in den Benutzereinstellungen (kieselsteinTool.umgebungen):
 *   [{ "kunde": "Auberg", "server": [{ "stufe": "test", "ssh": "root@…", "kieselstein": "/opt/kieselstein",
 *      "adresse": "http://…:8380" }, …] }]
 */
const vscode = require('vscode');
const crypto = require('node:crypto');
const path = require('node:path');
const s = require('./server');
const u = require('./umgebungen');
const seite = require('./umgebungenSeite');
const pf = require('./umgebungPflege');
const f = require('./formular');

class UmgebungenPanel {
  /**
   * @param kontext   ExtensionContext
   * @param hilfe     { ausgabe, konfig(), serverListe(), basiskitWurzel() }
   */
  constructor(kontext, hilfe) {
    this.k = kontext;
    this.h = hilfe;
    this.panel = null;
    this.aktiv = null;
    this.zustaende = new Map(); // kunde → Map(stufe → zustand)
    this.laedt = false;
    this.laeuft = null;
    this.meldungen = [];
    this.bearbeiten = null; // Entwurf, solange eine Umgebung bearbeitet wird
  }

  umgebungen() {
    return u.umgebungenAus(this.h.konfig().get('umgebungen'), this.h.serverListe());
  }

  /** Der Tool-Ordner der aktiven Umgebung – nur was dort liegt, gehört zu ihr. */
  ordner(um = this.umgebung()) {
    return um ? u.toolOrdner(um, this.h.konfig().get('toolOrdner')) : null;
  }

  projektOrdner() {
    const o = this.ordner();
    return o ? [o] : [];
  }

  oeffnen() {
    if (this.panel) {
      this.panel.reveal();
    } else {
      this.panel = vscode.window.createWebviewPanel('kieselsteinTool.umgebungen', 'Toolbox', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      this.panel.onDidDispose(() => { this.panel = null; });
      this.panel.webview.onDidReceiveMessage((m) => this.nachricht(m).catch((e) => this.fehler(e)));
    }
    const liste = this.umgebungen();
    const gewaehlt = this.h.aktiv ? this.h.aktiv() : null;
    if (!this.aktiv && gewaehlt && liste.some((x) => x.kunde === gewaehlt)) this.aktiv = gewaehlt;
    if (!this.aktiv || !liste.some((x) => x.kunde === this.aktiv)) this.aktiv = liste[0]?.kunde || null;
    this.zeichnen();
    if (this.aktiv) this.pruefen().catch((e) => this.fehler(e));
  }

  umgebung() {
    return this.umgebungen().find((x) => x.kunde === this.aktiv) || null;
  }

  /** Alle Server der aktiven Umgebung frisch abfragen – parallel, jeder mit eigener Zeit. */
  async pruefen() {
    const um = this.umgebung();
    if (!um) return this.zeichnen();
    this.laedt = true;
    this.zeichnen();
    const z = new Map();
    await Promise.all(um.server.map(async (srv) => z.set(srv.stufe, await u.zustand(srv))));
    this.zustaende.set(um.kunde, z);
    this.laedt = false;
    this.zeichnen();
  }

  modell() {
    const um = this.umgebung();
    if (!um) return null;
    const z = this.zustaende.get(um.kunde) || new Map();
    const projekte = u.projekteFinden(this.projektOrdner());
    this.projekte = projekte;
    return seite.modell(um, z, projekte, {
      vergleich: u.vergleich, abstand: u.abstand, ordner: this.ordner(um),
      toolboxLokal: s.paket(this.k.extensionPath, this.h.basiskitWurzel()),
    });
  }

  zeichnen() {
    if (!this.panel) return;
    const nonce = crypto.randomBytes(12).toString('hex');
    this.panel.webview.html = seite.html({
      kunden: this.umgebungen().map((x) => x.kunde), aktiv: this.aktiv, modell: this.bearbeiten ? null : this.modell(), bearbeiten: this.bearbeiten,
      laedt: this.laedt, laeuft: this.laeuft, abbrechbar: Boolean(this.abbruch && !this.abbruch.signal.aborted), meldungen: this.meldungen,
    }, { nonce, csp: this.panel.webview.cspSource });
  }

  melde(art, text) {
    this.meldungen = [{ art, text }];
    this.h.ausgabe.appendLine(`${art === 'fehler' ? '✘' : '✔'} ${text}`);
  }

  fehler(e) {
    this.laeuft = null;
    this.melde('fehler', e.message);
    this.zeichnen();
  }

  async nachricht(m) {
    if (m.tun === 'abbrechen') {
      if (this.abbruch && !this.abbruch.signal.aborted) {
        this.abbruch.abort();
        this.laeuft = `${this.laeuft} – wird abgebrochen …`;
        this.zeichnen();
      }
      return;
    }
    if (this.laeuft && m.tun !== 'kunde') return;
    switch (m.tun) {
      case 'kunde':
        this.aktiv = m.kunde;
        this.meldungen = [];
        this.zeichnen();
        // dieselbe Umgebung auch für Seitenleiste und Statusleiste
        if (this.h.aktivSetzen && this.umgebung() && !this.umgebung().ausServerliste) await this.h.aktivSetzen(m.kunde);
        if (!this.zustaende.has(m.kunde)) await this.pruefen();
        return;
      case 'neu':
        this.meldungen = [];
        return this.pruefen();
      case 'eintragen':
        return this.formOeffnen(pf.formAus(null));
      case 'bearbeiten':
        return this.formOeffnen(pf.formAus(this.umgebung()));
      case 'uebernehmen':
        // die bisherige eigene Serverliste als Umgebung mit Namen anlegen
        return this.formOeffnen({ ...pf.formAus({ kunde: '', server: this.h.serverListe() }), alt: null });
      case 'form-abbrechen':
        this.bearbeiten = null;
        this.meldungen = [];
        this.zeichnen();
        return this.pruefen();
      case 'form-speichern':
        return this.formSpeichern(m.entwurf);
      case 'form-loeschen':
        return this.formLoeschen(m.entwurf);
      case 'formPruefen':
        return this.formPruefen(m.i, m.server);
      case 'formZugang':
        return this.formZugang(m.i, m.server);
      case 'formSuchen':
        return this.formSuchen(m.i, m.ssh);
      case 'weiter':
        return this.weiter(m.tool, m.von, m.nach);
      case 'holen':
        return this.zurueckholen(m.tool, m.von, m.nach);
      case 'version':
        return this.versionWaehlen(m.tool, m.stufe);
      case 'projekt':
        return this.projektOeffnen(m.tool);
      case 'ordner': {
        const o = this.ordner();
        require('node:fs').mkdirSync(o, { recursive: true });
        return vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(o));
      }
      case 'serverStarten':
        return this.serverStarten(m.stufe);
      case 'toolNeu':
        if (this.h.toolAnlegen) await this.h.toolAnlegen(this.ordner());
        this.zeichnen();
        return this.pruefen();
      case 'toolDazu':
        return this.toolDazu(m.zip);
      case 'link':
        return vscode.env.openExternal(vscode.Uri.parse(m.url));
      default:
    }
  }

  server(stufe) {
    return this.umgebung().server.find((x) => x.stufe === stufe);
  }

  ziel(stufe) {
    return `${s.STUFEN_NAME[stufe]} bei ${this.aktiv}`;
  }

  async rueckfrage(text, knopf, produktion) {
    if (this.ohneRueckfrage) return true; // nur für automatische Tests
    const a = await vscode.window.showWarningMessage(text, { modal: true, detail: produktion ? 'Das ist die Produktion: Ab dem Start arbeiten die Leute dort mit diesem Paket. Das bisherige liegt danach im Archiv am Server.' : 'Das bisherige Paket kommt vorher ins Archiv am Server.' }, knopf);
    return a === knopf;
  }

  /** Eine Aktion mit Anzeige „läuft …", Ausgabe und anschließender Prüfung aller Server. */
  /** `abbrechbar`: die Arbeit nimmt ein AbortSignal und hört an sicheren Stellen auf. */
  async tun(titel, arbeit, { abbrechbar = false } = {}) {
    this.laeuft = titel;
    this.abbruch = abbrechbar ? new AbortController() : null;
    this.meldungen = [];
    this.zeichnen();
    this.h.ausgabe.show(true);
    this.h.ausgabe.appendLine(`— ${titel}`);
    const melde = (t) => this.h.ausgabe.appendLine(t);
    try {
      const fertig = await arbeit(melde, this.abbruch?.signal);
      this.laeuft = null;
      this.abbruch = null;
      this.melde('ok', fertig || `${titel}: erledigt`);
    } catch (e) {
      this.laeuft = null;
      this.abbruch = null;
      if (e.abbruch) {
        this.melde('hinweis', e.message);
        await this.pruefen();
        return;
      }
      // Gradle erklärt lang – vorne steht, was zu tun ist; alles Weitere in der Ausgabe unten
      const kurz = /Cannot find a Java installation/.test(e.message)
        ? 'Kein passendes Java (21) für den Bau gefunden. Bitte in den Einstellungen unter kieselsteinTool.jdk den Java-21-Ordner eintragen.'
        : e.message.split('\n').filter((z) => z.trim() && !/^\s*(> (Learn|Run with|Get more)|\* Try:)/.test(z)).slice(0, 8).join('\n');
      this.melde('fehler', `${titel}: ${kurz}`);
    }
    await this.pruefen();
  }

  async weiter(tool, von, nach) {
    const ziel = this.server(nach);
    if (tool === 'toolbox') return this.basiskit(ziel);
    if (nach === 'produktion' && von === 'lokal') throw new Error('In die Produktion nur aus dem Test.');
    const p = this.projekte?.find((x) => x.name === tool);
    const stand = !p ? '?' : p.mitGit === false ? `${p.version}${p.herkunft ? ' aus dem ZIP' : ''}${p.geaendert ? ', seither geändert' : ''}` : `${p.commit}${p.geaendert ? ' mit ungesicherten Änderungen' : ''}`;
    const quelle = von === 'lokal' ? `Lokal (${stand})` : s.STUFEN_NAME[von];
    if (!(await this.rueckfrage(`${tool} aus ${quelle} nach ${this.ziel(nach)} bringen?`, 'Bringen', nach === 'produktion'))) return;
    await this.tun(`${tool} → ${this.ziel(nach)}`, async (melde, signal) => {
      if (von === 'lokal') await this.bibliothekenSicherstellen(p, melde);
      const war = von === 'lokal' ? await u.bauen(p, null, { melde, umgebung: this.bauUmgebung(), signal }) : await u.holen(this.server(von), `deployments/${tool}.war`, { melde, signal });
      await u.installieren(ziel, war, { anlass: von === 'lokal' ? `aus-lokal-${p.commit || p.version}` : `aus-${von}`, melde, signal });
      return `${tool} läuft jetzt in ${this.ziel(nach)} – aus ${quelle}.`;
    }, { abbrechbar: true });
  }

  async zurueckholen(tool, von, nach) {
    if (!(await this.rueckfrage(`${tool} aus ${s.STUFEN_NAME[von]} zurück nach ${this.ziel(nach)} holen? Dort läuft dann derselbe Stand wie in ${s.STUFEN_NAME[von]}.`, 'Holen', nach === 'produktion'))) return;
    await this.tun(`${tool} ← ${s.STUFEN_NAME[von]}`, async (melde, signal) => {
      const war = await u.holen(this.server(von), `deployments/${tool}.war`, { melde, signal });
      await u.installieren(this.server(nach), war, { anlass: `aus-${von}`, melde, signal });
      return `${tool} in ${this.ziel(nach)} hat jetzt den Stand aus ${s.STUFEN_NAME[von]}.`;
    }, { abbrechbar: true });
  }

  /** Eine bestimmte Version in eine Stufe: Commit aus dem Projekt, Paket aus dem Archiv, oder aus einer anderen Stufe. */
  async versionWaehlen(tool, stufe) {
    const um = this.umgebung();
    const z = this.zustaende.get(um.kunde) || new Map();
    const p = this.projekte?.find((x) => x.name === tool);
    const tag = (ms) => (ms ? new Date(ms).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
    const eintraege = [];
    if (stufe !== 'produktion' && p) {
      eintraege.push({ kind: vscode.QuickPickItemKind.Separator, label: 'Aus dem Projekt bauen' });
      for (const c of p.log) eintraege.push({ label: `$(git-commit) ${c.commit}`, description: tag(c.zeit), detail: c.text, art: 'bauen', commit: c.commit });
    }
    for (const srv of um.server) {
      const zz = z.get(srv.stufe);
      if (!zz || !zz.erreichbar) continue;
      const a = zz.tools[tool];
      if (a && srv.stufe !== stufe) {
        eintraege.push({ kind: vscode.QuickPickItemKind.Separator, label: `Läuft in ${s.STUFEN_NAME[srv.stufe]}` });
        eintraege.push({ label: `$(server) ${a.version || ''} ${a.commit || '#' + a.sha.slice(0, 7)}`, description: tag(a.zeit), art: 'server', stufe: srv.stufe, quelle: `deployments/${tool}.war` });
      }
      const archiv = (zz.archiv || []).filter((x) => seite.archivVon(x.datei, tool));
      if (archiv.length) {
        eintraege.push({ kind: vscode.QuickPickItemKind.Separator, label: `Archiv in ${s.STUFEN_NAME[srv.stufe]}` });
        for (const x of archiv) eintraege.push({ label: `$(archive) ${x.version || ''} ${x.commit || '#' + x.sha.slice(0, 7)}`, description: tag(x.zeit), detail: x.datei, art: 'server', stufe: srv.stufe, quelle: `archiv/${x.datei}` });
      }
    }
    if (!eintraege.some((x) => x.art)) {
      vscode.window.showInformationMessage(`Für ${tool} gibt es keine andere Version${stufe === 'produktion' ? ' (in die Produktion wird nicht aus dem Projekt gebaut)' : ''}.`);
      return;
    }
    const w = await vscode.window.showQuickPick(eintraege, { title: `${tool} in ${this.ziel(stufe)}: Version wählen`, matchOnDescription: true, matchOnDetail: true });
    if (!w) return;
    const herkunft = w.art === 'bauen' ? `Commit ${w.commit}` : `${w.quelle.startsWith('archiv/') ? 'Archiv' : 'laufendem Paket'} in ${s.STUFEN_NAME[w.stufe]}`;
    if (!(await this.rueckfrage(`${tool} in ${this.ziel(stufe)} durch den Stand aus ${herkunft} ersetzen?`, 'Ersetzen', stufe === 'produktion'))) return;
    await this.tun(`${tool} in ${this.ziel(stufe)} ← ${herkunft}`, async (melde, signal) => {
      if (w.art === 'bauen') await this.bibliothekenSicherstellen(p, melde);
      const war = w.art === 'bauen' ? await u.bauen(p, w.commit, { melde, umgebung: this.bauUmgebung(), signal }) : await u.holen(this.server(w.stufe), w.quelle, { melde, signal });
      await u.installieren(this.server(stufe), war, { anlass: w.art === 'bauen' ? `version-${w.commit}` : `version-aus-${w.stufe}`, melde, signal });
      return `${tool} in ${this.ziel(stufe)} läuft jetzt mit dem Stand aus ${herkunft}.`;
    }, { abbrechbar: true });
  }

  /** Basiskit (Tool-Server und Toolbox) einrichten oder aktualisieren – derselbe Weg wie in der Seitenleiste. */
  async basiskit(ziel) {
    const paket = s.paket(this.k.extensionPath, this.h.basiskitWurzel());
    if (!paket) throw new Error('Kein Basiskit-Paket in der Erweiterung gefunden.');
    if (!(await this.rueckfrage(`Basiskit ${paket.version} in ${this.ziel(ziel.stufe)} einrichten? Die Toolbox startet dabei neu (rund eine Minute).`, 'Einrichten', ziel.stufe === 'produktion'))) return;
    const um = this.umgebung();
    await this.tun(`Basiskit ${paket.version} → ${this.ziel(ziel.stufe)}`, async (melde) => {
      let schluessel = null;
      for (const srv of um.server) {
        const r = await s.ausfuehren(srv, `cat '${srv.kieselstein.replace(/\/$/, '')}/tools/config/freigabe.schluessel' 2>/dev/null`).catch(() => null);
        if (r && r.code === 0 && r.aus.trim()) { schluessel = r.aus.trim(); break; }
      }
      await s.einrichten(ziel, um.server, { paketDatei: paket.datei, schluessel: schluessel || s.neuerSchluessel(), melde });
      return `Basiskit ${paket.version} läuft jetzt in ${this.ziel(ziel.stufe)}.`;
    });
  }

  /** Die Projekte auf dieser Maschine (für die Seitenleiste). */
  projekteJetzt() {
    return u.projekteFinden(this.projektOrdner());
  }

  /** Das Projekt eines Tools öffnen (neues Fenster), sofern es auf dieser Maschine liegt. */
  async projektOeffnen(name) {
    const p = u.projekteFinden(this.projektOrdner()).find((x) => x.name === name);
    if (!p) {
      const w = await vscode.window.showInformationMessage(`Zu ${name} liegt kein Projekt in den bekannten Ordnern.`, 'Ordner eintragen');
      if (w) await vscode.commands.executeCommand('workbench.action.openSettings', 'kieselsteinTool.projektOrdner');
      return;
    }
    const offen = (vscode.workspace.workspaceFolders || []).some((f) => f.uri.fsPath === p.ordner);
    if (offen) {
      vscode.window.showInformationMessage(`${name} ist in diesem Fenster schon offen.`);
      return;
    }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(p.ordner), { forceNewWindow: true });
  }

  async serverStarten(stufe) {
    const srv = this.server(stufe);
    if (!(await this.rueckfrage(`Toolbox in ${this.ziel(stufe)} starten?`, 'Starten', stufe === 'produktion'))) return;
    await this.tun(`Toolbox ${this.ziel(stufe)} starten`, async (melde) => {
      melde(`${s.STUFEN_NAME[stufe]}: Toolbox starten (bis eine Minute) …`);
      const st = await s.starten(srv);
      return st && st.laeuft ? `Toolbox in ${this.ziel(stufe)} läuft.` : `Toolbox in ${this.ziel(stufe)} gestartet, sie meldet sich noch nicht – Protokoll am Server prüfen.`;
    });
  }

  /** Ein frisch entpacktes Tool hat noch keine Kieselstein-Bibliotheken: vom ersten Server der Umgebung holen. */
  async bibliothekenSicherstellen(p, melde) {
    const lib = path.join(p.ordner, '.kieselstein-client', 'lib');
    if (require('node:fs').existsSync(lib)) return;
    const erste = s.ersteStufe(this.umgebung().server);
    if (!erste) throw new Error('Die Umgebung hat keinen Server, von dem die Kieselstein-Bibliotheken kommen könnten.');
    melde(`${p.name}: Kieselstein-Bibliotheken von ${s.STUFEN_NAME[erste.stufe]} holen (einmalig) …`);
    const r = await s.clientBibliotheken(erste, lib);
    melde(`${p.name}: ${r.anzahl} Bibliotheken der Kieselstein-Version ${r.version}`);
  }

  /** Ein Tool aus einem ZIP (GitLab: Code → Download → zip) in den Ordner der Umgebung holen. */
  async toolDazu(zip) {
    const um = this.umgebung();
    if (!um) return;
    if (!zip) {
      const w = await vscode.window.showOpenDialog({
        title: `Tool für ${um.kunde}: ZIP wählen`, openLabel: 'Tool übernehmen', canSelectMany: false,
        filters: { 'Tool als ZIP': ['zip'] }, defaultUri: vscode.Uri.file(require('node:os').homedir() + '/Downloads'),
      });
      if (!w || !w.length) return;
      zip = w[0].fsPath;
    }
    const ziel = this.ordner(um);
    const ergebnis = u.zipEntpacken(zip, ziel);
    const v = ergebnis.vorher;
    this.melde('ok', `${ergebnis.name} ${ergebnis.version} liegt jetzt in ${um.kunde}${v ? ` (vorher ${v.version || '?'}, die alte Fassung ist unter .alt aufgehoben)` : ''}. Mit → kommt es auf den ${s.STUFEN_NAME[s.ersteStufe(um.server)?.stufe] || 'Server'}.`);
    this.zeichnen();
  }

  /**
   * Java für den Bau: die Einstellung kieselsteinTool.jdk, sonst ein Java 25 neben Kieselstein
   * (~/.kieselstein/jdk, /opt/kieselstein*), sonst JAVA_HOME. Ab Kieselstein 2.1 bauen Basiskit
   * und Tools mit Java 25 (Gradle 9); Gradle sucht von selbst nicht weiter als im laufenden Java.
   */
  bauUmgebung() {
    const fsx = require('node:fs');
    const os = require('node:os');
    const heim = (x) => x.replace(/^~(?=\/|$)/, os.homedir());
    const eingestellt = this.h.konfig().get('jdk');
    if (eingestellt) return { JAVA_HOME: heim(eingestellt) };
    const kandidaten = [];
    for (const basis of [path.join(os.homedir(), '.kieselstein', 'jdk'), '/opt/kieselstein', '/usr/lib/jvm']) {
      try { for (const d of fsx.readdirSync(basis)) kandidaten.push(path.join(basis, d)); } catch { /* gibt es nicht */ }
    }
    const java25 = kandidaten.filter((d) => /(jdk|java)[-_]?25|jdk25|-25[.-]/i.test(path.basename(d)) && fsx.existsSync(path.join(d, 'bin', 'java')))[0]; // das von Kieselstein zuerst
    return java25 ? { JAVA_HOME: java25 } : {};
  }

  /** Umgebung bearbeiten oder anlegen – im selben Fenster, statt Einstellungen oder Eingabezeilen. */
  formOeffnen(entwurf) {
    this.bearbeiten = entwurf;
    this.meldungen = [];
    if (!this.panel) this.oeffnen();
    this.zeichnen();
  }

  post(nachricht) {
    if (this.panel) this.panel.webview.postMessage(nachricht);
  }

  liste() {
    return this.h.konfig().get('umgebungen') || [];
  }

  async formSpeichern(entwurf) {
    const fehler = pf.pruefe(entwurf, this.liste());
    this.post({ art: 'feldfehler', fehler });
    if (Object.keys(fehler).length) return;
    const neu = pf.eintrag(entwurf);
    await this.h.konfig().update('umgebungen', pf.uebernehmen(this.liste(), entwurf), vscode.ConfigurationTarget.Global);
    // umbenannt: auch die gewählte Umgebung mitnehmen
    const gewaehlt = this.h.aktiv ? this.h.aktiv() : null;
    if (this.h.aktivSetzen && (!gewaehlt || gewaehlt === entwurf.alt || !entwurf.alt)) await this.h.aktivSetzen(neu.kunde);
    this.bearbeiten = null;
    this.aktiv = neu.kunde;
    this.zustaende.delete(neu.kunde);
    if (entwurf.alt) this.zustaende.delete(entwurf.alt);
    this.melde('ok', `${neu.kunde} gespeichert: ${neu.server.map((x) => `${s.STUFEN_NAME[x.stufe]} ${x.ssh || 'diese Maschine'}`).join(', ')}.`);
    await this.pruefen();
  }

  async formLoeschen(entwurf) {
    const name = entwurf.alt;
    if (!name) return;
    const ok = this.ohneRueckfrage || (await vscode.window.showWarningMessage(`Umgebung ${name} aus der Liste nehmen?`, { modal: true, detail: 'Nur der Eintrag in VS Code verschwindet. Auf den Servern ändert sich nichts.' }, 'Entfernen')) === 'Entfernen';
    if (!ok) return;
    await this.h.konfig().update('umgebungen', pf.entfernen(this.liste(), name), vscode.ConfigurationTarget.Global);
    this.zustaende.delete(name);
    this.bearbeiten = null;
    const rest = this.umgebungen();
    this.aktiv = rest[0]?.kunde || null;
    if (this.h.aktivSetzen) await this.h.aktivSetzen(rest.find((x) => !x.ausServerliste)?.kunde || null);
    this.melde('ok', `Umgebung ${name} entfernt.`);
    this.zeichnen();
    if (this.aktiv) await this.pruefen();
  }

  async formPruefen(i, server) {
    const fehler = f.pruefeEingaben(server, []);
    if (Object.keys(fehler).length) return this.post({ art: 'serverErgebnis', i, ok: false, text: Object.values(fehler).join(' · ') });
    try {
      const p = await f.pruefen(server);
      this.post({ art: 'serverErgebnis', i, ok: p.ok, text: p.text });
    } catch (e) {
      this.post({ art: 'serverErgebnis', i, ok: false, text: e.message });
    }
  }

  /**
   * Zugang einrichten: Schlüssel dieses Rechners anlegen, falls es keinen gibt, und mit einer einzigen
   * Passwort-Anmeldung auf dem Server hinterlegen (ssh-copy-id im Terminal). Das Passwort sieht nur das Terminal.
   */
  async formZugang(i, server) {
    const fsx = require('node:fs');
    const os = require('node:os');
    // derselbe Ordner, den ssh selbst nimmt (aus dem Benutzerkonto, nicht aus $HOME)
    const ssh = process.env.KIESELSTEIN_TOOL_SSH_ORDNER || path.join(os.userInfo().homedir, '.ssh'); // Umgebungsvariable nur für Tests
    const vorhanden = ['id_ed25519', 'id_ecdsa', 'id_rsa'].map((n) => path.join(ssh, n)).find((k) => fsx.existsSync(k + '.pub'));
    let schluessel = vorhanden;
    if (!schluessel) {
      schluessel = path.join(ssh, 'id_ed25519');
      fsx.mkdirSync(ssh, { recursive: true, mode: 0o700 });
      require('node:child_process').execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `kieselstein-tool@${os.hostname()}`, '-f', schluessel]);
      this.h.ausgabe.appendLine(`✔ Neuer Schlüssel ${schluessel}`);
    }
    const t = vscode.window.createTerminal({
      name: `Zugang ${server.ssh}`,
      shellPath: 'ssh-copy-id',
      shellArgs: ['-i', schluessel + '.pub', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15', server.ssh],
      message: `Schlüssel für ${server.ssh} hinterlegen. Bitte einmal das Passwort von ${server.ssh} eingeben – danach geht es ohne.`,
    });
    t.show();
    const code = await new Promise((fertig) => {
      const weg = vscode.window.onDidCloseTerminal((x) => { if (x === t) { weg.dispose(); fertig(x.exitStatus?.code); } });
    });
    if (code !== 0) return this.post({ art: 'serverErgebnis', i, ok: false, text: `Hat nicht geklappt (Passwort falsch oder Rechner nicht erreichbar). Noch einmal „Zugang einrichten".` });
    this.post({ art: 'serverErgebnis', i, ok: null, text: 'Schlüssel hinterlegt – prüfe die Verbindung …' });
    return this.formPruefen(i, server);
  }

  async formSuchen(i, ssh) {
    try {
      this.post({ art: 'gefunden', i, liste: await f.kieselsteinSuchen(ssh) });
    } catch (e) {
      this.post({ art: 'serverErgebnis', i, ok: false, text: e.message });
    }
  }
}

module.exports = { UmgebungenPanel };
