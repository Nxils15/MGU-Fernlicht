'use strict';
/**
 * node test/tacho/start.js - Tacho Farben beim Hochfahren der Headunit, in virtueller Zeit: nachgebildeter Cluster renderer,
 * Hilfsdienst Tacho Test und Fahrzeugsignale. APP=<Ordner> prueft eine andere Fassung der App.
 */
const path = require('path'), fs = require('fs'), os = require('os'), Module = require('module'), EventEmitter = require('events');
const R = path.join(__dirname, '..', '..'), APP = process.env.APP || path.join(R, 'apps', 'tachofarben');
let now = 1e6, seq = 0; const q = new Map();
Date.now = () => now; process.uptime = () => now / 1000;
const add = (every) => (fn, ms) => { const id = { n: ++seq, unref() { return this; }, ref() { return this; } }; q.set(id, { at: now + Math.max(1, ms || 0), fn, n: seq, every: every ? Math.max(1, ms) : 0 }); return id; };
global.setTimeout = add(false); global.setInterval = add(true); global.clearTimeout = global.clearInterval = (id) => { q.delete(id); };
const turn = () => new Promise((r) => setImmediate(r));
async function pass(ms) {
    const end = now + ms;
    for (;;) {
        for (let i = 0; i < 4; i++) await turn();
        let best = null;
        q.forEach((j, id) => { if (j.at <= end && (!best || j.at < best.j.at || (j.at === best.j.at && j.n < best.j.n))) best = { id, j }; });
        if (!best) break;
        now = Math.max(now, best.j.at);
        if (best.j.every) best.j.at = now + best.j.every; else q.delete(best.id);
        best.j.fn();
    }
    now = end; for (let i = 0; i < 4; i++) await turn();
}

/* Der Cluster renderer: ein Platz, Ebenen darauf; merkt sich, wo je gezeichnet wurde. */
let W = null;
class Render extends EventEmitter {
    constructor() { super(); this.layers = {}; this.n = 0; this.ready = false; this.renderState = true; this.backend = 'id7'; W.clients.push(this); }
    connect() { this.closed = false; const go = () => { if (this.closed || this.ready) return; if (!W.renderer) { setTimeout(go, 1000); return; } this.ready = true; if (this.vis()) W.drawn.add(W.slot); this.emit('ready'); }; this.go = go; setTimeout(go, 50); }
    close() { this.closed = true; this.ready = false; this.layers = {}; }
    drop() { if (!this.ready) return; this.ready = false; this.emit('disconnected'); setTimeout(this.go, 500); }
    asset() { return ++this.n; } effect(o) { this.layers[++this.n] = !!o.visible; return this.n; }
    uniform() {} bind() {} pixels() {}
    set(ref, o) { if (o.visible === undefined) return; this.layers[ref] = o.visible; if (this.ready && o.visible) W.drawn.add(W.slot); if (this.ready) setTimeout(() => { if (this.ready) this.emit('target', 'panel', this.vis() ? 'shown' : 'hidden', '', ''); }, 100); }
    vis() { return this.ready && Object.keys(this.layers).some((k) => this.layers[k]); }
    status() { if (this.ready) setTimeout(() => { if (this.ready) this.emit('status', 'target panel: slot ' + W.slot + '\nslot 0x101 status 1: 0x1000311 class 0 map ' + (this.vis() && W.slot === '0x101' ? 3 : 1) + '\nslot ' + W.slot.replace('0x101', '0x99') + ' status 1: 0x0 class 0 map 0'); }, 20); }
}
/* Die Verbindung zu Tacho Test. */
const fakeNet = { connect() {
    const s = new EventEmitter(); s.setEncoding = () => {}; s.destroyed = false;
    s.write = () => setTimeout(() => s.emit('data', JSON.stringify(Object.assign({ ok: true, klass: 0, slot: W.probe.slot, kept: W.probe.kept, v: 4 }, W.probe.kept && !W.probe.alt ? { want: { slot: '0x101', klass: 0 } } : {})) + '\n'), 5);
    setTimeout(() => { if (W.probe.up) s.emit('connect'); else { s.emit('error', new Error('fehlt')); s.emit('close'); } }, 5); return s;
} };
let impl = null; const real = Module._load;
Module._load = function (m, parent, main) {
    if (m === './kit/mgu') return { run: (i) => { impl = i; } };
    if (m === './cluster_render_client') return { ClusterRender: Render };
    if (m === 'net' && parent && /probe\.js$/.test(parent.filename)) return fakeNet;
    if (m.indexOf('./kit/') === 0) return real(path.join(R, 'kit', 'runtime', m.slice(6)), parent, main);
    return real(m, parent, main);
};
const spec = path.join(APP, 'app.json'), kitReal = Module._resolveFilename;
Module._resolveFilename = function (r) { return /app-spec\.json$/.test(r) ? spec : kitReal.apply(this, arguments); };
require(path.join(APP, 'main.js'));

/** o: saved (farben.json), probe { up, slot, kept }, getter: so liest sich der Zustand nach */
async function boot(o) {
    q.clear();   // die App aus der Pruefung davor laeuft nicht weiter
    const h = {}, dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'ta-'));
    if (!o.dir) fs.writeFileSync(path.join(dir, 'farben.json'), JSON.stringify(Object.assign({ on: true, art: 'A', platz: { slot: '0x101', klass: 0 } }, o.saved)));
    W = { clients: [], renderer: true, slot: '0x101', drawn: new Set(), probe: { up: true, slot: '0x101', kept: true }, get: {} };
    if (o.probe) Object.assign(W.probe, o.probe);
    if (o.slot) W.slot = o.slot;
    const vals = { ring: 'glow', keepRed: true, arrow: false, small: true, base: 10 }, log = { info() {}, warn() {}, error(m, e) { console.log('ERR ' + m, e); bad++; } };
    const signals = { async watch(i, k, f) { Object.assign(h, f); return { proxy: { async getValue(n) { if (!(n in W.get)) throw new Error('kein getter'); return W.get[n]; } } }; } };
    const b = await impl.background({ settings: { get: (k) => vals[k] }, signals, log, dataDir: dir });
    await pass(300);
    const c = { b, h, dir, st: (n, v) => h[n](typeof v === 'object' ? v : { statusConditionVehicle: v }), kmh: (v) => h.statusCarSpeed2({ speedVehicleCentreOfGravity: v / 0.015625 }), vis: () => W.clients.some((x) => x.vis()) };
    c.drive = async (v, s) => { for (let i = 0; i < s; i++) { c.kmh(v); await pass(1000); } };
    c.move = (slot) => { W.slot = slot; W.probe.slot = slot; W.clients.forEach((x) => x.drop()); };
    return c;
}
let bad = 0, n = 0; const ok = (x, m) => { n++; if (!x) bad++; console.log((x ? 'ok   ' : 'FAIL ') + m); };
const A = 'VehicleCondition', B = 'vehicleConditionNoCrc';
(async () => {
    let c = await boot({}); c.st(B, 8); await pass(3000); c.st(B, 10); await pass(5000); ok(c.vis(), 'normaler Start: Farben kommen');
    ok(!W.drawn.has('0x203'), '     nur auf dem gemerkten Platz');
    c.st(B, 12); await pass(50); ok(!c.vis(), 'abgestellt: Farben sofort weg'); await c.drive(20, 15); ok(!c.vis(), '     auch wenn das Auto dabei noch rollt');
    c.st(B, 2); await pass(60000); ok(!c.vis(), '     und bleiben weg'); c.st(B, 8); await pass(1000); ok(!c.vis(), 'Motorstart: noch nichts'); c.st(B, 10); await pass(3000); ok(c.vis(), '     danach wieder da');

    c = await boot({}); c.st(B, 10); await pass(100); c.st(A, 2); await pass(8000); ok(c.vis(), 'FALL 1: zweite Kopie meldet noch "geparkt": Farben kommen');
    c.st(B, 12); await pass(50); ok(!c.vis(), '     echtes Abstellen gilt trotzdem');
    c = await boot({}); c.st(B, 10); await pass(100); c.st(A, { statusConditionVehicle: 15, controlBasePartialNetworks: 0 }); await pass(8000); ok(c.vis(), 'FALL 1: zweite Kopie ist leer: Farben kommen');
    c = await boot({}); c.st(A, 10); c.st(B, 10); await pass(5000); c.st(A, 12); await pass(50); ok(!c.vis(), 'beide Kopien an, eine stellt ab: Farben weg');

    c = await boot({}); c.st(A, 2); c.st(B, 2); await pass(10000); ok(!c.vis(), 'FALL 2: beide "geparkt", steht: noch aus'); await c.drive(30, 12); await pass(3000); ok(c.vis(), 'FALL 2: Meldung verloren, das Auto fährt: Farben kommen');
    c.st(A, 12); await pass(50); ok(!c.vis(), '     Abstellen gilt danach weiter');
    c = await boot({}); c.st(A, 5); await pass(2000); W.get[A] = { statusConditionVehicle: 10 }; await pass(12000); ok(c.vis(), 'FALL 2: Meldung verloren, nachgelesen: Farben kommen schon im Stand');
    c = await boot({}); c.st(A, 2); await pass(500); c.st(A, 8); await pass(10000); ok(!c.vis(), 'Motorstart dauert: wartet'); await pass(20000); ok(c.vis(), 'FALL 2: bleibt bei "wird gestartet" hängen: Farben kommen');

    c = await boot({ slot: '0x203', probe: { slot: '0x203' } }); c.st(A, 10); await pass(20000); ok(!W.drawn.has('0x203') && !c.vis(), 'FALL 3: Platz noch nicht eingestellt: zeichnet nicht über BMWs Feld');
    c.move('0x101'); await pass(12000); ok(c.vis() && !W.drawn.has('0x203') && W.drawn.has('0x101'), '     Platz da: Farben kommen dort');
    c = await boot({ slot: '0x203', probe: { slot: '0x203', up: false } }); c.st(A, 10); await pass(60000); ok(!c.vis(), 'Tacho Test fehlt: wartet erst'); await pass(45000); ok(c.vis(), '     nach 90 s normal, statt gar nicht');
    c = await boot({ slot: '0x203', probe: { slot: '0x203', kept: false } }); c.st(A, 10); await pass(5000); ok(c.vis() && c.b.platz === null, 'nichts gemerkt: zeichnet gleich normal');
    c = await boot({ saved: { platz: undefined } }); c.st(A, 10); await pass(5000); ok(c.vis() && c.b.platz && JSON.parse(fs.readFileSync(path.join(c.dir, 'farben.json'), 'utf8')).platz.slot === '0x101', 'erster Start nach dem Update: merkt sich den Platz');
    c = await boot({ probe: { alt: true } }); c.st(A, 10); await pass(5000); ok(c.vis(), 'altes Tacho Test 0.4.0: geht weiter');
    c = await boot({ saved: { on: false } }); c.st(A, 10); await pass(100000); ok(!c.vis(), 'Farben ausgeschaltet: bleiben aus');
    c = await boot({}); W.renderer = false; c.b.cl.cr.drop(); c.st(A, 10); await pass(30000); W.renderer = true; await pass(8000); ok(c.vis(), 'Cluster renderer kommt erst 30 s später: Farben kommen');
    if (c.b.prot) { const t = c.b.prot.text(); console.log(t.replace(/^/gm, '       ')); ok(/^Start \d+ s/.test(t) && t.length <= 460 && /Zustand 10/.test(t), 'Start-Protokoll'); }
    console.log((n - bad) + ' von ' + n + ' ok'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(1); });
