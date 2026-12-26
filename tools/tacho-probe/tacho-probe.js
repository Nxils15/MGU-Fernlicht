'use strict';
/**
 * tacho-probe - startet den Cluster renderer mit einer anderen Einstellung fuer die Tacho-Ebene ("panel").
 *
 * Hintergrund: Solange eine App ueber den ganzen Tacho zeichnet, schaltet der Tacho BMWs rechtes Feld ab. Bekannt ist
 * das fuer Platz 0x203. Auf dem Platz des Abbiegepfeils (0x105, manche Autos 0x103) bleibt es an: am G05 bestaetigt von
 * SzymonStach19/m-logo-overlay, am F40 von Nils. Dafuer fehlt dort das M-Logo; ob ein anderer Platz oder eine andere
 * Klasse auch das stehen laesst, probiert die App Tacho Farben im Stand aus. Plaetze ausser 0x203 werden sofort
 * freigegeben, wenn nichts mehr gezeigt wird.
 *
 * Sicherheit:
 *  - nur die Werte aus ALLOWED, nichts sonst aus der Anfrage kommt in die Einstellung;
 *  - geaendert wird nur ein Zusatz in /run: nach einem Neustart der Headunit ist er weg;
 *  - meldet sich die App LEASE_MS lang nicht oder trennt sie sich, gilt wieder die normale Einstellung;
 *  - dauerhaft (STATE) nur nach { op: 'keep' }: dann setzt der Dienst den Wert bei jedem Start wieder.
 *
 * Eine Zeile JSON je Nachricht: { op: 'set', klass, slot } | { op: 'keep' } | { op: 'back' } (Versuch beenden, es gilt wieder
 * das Dauerhafte) | { op: 'reset' } | { op: 'state' }. Antwort: { ok, error, klass, slot, kept, want, v };
 * want: das Dauerhafte, auch wenn es beim Hochfahren noch nicht eingestellt werden konnte (dann wird es wiederholt)
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const { execFile } = require('child_process');

const UNIT = 'cluster-render.service', NAME = 'zz-tacho-probe.conf';
const RUN = process.env.PROBE_RUN || '/run/systemd/system', DIR = path.join(RUN, UNIT + '.d'), FILE = path.join(DIR, NAME);
const SOCKET = process.env.PROBE_SOCKET || '/run/tacho-probe/probe.sock', STATE = process.env.PROBE_STATE || '/var/opt/tacho-probe/state.json';
const SYSTEMCTL = process.env.PROBE_SYSTEMCTL || 'systemctl', LEASE_MS = Number(process.env.PROBE_LEASE) || 120000;
// Beim Hochfahren ist der Cluster renderer vielleicht noch nicht so weit: Pausen bis zum naechsten Versuch, zusammen etwa 10 min
const AGAIN = (process.env.PROBE_AGAIN || '3000,5000,10000,20000,30000,60000,60000,120000,120000,180000').split(',').map(Number);
const ALLOWED = { slot: ['0x203', '0x105', '0x103', '0x101', '0x102', '0x104', '0x220'], klass: [0, 1, 2, 4, 256, 512, 1024] };
// Fassung der Schnittstelle: 3 kennt 'back' und die Plaetze 0x101, 0x102, 0x104; 4 darf auf 0x101 und 0x102 vor BMWs Inhalt
const VER = 4;
// Hier liegt BMWs Abbiegepfeil oder staendig etwas anderes von BMW (0x101, 0x102): dort darf eine Ebene, die es ausdruecklich verlangt (contend 1), BMWs Inhalt nach hinten
// stellen. Tacho Farben verlangt es nur fuer den Pfeil und beim Ansehen im Stand, nie fuer den Gurt-Hinweis (cluster.js, _route).
const FRONT = ['0x105', '0x103', '0x101', '0x102'];
const log = (m) => console.log('tacho-probe: ' + m);

const ctl = (args) => new Promise((ok, no) => execFile(SYSTEMCTL, args, { timeout: 20000, maxBuffer: 1 << 20 }, (e, out, err) => (e ? no(new Error('systemctl ' + args[0] + ': ' + (String(err || '').trim() || e.message).slice(0, 160))) : ok(String(out)))));
/** Die Startzeile, die ohne unseren Zusatz gilt (Forks und eigene Zusaetze eingeschlossen). */
async function baseLine() {
    let own = false, line = '';
    (await ctl(['cat', UNIT])).split('\n').forEach((l) => {
        if (/^# \//.test(l)) own = l.indexOf(NAME) >= 0;
        const m = /^ExecStart=(.*)$/.exec(l);
        if (m && !own) line = m[1].trim();
    });
    if (!/^\/[^\n]*cluster-render/.test(line)) throw new Error('Cluster renderer nicht gefunden');
    return line;
}
let cur = { klass: 0, slot: '0x203' }, kept = false, lease = null, holder = null, chain = Promise.resolve();
const plain = (c) => c.klass === 0 && c.slot === '0x203';

async function put(c) {
    if (plain(c)) { try { fs.unlinkSync(FILE); } catch (e) { if (e.code !== 'ENOENT') throw e; } try { fs.rmdirSync(DIR); } catch (e) { /* noch andere Zusaetze oder nie angelegt */ } }
    else {
        const line = await baseLine();
        try { fs.mkdirSync(DIR); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        fs.writeFileSync(FILE + '.tmp', '[Service]\nExecStart=\nExecStart=' + line + ' -s panel_slot=' + c.slot + ' -s panel_content_class=' + c.klass + (c.slot !== '0x203' ? ' -s panel_linger_ms=0' : '') + (FRONT.indexOf(c.slot) >= 0 ? ' -s panel_take_over_stock=1' : '') + '\n'); fs.renameSync(FILE + '.tmp', FILE);
    }
    await ctl(['daemon-reload']);
    await ctl(['restart', UNIT]);
    cur = c; log('panel: Platz ' + c.slot + ', Klasse ' + c.klass);
}
const saved = () => { try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); return check(s) ? { klass: s.klass, slot: s.slot } : null; } catch (e) { return null; } };
const check = (m) => !!m && ALLOWED.klass.indexOf(m.klass) >= 0 && ALLOWED.slot.indexOf(m.slot) >= 0;
const NORMAL = { klass: 0, slot: '0x203' };
/** Zurueck auf das, was dauerhaft gilt. */
async function back(why) { clearTimeout(lease); lease = null; holder = null; const s = kept ? saved() || NORMAL : NORMAL; if (s.klass !== cur.klass || s.slot !== cur.slot) { log('zurueck (' + why + ')'); await put(s); } }
/** Schlaegt eine Einstellung fehl, sofort die normale. */
async function guarded(c) { try { await put(c); } catch (e) { log(e.message); if (!plain(c)) { try { await put(NORMAL); } catch (e2) { log(e2.message); } } throw e; } }

/** Das Dauerhafte nach dem Start einstellen, bis es klappt. Fehlt der Renderer noch, wird nichts angefasst. */
async function boot(i) {
    const s = kept && !holder ? saved() : null;
    if (!s || (s.klass === cur.klass && s.slot === cur.slot)) return;
    try { await baseLine(); await guarded(s); } catch (e) {
        log('Start, Versuch ' + (i + 1) + ': ' + e.message);
        if (i < AGAIN.length) setTimeout(() => queue(() => boot(i + 1)), AGAIN[i]);
    }
}

async function run(m, sock) {
    if (m.op === 'set') {
        if (!check(m)) throw new Error('nicht erlaubt');
        clearTimeout(lease); holder = sock;
        lease = setTimeout(() => queue(() => back('App meldet sich nicht')), LEASE_MS);
        await guarded({ klass: m.klass, slot: m.slot });
    } else if (m.op === 'keep') {
        if (holder !== sock) throw new Error('kein Versuch offen');
        clearTimeout(lease); lease = null; holder = null;
        try { fs.mkdirSync(path.dirname(STATE)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        fs.writeFileSync(STATE + '.tmp', JSON.stringify(cur)); fs.renameSync(STATE + '.tmp', STATE); kept = !plain(cur);
    } else if (m.op === 'back') {
        if (holder && holder !== sock) throw new Error('kein Versuch offen');
        await back('Versuch beendet');
    } else if (m.op === 'reset') {
        try { fs.unlinkSync(STATE); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        kept = false; await back('zurueckgesetzt');
    } else if (m.op !== 'state') throw new Error('unbekannt');
}
function queue(fn) { const p = chain.then(fn); chain = p.catch((e) => log(e.message)); return p; }

const server = net.createServer((s) => {
    let buf = '';
    s.setEncoding('utf8');
    const say = (error) => { if (!s.destroyed) s.write(JSON.stringify({ ok: !error, error: error || undefined, klass: cur.klass, slot: cur.slot, kept, want: (kept && saved()) || undefined, v: VER }) + '\n'); };
    s.on('data', (d) => {
        buf += d;
        if (buf.length > 4096) { s.destroy(); return; }
        const l = buf.split('\n'); buf = l.pop();
        l.filter(Boolean).forEach((x) => { let m; try { m = JSON.parse(x); } catch (e) { say('kein JSON'); return; } queue(() => run(m, s)).then(() => say(), (e) => say(e.message)); });
    });
    s.on('error', () => {});
    s.on('close', () => { if (holder === s) queue(() => (holder === s ? back('App getrennt') : null)); });
});
function gid() { try { const m = /^tm_oap_app:[^:]*:(\d+):/m.exec(fs.readFileSync('/etc/group', 'utf8')); return m ? Number(m[1]) : null; } catch (e) { return null; } }
function stop() { try { fs.unlinkSync(FILE); } catch (e) { /* nichts gesetzt */ } execFile(SYSTEMCTL, ['daemon-reload'], () => process.exit(0)); setTimeout(() => process.exit(0), 3000); }
process.on('SIGTERM', stop); process.on('SIGINT', stop);
try { fs.unlinkSync(SOCKET); } catch (e) { /* erster Start */ }
server.on('error', (e) => { log(e.message); process.exit(1); });
server.listen(SOCKET, () => {
    const g = gid();
    try { if (g !== null) { fs.chownSync(SOCKET, 0, g); fs.chmodSync(SOCKET, 0o660); } else fs.chmodSync(SOCKET, 0o666); } catch (e) { log('Rechte: ' + e.message); }
    log('bereit');
    const s = saved();
    if (s && !plain(s)) { kept = true; queue(() => boot(0)); }
    // Rest eines abgebrochenen Versuchs (Dienst abgestuerzt): weg damit
    else if (fs.existsSync(FILE)) queue(() => put(NORMAL));
});
