'use strict';
/*
 * Das Fenster „Addon-Umgebungen" in VS Code: zeigt je Kunde, was auf seinen Servern läuft,
 * und bringt Pakete von links nach rechts (oder zurück). Jede Aktion fragt vorher nach,
 * sichert das laufende Paket ins Archiv und prüft danach den Server neu.
 *
 * Eingetragen werden Umgebungen in den Benutzereinstellungen (kieselsteinAddon.umgebungen):
 *   [{ "kunde": "Auberg", "server": [{ "stufe": "test", "ssh": "root@…", "kieselstein": "/opt/kieselstein",
 *      "adresse": "http://…:8380" }, …] }]
 */
const vscode = require('vscode');
const crypto = require('node:crypto');
const path = require('node:path');
const s = require('./server');
const u = require('./umgebungen');
const seite = require('./umgebungenSeite');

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
  }

  umgebungen() {
    return u.umgebungenAus(this.h.konfig().get('umgebungen'), this.h.serverListe());
  }

  projektOrdner() {
    const eingetragen = (this.h.konfig().get('projektOrdner') || []).map((x) => x.replace(/^~(?=\/|$)/, require('node:os').homedir()));
    const offen = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
    return [...new Set([...eingetragen, ...offen, ...offen.map((o) => path.dirname(o))])];
  }

  oeffnen() {
    if (this.panel) {
      this.panel.reveal();
    } else {
      this.panel = vscode.window.createWebviewPanel('kieselsteinAddon.umgebungen', 'Addon-Umgebungen', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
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
      vergleich: u.vergleich, abstand: u.abstand,
      zentraleLokal: s.paket(this.k.extensionPath, this.h.basiskitWurzel()),
    });
  }

  zeichnen() {
    if (!this.panel) return;
    const nonce = crypto.randomBytes(12).toString('hex');
    this.panel.webview.html = seite.html({
      kunden: this.umgebungen().map((x) => x.kunde), aktiv: this.aktiv, modell: this.modell(),
      laedt: this.laedt, laeuft: this.laeuft, meldungen: this.meldungen,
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
        return this.eintragen();
      case 'weiter':
        return this.weiter(m.addon, m.von, m.nach);
      case 'holen':
        return this.zurueckholen(m.addon, m.von, m.nach);
      case 'version':
        return this.versionWaehlen(m.addon, m.stufe);
      case 'projekt':
        return this.projektOeffnen(m.addon);
      case 'link':
        return vscode.env.openExternal(vscode.Uri.parse(m.url));
      case 'bearbeiten':
        return vscode.commands.executeCommand('workbench.action.openSettingsJson', { revealSetting: { key: 'kieselsteinAddon.umgebungen', edit: true } });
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
  async tun(titel, arbeit) {
    this.laeuft = titel;
    this.meldungen = [];
    this.zeichnen();
    this.h.ausgabe.show(true);
    this.h.ausgabe.appendLine(`— ${titel}`);
    const melde = (t) => this.h.ausgabe.appendLine(t);
    try {
      const fertig = await arbeit(melde);
      this.laeuft = null;
      this.melde('ok', fertig || `${titel}: erledigt`);
    } catch (e) {
      this.laeuft = null;
      this.melde('fehler', `${titel}: ${e.message}`);
    }
    await this.pruefen();
  }

  async weiter(addon, von, nach) {
    const ziel = this.server(nach);
    if (addon === 'zentrale') return this.basiskit(ziel);
    if (nach === 'produktion' && von === 'lokal') throw new Error('In die Produktion nur aus dem Test.');
    const p = this.projekte?.find((x) => x.name === addon);
    const quelle = von === 'lokal' ? `Lokal (${p ? p.commit + (p.geaendert ? ' mit ungesicherten Änderungen' : '') : '?'})` : s.STUFEN_NAME[von];
    if (!(await this.rueckfrage(`${addon} aus ${quelle} nach ${this.ziel(nach)} bringen?`, 'Bringen', nach === 'produktion'))) return;
    await this.tun(`${addon} → ${this.ziel(nach)}`, async (melde) => {
      const war = von === 'lokal' ? await u.bauen(p, null, { melde, umgebung: this.bauUmgebung() }) : await u.holen(this.server(von), `deployments/${addon}.war`, { melde });
      await u.installieren(ziel, war, { anlass: von === 'lokal' ? `aus-lokal-${p.commit}` : `aus-${von}`, melde });
      return `${addon} läuft jetzt in ${this.ziel(nach)} – aus ${quelle}.`;
    });
  }

  async zurueckholen(addon, von, nach) {
    if (!(await this.rueckfrage(`${addon} aus ${s.STUFEN_NAME[von]} zurück nach ${this.ziel(nach)} holen? Dort läuft dann derselbe Stand wie in ${s.STUFEN_NAME[von]}.`, 'Holen', nach === 'produktion'))) return;
    await this.tun(`${addon} ← ${s.STUFEN_NAME[von]}`, async (melde) => {
      const war = await u.holen(this.server(von), `deployments/${addon}.war`, { melde });
      await u.installieren(this.server(nach), war, { anlass: `aus-${von}`, melde });
      return `${addon} in ${this.ziel(nach)} hat jetzt den Stand aus ${s.STUFEN_NAME[von]}.`;
    });
  }

  /** Eine bestimmte Version in eine Stufe: Commit aus dem Projekt, Paket aus dem Archiv, oder aus einer anderen Stufe. */
  async versionWaehlen(addon, stufe) {
    const um = this.umgebung();
    const z = this.zustaende.get(um.kunde) || new Map();
    const p = this.projekte?.find((x) => x.name === addon);
    const tag = (ms) => (ms ? new Date(ms).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
    const eintraege = [];
    if (stufe !== 'produktion' && p) {
      eintraege.push({ kind: vscode.QuickPickItemKind.Separator, label: 'Aus dem Projekt bauen' });
      for (const c of p.log) eintraege.push({ label: `$(git-commit) ${c.commit}`, description: tag(c.zeit), detail: c.text, art: 'bauen', commit: c.commit });
    }
    for (const srv of um.server) {
      const zz = z.get(srv.stufe);
      if (!zz || !zz.erreichbar) continue;
      const a = zz.addons[addon];
      if (a && srv.stufe !== stufe) {
        eintraege.push({ kind: vscode.QuickPickItemKind.Separator, label: `Läuft in ${s.STUFEN_NAME[srv.stufe]}` });
        eintraege.push({ label: `$(server) ${a.version || ''} ${a.commit || '#' + a.sha.slice(0, 7)}`, description: tag(a.zeit), art: 'server', stufe: srv.stufe, quelle: `deployments/${addon}.war` });
      }
      const archiv = (zz.archiv || []).filter((x) => seite.archivVon(x.datei, addon));
      if (archiv.length) {
        eintraege.push({ kind: vscode.QuickPickItemKind.Separator, label: `Archiv in ${s.STUFEN_NAME[srv.stufe]}` });
        for (const x of archiv) eintraege.push({ label: `$(archive) ${x.version || ''} ${x.commit || '#' + x.sha.slice(0, 7)}`, description: tag(x.zeit), detail: x.datei, art: 'server', stufe: srv.stufe, quelle: `archiv/${x.datei}` });
      }
    }
    if (!eintraege.some((x) => x.art)) {
      vscode.window.showInformationMessage(`Für ${addon} gibt es keine andere Version${stufe === 'produktion' ? ' (in die Produktion wird nicht aus dem Projekt gebaut)' : ''}.`);
      return;
    }
    const w = await vscode.window.showQuickPick(eintraege, { title: `${addon} in ${this.ziel(stufe)}: Version wählen`, matchOnDescription: true, matchOnDetail: true });
    if (!w) return;
    const herkunft = w.art === 'bauen' ? `Commit ${w.commit}` : `${w.quelle.startsWith('archiv/') ? 'Archiv' : 'laufendem Paket'} in ${s.STUFEN_NAME[w.stufe]}`;
    if (!(await this.rueckfrage(`${addon} in ${this.ziel(stufe)} durch den Stand aus ${herkunft} ersetzen?`, 'Ersetzen', stufe === 'produktion'))) return;
    await this.tun(`${addon} in ${this.ziel(stufe)} ← ${herkunft}`, async (melde) => {
      const war = w.art === 'bauen' ? await u.bauen(p, w.commit, { melde, umgebung: this.bauUmgebung() }) : await u.holen(this.server(w.stufe), w.quelle, { melde });
      await u.installieren(this.server(stufe), war, { anlass: w.art === 'bauen' ? `version-${w.commit}` : `version-aus-${w.stufe}`, melde });
      return `${addon} in ${this.ziel(stufe)} läuft jetzt mit dem Stand aus ${herkunft}.`;
    });
  }

  /** Basiskit (Addon-Server und Zentrale) einrichten oder aktualisieren – derselbe Weg wie in der Seitenleiste. */
  async basiskit(ziel) {
    const paket = s.paket(this.k.extensionPath, this.h.basiskitWurzel());
    if (!paket) throw new Error('Kein Basiskit-Paket in der Erweiterung gefunden.');
    if (!(await this.rueckfrage(`Basiskit ${paket.version} in ${this.ziel(ziel.stufe)} einrichten? Der Addon-Server startet dabei neu (rund eine Minute).`, 'Einrichten', ziel.stufe === 'produktion'))) return;
    const um = this.umgebung();
    await this.tun(`Basiskit ${paket.version} → ${this.ziel(ziel.stufe)}`, async (melde) => {
      let schluessel = null;
      for (const srv of um.server) {
        const r = await s.ausfuehren(srv, `cat '${srv.kieselstein.replace(/\/$/, '')}/addons/config/freigabe.schluessel' 2>/dev/null`).catch(() => null);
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

  /** Das Projekt eines Addons öffnen (neues Fenster), sofern es auf dieser Maschine liegt. */
  async projektOeffnen(name) {
    const p = u.projekteFinden(this.projektOrdner()).find((x) => x.name === name);
    if (!p) {
      const w = await vscode.window.showInformationMessage(`Zu ${name} liegt kein Projekt in den bekannten Ordnern.`, 'Ordner eintragen');
      if (w) await vscode.commands.executeCommand('workbench.action.openSettings', 'kieselsteinAddon.projektOrdner');
      return;
    }
    const offen = (vscode.workspace.workspaceFolders || []).some((f) => f.uri.fsPath === p.ordner);
    if (offen) {
      vscode.window.showInformationMessage(`${name} ist in diesem Fenster schon offen.`);
      return;
    }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(p.ordner), { forceNewWindow: true });
  }

  bauUmgebung() {
    const jdk = this.h.konfig().get('jdk');
    return jdk ? { JAVA_HOME: jdk.replace(/^~(?=\/|$)/, require('node:os').homedir()) } : {};
  }

  /** Eine Umgebung eintragen: Kunde, dann je Stufe SSH-Zugang, Kieselstein-Ordner und Adresse. */
  async eintragen() {
    const kunde = await vscode.window.showInputBox({ title: 'Umgebung eintragen (1/2)', prompt: 'Name des Kunden', placeHolder: 'z. B. Auberg' });
    if (!kunde) return;
    const stufen = await vscode.window.showQuickPick(
      [{ label: 'Test', stufe: 'test', picked: true }, { label: 'Produktion', stufe: 'produktion', picked: true }, { label: 'Entwicklung', stufe: 'entwicklung' }],
      { title: 'Umgebung eintragen (2/2): welche Stufen?', canPickMany: true });
    if (!stufen || !stufen.length) return;
    const server = [];
    for (const st of stufen) {
      const ssh = await vscode.window.showInputBox({ title: `${kunde} · ${st.label}`, prompt: 'SSH-Zugang (benutzer@rechner), leer = diese Maschine', placeHolder: 'root@192.168.8.19' });
      if (ssh === undefined) return;
      const kieselstein = await vscode.window.showInputBox({ title: `${kunde} · ${st.label}`, prompt: 'Kieselstein-Ordner auf dem Server (mit dist/ und addons/)', value: '/opt/kieselstein' });
      if (!kieselstein) return;
      const rechner = ssh.includes('@') ? ssh.split('@').pop() : (ssh || 'localhost');
      const adresse = await vscode.window.showInputBox({ title: `${kunde} · ${st.label}`, prompt: 'Adresse der Zentrale im Browser', value: `http://${rechner}:8380` });
      if (!adresse) return;
      server.push({ stufe: st.stufe, ssh: ssh.trim(), kieselstein: kieselstein.trim(), adresse: adresse.trim() });
    }
    const alt = (this.h.konfig().get('umgebungen') || []).filter((x) => x.kunde !== kunde);
    await this.h.konfig().update('umgebungen', [...alt, { kunde, server }], vscode.ConfigurationTarget.Global);
    this.aktiv = kunde;
    if (this.h.aktivSetzen) await this.h.aktivSetzen(kunde);
    this.melde('ok', `Umgebung ${kunde} eingetragen (${server.map((x) => s.STUFEN_NAME[x.stufe]).join(', ')}). Bearbeiten: Einstellungen → kieselsteinAddon.umgebungen.`);
    await this.pruefen();
  }
}

module.exports = { UmgebungenPanel };
