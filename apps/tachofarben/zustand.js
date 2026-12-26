'use strict';
/**
 * zustand.js - laeuft das Auto? Und: was ist beim Start passiert? Reine Logik, ohne Auto pruefbar (test/tacho/start.js).
 *
 * Das Auto schickt seinen Zustand in zwei Kopien (kit/condition.js). Beim Hochfahren der Headunit kann eine davon noch den
 * alten Stand haben ("abgestellt") oder leer sein. Wuerde einfach das zuletzt Gemeldete gelten, blieben die Farben aus. Darum:
 *  - "Aus" zaehlt nicht, wenn die andere Kopie "an" sagt und diese hier noch nie "an" war (oder nur die Teilnetze nennt);
 *  - ein "Aus" von frueher gilt nicht mehr, wenn das Auto deutlich faehrt;
 *  - "wird gestartet" (8) laenger als START_S heisst: die Meldung danach ging verloren.
 * Ein echtes Abstellen (dieselbe Kopie wechselt von an auf aus) gilt immer sofort.
 */
const { fromValue } = require('./kit/condition');
const START_S = 20, OLD_S = 5, LIVE_S = 30, DRIVE_KMH = 6, DRIVE_S = 2;
const on = (n) => n === 7 || n === 10;

class Zustand {
    /** tell(n): neuer Zustand 1..12; note(text): fuers Start-Protokoll */
    constructor(tell, note) { this.tell = tell; this.note = note || (() => {}); this.copies = {}; this.n = undefined; this.at = 0; this.live = false; this.fast = 0; this.said = undefined; }
    _say(n, why) { if (n === this.said) return; this.said = n; this.note('Zustand ' + n + (why ? ' (' + why + ')' : '')); this.tell(n); }
    /** Eine Kopie meldet sich. t in Sekunden. */
    feed(name, v, t) {
        const strict = fromValue(v, true), n = strict === undefined ? fromValue(v) : strict, c = this.copies[name];
        if (n === undefined || (c && c.n === n)) return;
        const been = !!c && c.on, other = Object.keys(this.copies).some((k) => k !== name && on(this.copies[k].n));
        this.copies[name] = { n, on: been || (strict !== undefined && on(n)) };
        if (!on(n) && other && (!been || strict === undefined)) { this.note(name.slice(0, 8) + ' sagt ' + n + ', zählt nicht'); return; }
        this.n = n; this.at = t; this.live = been; this.fast = 0;
        this._say(n);
    }
    /** Tempo in km/h, bei jeder Meldung. */
    speed(kmh, t) {
        if (this.said === undefined || on(this.said)) return;
        if (!(kmh >= DRIVE_KMH) || t - this.at < (this.live ? LIVE_S : OLD_S)) { this.fast = 0; return; }
        if (!this.fast) this.fast = t; else if (t - this.fast >= DRIVE_S) this._say(10, 'fährt');
    }
    tick(t) { if (this.said === 8 && t - this.at >= START_S) this._say(10, 'nach ' + START_S + ' s'); }
    /** Steht es auf aus, lohnt es sich nachzufragen. */
    get off() { return this.said !== undefined && !on(this.said); }
}

/** Was beim Start passiert ist, kurz genug fuer einen QR-Code: Sekunden seit dem Start der App und Text. */
class Protokoll {
    constructor(uptime, t0) { this.t0 = t0; this.lines = ['Start ' + Math.round(uptime) + ' s nach Headunit']; this.last = ''; }
    add(text, t) {
        if (text === this.last || this.lines.length >= 26) return;
        this.last = text; this.lines.push(Math.round(t - this.t0) + ' ' + String(text).slice(0, 36));
    }
    text() { return this.lines.join('\n').slice(0, 460); }
}
module.exports = { Zustand, Protokoll };
