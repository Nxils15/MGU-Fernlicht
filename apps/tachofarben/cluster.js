'use strict';
/**
 * cluster.js - bringt die Farben ueber cluster-render auf den Tacho.
 *
 * Es wird kein Tacho nachgebaut: BMWs eigene Pixel werden eingefaerbt. Jeder Farbkanal des Displays wird mit dem Wert
 * aus dem Bild "tint" multipliziert (Art A: je Kanal eine Ebene, Ziel * k + Grund * (1 - k); Art B: eine Ebene mit "min").
 * Weisse Zahlen nehmen so genau die Farbe an, Schwarz bleibt Schwarz, Nadel und Werte laufen von BMW weiter. Darueber
 * liegt auf Wunsch das Leuchten, nur dazugezaehlt: Striche und Nadel bleiben sichtbar. Die Ebenen sind unterste Klasse (ambient) und draengen niemanden weg (contend 0).
 * Geht die App weg, ist nach dem Abbau der Verbindung wieder der BMW-Tacho da.
 *
 * Beim Abstellen (Fahrzeugzustand 12 oder bis 5) wird alles abgebaut, bei 8 nichts Neues gezeigt: Ebenen,
 * die genau dann aufgehen, wenn der Tacho ausgeht, wertet cluster-render als Fehler.
 */
const { ClusterRender } = require('./cluster_render_client');
const M = require('./feld');
const { BOX } = require('./anzeige');

const VAR = 'precision mediump float;\nvarying vec2 v_uv;\nuniform vec4 u_r;\n';
const AT = 'texture2D(u_t, u_r.xy + v_uv * u_r.zw)', one = (c) => VAR + 'uniform sampler2D u_t;\nuniform float u_base;\nvoid main() { float k = ' + AT + '.' + c + '; gl_FragColor = vec4(vec3(u_base * (1.0 - k)), k); }';
const FS = {
    // Ziel = BMW * k + Grund * (1 - k): Weiss wird zur Farbe, der dunkle Hintergrund bleibt, wie er ist
    r: one('r'), g: one('g'), b: one('b'),
    min: VAR + 'uniform sampler2D u_t;\nuniform float u_base;\nvoid main() { gl_FragColor = vec4(max(' + AT + '.rgb, vec3(u_base)), 1.0); }',
    ring: VAR + 'uniform sampler2D u_c;\nuniform sampler2D u_a;\nvoid main() { vec2 p = u_r.xy + v_uv * u_r.zw; gl_FragColor = vec4(texture2D(u_c, p).rgb, texture2D(u_a, p).r); }',
};
const TARGET = 'panel';

class Cluster {
    constructor(log, onChange, socketPath) {
        this.log = log; this.onChange = onChange || (() => {}); this.path = socketPath;
        this.cr = null; this.want = null; this.state = 'aus'; this.reason = ''; this.fault = ''; this.others = []; this.cond = undefined; this.aside = false; this.log2 = []; this.sent = {};
    }
    /** Fahrzeugzustand 1..12 (kit/condition.js) */
    condition(n) {
        const was = this._gate();
        this.cond = n;
        if (this._gate() !== was) { this.log.info('Fahrzeugzustand ' + n + ': ' + this._gate()); this._apply(); }
    }
    _gate() { const c = this.cond; return c === undefined ? 'frei' : c <= 5 || c === 12 ? 'weg' : c === 8 ? 'halten' : 'frei'; }

    /** Kurz Platz machen: Ebenen aus, Verbindung bleibt. Nach etwa 3 s holt der Tacho BMWs rechtes Feld zurueck. */
    step(aside) { if (this.aside === aside) return; this.aside = aside; this._apply(); }

    /** want: null (aus) oder { tint, ring, glow (Buffer, ring/glow null: kein Leuchten), box { x, y, w, h, img } (eigene Anzeige, null: keine), base (0..1, Helligkeit des Tacho-Hintergrunds), art: { L: 'A'|'B', R: ... } } */
    show(want) { this.want = want; this._apply(); }
    _apply() {
        const g = this._gate();
        if (this.aside && this.cr && this.want && g !== 'weg') { this.layers.forEach((l) => { if (l.on) { l.on = false; this.cr.set(l.ref, { visible: false }); } }); return; }
        if (this.aside && !this.cr) return;
        if (!this.want || g === 'weg') { this._drop(); return; }
        if (!this.cr) { if (g === 'halten') return; this._make(); }
        const w = this.want, cr = this.cr;
        this._pixels('tint', w.tint);
        if (w.ring && w.glow) { this._pixels('ring', w.ring); this._pixels('glow', w.glow); }
        this.layers.forEach((l) => { if (l.kind !== 'ring' && l.kind !== 'box' && l.base !== w.base) { l.base = w.base; cr.uniform(l.ref, 'u_base', [w.base]); } });
        if (w.box) {
            const p = [w.box.x, w.box.y, w.box.w, w.box.h].join();
            if (this.sent.boxAt !== p) { this.sent.boxAt = p; cr.set(this.assets.box, { x: w.box.x, y: w.box.y, w: w.box.w, h: w.box.h }); }
            this._pixels('box', w.box.img);
        }
        this.layers.forEach((l) => { const on = l.kind === 'box' ? !!w.box : l.kind === 'ring' ? !!(w.ring && w.glow) : l.kind === w.art[l.side]; if (l.on !== on) { l.on = on; cr.set(l.ref, { visible: on }); } });
    }
    _pixels(name, buf) { if (this.sent[name] === buf) return; this.sent[name] = buf; this.cr.pixels(this.assets[name], null, buf); }
    _make() {
        const cr = this.cr = new ClusterRender('tachofarben', this.path), asset = (s, format) => cr.asset({ target: TARGET, format, w: s[0], h: s[1], sampling: 'bilinear' });
        this.sent = {}; this.layers = []; this.fault = ''; this._set('verbindet', '');
        this.assets = { tint: asset(M.TINT, 'rgba8'), ring: asset(M.RING, 'rgba8'), glow: asset(M.GLOW, 'r8') };
        Object.keys(M.SIDES).forEach((side) => {
            const S = M.SIDES[side], add = (kind, fs, z, look, binds) => {
                const ref = cr.effect(Object.assign({ target: TARGET, klass: 'ambient', z, x: S.x, y: S.y, w: S.w, h: S.h, visible: false, contend: 0, fs }, look));
                cr.uniform(ref, 'u_r', [S.x / M.W, S.y / M.H, S.w / M.W, S.h / M.H]);
                Object.keys(binds).forEach((k) => cr.bind(ref, k, this.assets[binds[k]]));
                this.layers.push({ ref, side, kind, on: false });
            };
            ['r', 'g', 'b'].forEach((c, i) => add('A', FS[c], -900 + i, { blend: 'alpha', blend_src: 'one', blend_dst: 'src_alpha', color_mask: c }, { u_t: 'tint' }));
            add('B', FS.min, -900, { blend: 'min', color_mask: 'rgb' }, { u_t: 'tint' });
            add('ring', FS.ring, -890, { blend: 'add', color_mask: 'rgb' }, { u_c: 'ring', u_a: 'glow' });
        });
        this.assets.box = cr.image({ target: TARGET, klass: 'content', z: 0, x: BOX.x, y: BOX.y, w: BOX.w, h: BOX.h, iw: BOX.w, ih: BOX.h, visible: false, contend: 0 });
        this.layers.push({ ref: this.assets.box, side: 'R', kind: 'box', on: false });
        const mine = (fn) => function () { if (self.cr === cr) fn.apply(null, arguments); }, self = this;
        cr.on('ready', mine(() => {
            // ohne diese Faehigkeit wuerde die Ebene den Tacho verdecken statt faerben
            if (!cr.renderState || cr.backend === 'id8') { this.log.warn('cluster-render kann nicht mischen'); this._drop(); this.fault = 'Cluster renderer im Store aktualisieren'; this._set('geht nicht', this.fault); return; }
            this._set('verbunden', ''); cr.status();
        }));
        cr.on('disconnected', mine(() => this._set('verbindet', 'Cluster renderer weg')));
        cr.on('target', mine((name, state, holder, reason) => { if (name === TARGET) this._set(state === 'shown' ? 'an' : state, [holder, reason].filter(Boolean).join(', ')); }));
        cr.on('layer', mine((ref, state, reason) => { if (state === 'error') { this.fault = reason || 'Ebene abgelehnt'; this.log.warn('Ebene ' + ref + ': ' + reason); this.onChange(); } }));
        cr.on('refused', mine((op, ref, reason) => { this.fault = op + ': ' + reason; this.log.warn('abgelehnt: ' + this.fault); this.onChange(); }));
        cr.on('quarantine', mine((reason) => { if (reason) { this.fault = 'Bis zum nächsten Zündungswechsel gesperrt'; this.log.warn('Quarantaene: ' + reason); } else this.fault = ''; this.onChange(); }));
        cr.on('status', mine((text) => {
            const o = []; String(text || '').split('\n').forEach((l) => { const m = /^layer \d+ \w+ of (\S+) on panel, \w+ z -?\d+: shown/.exec(l); if (m && m[1] !== 'tachofarben' && o.indexOf(m[1]) < 0) o.push(m[1]); });
            if (o.join() !== this.others.join()) { this.others = o; this.onChange(); }
        }));
        cr.connect();
    }
    ask() { if (this.cr && this.cr.ready) this.cr.status(); }
    /** Wie oft der Platz auf dem Tacho in der letzten Minute wechselte. */
    flips() { const t = process.uptime() - 60; return this.log2.filter((q) => q[0] > t).length; }
    _drop() { if (this.cr) { this.cr.close(); this.cr = null; } this.sent = {}; this.others = []; this._set('aus', ''); }
    _set(s, r) { if (s === this.state && r === this.reason) return; this.state = s; this.reason = r; this.log2 = [[process.uptime(), s, r]].concat(this.log2).slice(0, 40); this.log.info('Tacho: ' + s + (r ? ' (' + r + ')' : '')); this.onChange(); }
}
module.exports = { Cluster, FS };
