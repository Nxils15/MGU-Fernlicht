'use strict';
/**
 * probe.js - der Versuch, BMWs rechtes Feld und das M-Logo neben den Farben zu behalten.
 *
 * Der Tacho schaltet das Feld (Platz 0x200) ab, solange eine App auf 0x203 zeichnet. Hier werden im Stand andere Plaetze
 * und Klassen probiert (slots.js, Hilfsdienst tools/tacho-probe) und jedes Mal die Platz-Tabelle des Tachos gelesen: Sind
 * unsere Ebene und BMWs Feld gleichzeitig zu sehen, fragt die App den Fahrer, was er sieht (das M-Logo steht nicht in der
 * Tabelle). "Alles da" beendet die Suche. Fehlt nur das Logo, wird das gemerkt und weiter gesucht. Am Ende gilt das
 * Beste, das er bestaetigt hat, sonst das, was vorher galt.
 */
const net = require('net');
const { table, seen, free, front, BESIDE, MORE, FRONT, FIELD } = require('./slots');
const SOCKET = process.env.PROBE_SOCKET || '/run/tacho-probe/probe.sock';
const KLASSEN = [1024, 256, 512], VER = 4;
const T = Object.assign({ settle: 3500, clear: 5000, show: 17000, answer: 35000, view: 85000, poll: 250 }, global.__probeTimes || {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const label = (c) => (c.slot === '0x203' ? 'Klasse ' + c.klass : 'Platz ' + c.slot.slice(2) + (c.klass ? ', Klasse ' + c.klass : ''));
const short = (tab) => Object.keys(tab).map(Number).sort((a, b) => a - b).filter((s) => s < 0x300).map((s) => s.toString(16) + ':' + tab[s].status + (tab[s].rows.some((r) => r.id) ? '/' + tab[s].rows.filter((r) => r.id).map((r) => r.id.toString(16).slice(-3) + '.' + r.klass + '.' + r.map).join('+') : ''));

class Probe {
    /** io: { log, change(), parked(), paint(on) Farben zeigen oder Tacho freigeben, shown() Ebene ist auf dem Tacho, slot('0x..') auf welchem Platz gezeichnet wird, art(neu?) Malart, mark(an) Messbild, status() -> Promise(Text) } */
    constructor(io) { this.io = io; this.sock = null; this.up = false; this.busy = false; this.step = ''; this.results = []; this.end = ''; this.ask = null; this.kept = null; this.there = undefined; this.waits = []; this.stopFlag = false; this.ver = 0; this.look = null; }
    /** Hilfsdienst da, aber zu alt */
    old() { return this.up && this.ver > 0 && this.ver < VER; }
    connect() {
        const s = net.connect(SOCKET); let buf = '';
        this.sock = s; s.setEncoding('utf8');
        s.on('connect', () => { this.up = true; this.io.change(); this.send({ op: 'state' }).catch(() => {}); });
        s.on('data', (d) => {
            const l = (buf + d).split('\n'); buf = l.pop();
            l.filter(Boolean).forEach((x) => { let m; try { m = JSON.parse(x); } catch (e) { return; } this.ver = m.v || 2; if (!this.busy) this._state(m); const w = this.waits.shift(); if (w) w(m); this.io.change(); });
        });
        s.on('error', () => {});
        s.on('close', () => { const was = this.up; this.up = false; this.sock = null; this.waits.splice(0).forEach((w) => w({ ok: false, error: 'Tacho Test getrennt' })); if (was) this.io.change(); this.retry = setTimeout(() => this.connect(), 3000); if (this.retry.unref) this.retry.unref(); });
    }
    /** Was gilt. Beim Hochfahren kann der gemerkte Platz (want) noch nicht eingestellt sein; dann fragt again() nach. */
    _state(m) {
        const k = m.kept ? m.want || { slot: m.slot, klass: m.klass } : null, odd = !!k && k.slot === '0x203' && !k.klass;
        this.there = !k || (!odd && k.slot === m.slot && k.klass === m.klass);
        this.kept = k && !odd ? { slot: k.slot, klass: k.klass } : null;
        this.io.slot(m.slot);
        if (!odd && this.io.kept) this.io.kept(this.kept, this.there);
    }
    again() { if (this.up && !this.busy && this.there === false && !this.waits.length) this.send({ op: 'state' }).catch(() => {}); }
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

    _ask(name) { return new Promise((done) => { const t = setTimeout(() => { this.ask = null; done('zeit'); }, T.answer); this.ask = { name, till: Date.now() + T.answer, done: (y) => { clearTimeout(t); done(y); } }; this.io.change(); }); }
    /**
     * Was probiert wird, das Wahrscheinlichste zuerst: 0x101 und 0x102, wo BMW auch neben dem M-Logo etwas liegen hat. Der Platz des Pfeils nur, wenn der Tacho ihn nicht als abgeschaltet
     * meldet (0x105 auch, wenn er gar nichts dazu sagt), die unbekannten nur, wenn er sie frei meldet.
     */
    _tries(base) {
        const has = (s) => (base[parseInt(s, 16)] ? base[parseInt(s, 16)].status !== 0 : s === '0x105'), near = BESIDE.filter(has), k = this.kept, list = [];
        FRONT.forEach((slot) => { if (base[parseInt(slot, 16)] && front(base, parseInt(slot, 16)) && !free(base, parseInt(slot, 16))) list.push({ slot, klass: 0 }); });
        near.forEach((slot) => list.push({ slot, klass: 0 }));
        MORE.forEach((slot) => { if (free(base, parseInt(slot, 16))) list.push({ slot, klass: 0 }); });
        near.forEach((slot) => KLASSEN.forEach((klass) => list.push({ slot, klass })));
        KLASSEN.forEach((klass) => list.push({ slot: '0x203', klass }));
        if (free(base, 0x220)) list.push({ slot: '0x220', klass: 0 });
        return list.filter((c) => !k || c.slot !== k.slot || c.klass !== k.klass);
    }
    /** Antworten: 'all' alles da | 'logo' nur das M-Logo fehlt | 'field' BMWs Feld da, Farben nicht | 'no' | 'zeit' nicht geantwortet */
    async run() {
        if (this.busy) return;
        this.busy = true; this.stopFlag = false; this.results = []; this.end = '';
        const old = this.kept, art0 = this.io.art() === 'C' ? 'A' : this.io.art();
        let changed = false, full = false, art = old ? this.io.art() : art0;
        try {
            if (!this.up) throw new Error('Erst Tacho Test im Store installieren');
            if (this.old()) throw new Error('Erst Tacho Test im Store aktualisieren');
            this._say('BMW-Tacho ansehen');
            this.io.paint(false); await this._wait(T.clear);
            const base = table(await this.io.status());
            this.results.push({ name: 'Ohne Farben', field: seen(base, FIELD, false), ours: false, tab: short(base) });
            if (!Object.keys(base).length) throw new Error('Der Tacho meldet seine Plätze nicht');
            if (!seen(base, FIELD, false)) throw new Error('Rechts ist gerade nichts zu sehen. Mit BC etwas anzeigen, dann neu');
            const tries = this._tries(base);
            this.io.paint(true);
            for (let i = 0; i < tries.length && !full; i++) {
                const c = tries[i], name = label(c);
                this._check(); this._say((i + 1) + ' von ' + tries.length + ': ' + name);
                changed = true; if (this.io.art() !== art0) this.io.art(art0);
                this.io.slot(c.slot); await this.send(Object.assign({ op: 'set' }, c));
                await sleep(Math.min(1000, T.settle));
                const on = await this._wait(T.show, () => this.io.shown());
                if (on) await this._wait(T.settle);
                let tab = {}; try { tab = table(await this.io.status()); } catch (e) { /* Renderer startet noch */ }
                const slot = parseInt(c.slot, 16), r = { name, ours: on && seen(tab, slot, true), field: seen(tab, FIELD, false), tab: short(tab), say: '' };
                this.results.push(r); this.io.change();
                if (!r.ours || !r.field) continue;
                this._say(name + ': Treffer laut Tacho');
                let say = await this._ask(name);
                this._check();
                // Feld da, aber keine Farben: der Tacho mischt dort nicht mit BMWs Bild. Dann deckend malen (Art C)
                if (say === 'field') { this.io.art('C'); await this._wait(T.settle); say = await this._ask(name + ', zweite Malart'); this._check(); }
                r.say = say;
                full = say === 'all';
                if (full || (say === 'logo' && !this.kept)) { await this.send({ op: 'keep' }); this.kept = c; this.there = true; if (this.io.kept) this.io.kept(c, true); art = this.io.art(); }
            }
            this.end = full ? 'Gefunden: Farben, BMW-Feld und M-Logo' : this.kept ? 'Kein Platz mit M-Logo dabei. Es bleibt, wie es war' : 'Kein Treffer: Dieser Tacho schaltet das Feld immer ab';
        } catch (e) { this.end = e.message; }
        if (changed && !full) await this._restore(art);
        this._done();
        this.io.log.info('Versuch: ' + this.end + ' ' + this.report().replace(/\n/g, ' | ')); this.io.change();
    }
    _done() { this.io.paint(null); this.busy = false; this.step = ''; this.ask = null; this.io.change(); }
    async _restore(art) {
        if (this.io.art() !== art) this.io.art(art);
        try { const m = await this.send({ op: 'back' }); this._state(m); } catch (e) { this.io.log.warn('Versuch: ' + e.message); }
    }
    /**
     * Einen Platz nur ansehen, um den Tacho zu fotografieren: Farben und das Messbild (feld.js, mark). Auf 0x101 und 0x102
     * liegt staendig etwas von BMW; davor legen wir uns nur hier, im Stand und fuer hoechstens 85 s. Endet mit "Fertig",
     * beim Losfahren und von selbst; danach gilt wieder das Gemerkte.
     */
    async view(c) {
        if (this.busy) return;
        this.busy = true; this.stopFlag = false; this.end = '';
        const art = this.io.art(), name = label(c);
        let changed = false;
        const note = async (n) => { let tab = {}; try { tab = table(await this.io.status()); } catch (e) { /* Renderer startet noch */ } this.results.push({ name: n, ours: seen(tab, parseInt(this.io.at(), 16), true), field: seen(tab, FIELD, false), tab: short(tab), say: '' }); this.io.change(); };
        try {
            if (!this.up || this.old()) throw new Error('Erst Tacho Test im Store aktualisieren');
            this._check(); this._say(name + ' ansehen'); this.io.paint(true);
            if (!this.results.length) await note('Vorher');
            changed = true; this.io.slot(c.slot); await this.send(Object.assign({ op: 'set' }, c));
            await sleep(Math.min(1000, T.settle));
            if (!(await this._wait(T.show, () => this.io.shown()))) throw new Error(name + ' zeigt gerade nichts');
            this.look = { name, till: Date.now() + T.view, mark: true, over: false }; this.io.mark(true); this.io.change();
            await this._wait(T.view, () => this.look.over);
            await note('Ansicht ' + c.slot.slice(2));
            this.end = 'Fertig. Das Foto in den Chat schicken';
        } catch (e) { if (changed) await note('Ansicht ' + c.slot.slice(2)); this.end = e.message; }
        this.look = null; this.io.mark(false);
        if (changed) { await this._restore(art); await sleep(T.settle * 2); await note('Danach'); }
        this._done(); this.io.log.info('Ansehen: ' + this.end);
    }
    setMark(on) { if (this.look) { this.look.mark = on; this.io.mark(on); this.io.change(); } }
    /** Das Ergebnis als kurzer Text (QR-Code): erst der Tacho ohne Farben, danach je Versuch nur, was anders ist. */
    report() {
        // Nach dem Ansehen zaehlt nur noch das, sonst wird der Code zu fein fuer die Handykamera
        const first = this.results[0], base = first ? first.tab : [], seenOnly = this.results.some((r) => /^Ansicht/.test(r.name));
        const list = seenOnly ? [first].concat(this.results.slice(1).filter((r) => /^(Ansicht|Danach)/.test(r.name)).slice(-6)) : this.results;
        return list.map((r, i) => (i ? r.name.replace('Platz ', 'P').replace('Klasse ', 'K').replace(', ', ' ') + (r.ours ? ' F' : '') + (r.field ? ' B' : '') + (r.say ? ' ' + r.say : '') + ' ' + r.tab.filter((x) => base.indexOf(x) < 0).join(' ') : (r.name === 'Ohne Farben' ? '' : r.name + ' ') + r.tab.join(' '))).join('\n');
    }
    reset() { return this.send({ op: 'reset' }).then(() => { if (this.io.art() === 'C') this.io.art('A'); this.end = 'Normale Einstellung'; this.results = []; }, (e) => { this.end = e.message; }).then(() => this.io.change()); }
}
module.exports = { Probe, label };
