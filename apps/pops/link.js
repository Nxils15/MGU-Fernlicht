'use strict';
/** link.js - Verbindung zum Tondienst pops-audiod (Unix-Socket, eine JSON-Nachricht je Zeile). Verbindet sich selbst neu. */
const net = require('net');
const SOCKET = process.env.POPS_SOCKET || '/run/pops-audiod/audiod.sock';
const STALE_MS = 4000;

class Link {
    constructor(log, onStatus) { this.log = log; this.onStatus = onStatus || (() => {}); this.sock = null; this.up = false; this.error = null; this.cfg = null; this.status = null; this.at = 0; this.sentAt = 0; this.since = Date.now(); }

    connect() {
        const s = net.connect(SOCKET); let rx = '';
        this.sock = s; s.setEncoding('utf8');
        s.on('connect', () => { this.up = true; this.error = null; this.log.info('pops: Tondienst verbunden'); if (this.cfg) this.send({ op: 'config', cfg: this.cfg }); });
        s.on('data', (d) => {
            const l = (rx + d).split('\n'); rx = l.pop(); if (rx.length > 65536) rx = '';
            l.forEach((x) => { try { const m = JSON.parse(x); if (m && m.op === 'status') { this.status = m; this.at = Date.now(); this.onStatus(); } } catch (e) { /* egal */ } });
        });
        s.on('error', (e) => { const c = e.code || e.message; if (c !== this.error) this.log.warn('pops: Tondienst: ' + c); this.error = c; });
        s.on('close', () => { this.up = false; this.sock = null; this.status = null; this.onStatus(); setTimeout(() => this.connect(), 2000); });
    }

    send(m) {
        if (!this.up || !this.sock || this.sock.bufferSize > 65536) return false;
        this.sock.write(JSON.stringify(m) + '\n'); return true;
    }
    configure(cfg) { this.cfg = cfg; this.send({ op: 'config', cfg }); }
    /** Hoechstens 25 Mal pro Sekunde. */
    params(p) { const t = Date.now(); if (p && Math.abs(t - this.sentAt) >= 40) { this.sentAt = t; this.send(Object.assign({ op: 'params' }, p)); } }

    /** Status des Dienstes, solange er antwortet. */
    get live() { return this.up && this.status && Date.now() - this.at < STALE_MS ? this.status : null; }
    get why() {
        if (this.live) return 'l\u00e4uft';
        if (this.up) return 'antwortet nicht';
        return this.error === 'ENOENT' || this.error === 'ECONNREFUSED' ? 'l\u00e4uft nicht: Headunit neu starten' : this.error ? 'nicht erreichbar (' + this.error + ')' : 'verbindet ...';
    }
}
module.exports = { Link };
