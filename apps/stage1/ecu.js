'use strict';
/**
 * ecu.js - Motorwerte waehrend einer Vollgasfahrt, nur gelesen (kit/readonly-diag.js laesst nichts anderes durch).
 *
 * Kennungen und Umrechnungen aus idrive7-apps (MIT, cauliflowermossgrape): apps/live_data/builtin/DME8FF_R.json (B38,
 * B48, B58) und apps/car_vitals/app.json (genormte OBD-Werte als Ersatz). Druecke in bar absolut.
 */
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const { DidReader } = require('./kit/dids');
const { split } = require('./kit/sgbd');
const DME = 0x12;
const did = (d, bytes, factor, offset, lo, hi, at, signed) => ({ did: d, bytes, factor, offset: offset || 0, min: lo, max: hi, at: at || 0, signed: !!signed });
const obd = (d, bytes, factor, offset, lo, hi, at) => ({ obd: d, bytes, factor, offset: offset || 0, min: lo, max: hi, at: at || 0 });
const WANT = {
    boost: [did('4205', 2, 0.000078125, 0, 0.3, 5), did('F470', 2, 0.0003125, 0, 0.3, 5, 3), did('F487', 2, 0.0003125, 0, 0.3, 5, 1), did('F40B', 1, 0.01, 0, 0.3, 2.56), obd('0B', 1, 0.01, 0, 0.3, 2.56)],
    target: [did('4AB0', 2, 0.0000390625, 0, 0.3, 5), did('F470', 2, 0.0003125, 0, 0.3, 5, 1)],
    rail: [did('58EF', 2, 0.005, 0, 5, 400), did('F423', 2, 0.1, 0, 5, 500), did('F459', 2, 0.1, -1, 5, 500), obd('23', 2, 0.1, 0, 5, 500)],
    knock: [did('554C', 1, 0.375, 0, -30, 30, 0, true)],
    iat: [did('59D4', 2, 0.0234375, -273.15, -40, 150), did('F477', 1, 1, -40, -40, 150, 1), did('F40F', 1, 1, -40, -40, 150), obd('0F', 1, 1, -40, -40, 150)],
};
const BARO = [did('4201', 2, 0.0000390625, 0, 0.5, 1.15), did('F433', 1, 0.01, 0, 0.5, 1.15), obd('33', 1, 0.01, 0, 0.5, 1.15)];
const KEYS = Object.keys(WANT);

class Ecu {
    constructor(signals, log) {
        this.log = log; this.link = new ReadOnlyDiag(signals, log); this.rd = new DidReader(this.link, { ecu: DME });
        this.found = {}; this.multi = null; this.state = 'noch nicht gefragt'; this.probed = false; this.busy = false; this.baro = null; this.cyl = null; this.useDid = false; this.ready = false; this.turn = 0; this.off = false;
    }
    async init() { try { await this.link.init(); this.ready = true; } catch (e) { this.state = 'keine Diagnoseverbindung'; this.log.warn('ecu: ' + (e && e.message || e)); } }

    /** Einmal bei laufendem Motor: Welche Werte gibt dieses Steuergeraet her, und gehen mehrere in einer Anfrage? */
    async probe() {
        if (!this.ready || this.busy || this.off) return false;
        this.busy = true; this.state = 'fragt den Motor';
        try {
            this.link.wake(DME);
            for (const k of KEYS) { if (this.off) return false; const v = await this.rd.value(k, WANT[k]); this.found[k] = v === null ? null : WANT[k][this.rd.pick[k]]; }
            const own = KEYS.filter((k) => this.found[k] && this.found[k].did && this.found[k].did[0] !== 'F');       // die genormten haben noch andere Werte dabei
            this.multi = null;
            if (own.length >= 2) {
                const m = { keys: own, dids: own.map((k) => parseInt(this.found[k].did, 16)), lens: {} }; own.forEach((k, i) => { m.lens[m.dids[i]] = this.found[k].bytes; });
                const x = await this._many(m); if (x && own.every((k) => x[k] !== null)) this.multi = m;
            }
            this.baro = await this.rd.value('baro', BARO);
            await this._cylinders();
            const n = KEYS.filter((k) => this.found[k]);
            this.probed = n.length > 0; this.state = n.length ? n.length + ' von ' + KEYS.length + ' Werten' + (this.multi ? ', schnell' : '') : 'Motor antwortet nicht';
            this.log.info('ecu: ' + KEYS.map((k) => k + '=' + (this.found[k] ? DidReader.label(this.found[k]) : '-')).join(' ') + ', zusammen: ' + (this.multi ? this.multi.keys.join('+') : 'nein') + ', Luftdruck ' + this.baro + ', Zylinder ' + this.cyl);
            return this.probed;
        } finally { this.busy = false; }
    }
    async _cylinders() {
        for (const d of [false, true]) { const s = await this.rd.supported(DME, 0xA0, d); if (s) { const n = s.filter((x) => x >= 0xA2 && x <= 0xA9).length; if (n) { this.cyl = n; this.useDid = d; return; } } }
        this.cyl = null;
    }
    async _many(m) {
        let u = null; try { u = await this.link.readMany(DME, m.dids, 1500); } catch (e) { return null; }
        const parts = u && u[0] === 0x62 ? split(u, m.lens) : null; if (!parts) return null;
        const out = {}; m.keys.forEach((k, i) => { out[k] = this._value(this.found[k], parts[m.dids[i]]); }); return out;
    }
    _value(c, b) {
        if (!b || b.length < 3 + c.bytes) return null;
        let raw = 0; for (let i = 0; i < c.bytes; i++) raw = raw * 256 + b[3 + i];
        if (c.signed && raw >= Math.pow(2, 8 * c.bytes - 1)) raw -= Math.pow(2, 8 * c.bytes);
        const v = raw * c.factor + c.offset; return v < c.min || v > c.max ? null : v;
    }
    readBaro() { return this.probed && !this.off ? this.rd.value('baro', BARO).catch(() => null) : Promise.resolve(null); }
    /** Ein Messpunkt: alles auf einmal, oder reihum, was einzeln gelesen werden muss. null: nichts gelesen. */
    async sample() {
        if (!this.probed || this.off) return null;
        const got = this.multi ? await this._many(this.multi) : {}, single = KEYS.filter((k) => this.found[k] && !(this.multi && this.multi.keys.indexOf(k) >= 0));
        if (single.length && !this.off) { const k = single[this.turn++ % single.length], v = await this.rd.read(this.found[k]); return Object.assign({}, got, { [k]: v }); }
        return got;
    }
    /** Zuendaussetzer je Zylinder in diesem Fahrzyklus, oder null. */
    async misfires() {
        if (!this.probed || !this.cyl || this.off) return null;
        const out = [];
        for (let i = 0; i < this.cyl; i++) { const r = await this.rd.monitor(DME, 0xA2 + i, this.useDid), x = r && r.filter((y) => y.tid === 0x0C)[0]; if (!x) return null; out.push(x.value); }
        return out;
    }
}
module.exports = { Ecu, WANT, KEYS, DME };
