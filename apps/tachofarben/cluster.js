'use strict';
/**
 * cluster.js - bringt die Farben ueber cluster-render auf den Tacho.
 *
 * Es wird kein Tacho nachgebaut: BMWs eigene Pixel werden eingefaerbt. Jeder Farbkanal des Displays wird mit dem Wert
 * aus dem Bild "tint" multipliziert (Art A: je Kanal eine Ebene, Ziel * k + Grund * (1 - k); Art B: eine Ebene mit "min").
 * Weisse Zahlen nehmen so genau die Farbe an, Schwarz bleibt Schwarz, Nadel und Werte laufen von BMW weiter. Darueber
 * liegt auf Wunsch das Leuchten, nur dazugezaehlt: Striche und Nadel bleiben sichtbar. Die Ebenen sind unterste Klasse (ambient) und draengen niemanden
 * weg (contend 0); einzige Ausnahme ist BMWs Abbiegepfeil, siehe _route().
 * Geht die App weg, ist nach dem Abbau der Verbindung wieder der BMW-Tacho da.
 *
 * Beim Abstellen (Fahrzeugzustand 12 oder bis 5) wird alles abgebaut, bei 8 nichts Neues gezeigt: Ebenen,
 * die genau dann aufgehen, wenn der Tacho ausgeht, wertet cluster-render als Fehler.
 */
const { ClusterRender } = require('./cluster_render_client');
const M = require('./feld');
const { table, seen, blocked, arrowOn, overOf } = require('./slots');

const VAR = 'precision mediump float;\nvarying vec2 v_uv;\nuniform vec4 u_r;\n';
const AT = 'texture2D(u_t, u_r.xy + v_uv * u_r.zw)', one = (c) => VAR + 'uniform sampler2D u_t;\nuniform float u_base;\nvoid main() { float k = ' + AT + '.' + c + '; gl_FragColor = vec4(vec3(u_base * (1.0 - k)), k); }';
const FS = {
    // Ziel = BMW * k + Grund * (1 - k): Weiss wird zur Farbe, der dunkle Hintergrund bleibt, wie er ist
    r: one('r'), g: one('g'), b: one('b'),
    min: VAR + 'uniform sampler2D u_t;\nuniform float u_base;\nvoid main() { gl_FragColor = vec4(max(' + AT + '.rgb, vec3(u_base)), 1.0); }',
    // Messbild: links gruen, rechts magenta
    mark: VAR + 'uniform sampler2D u_a;\nvoid main() { gl_FragColor = vec4(v_uv.x < 0.5 ? vec3(0.1, 1.0, 0.2) : vec3(1.0, 0.1, 1.0), texture2D(u_a, u_r.xy + v_uv * u_r.zw).r); }',
    ring: VAR + 'uniform sampler2D u_c;\nuniform sampler2D u_a;\nvoid main() { vec2 p = u_r.xy + v_uv * u_r.zw; gl_FragColor = vec4(texture2D(u_c, p).rgb, texture2D(u_a, p).r); }',
};
const TARGET = 'panel';

class Cluster {
    constructor(log, onChange, socketPath) {
        this.log = log; this.onChange = onChange || (() => {}); this.path = socketPath;
        this.cr = null; this.want = null; this.state = 'aus'; this.reason = ''; this.fault = ''; this.others = []; this.cond = undefined; this.aside = false; this.slot = '0x203'; this.belt = false; this.first = false; this.clearAt = 0; this.arrow = false; this.poll = null; this.mode = '0,1'; this.boxAt = 0; this.frontAt = 0; this.push = 0; this.pushes = []; this.over = null; this.shownAt = 0; this.isFront = false; this.log2 = []; this.sent = {};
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

    /**
     * Auf welchem Platz der Cluster renderer die Ebene zeigt (die App sagt, was sie erwartet; es gilt, was er selbst meldet).
     * Auf dem Platz des Abbiegepfeils (slots.js) zeigt BMW auch den Gurt-Hinweis: dort wird die Tabelle viermal je Sekunde
     * gelesen. Nach jedem Verbinden wird erst gezeichnet, wenn der Platz bekannt und frei ist.
     */
    place(slot) {
        if (slot === this.slot) return;
        this.slot = slot; this.over = overOf(slot); this.boxAt = 0; this.pushes = []; clearInterval(this.poll); this.poll = null; this._hold();
        if (this._beside()) this.poll = setInterval(() => { if (this.cr && this.cr.ready) this.cr.status(); }, 250);
        this._apply(); this.ask(); this.onChange();
    }
    _beside() { return this.slot !== '0x203'; }
    _hold() { this.isFront = false; this.belt = true; this.first = true; this.clearAt = 0; }
    _guard(text) {
        const real = /^target panel: slot (0x[0-9a-f]+)/m.exec(text);
        if (real && real[1] !== this.slot) this.place(real[1]);
        const tab = table(text), t = process.uptime(), was = this.belt;
        if (!this._beside()) this.belt = false;
        else if (!Object.keys(tab).length) return;
        else if (blocked(tab, parseInt(this.slot, 16), this.arrow, this.over)) { this.belt = true; this.first = false; this.clearAt = 0; }
        else if (this.belt) { if (!this.clearAt) this.clearAt = t; if (this.first || t - this.clearAt >= 1.5) this.belt = false; }
        if (!this.belt) this.first = false;
        this._route(tab, t);
        if (was !== this.belt) { if (this._beside()) this.log.info('Platz ' + this.slot + (this.belt ? ': BMW braucht ihn, Farben weg' : ': frei')); this._apply(); this.onChange(); }
    }

    /**
     * Auf 0x101 und 0x102 liegt immer etwas von BMW (this.over), auf dem Platz des Abbiegepfeils nur bei Navigation; der
     * Ablauf ist derselbe. BMWs Abbiegepfeil liegt auf demselben Platz. Normal blendet der Cluster renderer ihn aus ("guide hold");
     * liegen wir selbst dort, tut er das nicht, und sobald eine Route laeuft, bekaeme der Pfeil den Platz.
     * Darum, solange eine Route da ist: yield 0 (wir bleiben vor dem Pfeil). Ist der Pfeil schon zu sehen, kurz contend 1:
     * dann nimmt der Cluster renderer ihn weg, und BMW stellt ihn hinter uns wieder an. contend 1 naehme auch den
     * Gurt-Hinweis weg. Deshalb nur, wenn die eben gelesene Tabelle den Pfeil vorn zeigt, seit 1 s, und nur bis wir vorn
     * sind (der Cluster renderer wartet erst 2 s, dann laedt er; darum bis 10 s). Hoechstens viermal je Minute und zwanzigmal je Route,
     * danach bleibt der Pfeil.
     */
    _route(tab, t) {
        const s = parseInt(this.slot, 16), a = arrowOn(tab, s, this.over);
        if (a.there) this.boxAt = t;
        const route = (!this.arrow || !!this.over) && !!this.boxAt && t - this.boxAt < 60;
        if (!route) this.pushes = [];
        // eine Minute am Stueck vorn: die Zaehlung beginnt neu
        this.isFront = seen(tab, s, true);
        if (!this.isFront) this.shownAt = 0; else if (!this.shownAt) this.shownAt = t; else if (t - this.shownAt > 60) this.pushes = [];
        const lose = route && a.shown && !this.belt && !this.aside && !!this.want && this._gate() !== 'weg' && !this.isFront;
        if (!lose) { this.frontAt = 0; this.push = 0; }
        else if (!this.frontAt) this.frontAt = t;
        else if (this.push) { if (t - this.push > 10) { this.push = 0; this.frontAt = t + 10; } }
        else if (t - this.frontAt >= 1 && this.pushes.length < 20 && this.pushes.filter((q) => t - q < 60).length < 4) {
            this.pushes.push(t); this.push = t;
            this.log.info('Route: Abbiegepfeil ausblenden (' + this.pushes.length + ')');
        }
        this._mode(this.push ? 1 : 0, route ? 0 : 1);
    }
    _mode(contend, stay) {
        const m = contend + ',' + stay;
        if (m === this.mode || !this.cr) return;
        this.mode = m; this.layers.forEach((l) => this.cr.set(l.ref, { contend, yield: stay }));
    }

    /** want: null (aus) oder { tint, ring, glow (Buffer, ring/glow null: kein Leuchten), base (0..1, Helligkeit des Tacho-Hintergrunds), art: { L: 'A'|'B'|'C', R: ... }, mark (Buffer oder null: Messbild) } */
    show(want) { this.want = want; this._apply(); }
    _apply() {
        const g = this._gate();
        if ((this.aside || this.belt) && this.want && g !== 'weg') {
            if (!this.cr) { if (g === 'halten') return; this._make(); }
            this._hide();
            return;
        }
        if (!this.want || g === 'weg') { this._drop(); return; }
        if (!this.cr) { if (g === 'halten') return; this._make(); }
        const w = this.want, cr = this.cr;
        if (w.mark && !this.assets.mark) this._mark(w.mark);
        this._pixels('tint', w.tint);
        if (w.ring && w.glow) { this._pixels('ring', w.ring); this._pixels('glow', w.glow); }
        this.layers.forEach((l) => { if (l.kind !== 'ring' && l.kind !== 'C' && l.kind !== 'mark' && l.base !== w.base) { l.base = w.base; cr.uniform(l.ref, 'u_base', [w.base]); } });
        this.layers.forEach((l) => { const on = l.kind === 'mark' ? !!w.mark : l.kind === 'ring' || l.kind === 'C' ? !!(w.ring && w.glow) && (l.kind === 'C') === (w.art[l.side] === 'C') : l.kind === w.art[l.side]; if (l.on !== on) { l.on = on; cr.set(l.ref, { visible: on }); } });
    }
    /** Das Messbild kommt nur beim Ansehen eines Platzes dazu, ueber den ganzen Tacho. */
    _mark(buf) {
        this.assets.mark = this.cr.asset({ target: TARGET, format: 'r8', w: M.GLOW[0], h: M.GLOW[1], sampling: 'bilinear' });
        const m = this.mode.split(','), ref = this.cr.effect({ target: TARGET, klass: 'ambient', z: -800, x: 0, y: 0, w: M.W, h: M.UNTEN, visible: false, contend: Number(m[0]), yield: Number(m[1]), fs: FS.mark, blend: 'alpha', color_mask: 'rgba' });
        this.cr.uniform(ref, 'u_r', [0, 0, 1, M.UNTEN / M.H]); this.cr.bind(ref, 'u_a', this.assets.mark); this.layers.push({ ref, side: 'L', kind: 'mark', on: false });
        this._pixels('mark', buf);
    }
    _hide() { this.layers.forEach((l) => { if (l.on) { l.on = false; this.cr.set(l.ref, { visible: false }); } }); }
    _pixels(name, buf) { if (this.sent[name] === buf) return; this.sent[name] = buf; this.cr.pixels(this.assets[name], null, buf); }
    _make() {
        const cr = this.cr = new ClusterRender('tachofarben', this.path), asset = (s, format) => cr.asset({ target: TARGET, format, w: s[0], h: s[1], sampling: 'bilinear' });
        this.sent = {}; this.layers = []; this.mode = '0,1'; this.push = 0; this.frontAt = 0; this.fault = ''; this._hold(); this._set('verbindet', '');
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
            // Art C: deckend, mit Alpha: falls der Tacho diesen Platz erst fuer sich zeichnet und dann auflegt
            add('C', FS.ring, -890, { blend: 'alpha', color_mask: 'rgba' }, { u_c: 'ring', u_a: 'glow' });
        });
        const mine = (fn) => function () { if (self.cr === cr) fn.apply(null, arguments); }, self = this;
        cr.on('ready', mine(() => {
            // ohne diese Faehigkeit wuerde die Ebene den Tacho verdecken statt faerben
            if (!cr.renderState || cr.backend === 'id8') { this.log.warn('cluster-render kann nicht mischen'); this._drop(); this.fault = 'Cluster renderer im Store aktualisieren'; this._set('geht nicht', this.fault); return; }
            this._set('verbunden', ''); cr.status();
        }));
        cr.on('disconnected', mine(() => { this._hold(); this._hide(); this._set('verbindet', 'Cluster renderer weg'); }));
        cr.on('target', mine((name, state, holder, reason) => { if (name === TARGET) this._set(state === 'shown' ? 'an' : state, [holder, reason].filter(Boolean).join(', ')); }));
        cr.on('layer', mine((ref, state, reason) => { if (state === 'error') { this.fault = reason || 'Ebene abgelehnt'; this.log.warn('Ebene ' + ref + ': ' + reason); this.onChange(); } }));
        cr.on('refused', mine((op, ref, reason) => { this.fault = op + ': ' + reason; this.log.warn('abgelehnt: ' + this.fault); this.onChange(); }));
        cr.on('quarantine', mine((reason) => { if (reason) { this.fault = 'Bis zum nächsten Zündungswechsel gesperrt'; this.log.warn('Quarantaene: ' + reason); } else this.fault = ''; this.onChange(); }));
        cr.on('status', mine((text) => {
            this._guard(text);
            const o = []; String(text || '').split('\n').forEach((l) => { const m = /^layer \d+ \w+ of (\S+) on panel, \w+ z -?\d+: shown/.exec(l); if (m && m[1] !== 'tachofarben' && o.indexOf(m[1]) < 0) o.push(m[1]); });
            if (o.join() !== this.others.join()) { this.others = o; this.onChange(); }
        }));
        cr.connect();
    }
    /** Der Statustext des Cluster renderers (mit der Platz-Tabelle des Tachos). */
    text() {
        return new Promise((ok, no) => {
            const cr = this.cr; if (!cr || !cr.ready) { no(new Error('Cluster renderer nicht verbunden')); return; }
            const on = (s) => { clearTimeout(t); cr.removeListener('status', on); ok(s); }, t = setTimeout(() => { cr.removeListener('status', on); no(new Error('Cluster renderer antwortet nicht')); }, 5000);
            cr.on('status', on); cr.status();
        });
    }
    ask() { if (this.cr && this.cr.ready) this.cr.status(); }
    /** Wie oft der Platz auf dem Tacho in der letzten Minute wechselte. */
    flips() { const t = process.uptime() - 60; return this.log2.filter((q) => q[0] > t).length; }
    _drop() { if (this.cr) { this.cr.close(); this.cr = null; } this.sent = {}; this.others = []; this._set('aus', ''); }
    _set(s, r) { if (s === this.state && r === this.reason) return; this.state = s; this.reason = r; this.log2 = [[process.uptime(), s, r]].concat(this.log2).slice(0, 40); this.log.info('Tacho: ' + s + (r ? ' (' + r + ')' : '')); this.onChange(); }
}
module.exports = { Cluster, FS };
