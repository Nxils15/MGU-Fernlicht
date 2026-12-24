'use strict';
/**
 * watch.js - was an einer Vollgasfahrt aus der Reihe faellt. Nur Rechnen (testbar).
 *
 * Verglichen wird mit den ersten gesunden Fahrten desselben Motorstands (Referenz), dazu feste Grenzen. Alles
 * Richtwerte: Ein Gelb heisst nochmal messen, ein Rot heisst nicht weiter Vollgas fahren und den Tuner fragen.
 */
const { average, sameGear, num } = require('./pulls');
const REF_N = 5, REF_MIN = 2;
const de = (x, d) => x.toFixed(d).replace('.', ',');
const RANK = { crit: 0, warn: 1, info: 2, ok: 3, none: 4 };

/** Referenz: die ersten REF_N Fahrten (aelteste zuerst) mit demselben Motorstand und Gang, ohne rote Werte. runs: neueste zuerst. */
function reference(runs, run, since) {
    const r = runs.filter((x) => x !== run && x.tag === run.tag && x.nr > (since || 0) && x.nr < run.nr && sameGear(x, run) && x.level !== 'crit' && x.weight === run.weight && x.loss === run.loss).reverse().slice(0, REF_N);
    return r.length >= REF_MIN ? average(r) : null;
}

/** [{ key, name, value, ref, level: 'crit'|'warn'|'info'|'ok'|'none', text }]; ref darf null sein. mis: Aussetzer je Zylinder oder null. */
function judge(r, ref) {
    const out = [], put = (key, name, value, rv, level, text) => out.push({ key, name, value, ref: rv, level, text });
    const step = (x, warn, crit) => (x >= crit ? 'crit' : x >= warn ? 'warn' : 'ok');

    // Leistung: Strasse und Wind stoeren die Messung, das Moment des Steuergeraets nicht. Erst beides zusammen ist ein Urteil.
    const dp = ref ? r.ps / ref.ps - 1 : null, de1 = ref && num(r.ecuNm) && num(ref.ecuNm) ? r.ecuNm / ref.ecuNm - 1 : null, hot = ref && num(r.iat1) && num(ref.iat1) && r.iat1 - ref.iat1 > 12;
    let l = 'none', t = 'Referenz fehlt noch';
    if (dp !== null) {
        l = 'ok'; t = 'wie immer';
        if (de1 !== null ? de1 < -0.10 || (de1 < -0.05 && dp < -0.10) : dp < -0.15) { l = 'crit'; t = 'deutlich weniger Leistung'; }
        else if (de1 !== null ? de1 < -0.05 || (de1 < -0.03 && dp < -0.07) : dp < -0.08) { l = 'warn'; t = 'weniger Leistung'; }
        else if (dp < -0.08) { l = 'info'; t = 'gemessen weniger, Motor meldet normal: Wind oder Steigung'; }
        if (hot && l !== 'ok' && l !== 'info') { l = l === 'crit' ? 'warn' : 'info'; t += ', Ladeluft ist aber wärmer'; }
    }
    put('power', 'Leistung', Math.round(r.ps) + ' PS', ref ? Math.round(ref.ps) + ' PS' : null, l, t);

    if (!num(r.dev)) put('boost', 'Ladedruck', num(r.boost) ? de(r.boost, 2) + ' bar' : null, null, 'none', 'keine Sollwerte vom Motor');
    else {
        const d = r.dev; l = d < 0 ? step(-d, 0.15, 0.30) : step(d, 0.20, 0.35);
        put('boost', 'Ladedruck', (num(r.boost) ? de(r.boost, 2) + ' bar, ' : '') + (d >= 0 ? '+' : '-') + de(Math.abs(d), 2) + ' zum Soll', ref && num(ref.boost) ? de(ref.boost, 2) + ' bar' : null, l,
            l === 'ok' ? 'folgt dem Soll' : d < 0 ? 'zu wenig: Schlauch, Schelle oder Lader prüfen' : 'zu viel: Laderegelung prüfen');
    }
    if (!num(r.rail)) put('rail', 'Benzindruck', null, null, 'none', 'nicht lesbar');
    else {
        const q = ref && ref.rail ? r.rail / ref.rail : null; l = q === null ? 'none' : q < 0.75 ? 'crit' : q < 0.88 ? 'warn' : 'ok';
        put('rail', 'Benzindruck', Math.round(r.rail) + ' bar', ref && ref.rail ? Math.round(ref.rail) + ' bar' : null, l, q === null ? 'Referenz fehlt noch' : l === 'ok' ? 'wie immer' : 'bricht ein: Hochdruckpumpe prüfen');
    }
    if (!num(r.knock)) put('knock', 'Klopfregelung', null, null, 'none', 'nicht lesbar');
    else { const b = ref && num(ref.knock) ? ref.knock : 0; l = step(r.knock, Math.max(3, b + 2), Math.max(6, b + 4)); put('knock', 'Klopfregelung', de(r.knock, 1) + '° zurück', ref && num(ref.knock) ? de(ref.knock, 1) + '°' : null, l, l === 'ok' ? 'unauffällig' : 'nimmt Zündung zurück: Sprit (98/102 Oktan) und Wärme prüfen'); }
    if (!r.mis) put('mis', 'Zündaussetzer', null, null, 'none', 'nicht lesbar');
    else { const s = r.mis.reduce((a, b) => a + b, 0); l = step(s, 3, 20); put('mis', 'Zündaussetzer', r.mis.join(' / '), 'Zyl. 1 bis ' + r.mis.length, l, l === 'ok' ? 'keine Auffälligkeit' : 'Kerzen und Zündspulen prüfen'); }
    if (!num(r.iat1)) put('iat', 'Ladeluft', null, null, 'none', 'nicht lesbar');
    else { l = step(r.iat1, 60, 75); put('iat', 'Ladeluft', Math.round(r.iat1) + ' °C', ref && num(ref.iat1) ? Math.round(ref.iat1) + ' °C' : null, l, l === 'ok' ? 'kühl genug' : 'zu warm: Pause machen, dann neu messen'); }
    if (!num(r.oil)) put('oil', 'Öl', null, null, 'none', 'kein Signal');
    else { l = r.oil < 70 ? 'warn' : step(r.oil, 125, 135); put('oil', 'Öl', Math.round(r.oil) + ' °C', null, l, r.oil < 70 ? 'kalt: noch kein Vollgas' : l === 'ok' ? 'im Rahmen' : 'zu warm: abkühlen lassen'); }
    if (!num(r.coolant)) put('coolant', 'Kühlwasser', null, null, 'none', 'kein Signal');
    else { l = step(r.coolant, 112, 118); put('coolant', 'Kühlwasser', Math.round(r.coolant) + ' °C', null, l, l === 'ok' ? 'im Rahmen' : 'zu warm: abkühlen lassen'); }
    return out;
}
/** Das schlimmste Urteil; drei gelbe Motorwerte zugleich sind kein Zufall mehr. */
const worst = (items) => (items.filter((x) => x.level === 'warn' && ['power', 'boost', 'rail', 'knock', 'mis'].indexOf(x.key) >= 0).length >= 3 ? 'crit' : items.reduce((a, x) => (RANK[x.level] < RANK[a] ? x.level : a), 'none'));

module.exports = { judge, reference, worst, RANK, REF_N, REF_MIN, de };
