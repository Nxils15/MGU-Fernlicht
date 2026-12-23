'use strict';
/**
 * engine.js - Ton-Kern des Dienstes: Musikstrom finden, Blubbern rechnen, dem Mischer (mix.py) nachliefern. Node 8.
 *
 * Aufbau und Regelung aus engine.js von Sound Drive (github.com/Nico1003/sound-drive, MIT, siehe NOTICE), gekuerzt auf
 * das Mischen in CarPlay / Android Auto. Der Dienst oeffnet nie einen eigenen Tonkanal: laeuft keine Musik, bleibt es
 * still, und der Speicher des Autos wird nicht angefasst. Auch mit Musik wird nur geschrieben, waehrend es blubbert.
 *
 * Umgebungsvariablen (Tests): POPS_SHM_DIR, POPS_PYTHON
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { Burble } = require('./burble');

// Uhr fuer Abstaende: laeuft gleichmaessig weiter, auch wenn die Headunit die Uhrzeit stellt
const now = () => { const t = process.hrtime(); return 1e9 + t[0] * 1000 + Math.floor(t[1] / 1e6); };

const CHANNELS = ['CarPlayMain_CF_48_STEREO', 'AndroidAutoMedia_CF_48_STEREO'];
const NAMES = { CarPlayMain_CF_48_STEREO: 'CarPlay', AndroidAutoMedia_CF_48_STEREO: 'Android Auto' };
const RATE = 24000;
const TICK_MS = 20, IDLE_TICK_MS = 250, PROBE_MS = 100, FIND_MS = 1500, ALIVE_MS = 500;
const LEAD_MS = 150, LEAD_MAX = 260;    // so viel Ton liegt vor; nach einem Aussetzer mehr
const PARK_MS = 20000;                  // so lange nichts zu tun: Mischer beenden
const FRESH_MS = 1500;
const RETRY_MS = [3000, 10000, 30000, 60000];
const MIXER = path.join(__dirname, 'mix.py');

let python = null;
/** Python: PATH, dann mgu-python unter /var/opt. */
function findPython() {
    if (python) return python;
    if (process.env.POPS_PYTHON) return (python = process.env.POPS_PYTHON);
    const ok = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch (e) { return false; } };
    const dirs = (process.env.PATH || '').split(path.delimiter).concat(['/usr/bin', '/bin', '/usr/local/bin']).filter(Boolean);
    let opt = [];
    try { opt = fs.readdirSync('/var/opt').sort((a, b) => (/python/.test(b) ? 1 : 0) - (/python/.test(a) ? 1 : 0)); } catch (e) { /* PC */ }
    const all = [];
    // zuerst das Python des Stores: 3.12 mit audioop (mischt in C)
    opt.filter((d) => /python/.test(d)).forEach((d) => ['current/bin/python3', 'current/bin/python3.12', 'current/python/bin/python3', 'current/usr/bin/python3', 'current/python3'].forEach((r) => all.push(path.join('/var/opt', d, r))));
    dirs.forEach((d) => ['python3', 'python3.12'].forEach((n) => all.push(path.join(d, n))));
    return (python = all.find(ok) || null);
}

/** Beobachtet nur lesend, ob in einem Musikkanal gerade etwas laeuft (Schreibposition im Ringpuffer). */
class Probe {
    constructor(channel) {
        this.channel = channel; this.path = path.join(process.env.POPS_SHM_DIR || '/dev/shm', 'smartx_' + channel + '_p_ringbuffer');
        this.fd = null; this.off = 0; this.ino = 0; this.findAt = 0; this.err = null; this.pos = null; this.movedAt = 0; this.buf = Buffer.alloc(48); this.info = null;
    }

    /** Der Kopf des Ringpuffers an Stelle o, oder null, wenn dort etwas nicht zusammenpasst (wie in mix.py, class Ring). */
    static head(b, o, size) {
        const u = (i) => b.readUInt32LE(o + i * 4), per = u(0), num = u(1), ch = u(2), r = u(4), w = u(5), fmt = u(6), ss = u(7), lvl = u(8);
        if (!(per >= 16 && per <= 16384 && num >= 2 && num <= 256 && ch >= 1 && ch <= 32 && u(3) <= 64 && fmt >= 1 && fmt <= 3)) return null;
        if (ss !== (fmt === 2 ? 2 : 4) || b[o + 36] !== 1 || b[o + 37] !== 1 || b[o + 38] > 1 || b[o + 39] > 1) return null;
        const n = per * num, base = o + 40 + b.readInt32LE(o + 44) * 4294967296 + b.readUInt32LE(o + 40);
        if (r >= n || w >= n || lvl > n || !(base > 0 && base % 4 === 0 && base + n * ch * ss <= size)) return null;
        return num + 'x' + per + ' ' + ch + 'ch ' + ['', 'f32', 's16', 's32'][fmt];
    }

    close() { if (this.fd !== null) { try { fs.closeSync(this.fd); } catch (e) { /* egal */ } } this.fd = null; this.pos = null; this.info = null; }

    _find() {
        let fd = null;
        try {
            const st = fs.statSync(this.path);
            if (this.fd !== null) { if (st.ino === this.ino) return; this.close(); }
            if (st.size < 1024 || st.size > 1 << 24) { this.err = 'Gr\u00f6\u00dfe ' + st.size; return; }
            fd = fs.openSync(this.path, 'r');
            const all = Buffer.alloc(st.size), n = fs.readSync(fd, all, 0, st.size, 0);
            let hits = 0, info = null;
            if (all.indexOf('_ringBufferReal') >= 0) {
                for (let i = all.indexOf('\u0001\u0001', 36, 'latin1'); i >= 0 && i + 12 <= n; i = all.indexOf('\u0001\u0001', i + 1, 'latin1')) {
                    const o = i - 36, h = o % 8 === 0 ? Probe.head(all, o, st.size) : null;
                    if (h) { hits++; this.off = o; info = h; }
                }
            }
            if (hits !== 1) { this.err = 'Aufbau unbekannt (' + hits + ' Treffer)'; fs.closeSync(fd); return; }
            this.fd = fd; this.ino = st.ino; this.err = null; this.pos = null; this.info = info;
        } catch (e) {
            this.err = e.code || e.message;
            if (fd !== null && fd !== this.fd) { try { fs.closeSync(fd); } catch (x) { /* egal */ } }
            this.close();
        }
    }

    poll(t) {
        if (t - this.findAt >= FIND_MS) { this.findAt = t; this._find(); }
        if (this.fd === null) return;
        try {
            if (fs.readSync(this.fd, this.buf, 0, 48, this.off) !== 48) return;
            const w = this.buf.readUInt32LE(20);
            if (this.pos !== null && w !== this.pos) this.movedAt = t;
            this.pos = w;
        } catch (e) { this.err = e.code || e.message; this.close(); }
    }

    alive(t) { return this.fd !== null && this.movedAt > 0 && t - this.movedAt < ALIVE_MS; }
}

class Engine {
    constructor(o) {
        this.log = o && o.log || (() => {}); this.onStatus = o && o.onStatus || (() => {});
        this.burble = new Burble(RATE); this.probes = CHANNELS.map((c) => new Probe(c));
        this.child = null; this.channel = null; this.sent = 0; this.played = 0; this.blocked = false; this.lead = LEAD_MS; this.drops = 0; this.late = 0;
        this.error = null; this.fails = 0; this.retryAt = 0; this.idleAt = 0; this.paramsAt = 0; this.probeAt = 0; this.testUntil = 0; this.calmAt = 0; this.rt = null; this.lookUntil = 0;
        this.f32 = new Float32Array(2 * 1200); this.timer = null; this.running = false;
    }

    configure(c) { this.burble.configure(c); this._changed(); }
    params(p) { this.burble.input(p); this.rpm = p && +p.rpm || 0; this.paramsAt = now(); this._wake(); }
    test() { this.burble.test(); this.testUntil = now() + 5000; this.error = null; this.retryAt = 0; this._wake(); }

    /** Die Seite der App ist offen: auch ohne laufenden Motor nachsehen, ob Musik laeuft (nur lesend). */
    look() { this.lookUntil = now() + 3000; }
    get looking() { return now() < this.lookUntil; }

    /** Gebraucht: Motor laeuft und die App schickt Daten (oder Probe), und das Blubbern ist an. */
    wanted(t) { return t < this.testUntil || (this.burble.cfg.on && this.burble.cfg.level > 0 && this.rpm > 300 && t - this.paramsAt < FRESH_MS); }

    status() {
        const t = now(), m = this.probes.find((p) => p.alive(t)), b = this.burble.state();
        return { music: m ? NAMES[m.channel] : null, rings: this.probes.map((p) => NAMES[p.channel] + ': ' + (p.info || p.err || '?')), mixing: !!this.child && this.played > 0,
            wanted: this.wanted(t), error: this.error, python: !!findPython(), drops: this.drops, late: this.late, lead: this.lead, rt: this.rt, charge: b.charge, burning: b.burning, pops: b.pops, testing: t < this.testUntil };
    }
    _changed() { try { this.onStatus(this.status()); } catch (e) { /* egal */ } }

    start() { if (!this.running) { this.running = true; this._loop(); } }
    stop() { this.running = false; clearTimeout(this.timer); this._end(); this.probes.forEach((p) => p.close()); }
    _wake() { if (this.running && this.slow) { clearTimeout(this.timer); this._loop(); } }
    _loop() {
        if (!this.running) return;
        try { this._tick(); } catch (e) { this.log('Fehler: ' + (e && e.stack || e)); }
        this.slow = !this.child && !this.wanted(now());
        this.timer = setTimeout(() => this._loop(), this.slow ? IDLE_TICK_MS : TICK_MS);
    }

    _spawn(channel) {
        const py = findPython();
        if (!py) { this._fail('Python fehlt (mgu-python)'); return; }
        const c = cp.spawn(py, [MIXER, 'mix', channel, String(RATE)], { stdio: ['pipe', 'pipe', 'pipe'] }), at = now();
        this.child = c; this.channel = channel; this.sent = 0; this.played = 0; this.blocked = false; this.lastErr = ''; this.idleAt = 0;
        let rest = '', over = false;
        c.stdout.setEncoding('latin1');
        c.stdout.on('data', (d) => {
            const l = (rest + d).split('\n'); rest = l.pop();
            for (let i = l.length - 1; i >= 0; i--) if (l[i][0] === 'P' && isFinite(+l[i].slice(2))) { if (this.child === c) this.played = +l[i].slice(2); break; }
        });
        c.stderr.setEncoding('utf8');
        c.stderr.on('data', (d) => String(d).trim().split('\n').forEach((x) => {
            if (/underrun/.test(x)) {
                if (/schon gelesen/.test(x)) this.late++; else { this.drops++; this.lead = Math.min(LEAD_MAX, this.lead + 30); this.calmAt = now(); }
                if (this.drops + this.late <= 5) this.log(x);
            } else if (x) { const m = /Echtzeit (.*)$/.exec(x); if (m) { this.rt = m[1]; this.lastErr = ''; } else this.lastErr = x.slice(0, 160); this.log(x); }
        }));
        c.stdin.on('error', () => {}); c.stdin.on('drain', () => { this.blocked = false; });
        const gone = (why) => {
            if (over) return;
            over = true; this.log('Mischer beendet (' + why + ')');
            if (this.child !== c) return;
            this.child = null;
            // der Kanal wurde neu angelegt (Handy neu verbunden): gleich noch einmal; sonst mit wachsendem Abstand
            if (!c.ended) { if (now() - at > 5000) { this.fails = 0; this.retryAt = now() + 1000; } else this._fail(this.lastErr || 'Mischer startet nicht: ' + why); }
            this._changed();
        };
        c.on('error', (e) => { this.lastErr = e.message; if (!c.pid) gone(e.message); });
        c.on('exit', (code, sig) => gone('Code ' + code + (sig ? ' ' + sig : '')));
        this.log('mische in ' + channel); this._changed();
    }
    _fail(why) { this.error = why; this.retryAt = now() + RETRY_MS[Math.min(this.fails++, RETRY_MS.length - 1)]; this._changed(); }
    _end() {
        const c = this.child;
        if (!c) return;
        this.child = null; c.ended = true;
        try { c.stdin.end(); } catch (e) { /* egal */ }
        const k = setTimeout(() => { try { c.kill('SIGTERM'); } catch (e) { /* egal */ } }, 600);
        if (k.unref) k.unref();
        this._changed();
    }

    _tick() {
        const t = now(), want = this.wanted(t);
        if ((want || t < this.lookUntil) && t - this.probeAt >= PROBE_MS) { this.probeAt = t; this.probes.forEach((p) => p.poll(t)); }
        const live = this.probes.find((p) => p.alive(t));
        if (this.child && live && live.channel !== this.channel) this._end();
        if (!this.child) {
            if (want && live && t >= this.retryAt) { this.error = null; this._spawn(live.channel); }
            // ohne Musik laeuft das Blubbern ins Leere, damit Ladung und Probe trotzdem stimmen
            else if (want) this._skip(t);
            return;
        }
        // nichts zu tun (Motor aus oder keine Musik): den Mischer nach einer Weile beenden
        if (want && live) this.idleAt = 0; else if (!this.idleAt) this.idleAt = t; else if (t - this.idleAt > PARK_MS) { this._end(); return; }
        if (this.lead > LEAD_MS && t - this.calmAt > 60000) { this.lead -= 10; this.calmAt = t; }
        // nur nachliefern, was bis zum Vorlauf fehlt (gesendet minus gespielt)
        let due = Math.floor(this.lead / 1000 * RATE - Math.max(0, this.sent - this.played));
        while (due > 0 && this.child && !this.blocked) {
            const n = Math.min(due, 1200);
            this.burble.render(this.f32, n);
            const pcm = Buffer.alloc(n * 4);
            for (let i = 0; i < 2 * n; i++) pcm.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(this.f32[i] * 32767))), 2 * i);
            this.sent += n; due -= n; this.skipAt = 0;
            if (!this.child.stdin.write(pcm)) this.blocked = true;
        }
    }
    _skip(t) {
        let n = this.skipAt ? Math.min(RATE / 2, Math.floor((t - this.skipAt) / 1000 * RATE)) : 0;
        this.skipAt = t;
        while (n > 0) { const k = Math.min(n, 1200); this.burble.render(this.f32, k); n -= k; }
    }
}

module.exports = { Engine, Probe, CHANNELS, RATE, findPython };
