'use strict';
/**
 * probe.js - der Versuch, BMWs rechtes Feld neben den Farben zu behalten.
 *
 * Der Tacho schaltet das Feld (Platz 0x200) ab, solange eine App auf 0x203 zeichnet. Hier werden im Stand zuerst der
 * Platz des Abbiegepfeils (slots.js) und danach andere Klassen probiert (Hilfsdienst tools/tacho-probe) und jedes Mal die Platz-Tabelle des Tachos
 * gelesen: Sind unsere Ebene und BMWs Feld gleichzeitig zu sehen, ist es ein Treffer. Den bestaetigt der Fahrer mit
 * einem Blick; erst dann bleibt die Einstellung. In jedem anderen Fall gilt danach wieder die normale.
 */
const net = require('net');
const { table, seen, BESIDE, FIELD } = require('./slots');
const SOCKET = process.env.PROBE_SOCKET || '/run/tacho-probe/probe.sock';
const TRIES = [{ slot: '0x203', klass: 512 }, { slot: '0x203', klass: 256 }, { slot: '0x203', klass: 1024 }, { slot: '0x203', klass: 1 }, { slot: '0x203', klass: 2 }, { slot: '0x203', klass: 4 }];
const T = Object.assign({ settle: 3500, clear: 5000, show: 17000, answer: 25000, poll: 250 }, global.__probeTimes || {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const short = (tab) => Object.keys(tab).map(Number).sort((a, b) => a - b).filter((s) => s < 0x300).map((s) => s.toString(16) + ':' + tab[s].status + (tab[s].rows.length ? '/' + tab[s].rows.map((r) => r.id.toString(16).slice(-3) + '.' + r.klass + '.' + r.map).join('+') : ''));

class Probe {
    /** io: { log, change(), parked(), paint(on) Farben zeigen oder Tacho freigeben, shown() Ebene ist auf dem Tacho, slot('0x..') auf welchem Platz gezeichnet wird, art(neu?) Malart, status() -> Promise(Text) } */
    constructor(io) { this.io = io; this.sock = null; this.up = false; this.busy = false; this.step = ''; this.results = []; this.end = ''; this.ask = null; this.kept = null; this.waits = []; this.stopFlag = false; }
    connect() {
        const s = net.connect(SOCKET); let buf = '';
        this.sock = s; s.setEncoding('utf8');
        s.on('connect', () => { this.up = true; this.io.change(); this.send({ op: 'state' }).catch(() => {}); });
        s.on('data', (d) => {
            const l = (buf + d).split('\n'); buf = l.pop();
            l.filter(Boolean).forEach((x) => { let m; try { m = JSON.parse(x); } catch (e) { return; } this.kept = m.kept ? { slot: m.slot, klass: m.klass } : null; if (!this.busy) this.io.slot(m.slot); const w = this.waits.shift(); if (w) w(m); this.io.change(); });
        });
        s.on('error', () => {});
        s.on('close', () => { const was = this.up; this.up = false; this.sock = null; this.waits.splice(0).forEach((w) => w({ ok: false, error: 'Tacho Test getrennt' })); if (was) this.io.change(); this.retry = setTimeout(() => this.connect(), 3000); if (this.retry.unref) this.retry.unref(); });
    }
    send(m) {
        return new Promise((ok, no) => {
            if (!this.up) { no(new Error('Tacho Test ist nicht installiert')); return; }
            const t = setTimeout(() => no(new Error('Tacho Test antwortet nicht')), 45000);
            this.waits.push((r) => { clearTimeout(t); if (r.ok) ok(r); else no(new Error(r.error || 'Fehler')); });
            this.sock.write(JSON.stringify(m) + '\n');
        });
    }
    _say(s) { this.step = s; this.io.log.info('Versuch: ' + s); this.io.change(); }
    _check() { if (this.stopFlag) throw new Error('Abgebrochen'); if (!this.io.parked()) throw new Error('Abgebrochen: das Auto fährt'); }
    async _wait(ms, fn) { const t = Date.now(); for (;;) { this._check(); if (fn && fn()) return true; if (Date.now() - t >= ms) return false; await sleep(T.poll); } }
    stop() { this.stopFlag = true; if (this.ask) this.answer('no'); }
    answer(say) { const a = this.ask; this.ask = null; if (a) a.done(say); this.io.change(); }

    _ask(name) { return new Promise((done) => { const t = setTimeout(() => { this.ask = null; done('no'); }, T.answer); this.ask = { name, till: Date.now() + T.answer, done: (y) => { clearTimeout(t); done(y); } }; this.io.change(); }); }
    /** say: 'both' | 'field' (BMWs Feld da, Farben nicht) | 'no' */
    async run() {
        if (this.busy) return;
        this.busy = true; this.stopFlag = false; this.results = []; this.end = ''; let changed = false, hit = null;
        try {
            if (!this.up) throw new Error('Erst Tacho Test im Store installieren');
            await this.send({ op: 'reset' });
            this._say('BMW-Tacho ansehen');
            this.io.paint(false); await this._wait(T.clear);
            const base = table(await this.io.status());
            this.results.push({ name: 'Ohne Farben', field: seen(base, FIELD, false), ours: false, tab: short(base) });
            if (!Object.keys(base).length) throw new Error('Der Tacho meldet seine Plätze nicht');
            if (!seen(base, FIELD, false)) throw new Error('Rechts ist gerade nichts zu sehen. Mit BC etwas anzeigen, dann neu');
            // Plaetze nur, wenn dieser Tacho sie nicht als abgeschaltet meldet; 0x105 auch, wenn er gar nichts dazu sagt
            const has = (s) => (base[parseInt(s, 16)] ? base[parseInt(s, 16)].status !== 0 : s === '0x105');
            const tries = BESIDE.filter(has).map((slot) => ({ slot, klass: 0 })).concat(TRIES, base[0x220] && base[0x220].status === 1 ? [{ slot: '0x220', klass: 0 }] : []);
            this.io.paint(true);
            for (let i = 0; i < tries.length && !hit; i++) {
                const c = tries[i], name = c.slot === '0x203' ? 'Klasse ' + c.klass : 'Platz ' + c.slot.slice(2);
                this._check(); this._say((i + 1) + ' von ' + tries.length + ': ' + name);
                changed = true; this.io.slot(c.slot); await this.send(Object.assign({ op: 'set' }, c));
                await sleep(Math.min(1000, T.settle));
                const on = await this._wait(T.show, () => this.io.shown());
                if (on) await this._wait(T.settle);
                let tab = {}; try { tab = table(await this.io.status()); } catch (e) { /* Renderer startet noch */ }
                const slot = parseInt(c.slot, 16), r = { name, ours: on && seen(tab, slot, true), field: seen(tab, FIELD, false), tab: short(tab) };
                this.results.push(r); this.io.change();
                if (!r.ours || !r.field) continue;
                this._say(name + ': Treffer laut Tacho');
                let say = await this._ask(name);
                this._check();
                // Feld da, aber keine Farben: der Tacho mischt dort nicht mit BMWs Bild. Dann deckend malen (Art C)
                if (say === 'field' && this.io.art() !== 'C') {
                    const old = this.io.art(); this.io.art('C'); await this._wait(T.settle);
                    say = await this._ask(name + ', zweite Malart'); if (say !== 'both') this.io.art(old);
                    this._check();
                }
                if (say === 'both') { await this.send({ op: 'keep' }); hit = c; } else r.no = true;
            }
            this.end = hit ? 'Gefunden: BMWs Feld bleibt jetzt an' : 'Kein Treffer: Dieser Tacho schaltet das Feld immer ab';
        } catch (e) { this.end = e.message; }
        if (changed && !hit) this.io.slot('0x203');
        if (changed && !hit) { try { await this.send({ op: 'reset' }); } catch (e) { this.io.log.warn('Versuch: ' + e.message); } }
        this.io.paint(null); this.busy = false; this.step = ''; this.ask = null;
        this.io.log.info('Versuch: ' + this.end + ' ' + JSON.stringify(this.results)); this.io.change();
    }
    reset() { return this.send({ op: 'reset' }).then(() => { if (this.io.art() === 'C') this.io.art('A'); this.end = 'Normale Einstellung'; this.results = []; }, (e) => { this.end = e.message; }).then(() => this.io.change()); }
}
module.exports = { Probe, TRIES };
