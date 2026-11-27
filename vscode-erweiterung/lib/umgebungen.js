'use strict';
/*
 * Umgebungen: je Kunde seine Kette aus Test und Produktion (auf Wunsch Entwicklung),
 * dazu die Tool-Projekte auf dieser Maschine („Lokal").
 *
 * Grundsatz: Die Erweiterung schaut nur hin und bringt Pakete. Sie stellt an
 * einer Umgebung nichts um – keine Datenbank, keine Kieselstein-Version, kein
 * Mitglied. Was angezeigt wird, kommt bei jedem Laden frisch vom Server.
 *
 * Ein Paket erkennt man an der Kennung, die der Bau in tool.properties schreibt
 * (version, commit). Fehlt sie (ältere Pakete), zählt nur die Prüfsumme der Datei.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const s = require('./server');

const STUFEN = s.STUFEN;
const NAME = s.STUFEN_NAME;

// ---------------------------------------------------------------- Server

/** Ein Befehl für den ganzen Zustand eines Servers, in Zeilen „art=feld|feld|…". */
function zustandsBefehl(server) {
  const ks = server.kieselstein.replace(/\/$/, '');
  const a = `${ks}/tools`;
  return `A=${s.q(a)}
if [ ! -d "$A" ] && [ -d ${s.q(ks + '/addons')} ]; then A=${s.q(ks + '/addons')}; echo alt=ja; fi
if [ ! -d "$A" ]; then echo "basiskit="; exit 0; fi
echo "basiskit=$(cat "$A/config/basiskit-version" 2>/dev/null)"
echo "stufe=$(sed -n 's/^STUFE=//p' "$A/config/tool-server.conf" 2>/dev/null | tail -1)"
echo "kieselstein=$(cat ${s.q(ks + '/dist/VERSION.txt')} 2>/dev/null | head -1)"
if pgrep -f -- "-Dkieselstein.tools.dir=$A " >/dev/null 2>&1; then echo laeuft=ja; else echo laeuft=nein; fi
props() {
  if command -v unzip >/dev/null 2>&1; then unzip -p "$1" WEB-INF/classes/tool.properties 2>/dev/null || unzip -p "$1" WEB-INF/classes/addon.properties 2>/dev/null
  elif command -v python3 >/dev/null 2>&1; then python3 -c 'import sys,zipfile
z=zipfile.ZipFile(sys.argv[1]); n=[x for x in ("WEB-INF/classes/tool.properties","WEB-INF/classes/addon.properties") if x in z.namelist()]
try: sys.stdout.write(z.read(n[0]).decode("utf-8","replace"))
except Exception: pass' "$1"
  fi
}
for w in "$A"/deployments/*.war; do
  [ -e "$w" ] || continue
  n=$(basename "$w" .war); z=startet
  [ -e "$w.deployed" ] && z=laeuft
  [ -e "$w.failed" ] && z=fehler
  { [ -e "$w.skipdeploy" ] || [ -e "$w.undeployed" ]; } && z=abgeschaltet
  if [ -d "$w" ]; then echo "tool=$n|live|||||"; continue; fi
  p=$(props "$w")
  v=$(printf '%s\\n' "$p" | sed -n 's/^version=//p' | tr -d '\\r' | head -1)
  c=$(printf '%s\\n' "$p" | sed -n 's/^commit=//p' | tr -d '\\r' | head -1)
  echo "tool=$n|$z|$(sha256sum "$w" | cut -c1-12)|$v|$c|$(date -r "$w" +%s)"
done
for w in "$A"/archiv/*; do
  [ -f "$w" ] || continue
  case "$(basename "$w")" in *.war*) ;; *) continue ;; esac
  p=$(props "$w")
  v=$(printf '%s\\n' "$p" | sed -n 's/^version=//p' | tr -d '\\r' | head -1)
  c=$(printf '%s\\n' "$p" | sed -n 's/^commit=//p' | tr -d '\\r' | head -1)
  echo "archiv=$(basename "$w")|$(date -r "$w" +%s)|$v|$c|$(sha256sum "$w" | cut -c1-12)"
done
echo ende=ja`;
}

/** Zeilen aus {@link zustandsBefehl} lesen. Reine Funktion – hat Tests. */
function zustandLesen(text) {
  const z = { basiskit: null, stufe: null, kieselstein: null, laeuft: false, tools: {}, archiv: [], vollstaendig: false };
  for (const zeile of String(text).split('\n')) {
    const i = zeile.indexOf('=');
    if (i < 0) continue;
    const k = zeile.slice(0, i).trim();
    const v = zeile.slice(i + 1).trim();
    if (k === 'tool') {
      const [roh, zustand, sha, version, commit, zeit] = v.split('|');
      const name = roh === 'zentrale' ? 'toolbox' : roh; // vor Basiskit 0.3 hieß die Toolbox zentrale
      z.tools[name] = { name, zustand, sha: sha || '', version: version || '', commit: commit || '', zeit: zeit ? Number(zeit) * 1000 : null };
    } else if (k === 'archiv') {
      const [datei, zeit, version, commit, sha] = v.split('|');
      const name = datei.replace(/\.war.*$/, '');
      z.archiv.push({ datei, name, zeit: Number(zeit) * 1000, version: version || '', commit: commit || '', sha: sha || '' });
    } else if (k === 'basiskit') z.basiskit = v || null;
    else if (k === 'stufe') z.stufe = v || null;
    else if (k === 'kieselstein') z.kieselstein = v || null;
    else if (k === 'laeuft') z.laeuft = v === 'ja';
    else if (k === 'ende') z.vollstaendig = true;
    else if (k === 'alt') z.alt = v === 'ja';
  }
  z.archiv.sort((a, b) => b.zeit - a.zeit);
  return z;
}

/** Den Zustand eines Servers holen – nie gecacht, immer vom Server. */
async function zustand(server) {
  const beginn = Date.now();
  let r;
  try {
    r = await s.ausfuehren(server, zustandsBefehl(server));
  } catch (e) {
    return { erreichbar: false, fehler: e.message, tools: {}, archiv: [], geprueft: Date.now() };
  }
  const z = zustandLesen(r.aus);
  if (r.code !== 0 || !z.vollstaendig) {
    return { erreichbar: false, fehler: r.aus.trim().split('\n').pop() || `Befehl endete mit ${r.code}`, tools: {}, archiv: [], geprueft: Date.now() };
  }
  return { ...z, erreichbar: true, installiert: Boolean(z.basiskit), dauer: Date.now() - beginn, geprueft: Date.now() };
}

// ---------------------------------------------------------------- Lokal

function git(ordner, ...args) {
  try {
    return execFileSync('git', ['-C', ordner, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Ein Tool-Projekt: Ordner mit src/main/resources/tool.properties und build.gradle. */
function istProjekt(ordner) {
  return fs.existsSync(path.join(ordner, 'src/main/resources/tool.properties')) && fs.existsSync(path.join(ordner, 'build.gradle'));
}

/** Die Projekte in den genannten Ordnern und eine Ebene darunter. */
function projekteFinden(ordnerListe) {
  const gefunden = new Map();
  for (const o of ordnerListe) {
    if (!o || !fs.existsSync(o)) continue;
    const kandidaten = [o];
    try {
      for (const d of fs.readdirSync(o, { withFileTypes: true })) {
        if (d.name.startsWith('.')) continue;
        const k = path.join(o, d.name);
        // auch verknüpfte Ordner (z. B. ein Repo, das woanders liegt)
        if (d.isDirectory() || (d.isSymbolicLink() && fs.statSync(k, { throwIfNoEntry: false })?.isDirectory())) kandidaten.push(k);
      }
    } catch { /* nicht lesbar */ }
    for (const k of kandidaten) {
      if (!istProjekt(k)) continue;
      const p = projekt(k);
      if (p && !gefunden.has(p.name)) gefunden.set(p.name, p);
    }
  }
  return [...gefunden.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Name des Pakets (archiveFileName), Version und Git-Stand eines Projekts. */
function projekt(ordner) {
  const gradle = fs.readFileSync(path.join(ordner, 'build.gradle'), 'utf8');
  const datei = (gradle.match(/archiveFileName\s*=\s*['"]([^'"]+\.war)['"]/) || [])[1];
  // die Vorlage für neue Tools ist kein Tool; die Toolbox kommt mit dem Basiskit, nicht als Projekt
  if (!datei || datei.includes('__') || datei === 'toolbox.war') return null;
  const version = (gradle.match(/^version\s*=\s*['"]([^'"]+)['"]/m) || [])[1] || '';
  const commit = git(ordner, 'rev-parse', '--short=7', 'HEAD') || ''; // ohne Git oder ohne Commit: leer
  const mitGit = git(ordner, 'rev-parse', '--git-dir') !== null;
  const geaendert = Boolean(git(ordner, 'status', '--porcelain', '--untracked-files=no'));
  const log = (git(ordner, 'log', '-20', '--format=%h|%ct|%s') || '').split('\n').filter(Boolean).map((l) => {
    const [h, t, ...rest] = l.split('|');
    return { commit: h, zeit: Number(t) * 1000, text: rest.join('|') };
  });
  // Aus einem ZIP geholt (ohne Git): Herkunft und Prüfsumme beim Entpacken, „geändert" = Dateien seither anders
  const herkunft = mitGit ? null : herkunftLesen(ordner);
  const zipGeaendert = Boolean(herkunft && herkunft.pruefsumme && herkunft.pruefsumme !== pruefsumme(ordner));
  return {
    name: datei.replace(/\.war$/, ''), datei, ordner, version, commit, geaendert: mitGit ? geaendert : zipGeaendert, log, mitGit, herkunft,
    kennung: gradle.includes('commit:'), // schreibt der Bau den Commit ins Paket?
  };
}

/**
 * Wie steht ein Server-Commit zum lokalen Stand? gleich, aelter (im Verlauf vor HEAD), neuer
 * (HEAD liegt davor), anders (abgezweigt) oder unbekannt (nicht in diesem Repo, oder ohne Kennung).
 */
function vergleich(p, commit, version) {
  // ohne Git (aus einem ZIP): nur die Versionsnummer zählt
  if (p && p.mitGit === false) {
    if (!version || !p.version) return 'unbekannt';
    const v = versionVergleich(version, p.version);
    if (v === 0) return p.geaendert ? 'aehnlich' : 'gleich';
    return v < 0 ? 'aelter' : 'neuer';
  }
  if (!p || !p.commit || !commit) return 'unbekannt';
  const c = commit.replace(/\+$/, '');
  const dreckig = commit.endsWith('+');
  if (p.commit.startsWith(c) || c.startsWith(p.commit)) return dreckig || p.geaendert ? 'aehnlich' : 'gleich';
  if (git(p.ordner, 'cat-file', '-e', `${c}^{commit}`) === null) return 'unbekannt';
  const vor = (a, b) => {
    try { execFileSync('git', ['-C', p.ordner, 'merge-base', '--is-ancestor', a, b], { stdio: 'ignore' }); return true; } catch { return false; }
  };
  if (vor(c, 'HEAD')) return 'aelter';
  if (vor('HEAD', c)) return 'neuer';
  return 'anders';
}

/** 1.2.10 gegen 1.2.9: -1, 0, 1 (Ziffernfolgen als Zahlen, Rest als Text). */
function versionVergleich(a, b) {
  const t = (v) => String(v).split(/[.\-+]/);
  const x = t(a);
  const y = t(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? '0';
    const q = y[i] ?? '0';
    const n = /^\d+$/.test(p) && /^\d+$/.test(q) ? Number(p) - Number(q) : p.localeCompare(q);
    if (n) return n < 0 ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------- Tools aus einem ZIP

const HERKUNFT = '.kieselstein-tool.json';
const OHNE = new Set(['build', '.gradle', '.kieselstein-client', '.git', HERKUNFT, '.idea', '.vscode', 'node_modules']);

/** Prüfsumme über alle Quelldateien (ohne Bau, Bibliotheken, Herkunft) – erkennt eigene Änderungen. */
function pruefsumme(ordner) {
  const h = crypto.createHash('sha256');
  const gehen = (o, rel) => {
    for (const d of fs.readdirSync(o, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!rel && OHNE.has(d.name)) continue;
      const voll = path.join(o, d.name);
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) gehen(voll, r);
      else if (d.isFile()) { h.update(r); h.update('\0'); h.update(fs.readFileSync(voll)); h.update('\0'); }
    }
  };
  gehen(ordner, '');
  return h.digest('hex').slice(0, 16);
}

function herkunftLesen(ordner) {
  try { return JSON.parse(fs.readFileSync(path.join(ordner, HERKUNFT), 'utf8')); } catch { return null; }
}

/** Den Projektordner in einem entpackten ZIP finden: oben oder eine Ebene darunter (GitLab: name-main-<sha>/). */
function projektImZip(wurzel) {
  if (istProjekt(wurzel)) return wurzel;
  const unten = fs.readdirSync(wurzel, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('__MACOSX')).map((d) => path.join(wurzel, d.name));
  return unten.find(istProjekt) || null;
}

/**
 * Ein Tool aus einem ZIP (etwa „Download → zip" in GitLab) in den Ordner der Umgebung legen.
 * Gibt es das Tool dort schon, wandert der bisherige Ordner nach .alt/<name>-<zeit> – nichts geht verloren;
 * die Kieselstein-Bibliotheken des alten Ordners werden übernommen. Ein Git-Repo wird nie ersetzt.
 * @returns { name, ordner, version, vorher: { version, alt } | null }
 */
function zipEntpacken(zip, zielOrdner, { jetzt = new Date() } = {}) {
  if (!fs.existsSync(zip)) throw new Error(`${zip} gibt es nicht.`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-zip-'));
  try {
    try {
      execFileSync('unzip', ['-q', zip, '-d', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      throw new Error(`${path.basename(zip)} lässt sich nicht entpacken – ist es ein ZIP? ${String(e.stderr || '').trim()}`);
    }
    const quelle = projektImZip(tmp);
    if (!quelle) throw new Error(`In ${path.basename(zip)} steckt kein Kieselstein-Tool (build.gradle und src/main/resources/tool.properties fehlen).`);
    const p = projekt(quelle);
    if (!p) throw new Error(`${path.basename(zip)} ist die Vorlage oder die Toolbox, kein Tool.`);
    const commit = (/-([0-9a-f]{40})$/.exec(path.basename(quelle)) || [])[1] || '';
    fs.mkdirSync(zielOrdner, { recursive: true });
    const ziel = path.join(zielOrdner, p.name);
    let vorher = null;
    if (fs.existsSync(ziel)) {
      const real = fs.realpathSync(ziel);
      if (fs.existsSync(path.join(real, '.git'))) throw new Error(`${p.name} ist in diesem Ordner ein Git-Projekt (${real}) – das ersetzt ein ZIP nicht. Dort mit Git aktualisieren.`);
      const altVersion = istProjekt(ziel) ? projekt(ziel)?.version : null;
      const marke = jetzt.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      const alt = path.join(zielOrdner, '.alt', `${p.name}-${altVersion || 'alt'}-${marke}`);
      fs.mkdirSync(path.dirname(alt), { recursive: true });
      fs.renameSync(ziel, alt);
      vorher = { version: altVersion, alt };
    }
    fs.cpSync(quelle, ziel, { recursive: true });
    // gradlew muss ausführbar bleiben (manche ZIP-Werkzeuge verlieren das Recht)
    const gw = path.join(ziel, 'gradlew');
    if (fs.existsSync(gw)) fs.chmodSync(gw, 0o755);
    if (vorher && fs.existsSync(path.join(vorher.alt, '.kieselstein-client'))) {
      fs.cpSync(path.join(vorher.alt, '.kieselstein-client'), path.join(ziel, '.kieselstein-client'), { recursive: true });
    }
    fs.writeFileSync(path.join(ziel, HERKUNFT), JSON.stringify({
      zip: path.basename(zip), commit: commit.slice(0, 7), geholt: jetzt.toISOString(), version: p.version, pruefsumme: pruefsumme(ziel),
    }, null, 2) + '\n');
    return { name: p.name, ordner: ziel, version: p.version, vorher };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Wie viele Commits liegt c hinter HEAD? */
function abstand(p, commit) {
  const c = (commit || '').replace(/\+$/, '');
  const n = git(p.ordner, 'rev-list', '--count', `${c}..HEAD`);
  return n === null ? null : Number(n);
}

// ---------------------------------------------------------------- Bauen, holen, installieren

function lauf(befehl, args, ordner, melde, umgebung, signal) {
  return new Promise((fertig, scheitern) => {
    if (signal?.aborted) return scheitern(s.abbruch('Abgebrochen.'));
    const p = spawn(befehl, args, { cwd: ordner, env: { ...process.env, ...umgebung } });
    const stopp = () => p.kill('SIGTERM');
    signal?.addEventListener('abort', stopp, { once: true });
    let aus = '';
    const lies = (b) => { const t = b.toString(); aus += t; t.split(/\r?\n/).filter(Boolean).forEach((z) => melde(z)); };
    p.stdout.on('data', lies);
    p.stderr.on('data', lies);
    p.on('error', scheitern);
    p.on('close', (code) => {
      signal?.removeEventListener('abort', stopp);
      if (signal?.aborted) return scheitern(s.abbruch('Bau abgebrochen.'));
      return code === 0 ? fertig(aus) : scheitern(new Error(`${befehl} ${args.join(' ')} endete mit ${code}:\n${aus.split('\n').slice(-12).join('\n')}`));
    });
  });
}

/**
 * Ein Paket bauen: der aktuelle Stand im Ordner, oder ein bestimmter Commit in einem
 * eigenen Arbeitsordner (git worktree) – der Ordner des Projekts bleibt unberührt.
 * Liefert den Pfad der WAR-Datei (Kopie unter /tmp).
 */
async function bauen(p, commit, { melde = () => {}, umgebung = {}, signal } = {}) {
  const ziel = fs.mkdtempSync(path.join(os.tmpdir(), `ks-paket-${p.name}-`));
  let ordner = p.ordner;
  let arbeitsordner = null;
  if (commit && !p.commit.startsWith(commit) && !commit.startsWith(p.commit)) {
    arbeitsordner = path.join(ziel, 'quelle');
    melde(`${p.name}: Stand ${commit} in eigenem Arbeitsordner auschecken …`);
    await lauf('git', ['-C', p.ordner, 'worktree', 'add', '--detach', arbeitsordner, commit], p.ordner, melde);
    for (const n of ['.kieselstein-client', 'basiskit']) {
      const q = path.join(p.ordner, n);
      if (fs.existsSync(q) && !fs.existsSync(path.join(arbeitsordner, n))) fs.symlinkSync(q, path.join(arbeitsordner, n));
    }
    ordner = arbeitsordner;
  }
  try {
    melde(`${p.name}: bauen (${commit || p.commit || p.version}${!commit && p.geaendert ? ' mit lokalen Änderungen' : ''}) …`);
    await lauf('./gradlew', ['war', '-q', '--console=plain'], ordner, melde, umgebung, signal);
    const war = path.join(ordner, 'build', 'libs', p.datei);
    if (!fs.existsSync(war)) throw new Error(`Nach dem Bau fehlt ${war}`);
    const kopie = path.join(ziel, p.datei);
    fs.copyFileSync(war, kopie);
    return kopie;
  } finally {
    if (arbeitsordner) await lauf('git', ['-C', p.ordner, 'worktree', 'remove', '--force', arbeitsordner], p.ordner, () => {}).catch(() => {});
  }
}

/** Ein Paket vom Server holen: aus deployments/ (laufend) oder aus archiv/<datei>. */
async function holen(server, quelle, { melde = () => {}, signal } = {}) {
  const a = `${server.kieselstein.replace(/\/$/, '')}/tools`;
  const entfernt = `${a}/${quelle}`;
  const ziel = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-geholt-'));
  const name = path.basename(quelle).replace(/(\.war).*$/, '$1');
  const lokal = path.join(ziel, name);
  melde(`${NAME[server.stufe]}: ${quelle} holen …`);
  if (!server.ssh) {
    fs.copyFileSync(entfernt, lokal);
    return lokal;
  }
  await new Promise((fertig, scheitern) => {
    const p = spawn('scp', ['-q', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', `${server.ssh}:${entfernt}`, lokal]);
    let f = '';
    const stopp = () => p.kill('SIGTERM');
    signal?.addEventListener('abort', stopp, { once: true });
    p.stderr.on('data', (b) => { f += b; });
    p.on('error', scheitern);
    p.on('close', (code) => {
      signal?.removeEventListener('abort', stopp);
      if (signal?.aborted) return scheitern(s.abbruch('Holen abgebrochen.'));
      return code === 0 ? fertig() : scheitern(new Error(`Holen gescheitert: ${f.trim()}`));
    });
  });
  return lokal;
}

/**
 * Ein Paket auf einem Server installieren: das laufende zuerst ins Archiv
 * (archiv/<name>.war.vor-<anlass>-<zeit>), dann tauschen und warten, bis WildFly
 * es gestartet oder abgelehnt hat. Im Live-Modus (Ordner statt Datei) wird nichts getauscht.
 */
async function installieren(server, war, { anlass = 'tausch', sekunden = 180, melde = () => {}, signal } = {}) {
  const halt = (wann) => { if (signal?.aborted) throw s.abbruch(wann); };
  const a = `${server.kieselstein.replace(/\/$/, '')}/tools`;
  const d = `${a}/deployments`;
  const name = path.basename(war);
  const st = await zustand(server);
  if (!st.erreichbar) throw new Error(`${NAME[server.stufe]} ist nicht erreichbar: ${st.fehler}`);
  if (!st.installiert) throw new Error(`Auf ${NAME[server.stufe]} ist das Basiskit nicht eingerichtet.`);
  if (st.alt) throw new Error(`${NAME[server.stufe]} ist noch nicht auf Basiskit 0.3 umgezogen (Ordner addons statt tools) – erst umziehen.`);
  if (st.stufe && st.stufe !== server.stufe) {
    throw new Error(`Die Toolbox unter ${server.kieselstein} meldet sich als „${st.stufe}", eingetragen ist „${server.stufe}" – bitte die Umgebung prüfen.`);
  }
  if (st.tools[name.replace(/\.war$/, '')]?.zustand === 'live') throw new Error(`${name} läuft dort im Live-Modus – erst beenden.`);
  const marke = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{4})$/, '$1-$2');
  const sauber = String(anlass).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'tausch';
  halt(`Abgebrochen, auf ${NAME[server.stufe]} hat sich nichts geändert.`);
  melde(`${NAME[server.stufe]}: altes ${name} ins Archiv …`);
  await s.pflicht(server, `mkdir -p ${s.q(a + '/archiv')} && if [ -f ${s.q(d + '/' + name)} ]; then cp ${s.q(d + '/' + name)} ${s.q(`${a}/archiv/${name}.vor-${sauber}-${marke}`)}; fi`);
  melde(`${NAME[server.stufe]}: ${name} hochladen …`);
  try {
    await s.hochladen(server, war, `${d}/.${name}.neu`, signal);
    halt('x');
  } catch (e) {
    // halb hochgeladenes Paket weg – das laufende bleibt, wie es war
    await s.ausfuehren(server, `rm -f ${s.q(`${d}/.${name}.neu`)}`).catch(() => {});
    if (e.abbruch) throw s.abbruch(`Abgebrochen, auf ${NAME[server.stufe]} läuft weiter das bisherige ${name}.`);
    throw e;
  }
  // ab hier ist der Tausch nicht mehr aufzuhalten: kurzer Schritt, danach nur noch Warten
  await s.pflicht(server, `cd ${s.q(d)} && rm -f ${s.q(name)}.deployed ${s.q(name)}.failed ${s.q(name)}.skipdeploy ${s.q(name)}.undeployed `
    + `&& mv ${s.q('.' + name + '.neu')} ${s.q(name)} && touch ${s.q(name + '.dodeploy')}`);
  const beginn = Date.now();
  while (Date.now() - beginn < sekunden * 1000) {
    halt(`Warten abgebrochen. Das neue ${name} ist schon auf ${NAME[server.stufe]} und startet dort weiter – „Neu prüfen" zeigt, ob es läuft; das alte liegt im Archiv.`);
    const r = await s.ausfuehren(server, `cd ${s.q(d)}; if [ -e ${s.q(name + '.failed')} ]; then echo FEHLER; head -c 1500 ${s.q(name + '.failed')}; `
      + `elif [ -e ${s.q(name + '.deployed')} ] && [ ! -e ${s.q(name + '.dodeploy')} ] && [ ! -e ${s.q(name + '.isdeploying')} ]; then echo OK; else echo WARTEN; fi`);
    if (r.aus.startsWith('OK')) {
      melde(`${NAME[server.stufe]}: ${name} läuft (${Math.round((Date.now() - beginn) / 1000)} s)`);
      return;
    }
    if (r.aus.startsWith('FEHLER')) throw new Error(`${NAME[server.stufe]}: WildFly konnte ${name} nicht starten. Das alte Paket liegt im Archiv.\n${r.aus.slice(7)}`);
    await new Promise((x) => setTimeout(x, 1000));
  }
  throw new Error(`${NAME[server.stufe]}: ${name} ist nach ${sekunden} s noch nicht gestartet.`);
}

// ---------------------------------------------------------------- Einstellungen

/**
 * Die eingetragenen Umgebungen: [{ kunde, server: [{stufe, ssh, kieselstein, adresse, portVersatz}] }].
 * Gibt es noch keine, wird die bisherige Serverliste als eine Umgebung gezeigt.
 */
function umgebungenAus(eintraege, serverListe) {
  const liste = (Array.isArray(eintraege) ? eintraege : [])
    .filter((u) => u && u.kunde && Array.isArray(u.server))
    .map((u) => ({ kunde: String(u.kunde), ...(u.ordner ? { ordner: String(u.ordner) } : {}), server: s.kette(u.server.filter((x) => x && STUFEN.includes(x.stufe) && x.kieselstein)) }));
  if (!liste.length && Array.isArray(serverListe) && serverListe.length) liste.push({ kunde: 'Eigene Kette', server: s.kette(serverListe), ausServerliste: true });
  return liste;
}

/** Der Tool-Ordner einer Umgebung: eingetragen, sonst <basis>/<Name> (Vorgabe ~/Kieselstein-Tools/<Name>). */
function toolOrdner(umgebung, basis) {
  const heim = (x) => String(x).replace(/^~(?=\/|$)/, os.homedir());
  if (umgebung.ordner) return heim(umgebung.ordner);
  const name = String(umgebung.kunde).replace(/[\/\\:*?"<>|]+/g, '-').trim() || 'Umgebung';
  return path.join(heim(basis || '~/Kieselstein-Tools'), name);
}

module.exports = {
  zustandsBefehl, zustandLesen, zustand, projekteFinden, projekt, vergleich, versionVergleich, abstand, bauen, holen, installieren, umgebungenAus,
  zipEntpacken, pruefsumme, toolOrdner,
};
