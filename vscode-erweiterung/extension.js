'use strict';
/*
 * Kieselstein-Tool-Erweiterung für VS Code.
 *
 * Seitenleiste „Kieselstein-Tools": die Server der Kette – Test und
 * Produktion, auf Wunsch zusätzlich Entwicklung – mit dem Stand ihrer
 * Toolbox. Von hier wird das Basiskit (Tool-Server und Toolbox)
 * eingerichtet und aktualisiert, auch auf der Produktion.
 *
 * Tools lädt die Erweiterung nur in die erste Stufe (Entwicklung, wenn es
 * sie gibt, sonst Test). Weiter geht ein Tool nur über „Ausrollen" in der
 * Toolbox der vorigen Stufe, durch einen Menschen. Protokolle und Messwerte
 * stehen in der Toolbox, nicht hier.
 */
const vscode = require('vscode');
const path = require('node:path');
const w = require('./lib/werkzeug');
const s = require('./lib/server');
const f = require('./lib/formular');
const { Live } = require('./lib/live');
const { UmgebungenPanel } = require('./lib/umgebungenPanel');
const { ToolListe } = require('./lib/toolListe');
const { ToolDetail } = require('./lib/toolDetail');

let ausgabe;
let leiste;
let ansicht;
let kontext;
let baum;
let umgebungenRef;

/** Wo ein Tool auf einem Server im Browser liegt. */
function toolAdresse(srv, name) {
  return `${String(srv.adresse || '').replace(/\/+$/, '')}/${name}/`;
}

// --- Einstellungen -----------------------------------------------------------

function konfig() {
  return vscode.workspace.getConfiguration('kieselsteinTool');
}

function einstellung(schluessel) {
  const wert = konfig().get(schluessel);
  return typeof wert === 'string' ? wert.replace(/^~(?=\/|$)/, require('node:os').homedir()) : wert;
}

/**
 * Die Umgebung, mit der die Erweiterung gerade arbeitet (Seitenleiste, Statusleiste, „in die erste Stufe laden").
 * Gewählt in der Übersicht „Tool-Umgebungen" oder mit „Umgebung wählen"; gilt in jedem Fenster.
 * Ohne Wahl gilt die eigene Serverliste wie bisher.
 */
function aktiveUmgebung() {
  const name = kontext?.globalState.get('kieselsteinTool.aktiveUmgebung');
  if (!name) return null;
  return (konfig().get('umgebungen') || []).find((x) => x && x.kunde === name && Array.isArray(x.server)) || null;
}

/** Die eigene Serverliste aus den Einstellungen, ohne Umgebung. */
function eigeneServer() {
  return (konfig().get('server') || []).filter((x) => x && s.STUFEN.includes(x.stufe) && x.kieselstein);
}

function serverListe() {
  const u = aktiveUmgebung();
  if (u) return u.server.filter((x) => x && s.STUFEN.includes(x.stufe) && x.kieselstein);
  return (konfig().get('server') || []).filter((x) => x && s.STUFEN.includes(x.stufe) && x.kieselstein);
}

/** Immer in die Benutzereinstellungen – gilt dann in jedem Ordner, den VS Code öffnet. */
async function serverSpeichern(liste) {
  const u = aktiveUmgebung();
  if (u) {
    const alle = (konfig().get('umgebungen') || []).map((x) => (x.kunde === u.kunde ? { ...x, server: liste } : x));
    await konfig().update('umgebungen', alle, vscode.ConfigurationTarget.Global);
    return;
  }
  await konfig().update('server', liste, vscode.ConfigurationTarget.Global);
}

/**
 * Frühere Fassungen speicherten die Serverliste im geöffneten Ordner
 * (.vscode/settings.json) – in einem anderen Ordner war sie dann weg. Einmal
 * in die Benutzereinstellungen übernehmen (nur wenn dort noch nichts steht)
 * und aus dem Ordner entfernen, damit sie dort nichts mehr überdeckt.
 */
async function einstellungenUmziehen() {
  const i = konfig().inspect('server');
  const ordner = [i?.workspaceValue, i?.workspaceFolderValue].find((x) => Array.isArray(x) && x.length);
  if (!ordner) return;
  if (!(Array.isArray(i.globalValue) && i.globalValue.length)) {
    await konfig().update('server', ordner, vscode.ConfigurationTarget.Global);
    ausgabe.appendLine('Serverliste aus diesem Ordner in die Benutzereinstellungen übernommen – sie gilt jetzt in jedem Ordner.');
  } else {
    ausgabe.appendLine('Die Serverliste dieses Ordners wurde entfernt – es gilt die aus den Benutzereinstellungen.');
  }
  if (i.workspaceValue !== undefined) await konfig().update('server', undefined, vscode.ConfigurationTarget.Workspace);
  for (const f of vscode.workspace.workspaceFolders || []) {
    const c = vscode.workspace.getConfiguration('kieselsteinTool', f.uri);
    if (c.inspect('server')?.workspaceFolderValue !== undefined) await c.update('server', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
  }
}

function wurzel(pflicht = true) {
  for (const ordner of vscode.workspace.workspaceFolders || []) {
    const r = w.projektWurzel(ordner.uri.fsPath);
    if (r) return r;
  }
  if (pflicht) throw new Error('Kein Tool-Projekt geöffnet – „Kieselstein: Neues Tool anlegen" legt eines an.');
  return null;
}

/**
 * Der gemeinsame Freigabe-Schlüssel der Kette. Liegt er schon auf einem
 * eingerichteten Server, wird er übernommen – so kann auch ein zweiter
 * Entwickler die Kette pflegen. Sonst wird einer erzeugt.
 */
async function schluessel() {
  // Einer für alle Ordner. Frühere Fassungen hatten ihn je Ordner – den übernehmen, wenn es ihn gibt.
  const id = 'kieselsteinTool.schluessel';
  let k = await kontext.secrets.get(id);
  if (k) return k;
  const alt = `kieselsteinTool.schluessel:${vscode.workspace.workspaceFolders?.[0]?.uri.toString() || 'global'}`;
  k = await kontext.secrets.get(alt);
  if (k) {
    await kontext.secrets.store(id, k);
    return k;
  }
  for (const srv of s.kette(serverListe())) {
    const r = await s.ausfuehren(srv, `cat '${srv.kieselstein.replace(/\/$/, '')}/tools/config/freigabe.schluessel' 2>/dev/null`).catch(() => null);
    if (r && r.code === 0 && /^[0-9a-f]{32,}$/.test(r.aus.trim())) {
      k = r.aus.trim();
      break;
    }
  }
  k = k || s.neuerSchluessel();
  await kontext.secrets.store(id, k);
  return k;
}

// --- Seitenleiste ------------------------------------------------------------

class Serveransicht {
  constructor() {
    this.aenderung = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.aenderung.event;
    this.staende = new Map();
  }

  neuLaden() {
    this.staende.clear();
    this.aenderung.fire();
  }

  async standVon(srv) {
    // je Server, nicht je Stufe: nach einem Umgebungswechsel darf kein Stand der vorigen Umgebung hängen bleiben
    const k = `${srv.stufe}|${srv.ssh || ''}|${srv.kieselstein}`;
    if (!this.staende.has(k)) this.staende.set(k, s.stand(srv));
    return this.staende.get(k);
  }

  async getChildren(knoten) {
    if (!knoten) {
      const liste = s.kette(serverListe());
      if (!liste.length) return [];
      // mit Umgebung: ihr Name ganz oben, die Server darunter
      const u = aktiveUmgebung();
      if (u || (konfig().get('umgebungen') || []).length) return [{ art: 'umgebung', name: u ? u.kunde : null }];
      return liste.map((srv) => ({ art: 'server', srv }));
    }
    if (knoten.art === 'umgebung') {
      // die lokalen Projekte sind die Entwicklungsstufe – außer die Umgebung hat einen eigenen Entwicklungsserver
      const kette = s.kette(serverListe());
      const lokal = kette.some((x) => x.stufe === 'entwicklung') ? [] : [{ art: 'lokal' }];
      return [...lokal, ...kette.map((srv) => ({ art: 'server', srv }))];
    }
    if (knoten.art === 'lokal') {
      const projekte = umgebungenRef ? umgebungenRef.projekteJetzt() : [];
      return projekte.map((p) => ({ art: 'projekt', p }));
    }
    if (knoten.art === 'server') {
      const st = await this.standVon(knoten.srv);
      return (st.tools || []).map((a) => ({ art: 'tool', srv: knoten.srv, tool: a }));
    }
    return [];
  }

  async getTreeItem(knoten) {
    if (knoten.art === 'lokal') {
      const t = new vscode.TreeItem('Entwicklung', vscode.TreeItemCollapsibleState.Expanded);
      t.description = 'lokal';
      t.tooltip = 'Die Tool-Projekte auf dieser Maschine';
      t.iconPath = new vscode.ThemeIcon('code');
      t.contextValue = 'lokal';
      return t;
    }
    if (knoten.art === 'projekt') {
      const p = knoten.p;
      const t = new vscode.TreeItem(p.name, vscode.TreeItemCollapsibleState.None);
      t.description = `${p.version}${p.commit ? ` · ${p.commit}${p.geaendert ? '+' : ''}` : p.mitGit ? ' · noch kein Commit' : ' · ohne Git'}`;
      t.tooltip = `${p.ordner}\n${p.log[0]?.text || ''}${p.geaendert ? '\nmit ungesicherten Änderungen' : ''}\nKlick öffnet das Projekt`;
      t.iconPath = new vscode.ThemeIcon(p.geaendert ? 'git-commit' : 'pass', p.geaendert ? new vscode.ThemeColor('editorWarning.foreground') : undefined);
      t.command = { command: 'kieselsteinTool.projektOeffnen', title: 'Projekt öffnen', arguments: [p.name] };
      t.contextValue = 'projekt';
      return t;
    }
    if (knoten.art === 'umgebung') {
      const t = new vscode.TreeItem(knoten.name || 'Eigene Serverliste', vscode.TreeItemCollapsibleState.Expanded);
      t.description = 'Umgebung';
      t.tooltip = 'Mit dieser Umgebung arbeitet die Erweiterung – klicken zum Wechseln';
      t.iconPath = new vscode.ThemeIcon('server-environment');
      t.command = { command: 'kieselsteinTool.umgebungWaehlen', title: 'Umgebung wählen' };
      t.contextValue = 'umgebung';
      return t;
    }
    if (knoten.art === 'tool') {
      const t = new vscode.TreeItem(knoten.tool.name, vscode.TreeItemCollapsibleState.None);
      t.description = knoten.tool.zustand;
      t.iconPath = new vscode.ThemeIcon(knoten.tool.zustand === 'läuft' ? 'pass' : knoten.tool.zustand === 'fehler' ? 'error' : 'circle-slash');
      t.contextValue = 'tool';
      const url = toolAdresse(knoten.srv, knoten.tool.name);
      t.command = { command: 'vscode.open', title: 'Im Browser öffnen', arguments: [vscode.Uri.parse(url)] };
      t.tooltip = `${url}\nKlick öffnet das Tool im Browser, das Code-Symbol das Projekt`;
      return t;
    }
    const srv = knoten.srv;
    const st = await this.standVon(srv);
    const p = paketInfo();
    const t = new vscode.TreeItem(s.STUFEN_NAME[srv.stufe], vscode.TreeItemCollapsibleState.Expanded);
    let beschreibung;
    let wert;
    if (!st.erreichbar) {
      beschreibung = 'nicht erreichbar';
      wert = 'server-fehlt';
      t.iconPath = new vscode.ThemeIcon('debug-disconnect');
    } else if (!st.kieselstein) {
      beschreibung = 'kein Kieselstein unter diesem Pfad';
      wert = 'server-fehlt';
      t.iconPath = new vscode.ThemeIcon('warning');
    } else if (!st.installiert) {
      beschreibung = 'Toolbox nicht installiert';
      wert = 'server-installieren';
      t.iconPath = new vscode.ThemeIcon('cloud-download');
    } else {
      const veraltet = p && st.basiskit !== p.version;
      beschreibung = `Toolbox ${st.basiskit}${veraltet ? ` – ${p.version} verfügbar` : ''} · ${st.laeuft ? 'läuft' : 'angehalten'}`;
      wert = `server-${veraltet ? 'aktualisieren' : 'aktuell'}-${st.laeuft ? 'laeuft' : 'steht'}`;
      t.iconPath = new vscode.ThemeIcon(st.laeuft ? 'vm-running' : 'vm-outline');
    }
    t.description = beschreibung;
    t.tooltip = new vscode.MarkdownString([
      `**${s.STUFEN_NAME[srv.stufe]}**`,
      `Maschine: ${srv.ssh || 'diese Maschine'}`,
      `Kieselstein: ${srv.kieselstein}${st.kieselsteinVersion ? ` (${st.kieselsteinVersion})` : ''}`,
      `Toolbox: ${srv.adresse} (Port ${f.portAusVersatz(srv.portVersatz)})`,
      st.fehler ? `Fehler: ${st.fehler}` : '',
    ].filter(Boolean).join('  \n'));
    t.contextValue = wert;
    return t;
  }
}

function paketInfo() {
  return s.paket(kontext.extensionPath, wurzel(false));
}

// --- Befehle: Server ---------------------------------------------------------

/**
 * Formular für einen Server – neu (ohne Knoten) oder zum Bearbeiten (Rechtsklick auf den Server).
 * Gibt ein Promise zurück, das mit dem gespeicherten Eintrag (oder null) endet.
 */
function serverFormular(knoten) {
  const alt = knoten?.srv || null;
  const panel = vscode.window.createWebviewPanel('kieselsteinTool.server', alt ? `Server – ${s.STUFEN_NAME[alt.stufe]}` : 'Server eintragen',
    vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
  const nonce = require('node:crypto').randomBytes(16).toString('hex');
  panel.webview.html = f.html(nonce, panel.webview.cspSource);
  const vorhanden = serverListe();
  const vorschlag = alt ? null : (['test', 'produktion', 'entwicklung'].find((x) => !vorhanden.some((v) => v.stufe === x)) || 'test');
  panel.webview.postMessage({
    art: 'vorbelegen',
    titel: alt ? `Server bearbeiten – ${s.STUFEN_NAME[alt.stufe]}` : 'Server eintragen',
    stufeFest: Boolean(alt),
    werte: alt
      ? { stufe: alt.stufe, ssh: alt.ssh, kieselstein: alt.kieselstein, port: f.portAusVersatz(alt.portVersatz), adresse: alt.adresse === `http://${alt.ssh ? alt.ssh.split('@').pop() : require('node:os').hostname()}:${f.portAusVersatz(alt.portVersatz)}` ? '' : alt.adresse }
      : { stufe: vorschlag, port: vorhanden.some((v) => !v.ssh) ? 8280 + 100 * vorhanden.filter((v) => !v.ssh).length : 8280 },
  });
  return new Promise((fertig) => {
    let erledigt = false;
    const ende = (wert) => { if (!erledigt) { erledigt = true; fertig(wert); } };
    panel.onDidDispose(() => ende(null));
    panel.webview.onDidReceiveMessage(async (m) => {
      const werte = alt ? { ...m.werte, stufe: alt.stufe } : m.werte;
      try {
        if (m.art === 'abbrechen') {
          panel.dispose();
        } else if (m.art === 'suchen') {
          panel.webview.postMessage({ art: 'gefunden', liste: await f.kieselsteinSuchen(werte.ssh) });
        } else if (m.art === 'pruefen' || m.art === 'speichern') {
          const andere = serverListe().filter((v) => v.stufe !== (alt ? alt.stufe : werte.stufe));
          const fehlerFelder = f.pruefeEingaben(werte, andere);
          panel.webview.postMessage({ art: 'fehler', fehler: fehlerFelder });
          if (Object.keys(fehlerFelder).length) {
            panel.webview.postMessage({ art: 'ergebnis', ok: false, text: 'Bitte die markierten Felder prüfen.' });
            return;
          }
          const p = await f.pruefen(werte);
          panel.webview.postMessage({ art: 'ergebnis', ok: p.ok, text: p.text });
          if (m.art === 'speichern' && p.ok) {
            const neu = f.eintrag(werte);
            await serverSpeichern([...serverListe().filter((v) => v.stufe !== neu.stufe), neu]);
            ansicht.neuLaden();
            aktualisieren();
            vscode.window.showInformationMessage(`${s.STUFEN_NAME[neu.stufe]} gespeichert.`);
            panel.dispose();
            ende(neu);
          }
        }
      } catch (e) {
        panel.webview.postMessage({ art: 'ergebnis', ok: false, text: e.message });
      }
    });
  });
}

// Umgebungen und ihre Server pflegt man an einer Stelle: im Fenster „Tool-Umgebungen".
async function serverEintragen() {
  if (aktiveUmgebung() || !eigeneServer().length) { umgebungenRef.oeffnen(); return umgebungenRef.nachricht({ tun: aktiveUmgebung() ? 'bearbeiten' : 'eintragen' }); }
  return serverFormular(null);
}

async function serverBearbeiten(knoten) {
  if (aktiveUmgebung()) { umgebungenRef.oeffnen(); return umgebungenRef.nachricht({ tun: 'bearbeiten' }); }
  if (knoten?.srv) return serverFormular(knoten);
  return null;
}

async function serverEntfernen(knoten) {
  const srv = knoten?.srv;
  if (!srv) return;
  const ok = await vscode.window.showWarningMessage(`${s.STUFEN_NAME[srv.stufe]} aus der Liste nehmen? Auf dem Server ändert sich nichts.`, { modal: true }, 'Entfernen');
  if (ok !== 'Entfernen') return;
  await serverSpeichern(serverListe().filter((v) => v.stufe !== srv.stufe));
  ansicht.neuLaden();
}

/**
 * Basiskit einrichten oder aktualisieren. Ohne Angabe: alle Server der Kette,
 * in Reihenfolge – so kennt jede Toolbox die Adresse der nächsten.
 */
async function basiskitEinrichten(knoten) {
  try {
    const alle = serverListe();
    const ziele = knoten?.srv ? [knoten.srv] : s.kette(alle);
    if (!ziele.length) throw new Error('Noch kein Server eingetragen.');
    const p = paketInfo();
    if (!p) throw new Error('Kein Basiskit-Paket gefunden (in der Erweiterung oder unter build/paket).');
    if (ziele.some((z) => z.stufe === 'produktion')) {
      const ok = await vscode.window.showWarningMessage(
        `Basiskit ${p.version} auf der Produktion einrichten? Die Toolbox dort startet dafür neu – Kieselstein selbst nicht.`,
        { modal: true }, 'Einrichten');
      if (ok !== 'Einrichten') return;
    }
    const k = await schluessel();
    await mitFortschritt(`Basiskit ${p.version} einrichten`, async (fortschritt) => {
      for (const z of ziele) {
        fortschritt.report({ message: s.STUFEN_NAME[z.stufe] });
        await s.einrichten(z, alle, { paketDatei: p.datei, schluessel: k, melde: (m) => ausgabe.appendLine(m) });
      }
      // Die Stufe davor auf den neuen Stand bringen: Sie muss wissen, wohin sie ausrollt.
      for (const z of ziele) {
        const vor = s.vorige(alle, z);
        if (vor && !ziele.includes(vor)) {
          fortschritt.report({ message: `${s.STUFEN_NAME[vor.stufe]} verbinden` });
          await s.verbinden(vor, z, k, { melde: (m) => ausgabe.appendLine(m) });
        }
      }
      ausgabe.appendLine(`✔ Basiskit ${p.version} eingerichtet: ${ziele.map((z) => s.STUFEN_NAME[z.stufe]).join(', ')}`);
      vscode.window.showInformationMessage(`Basiskit ${p.version} eingerichtet: ${ziele.map((z) => s.STUFEN_NAME[z.stufe]).join(', ')}.`);
    });
  } catch (e) {
    fehler(e);
  }
  ansicht.neuLaden();
  aktualisieren();
}

async function serverStarten(knoten) {
  if (!knoten?.srv) return;
  await mitFortschritt(`${s.STUFEN_NAME[knoten.srv.stufe]}: Toolbox starten`, () => s.starten(knoten.srv)).catch(fehler);
  ansicht.neuLaden();
}

async function serverAnhalten(knoten) {
  if (!knoten?.srv) return;
  const ok = await vscode.window.showWarningMessage(`Toolbox ${s.STUFEN_NAME[knoten.srv.stufe]} anhalten? Alle Tools dort sind dann nicht erreichbar. Kieselstein läuft weiter.`, { modal: true }, 'Anhalten');
  if (ok !== 'Anhalten') return;
  await mitFortschritt(`${s.STUFEN_NAME[knoten.srv.stufe]}: Toolbox anhalten`, () => s.anhalten(knoten.srv)).catch(fehler);
  ansicht.neuLaden();
}

function toolboxOeffnen(knoten) {
  const srv = knoten?.srv || s.ersteStufe(serverListe());
  if (srv) vscode.env.openExternal(vscode.Uri.parse(`${srv.adresse}/`));
}

function verwaltungOeffnen(knoten) {
  const srv = knoten?.srv || s.ersteStufe(serverListe());
  if (srv) vscode.env.openExternal(vscode.Uri.parse(`${srv.adresse}/verwaltung.xhtml`));
}

// --- Befehle: Tools ---------------------------------------------------------

function optionen() {
  return { jdkPfad: einstellung('jdk') || undefined, clientLib: einstellung('clientLib') || undefined, melde: (z) => ausgabe.appendLine(z) };
}

async function toolWaehlen(frage) {
  const r = wurzel();
  const passend = w.toolZuDatei(r, vscode.window.activeTextEditor?.document.uri.fsPath);
  if (passend && passend.name !== 'toolbox') return passend;
  const liste = w.tools(r).filter((a) => a.name !== 'toolbox');
  if (liste.length === 1) return liste[0];
  const wahl = await vscode.window.showQuickPick(liste.map((a) => ({ label: a.titel, description: a.name, tool: a })), { placeHolder: frage });
  return wahl?.tool;
}

/**
 * Ein Tool-Projekt anlegen: ein Tool, ein Ordner, ein eigenes Git-Repository.
 * Vorlage und Basisschicht aus der Erweiterung, die Kieselstein-Client-Bibliotheken
 * vom Server der ersten Stufe. Gibt den Projektordner zurück.
 */
async function projektAnlegen(ordner, angaben) {
  const vorlage = path.join(kontext.extensionPath, 'projekt');
  if (!require('node:fs').existsSync(vorlage)) throw new Error('Projektvorlage fehlt in der Erweiterung.');
  const erste = s.ersteStufe(serverListe());
  if (!erste) throw new Error('Zuerst einen Server eintragen – von dort kommen die Kieselstein-Bibliotheken, gegen die gebaut wird.');
  w.toolProjektAnlegen(vorlage, ordner, angaben.name, angaben.titel, angaben.beschreibung);
  await bibliothekenHolenNach(ordner, erste);
  const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: ordner, stdio: 'pipe' });
  try {
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    try {
      git('commit', '-q', '-m', `Neues Tool „${angaben.titel}" aus dem Basiskit`);
    } catch (e) {
      // Git kennt den Namen des Entwicklers noch nicht – dann erstmal ohne Benutzerangabe festhalten
      git('-c', 'user.name=Kieselstein-Tool', '-c', 'user.email=tool@localhost', 'commit', '-q', '-m', `Neues Tool „${angaben.titel}" aus dem Basiskit`);
    }
    ausgabe.appendLine('✔ Git-Repository angelegt (main, erster Commit)');
  } catch (e) {
    ausgabe.appendLine(`Git-Repository nicht angelegt: ${e.message.split('\n')[0]}`);
  }
  return ordner;
}

async function bibliothekenHolenNach(ordner, erste) {
  ausgabe.appendLine(`Kieselstein-Bibliotheken von ${s.STUFEN_NAME[erste.stufe]} holen …`);
  const lib = await s.clientBibliotheken(erste, path.join(ordner, '.kieselstein-client', 'lib'));
  ausgabe.appendLine(`✔ ${lib.anzahl} Bibliotheken der Kieselstein-Version ${lib.version}`);
  return lib;
}

/** Kieselstein-Bibliotheken ins geöffnete Tool-Projekt holen (nach dem Klonen oder einem Kieselstein-Update). */
async function bibliothekenHolen() {
  try {
    const r = wurzel();
    const erste = s.ersteStufe(serverListe());
    if (!erste) throw new Error('Zuerst einen Server eintragen.');
    await mitFortschritt('Kieselstein-Bibliotheken holen', () => bibliothekenHolenNach(r, erste));
    vscode.window.showInformationMessage('Kieselstein-Bibliotheken sind da – das Tool lässt sich bauen.');
  } catch (e) {
    fehler(e);
  }
}

/** Basisschicht im geöffneten Tool-Projekt auf die Fassung der Erweiterung bringen. */
async function basisAktualisieren() {
  try {
    const r = wurzel();
    if (w.projektArt(r) !== 'tool') throw new Error('Nur in einem Tool-Projekt.');
    const e = w.basiskitAktualisieren(path.join(kontext.extensionPath, 'projekt'), r);
    ausgabe.appendLine(`✔ Basisschicht ${e.alt || '?'} → ${e.neu}`);
    vscode.window.showInformationMessage(`Basisschicht auf ${e.neu} aktualisiert – bitte bauen, testen und committen.`);
  } catch (e) {
    fehler(e);
  }
}

/** Beim Öffnen eines Tool-Projekts: fehlen Bibliotheken, ist die Basisschicht alt? */
async function projektPruefen() {
  const r = wurzel(false);
  if (!r || w.projektArt(r) !== 'tool') return;
  const fsx = require('node:fs');
  if (!fsx.existsSync(path.join(r, '.kieselstein-client', 'lib')) && s.ersteStufe(serverListe())) {
    const wahl = await vscode.window.showInformationMessage('Diesem Tool-Projekt fehlen die Kieselstein-Bibliotheken (sie kommen nicht mit ins Repository).', 'Jetzt holen');
    if (wahl) await bibliothekenHolen();
  }
  const projekt = w.basiskitVersion(r);
  const eigen = kontext.extension.packageJSON.version;
  if (projekt && neuer(eigen, projekt)) {
    const wahl = await vscode.window.showInformationMessage(`Das Tool nutzt die Basisschicht ${projekt}, verfügbar ist ${eigen}.`, 'Aktualisieren', 'Später');
    if (wahl === 'Aktualisieren') await basisAktualisieren();
  }
}

/** Fragt Name, Titel und Beschreibung eines neuen Tools ab. */
async function toolAngaben() {
  const name = await vscode.window.showInputBox({
    title: 'Neues Tool',
    prompt: 'Name des Tools (wird Adresse, Ordner und Repository), z. B. lieferscheine',
    validateInput: (v) => (/^[a-z][a-z0-9-]{1,40}$/.test(v) ? null : 'Kleinbuchstaben, Ziffern, Bindestrich'),
  });
  if (!name) return null;
  const titel = await vscode.window.showInputBox({ title: 'Neues Tool', prompt: 'Titel, wie er in der Toolbox steht', value: name.charAt(0).toUpperCase() + name.slice(1) });
  if (!titel) return null;
  const beschreibung = (await vscode.window.showInputBox({ title: 'Neues Tool', prompt: 'Ein Satz, was das Tool tut' })) || '';
  return { name, titel, beschreibung };
}

/**
 * Neues Tool = neues Projekt mit eigenem Repository. Der Ordner ergibt sich aus
 * der Umgebung: neben dem geöffneten Tool, sonst neben der Kieselstein-Installation
 * der ersten Stufe unter tools/projekte/ – nie in die Ordner, die der Tool-Server selbst nutzt.
 */
/** Neues Tool aus der Vorlage – in den Ordner der aktiven Umgebung (`zielOrdner`), aus der Übersicht. */
async function toolAnlegen(zielOrdner) {
  try {
    const angaben = await toolAngaben();
    if (!angaben) return null;
    const os = require('node:os');
    const fsx = require('node:fs');
    const offen = wurzel(false);
    const erste = s.ersteStufe(serverListe());
    const basis = typeof zielOrdner === 'string' ? zielOrdner
      : (umgebungenRef && umgebungenRef.ordner()) || (offen ? path.dirname(offen)
        : erste && !erste.ssh ? path.join(erste.kieselstein, 'tools', 'projekte')
          : path.join(os.homedir(), 'kieselstein-tools'));
    const vorschlag = path.join(basis, angaben.name);
    const pfad = await vscode.window.showInputBox({
      title: `Neues Tool „${angaben.titel}"`,
      prompt: 'Ordner für das Tool – ein eigenes Projekt mit eigenem Git-Repository',
      value: vorschlag,
      validateInput: (v) => {
        const p = (v || '').replace(/^~(?=\/|$)/, os.homedir());
        if (!path.isAbsolute(p)) return `Vollständiger Pfad, z. B. ${vorschlag}`;
        if (/[\\/]tools[\\/](server|deployments|archiv|config|logs)([\\/]|$)/.test(p) || /[\\/]tools\/?$/.test(p)) {
          return `Nicht dorthin – diese Ordner nutzt die Toolbox selbst. Z. B. ${vorschlag}`;
        }
        if (fsx.existsSync(p) && fsx.readdirSync(p).filter((n) => !n.startsWith('.')).length) return 'Der Ordner ist nicht leer';
        return null;
      },
    });
    if (!pfad) return null;
    const ordner = await mitFortschritt(`Tool „${angaben.titel}" anlegen`, () =>
      projektAnlegen(pfad.replace(/^~(?=\/|$)/, os.homedir()), angaben));
    const uri = vscode.Uri.file(ordner);
    ansicht.neuLaden();
    const wahl = await vscode.window.showInformationMessage(`Tool „${angaben.titel}" angelegt in ${ordner}.`, 'Code öffnen');
    if (wahl) await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
    return ordner;
  } catch (e) {
    fehler(e);
    return null;
  }
}

/** Bauen und in die erste Stufe laden (Entwicklung, wenn eingetragen, sonst Test). */
async function inErsteStufe(toolVorgabe) {
  try {
    const tool = toolVorgabe || await toolWaehlen('Welches Tool laden?');
    if (!tool) return;
    const erste = s.ersteStufe(serverListe());
    if (!erste) throw new Error('Kein Test-Server eingetragen – in der Seitenleiste „Kieselstein-Tools" einen Server eintragen.');
    const stufe = s.STUFEN_NAME[erste.stufe];
    const e = await mitFortschritt(`${tool.titel}: bauen und in ${stufe} laden`, async (fortschritt) => {
      fortschritt.report({ message: 'bauen …' });
      const war = await w.bauen(wurzel(), tool.name, optionen());
      fortschritt.report({ message: `in ${stufe} laden …` });
      return s.inErsteStufeLaden(war, serverListe(), { melde: (m) => ausgabe.appendLine(m) });
    });
    ausgabe.appendLine(`✔ ${e.name} läuft in ${stufe} (nach ${e.sekunden} s)`);
    ansicht.neuLaden();
    // nicht abwarten: die Meldung bleibt stehen, der Befehl ist fertig
    vscode.window.showInformationMessage(`${tool.titel} läuft in ${stufe}.`, 'Öffnen').then((auf) => {
      if (auf) vscode.env.openExternal(vscode.Uri.parse(`${e.adresse}/${tool.name}/`));
    });
    return e;
  } catch (e) {
    fehler(e);
  }
}

async function testen() {
  try {
    const tool = await toolWaehlen('Welches Tool testen?');
    if (!tool) return;
    await mitFortschritt(`${tool.titel}: Tests`, () => w.testen(wurzel(), tool.name, optionen()));
    ausgabe.appendLine('✔ Tests bestanden');
    vscode.window.showInformationMessage(`${tool.titel}: Tests bestanden.`);
  } catch (e) {
    fehler(e);
  }
}

async function oeffnen() {
  const tool = await toolWaehlen('Welches Tool öffnen?');
  const erste = s.ersteStufe(serverListe());
  if (tool && erste) vscode.env.openExternal(vscode.Uri.parse(`${erste.adresse}/${tool.name}/`));
}

async function fassadeNachschlagen() {
  try {
    const lib = einstellung('clientLib') || path.join(wurzel(), '.kieselstein-client', 'lib');
    if (!require('node:fs').existsSync(lib)) throw new Error('Keine Kieselstein-Bibliotheken im Projekt (.kieselstein-client/lib).');
    const wahl = await vscode.window.showQuickPick(
      w.fassaden(lib).map((k) => ({ label: k.split('.').pop(), description: k })), { placeHolder: 'Fassade suchen, z. B. AuftragFac' });
    if (!wahl) return;
    const dok = await vscode.workspace.openTextDocument({ content: w.fassadeZeigen(lib, wahl.description, einstellung('jdk') || undefined), language: 'java' });
    vscode.window.showTextDocument(dok, { preview: true });
  } catch (e) {
    fehler(e);
  }
}

// --- Live-Modus --------------------------------------------------------------

let live = null;          // der laufende Live-Modus (höchstens einer)
let liveBeobachter = null;
let liveLeiste;
const liveOffen = new Set();
let liveTakt = null;

function liveAnzeigen() {
  if (live) {
    liveLeiste.text = `$(flame) Live: ${live.tool}`;
    liveLeiste.tooltip = 'Live-Modus: Änderungen erscheinen von selbst im Browser. Klicken zum Beenden.';
    liveLeiste.command = 'kieselsteinTool.liveBeenden';
    liveLeiste.show();
  } else {
    liveLeiste.hide();
  }
}

/** Live-Modus für ein Tool starten – auf der ersten Stufe, die diese Maschine sein muss. */
async function liveStarten(toolVorgabe) {
  try {
    const tool = toolVorgabe || await toolWaehlen('Welches Tool live entwickeln?');
    if (!tool) return null;
    if (live && live.tool === tool.name) return live;
    if (live) await liveBeenden();
    const erste = s.ersteStufe(serverListe());
    if (!erste) throw new Error('Kein Test- oder Entwicklungsserver eingetragen.');
    const r = wurzel();
    const l = new Live({ wurzel: r, tool: tool.name, server: erste, optionen: optionen(), melde: (m) => ausgabe.appendLine(m) });
    await mitFortschritt(`Live-Modus ${tool.titel}`, () => l.starten());
    live = l;
    // Beobachtet die Dateien selbst – auch Änderungen, die ein Agent schreibt, nicht nur gespeicherte Editoren.
    const muster = w.projektArt(r) === 'tool' ? '**/*' : `{${tool.name},basis}/**/*`;
    liveBeobachter = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(r, muster));
    const merken = (uri) => {
      if (!live || /[\\/]build[\\/]|[\\/]\.gradle[\\/]/.test(uri.fsPath)) return;
      liveOffen.add(uri.fsPath);
      clearTimeout(liveTakt);
      liveTakt = setTimeout(() => {
        const dateien = [...liveOffen];
        liveOffen.clear();
        live.uebernehmen(dateien).catch((e) => vscode.window.showErrorMessage(`Live: ${e.message.split('\n')[0]}`));
      }, 250);
    };
    liveBeobachter.onDidChange(merken);
    liveBeobachter.onDidCreate(merken);
    liveBeobachter.onDidDelete(merken);
    liveAnzeigen();
    ansicht.neuLaden();
    vscode.window.showInformationMessage(`Live-Modus ${tool.titel}: Änderungen erscheinen von selbst.`, 'Öffnen').then((auf) => {
      if (auf) vscode.env.openExternal(vscode.Uri.parse(`${erste.adresse}/${tool.name}/`));
    });
    return live;
  } catch (e) {
    fehler(e);
    return null;
  }
}

async function liveBeenden() {
  if (!live) return;
  const l = live;
  live = null;
  liveBeobachter?.dispose();
  liveBeobachter = null;
  liveAnzeigen();
  await mitFortschritt(`Live-Modus ${l.tool} beenden`, () => l.beenden()).catch(fehler);
  ansicht.neuLaden();
}

/** Nach einem Neustart des Editors: noch ausgepackte Tools finden und anbieten. */
async function liveWiederfinden() {
  const erste = s.ersteStufe(serverListe());
  if (!erste || erste.ssh) return;
  const laufend = Live.laufende(erste);
  if (!laufend.length || live) return;
  const r = wurzel(false);
  const tool = r && w.tools(r).find((a) => a.name === laufend[0]);
  if (!tool) return;
  const wahl = await vscode.window.showInformationMessage(`${tool.titel} läuft noch im Live-Modus.`, 'Fortsetzen', 'Beenden');
  if (wahl === 'Fortsetzen') await liveStarten(tool);
  if (wahl === 'Beenden') {
    const l = new Live({ wurzel: r, tool: tool.name, server: erste, optionen: optionen(), melde: (m) => ausgabe.appendLine(m) });
    await mitFortschritt(`Live-Modus ${tool.titel} beenden`, () => l.beenden()).catch(fehler);
  }
}

// --- Updates -----------------------------------------------------------------

/** owner/repo aus dem repository-Eintrag der Erweiterung. */
function githubRepo() {
  const url = kontext.extension.packageJSON.repository?.url || '';
  const m = url.match(/github\.com[/:]([^/]+\/[^/.]+)/);
  return m ? m[1] : null;
}

function neuer(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

/**
 * Nach einer neueren Fassung auf GitHub sehen – höchstens einmal am Tag von
 * selbst, jederzeit über den Befehl. Ohne Internet (beim Kunden üblich) still.
 */
async function updatePruefen(vonHand = false) {
  const repo = githubRepo();
  if (!repo) return;
  const zuletzt = kontext.globalState.get('kieselsteinTool.updateGeprueft', 0);
  if (!vonHand && Date.now() - zuletzt < 24 * 3600 * 1000) return;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { 'User-Agent': 'kieselstein-tool' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`GitHub antwortet mit ${r.status}`);
    const release = await r.json();
    await kontext.globalState.update('kieselsteinTool.updateGeprueft', Date.now());
    const version = String(release.tag_name || '').replace(/^v/, '');
    const jetzt = kontext.extension.packageJSON.version;
    const vsix = (release.assets || []).find((a) => a.name.endsWith('.vsix'));
    if (!vsix || !neuer(version, jetzt)) {
      if (vonHand) vscode.window.showInformationMessage(`Kieselstein-Tool-Erweiterung ${jetzt} ist aktuell.`);
      return;
    }
    const wahl = await vscode.window.showInformationMessage(
      `Kieselstein-Tool-Erweiterung ${version} ist verfügbar (installiert: ${jetzt}). Danach lässt sich auch das Basiskit auf den Servern aktualisieren.`,
      'Aktualisieren', 'Später');
    if (wahl !== 'Aktualisieren') return;
    await mitFortschritt(`Erweiterung ${version} installieren`, async () => {
      const d = await fetch(vsix.browser_download_url, { headers: { 'User-Agent': 'kieselstein-tool' } });
      if (!d.ok) throw new Error(`Download gescheitert (${d.status})`);
      const datei = path.join(require('node:os').tmpdir(), vsix.name);
      require('node:fs').writeFileSync(datei, Buffer.from(await d.arrayBuffer()));
      await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(datei));
    });
    const neu = await vscode.window.showInformationMessage(`Erweiterung ${version} installiert – VS Code neu laden, um sie zu verwenden.`, 'Neu laden');
    if (neu) vscode.commands.executeCommand('workbench.action.reloadWindow');
  } catch (e) {
    if (vonHand) fehler(new Error(`Keine Update-Prüfung möglich: ${e.message}`));
  }
}

// --- Hilfen ------------------------------------------------------------------

async function mitFortschritt(titel, arbeit) {
  ausgabe.show(true);
  ausgabe.appendLine(`\n▸ ${titel}`);
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: titel }, arbeit);
}

function fehler(e) {
  ausgabe.appendLine(`✘ ${e.message}`);
  vscode.window.showErrorMessage(e.message.split('\n')[0]);
}

async function umgebungWaehlen(name) {
  const liste = (konfig().get('umgebungen') || []).filter((x) => x && x.kunde);
  if (name === undefined) {
    const w = await vscode.window.showQuickPick([
      ...liste.map((x) => ({ label: x.kunde, description: (x.server || []).map((v) => `${s.STUFEN_NAME[v.stufe] || v.stufe}: ${v.ssh || 'diese Maschine'}`).join(' · '), name: x.kunde })),
      { label: 'Eigene Serverliste', description: 'ohne Umgebung, wie bisher', name: null },
    ], { title: 'Mit welcher Umgebung arbeiten?' });
    if (!w) return;
    name = w.name;
  }
  await kontext.globalState.update('kieselsteinTool.aktiveUmgebung', name || undefined);
  if (baum) baum.title = 'Tools';
  ansicht.neuLaden();
  await aktualisieren();
}

let abfrage = 0;

async function aktualisieren() {
  // Nur die jüngste Abfrage darf die Leiste schreiben – sonst überschreibt eine langsame
  // Antwort der vorigen Umgebung die der gerade gewählten.
  const nr = ++abfrage;
  const erste = s.ersteStufe(serverListe());
  if (!erste) {
    leiste.text = '$(server) Kieselstein: Umgebung eintragen';
    leiste.command = 'kieselsteinTool.umgebungen';
    return;
  }
  const st = await s.stand(erste);
  if (nr !== abfrage) return;
  const laeuft = (st.tools || []).filter((a) => a.zustand === 'läuft').length;
  const u = aktiveUmgebung();
  leiste.text = `$(server) ${u ? `${u.kunde} · ` : ''}${s.STUFEN_NAME[erste.stufe]} · ${st.installiert ? `${laeuft}/${st.tools.length} Tools` : 'Toolbox fehlt'}`;
  leiste.tooltip = `Tools werden nach ${s.STUFEN_NAME[erste.stufe]} geladen (${erste.adresse})`;
  leiste.command = 'kieselsteinTool.umgebungWaehlen';
}

function activate(k) {
  kontext = k;
  ausgabe = vscode.window.createOutputChannel('Kieselstein Tools');
  leiste = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  leiste.show();
  ansicht = new Serveransicht();
  liveLeiste = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  liveLeiste.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  k.subscriptions.push(liveLeiste, { dispose: () => liveBeobachter?.dispose() });
  // Seitenleiste: alle Tools, je Zeile wo sie in der aktiven Umgebung laufen; Klick öffnet die Detailseite
  const liste = new ToolListe({
    umgebung: () => {
      const u = aktiveUmgebung();
      return u ? { kunde: u.kunde, server: s.kette(serverListe()) } : (serverListe().length ? { kunde: 'Eigene Serverliste', server: s.kette(serverListe()) } : null);
    },
    projekte: () => (umgebungenRef ? umgebungenRef.projekteJetzt() : []),
    umgebungen: () => (umgebungenRef ? umgebungenRef.umgebungen().filter((x) => !x.ausServerliste) : []),
  });
  const neuLadenAlt = ansicht.neuLaden.bind(ansicht);
  ansicht.neuLaden = () => { neuLadenAlt(); liste.neuLaden(); };
  baum = vscode.window.createTreeView('kieselsteinTool.server', { treeDataProvider: liste });
  baum.title = 'Tools';
  baum.onDidChangeVisibility((e) => { if (e.visible) ansicht.neuLaden(); });
  k.subscriptions.push(baum);
  einstellungenUmziehen().catch((e) => ausgabe.appendLine(`Einstellungen umziehen: ${e.message}`)).finally(() => aktualisieren().catch(() => {}));
  const takt = setInterval(() => aktualisieren().catch(() => {}), 15000);
  const detail = new ToolDetail(vscode, {
    umgebungen: () => umgebungen.umgebungen(),
    aktiv: () => aktiveUmgebung()?.kunde || null,
    projekte: () => umgebungen.projekteJetzt(),
    toolboxLokal: () => s.paket(k.extensionPath, (vscode.workspace.workspaceFolders || []).map((x) => x.uri.fsPath)
      .find((o) => require('node:fs').existsSync(path.join(o, 'toolbox'))) || null),
    projektOeffnen: (name) => umgebungen.projektOeffnen(name),
    uebersicht: (kunde) => { umgebungen.aktiv = kunde; umgebungen.oeffnen(); },
  });
  const umgebungen = umgebungenRef = new UmgebungenPanel(k, {
    ausgabe, konfig, serverListe: eigeneServer,
    aktiv: () => aktiveUmgebung()?.kunde || null,
    aktivSetzen: (name) => umgebungWaehlen(name),
    toolAnlegen: (ordner) => toolAnlegen(ordner),
    // im Basiskit-Repo selbst: das frisch gebaute Paket aus build/paket
    basiskitWurzel: () => (vscode.workspace.workspaceFolders || []).map((x) => x.uri.fsPath)
      .find((o) => require('node:fs').existsSync(path.join(o, 'toolbox'))) || null,
  });

  const befehle = {
    'kieselsteinTool.serverEintragen': serverEintragen,
    'kieselsteinTool.serverEntfernen': serverEntfernen,
    'kieselsteinTool.serverBearbeiten': serverBearbeiten,
    'kieselsteinTool.basiskitEinrichten': basiskitEinrichten,
    'kieselsteinTool.serverStarten': serverStarten,
    'kieselsteinTool.serverAnhalten': serverAnhalten,
    'kieselsteinTool.toolboxOeffnen': toolboxOeffnen,
    'kieselsteinTool.verwaltungOeffnen': verwaltungOeffnen,
    'kieselsteinTool.ansichtNeuLaden': () => ansicht.neuLaden(),
    'kieselsteinTool.anlegen': toolAnlegen,
    'kieselsteinTool.inDenTest': inErsteStufe,
    'kieselsteinTool.testen': testen,
    'kieselsteinTool.oeffnen': oeffnen,
    'kieselsteinTool.fassade': fassadeNachschlagen,
    'kieselsteinTool.updatePruefen': () => updatePruefen(true),
    'kieselsteinTool.liveStarten': liveStarten,
    'kieselsteinTool.liveBeenden': liveBeenden,
    'kieselsteinTool.bibliothekenHolen': bibliothekenHolen,
    'kieselsteinTool.basisAktualisieren': basisAktualisieren,
    'kieselsteinTool.umgebungen': () => umgebungen.oeffnen(),
    'kieselsteinTool.umgebungWaehlen': () => umgebungWaehlen(),
    'kieselsteinTool.umgebungAktivieren': async (name) => {
      if (aktiveUmgebung()?.kunde !== name) await umgebungWaehlen(name);
      umgebungen.aktiv = name;
      umgebungen.meldungen = [];
      umgebungen.oeffnen();
    },
    'kieselsteinTool.umgebungNeu': () => { umgebungen.oeffnen(); return umgebungen.nachricht({ tun: 'eintragen' }); },
    'kieselsteinTool.toolDazu': () => { umgebungen.oeffnen(); return umgebungen.nachricht({ tun: 'toolDazu' }); },
    'kieselsteinTool.toolDetail': (name) => detail.oeffnen(name),
    'kieselsteinTool.projektOeffnen': (name) => umgebungen.projektOeffnen(typeof name === 'string' ? name : name?.tool?.name || name?.p?.name),
  };
  for (const [id, f] of Object.entries(befehle)) k.subscriptions.push(vscode.commands.registerCommand(id, f));
  k.subscriptions.push(ausgabe, leiste, { dispose: () => clearInterval(takt) },
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('kieselsteinTool')) { ansicht.neuLaden(); aktualisieren(); } }));

  setTimeout(() => updatePruefen(false), 10000);
  setTimeout(() => liveWiederfinden().catch(() => {}), 3000);
  setTimeout(() => projektPruefen().catch(() => {}), 2000);

  // Für automatische Tests: dieselben Bausteine, ohne Eingabefelder
  return { umgebungen, server: s, werkzeug: w, formular: f, projektAnlegen, live: () => live, liveStarten, liveBeenden, ansicht, serverListe, serverSpeichern, basiskitEinrichten, inErsteStufe, schluessel, neuer, githubRepo };
}

function deactivate() {}

module.exports = { activate, deactivate };
