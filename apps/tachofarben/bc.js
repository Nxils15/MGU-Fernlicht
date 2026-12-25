'use strict';
/**
 * bc.js - die BC-Taste am Blinkerhebel, nur mitgelesen: press() bei jedem kurzen Druck. Lang gedrueckt ist BMWs Zuruecksetzen.
 * Erkennung nach M Track (MIT, Copyright (c) 2026 markwwd; siehe NOTICE).
 */
const LIGHT = 'de.bmw.body.Light', BIT = 0x40, PRESS_MS = 1200;
class BcButton {
    constructor(signals, log, press) { this.signals = signals; this.log = log; this.press = press; this.down = null; this.seen = false; this.count = 0; }
    start(n) {
        Promise.resolve().then(() => this.signals.watch(LIGHT, '1', { IndicatorSteeringColumn: (v) => this.feed(v && typeof v === 'object' ? v.operationColumnStalks : v) }, this.log)).then((r) => { if (r && r.error) throw new Error(r.error); })
            .catch((e) => { this.log.warn(LIGHT + ': ' + (e && e.message || e)); if ((n || 0) < 10) setTimeout(() => this.start((n || 0) + 1), 3000 * ((n || 0) + 1)); });
    }
    feed(raw) {
        if (typeof raw !== 'number' || raw < 0 || raw >= 255) return;
        const on = (raw & BIT) !== 0, t = process.uptime() * 1000;
        if (!this.seen) { this.seen = true; return; }
        if (on) { if (this.down === null) this.down = t; return; }
        if (this.down !== null && t - this.down <= PRESS_MS) { this.count++; this.press(); }
        this.down = null;
    }
}
module.exports = { BcButton };
