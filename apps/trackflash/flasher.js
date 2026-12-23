'use strict';
/**
 * flasher.js - die Blitze. Abgeleitet von ambient_config/strobe.js (idrive7-apps, MIT, (c) 2026 cauliflowermossgrape).
 *
 * LEUCHTEN_FUNKTION am Body-Controller (BDC 0x40): 2E D542 00 <Funktion> <Zeit in 10 ms, 2 Bytes>. Der BDC schaltet
 * die Funktion ein und nach der Zeit SELBST wieder aus: stirbt die App, bleibt nichts an. Es wird nur das Fernlicht
 * (05) und das Nebellicht vorn (08) benutzt; das Abblendlicht wird nie angefasst.
 *
 * Loslassen erkennen: das Hebelsignal folgt auch den eigenen Blitzen (Issue #317), und je nach Auto verspaetet. Es
 * zaehlt deshalb nur, was clearMs nach dem Ende des eigenen Fernlichtblitzes GELESEN wurde. clearMs wird beim
 * Einlernen gemessen (echo): zu kurz, und die App haelt ihre eigenen Blitze fuer den gezogenen Hebel.
 */
const EventEmitter = require('events');

const BDC = 0x40, GATEWAY = 0x10;
const FN = [0xD5, 0x42];
const HIGH = 0x05, FOG = 0x08;
const CLEAR_MS = 250;            // Nachlauf des Signals, solange er nicht gemessen ist
const CLEAR_MIN = 80, CLEAR_MAX = 500, CLEAR_MORE = 60;
const ECHO_MS = 800;             // so lange wird nach einem Blitz auf das Signal geschaut (Messung)
const HOLD_MS = 750;             // so lange wird beim gehaltenen Hebel auf ihn gewartet (Messung)
const FRESH_MS = 600;            // so lange auf eine Lesung warten, dann Schluss
const OLD_MS = 400;              // eine Lesung gilt hoechstens so lange
const DARK_MS = 60;              // so lange ist das Nebellicht zwischen zwei Blitzen mindestens dunkel
const PERIOD_MS = 200;           // hoechstens 5 Blitze pro Sekunde
const MAX_MS = 10000;            // laengstens so lange pro Zug
const BUDGET_MS = 60000, WINDOW_MS = 300000;    // hoechstens 1 min Blitzen in 5 min
const LAG_MAX = 400;
const LOST_MAX = 3;              // so viele Befehle hintereinander ohne Antwort, dann Schluss

const hex = (b) => (b || []).map((x) => (x < 16 ? '0' : '') + x.toString(16).toUpperCase()).join(' ');
const reserves = (r) => r.slice(-3).every((b) => b === 0xFD);
// was die Scheinwerfer und der BDC ueber ihre Lampen sagen: nur gelesen, fuers Protokoll
const WAYS = [['FLM01 L', 0x43, [0xD6, 0x67]], ['FLM01 R', 0x44, [0xD6, 0x67]], ['FLE L', 0x43, [0xD6, 0x31]], ['FLE R', 0x44, [0xD6, 0x31]],
    ['FLM02 L', 0x43, [0xD6, 0xDB]], ['FLM02 R', 0x44, [0xD6, 0xDB]], ['BDC 4500', BDC, [0x45, 0x00]], ['BDC E3B9', BDC, [0xE3, 0xB9]]];

class Flasher extends EventEmitter {
    /** o: { diag, log, allowed() -> null | Grund, now, sleep } */
    constructor(o) {
        super();
        this.diag = o.diag; this.log = o.log; this.allowed = o.allowed;
        this.now = o.now || Date.now;
        this.sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.at = null; this.found = 'noch nicht gesucht'; this.unanswered = false;
        this.running = false; this._stop = null; this.endedAt = null;
        this.noFog = null; this.lag = 200; this.rtt = 300; this.runs = []; this.last = null;
        this.clearMs = CLEAR_MS; this.misses = 1;       // beim Einlernen gemessen
        this.report = [];
        this.refusal = null;        // zuletzt abgelehnt: { what, nrc, at }
    }

    async _ask(target, sid, data, timeoutMs) {
        try {
            const echo = sid === 0x10 ? data.slice(0, 1) : data.slice(0, 2);
            const ok = (u) => (u[0] === sid + 0x40 && echo.every((b, i) => u[i + 1] === b)) || (u[0] === 0x7F && u[1] === sid);
            this.failed = null;
            return await this.diag.physical(target, sid, data, timeoutMs || 1500, ok, { retryBaseMs: 20, maxRetries: 6, pendingTimeoutMs: 3000 });
        } catch (e) { this.failed = String(e && e.message || e); return null; }
    }

    /** Nach dem Start der Headunit gibt es die Diagnoseverbindung noch nicht: bis zu 20 s darauf warten. */
    async _link() {
        for (let i = 0; i < 40 && this.diag.available === false; i++) await this.sleep(500);
    }

    /** Sucht die Lichtfunktionen. Liest nur. */
    async find() {
        if (this.finding || this.running) return this.at;
        this.finding = true; this.at = null; this.noFog = null; this.unanswered = false;
        this.found = 'Suche den Body-Controller ...'; this.emit('change');
        try {
            await this._link();
            for (const target of [BDC, GATEWAY]) {
                let r = null;
                for (let i = 0; i < (target === BDC ? 10 : 3); i++) {
                    r = await this._ask(target, 0x22, FN, 3000);
                    if (r && !(r[0] === 0x7F && (r[2] === 0x21 || r[2] === 0x78))) break;
                    await this.sleep(1000);
                }
                this.log.info('trackflash: 22 D542 an ' + hex([target]) + ': ' + (r ? hex(r) : 'keine Antwort' + (this.failed ? ' (' + this.failed + ')' : '')));
                if (r && r[0] === 0x62) {
                    const sp21 = r.length === 33 && reserves(r);
                    if (r.length === 22 || r.length === 23 || sp21 || (r.length === 35 && reserves(r))) {
                        this.at = target; if (sp21) this.noFog = 'nicht auf diesem BDC';
                        this.found = 'Lichtfunktionen gefunden';
                    } else this.found = 'BDC antwortet, aber unbekannt (' + r.length + ' Bytes)';
                    return this.at;
                }
                if (r) { this.found = 'BDC lehnt ab (NRC ' + hex([r[2]]) + ')'; return null; }
                this.found = 'BDC antwortet nicht'; this.unanswered = true;
            }
            return null;
        } finally { this.finding = false; this.emit('change'); }
    }

    /** Was Scheinwerfer und BDC sonst antworten: nur gelesen. label: wobei (fuers Protokoll), only: nur diese. */
    async survey(label, only) {
        const out = [];
        for (const [name, t, did] of WAYS.filter((w) => !only || only.indexOf(w[0]) >= 0)) {
            if (this.allowed()) break;
            const r = await this._ask(t, 0x22, did, 1000);
            out.push({ name, ok: !!r && r[0] === 0x62, text: !r ? 'nichts' : r[0] === 0x62 ? r.length + ' Bytes' : 'NRC ' + hex([r[2]]) });
            if (r) this.log.info('trackflash: ' + label + ': ' + name + ': ' + hex(r));
        }
        if (!only) { this.report = out.map((x) => x.name + ': ' + x.text); this.log.info('trackflash: ' + this.report.join(', ')); this.emit('change'); }
        return out.filter((x) => x.ok).map((x) => x.name);
    }

    _ran() { const from = this.now() - WINDOW_MS; return this.runs.reduce((n, r) => n + Math.max(0, r[1] - Math.max(r[0], from)), 0); }
    resting() { return this._ran() >= BUDGET_MS ? 'Pause: 1 min Blitzen in 5 min erreicht' : null; }

    async _fn(id, ms) {
        const ticks = Math.round(ms / 10);
        const t = this.now();
        const r = await this._ask(this.at, 0x2E, FN.concat([0x00, id, (ticks >> 8) & 0xFF, ticks & 0xFF]), Math.max(450, Math.min(1000, 3 * this.rtt)));
        if (r) this.rtt = this.rtt * 0.7 + (this.now() - t) * 0.3;
        return r && r[0] === 0x6E ? true : r ? 'NRC ' + hex([r[2]]) : null;
    }

    async _session() {
        for (let i = 0; ; i++) {
            const s = await this._ask(this.at, 0x10, [0x03], 1500);
            if (s && s[0] === 0x50) return null;
            // 22 "Bedingung nicht erfuellt" kann voruebergehen: einmal zurueck in die Grundsitzung und neu
            if (s && s[2] === 0x22 && !i) { await this._ask(this.at, 0x10, [0x01], 1000); await this.sleep(300); continue; }
            if (s) this._refused('Diagnosesitzung', 'NRC ' + hex([s[2]]));
            return 'Diagnosesitzung ' + (s ? 'abgelehnt (NRC ' + hex([s[2]]) + ')' : 'ohne Antwort');
        }
    }

    _refused(what, nrc) { this.refusal = { what, nrc, at: this.now() }; this.log.info('trackflash: ' + what + ' abgelehnt (' + nrc + ')'); this.emit('refused', this.refusal); }

    /**
     * Blitzen. o:
     *   lights   'together' | 'alternate' | 'high' | 'fog'          flashMs
     *   lever    { read() -> Promise, state(), at() }: der Hebel und wann er zuletzt gelesen wurde
     *   hold     blitzen, solange der Hebel gezogen ist; sonst count Blitze (Salve)
     *   abort    eine Salve endet, wenn der Fahrer den Hebel benutzt (nur mit gemessenem Nachlauf)
     *   measure  'echo': nach jedem Blitz messen, wie lange das Signal ihm folgt; 'hold': beim gehaltenen Hebel messen,
     *            wie lange nach jedem Blitz er wieder zu sehen ist (hoert nicht beim Loslassen auf)
     */
    async run(o) {
        if (this.running) return null;
        const why = this.finding ? this.found : !this.at ? this.found : this.resting() || this.allowed();
        if (why) { this.last = { n: 0, ms: 0, why }; this.emit('change'); return this.last; }
        this.running = true; this._stop = null; this.emit('change');
        const t0 = this.now(), on = o.flashMs || 80, count = o.hold ? Infinity : o.count || 4;
        const clear = this.clearMs, need = this.misses;
        let n = 0, end = null, highEnd = null, fogEnd = 0, open = false, unsure = false, lost = 0, reopened = false;
        let missed = 0, cycle = 0, counted = -1, echo = 0, lastFlash = 0;
        // lehnt der BDC das Fernlicht ab (NRC 22), gehen die Nebler allein weiter; beim Messen nicht
        let mode = o.lights, tried = 0, note = null;
        const both = (o.lights === 'together' || o.lights === 'alternate') && !o.measure;
        if (both && o.hold && !this.noFog && this.highOff > t0 && !(this.fogOff > t0)) { mode = 'fog'; note = 'nur Nebler, Fernlicht abgelehnt'; }
        const seen = [];
        const over = () => this._stop || this.allowed() || (this.now() - t0 > MAX_MS ? 'H\u00f6chstdauer 10 s' : null);
        const until = async (t) => { while (this.now() < t && !over()) await this.sleep(Math.min(50, t - this.now())); };
        /** Eine Lesung, die nicht vom eigenen Blitz stammen kann: der Zustand, oder undefined. */
        const clean = async (wait) => {
            const from = highEnd === null ? t0 : highEnd + clear;
            const giveUp = Math.max(this.now(), from) + FRESH_MS;
            for (;;) {
                const at = o.lever.at();
                if (at !== null && at >= from && this.now() - at <= OLD_MS) return o.lever.state();
                if (!wait || over() || this.now() > giveUp) return undefined;
                if (this.now() < from) await until(from);
                else { await o.lever.read(); await this.sleep(10); }
            }
        };
        /** Weiter? null, oder warum nicht. Jede Pause zaehlt einmal. */
        const check = async (wait) => {
            if (!o.lever || (!o.hold && !o.abort)) { if (wait && highEnd !== null) await until(highEnd + CLEAR_MIN); return null; }
            const s = await clean(wait);
            if (s === undefined) return wait ? over() || (o.hold ? 'kein Hebelsignal' : null) : null;
            const pulled = s === 'pull' || s === 'on';
            if (!o.hold) return cycle && s !== 'rest' && s !== null ? 'Hebel benutzt' : null;
            // nach vorn gedrueckt: sofort Schluss, der Fahrer will das Fernlicht
            if (s === 'latch') return 'Dauerfernlicht';
            if (pulled) { if (counted !== cycle) missed = 0; return null; }
            if (counted !== cycle) { counted = cycle; missed++; }
            return missed >= need ? 'losgelassen' : null;
        };
        /** Was ein Befehl ergab: null weiter, sonst das Ende. */
        const sent = async (r) => {
            if (r === true) { lost = 0; return null; }
            // keine Antwort (eine andere App war dazwischen): der naechste Umlauf versucht es neu, nach der Hebelpruefung
            if (r === null) return ++lost >= LOST_MAX ? 'BDC antwortet nicht mehr' : null;
            // die Sitzung ist weg (eine andere App hat sie beendet): einmal neu oeffnen
            if (/NRC (7E|7F)/.test(r) && !reopened) { reopened = true; return this._session(); }
            return 'abgelehnt (' + r + ')';
        };
        try {
            end = await this._session();
            open = !end;
            while (!end && n < count) {
                if ((end = over() || await check(false))) break;
                const fog = mode !== 'high' && !this.noFog && !(this.fogOff > this.now());
                if (mode === 'fog' && !fog) { end = note ? 'Fernlicht und Nebler abgelehnt' : 'Nebler: ' + (this.noFog || 'abgelehnt'); break; }
                let fogAt = null;
                if (fog) {
                    await until(fogEnd + DARK_MS);
                    if ((end = over() || (mode === 'fog' ? await check(true) || over() : null))) break;
                    // zusammen: das Nebellicht bleibt an, bis auch der Fernlichtblitz endet (lag: gemessener Abstand)
                    const ms = mode === 'together' ? on + this.lag : on;
                    fogEnd = this.now() + 1500 + ms;
                    const r = await this._fn(FOG, ms);
                    fogEnd = this.now() + ms;
                    if (mode === 'fog') cycle++;
                    if (r === true) fogAt = this.now();
                    if (typeof r === 'string' && /NRC (12|22|31)/.test(r)) {
                        // 12 / 31: gibt es nicht. 22: gerade nicht erlaubt, spaeter noch einmal versuchen
                        if (/22/.test(r)) this.fogOff = this.now() + 5000; else this.noFog = r;
                        fogEnd = 0;
                        this.log.info('trackflash: Nebellicht abgelehnt (' + r + ')');
                    } else if ((end = await sent(r))) break;
                }
                if (mode !== 'fog') {
                    if ((end = over() || await check(true) || over())) break;
                    const before = highEnd;
                    unsure = true; highEnd = this.now() + 1500 + on;      // solange keine Antwort da ist
                    const r = await this._fn(HIGH, on);
                    if (r === 'NRC 22') {
                        // es hat nicht geblitzt. Vielleicht ist die Sitzung weg: einmal neu oeffnen und noch einmal
                        highEnd = before; unsure = false;
                        if (!tried++) { if ((end = await this._session())) break; continue; }
                        this.highOff = this.now() + 5000; this._refused('Fernlicht', r);
                        if (!both || fogAt === null) { end = 'Fernlicht abgelehnt (NRC 22)'; break; }
                        mode = 'fog'; note = 'nur Nebler, Fernlicht abgelehnt'; cycle++; n++;
                        await until(lastFlash + PERIOD_MS); lastFlash = this.now();
                        continue;
                    }
                    if (r === true) tried = 0;
                    highEnd = this.now() + on; unsure = r === null; cycle++;
                    if ((end = await sent(r))) break;
                    if (r === true && fogAt !== null) this.lag = Math.max(50, Math.min(LAG_MAX, Math.round(this.lag * 0.5 + (this.now() - fogAt) * 0.5)));
                    if (r === true) n++;
                    if (r === true && o.measure === 'echo') {
                        const stop = highEnd + ECHO_MS;
                        while (this.now() < stop && !over()) {
                            await o.lever.read();
                            const s = o.lever.state(), at = o.lever.at();
                            if (at !== null && at > highEnd && s !== 'rest' && s !== null) echo = Math.max(echo, at - highEnd);
                            await this.sleep(20);
                        }
                    }
                    if (r === true && o.measure === 'hold') {
                        const from = highEnd + clear, stop = highEnd + HOLD_MS;
                        let back = null;
                        await until(from);
                        while (back === null && this.now() < stop && !over()) {
                            await o.lever.read();
                            const s = o.lever.state(), at = o.lever.at();
                            if (at !== null && at >= from && (s === 'pull' || s === 'on')) back = at - highEnd;
                            await this.sleep(20);
                        }
                        seen.push(back);
                    }
                } else if (fogAt !== null) n++;
                await until(lastFlash + PERIOD_MS);
                lastFlash = this.now();
            }
        } catch (e) { end = String(e && e.message || e); } finally {
            // Zeit 0 beendet nur die eigene Anforderung; geschickt wird sie nur, wenn noch etwas an sein kann. (Sonst
            // koennte sie einem Fernlicht in die Quere kommen, das der Fahrer inzwischen eingeschaltet hat.)
            if (open) {
                if (!end) await until(Math.max(highEnd || 0, fogEnd));
                if (unsure || (highEnd !== null && highEnd > this.now())) await this._fn(HIGH, 0);
                if (fogEnd > this.now()) await this._fn(FOG, 0);
                await this._ask(this.at, 0x10, [0x01], 1000);
            }
            const t1 = this.now();
            this.runs = this.runs.filter((r) => r[1] > t1 - WINDOW_MS).concat([[t0, t1]]);
            this.last = { n, ms: t1 - t0, why: end || 'fertig', echo, seen, note };
            this.running = false; this.endedAt = t1;
            this.log.info('trackflash: ' + n + ' Blitze in ' + this.last.ms + ' ms, Ende: ' + this.last.why + (note ? ' (' + note + ')' : '') + ', Nebel vor Fern ' + this.lag + ' ms, Nachlauf ' + clear
                + ' ms' + (o.measure === 'echo' ? ', gemessen ' + echo + ' ms' : '') + (seen.length ? ', Hebel gesehen ' + seen.map((x) => (x === null ? '-' : x)).join(' ') : ''));
            this.emit('change');
        }
        return this.last;
    }

    stop(why) { if (this.running && !this._stop) this._stop = why || 'gestoppt'; }
}

/** Aus der Messung: der Nachlauf, oder null (das Signal folgt den Blitzen zu lange). */
const clearOf = (echo) => (echo + CLEAR_MORE > CLEAR_MAX ? null : Math.max(CLEAR_MIN, Math.round(echo + CLEAR_MORE)));
/** Aus der Halte-Messung: { clear, misses } (nach wie vielen ms und Pausen ohne Hebel "losgelassen" gilt), oder null. */
function holdOf(clear, seen) {
    if (seen.length < 4) return null;
    let run = 0, max = 0, late = 0;
    seen.forEach((x) => { run = x !== null ? 0 : run + 1; max = Math.max(max, run); late = Math.max(late, x || 0); });
    // die erste Lesung im Fenster kommt immer etwas nach clear: erst deutlich spaeter heisst, dass das Signal erst zurueckkommt
    return max > 2 || run === seen.length ? null : { clear: late > clear + 80 ? late + CLEAR_MORE : clear, misses: max + 1 };
}

module.exports = { Flasher, HIGH, FOG, CLEAR_MS, CLEAR_MIN, CLEAR_MAX, MAX_MS, BUDGET_MS, clearOf, holdOf };
