'use strict';
/*
 * Seitenleiste: oben die Umgebungen (die aktive mit Haken, Klick wechselt und öffnet die Übersicht),
 * darunter die Tools der aktiven Umgebung – je Zeile kurz, auf welchem Server es läuft. Ein Klick
 * auf ein Tool öffnet die Detailseite. Der Stand kommt von den Servern; nach „Neu laden" oder einem
 * Wechsel der Umgebung frisch. Gepflegt wird nichts hier, sondern in der Übersicht.
 */
const vscode = require('vscode');
const s = require('./server');
const u = require('./umgebungen');

const KURZ = { entwicklung: 'E', test: 'T', produktion: 'P' };

class ToolListe {
  /** @param h { umgebung(): {kunde, server} | null, umgebungen(): [{kunde}], projekte(): [...] } */
  constructor(h) {
    this.h = h;
    this.aenderung = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.aenderung.event;
    this.zustaende = null; // Promise<Map stufe → zustand>
  }

  neuLaden() {
    this.zustaende = null;
    this.aenderung.fire();
  }

  laden() {
    if (!this.zustaende) {
      const um = this.h.umgebung();
      this.zustaende = (async () => {
        const m = new Map();
        if (um) await Promise.all(um.server.map(async (srv) => m.set(srv.stufe, await u.zustand(srv))));
        return m;
      })();
    }
    return this.zustaende;
  }

  async getChildren(knoten) {
    if (!knoten) {
      const alle = this.h.umgebungen ? this.h.umgebungen() : [];
      if (!alle.length) return []; // dann zeigt VS Code den Willkommenstext
      return [{ art: 'gruppe', was: 'umgebungen' }, { art: 'gruppe', was: 'tools' }];
    }
    if (knoten.art === 'gruppe' && knoten.was === 'umgebungen') {
      const aktiv = this.h.umgebung()?.kunde;
      return [...this.h.umgebungen().map((x) => ({ art: 'umgebung', kunde: x.kunde, aktiv: x.kunde === aktiv, server: x.server })), { art: 'neu', was: 'umgebung' }];
    }
    if (knoten.art !== 'gruppe') return [];
    const um = this.h.umgebung();
    if (!um) return [];
    const z = await this.laden();
    const projekte = this.h.projekte();
    const namen = new Set(projekte.map((p) => p.name));
    for (const st of z.values()) for (const n of Object.keys(st.tools || {})) if (n !== 'toolbox') namen.add(n);
    const liste = [{ name: 'toolbox', toolbox: true }, ...[...namen].sort().map((name) => ({ name }))];
    return [...liste.map((a) => ({ ...a, art: 'tool', projekt: projekte.find((p) => p.name === a.name) || null, umgebung: um, zustaende: z })), { art: 'neu', was: 'tool' }];
  }

  getTreeItem(a) {
    if (a.art === 'gruppe') {
      const um = this.h.umgebung();
      const t = new vscode.TreeItem(a.was === 'umgebungen' ? 'Umgebungen' : `Tools${um ? ` von ${um.kunde}` : ''}`, vscode.TreeItemCollapsibleState.Expanded);
      t.contextValue = `gruppe-${a.was}`;
      return t;
    }
    if (a.art === 'umgebung') {
      const t = new vscode.TreeItem(a.kunde, vscode.TreeItemCollapsibleState.None);
      t.description = a.aktiv ? 'aktiv' : '';
      t.iconPath = new vscode.ThemeIcon(a.aktiv ? 'pass-filled' : 'circle-large-outline', a.aktiv ? new vscode.ThemeColor('testing.iconPassed') : undefined);
      t.tooltip = `${a.kunde}: ${(a.server || []).map((v) => `${s.STUFEN_NAME[v.stufe]} ${v.ssh || 'diese Maschine'}`).join(' · ')}\nKlick: ${a.aktiv ? 'Übersicht öffnen' : 'zu dieser Umgebung wechseln'}`;
      t.command = { command: 'kieselsteinTool.umgebungAktivieren', title: 'Umgebung wählen', arguments: [a.kunde] };
      t.contextValue = 'umgebung';
      return t;
    }
    if (a.art === 'neu') {
      const t = new vscode.TreeItem(a.was === 'tool' ? 'Tool aus ZIP holen …' : 'Neue Umgebung …', vscode.TreeItemCollapsibleState.None);
      t.iconPath = new vscode.ThemeIcon('add');
      t.command = { command: a.was === 'tool' ? 'kieselsteinTool.toolDazu' : 'kieselsteinTool.umgebungNeu', title: t.label };
      t.contextValue = 'neu';
      return t;
    }
    const t = new vscode.TreeItem(a.toolbox ? 'Toolbox' : a.name, vscode.TreeItemCollapsibleState.None);
    const teile = [];
    const lokalGibts = a.umgebung && !a.umgebung.server.some((x) => x.stufe === 'entwicklung');
    if (lokalGibts && !a.toolbox) teile.push(a.projekt ? 'E ✓' : 'E –');
    let fehler = false;
    let irgendwo = Boolean(a.projekt);
    for (const srv of a.umgebung ? a.umgebung.server : []) {
      const z = a.zustaende.get(srv.stufe);
      const x = z && z.erreichbar ? z.tools[a.name] : null;
      let zeichen = '–';
      if (!z || !z.erreichbar) zeichen = '?';
      else if (x && x.zustand === 'laeuft') { zeichen = '✓'; irgendwo = true; }
      else if (x && x.zustand === 'fehler') { zeichen = '✗'; fehler = true; irgendwo = true; }
      else if (x) { zeichen = '…'; irgendwo = true; }
      teile.push(`${KURZ[srv.stufe]} ${zeichen}`);
    }
    t.description = teile.join('  ');
    t.tooltip = `${a.toolbox ? 'Toolbox (Basiskit)' : a.name}${a.umgebung ? ` in ${a.umgebung.kunde}` : ''}\n`
      + `${lokalGibts && !a.toolbox ? 'E = Entwicklung (lokal), ' : ''}T = Test, P = Produktion\n✓ läuft · ✗ Fehler · – nicht da · ? Server nicht erreichbar\nKlick öffnet die Detailseite`;
    t.iconPath = new vscode.ThemeIcon(a.toolbox ? 'server-environment' : fehler ? 'error' : irgendwo ? 'package' : 'circle-outline',
      fehler ? new vscode.ThemeColor('errorForeground') : undefined);
    t.command = { command: 'kieselsteinTool.toolDetail', title: 'Details', arguments: [a.name] };
    t.contextValue = a.projekt ? 'tool-projekt' : 'tool';
    return t;
  }
}

module.exports = { ToolListe, KURZ };
