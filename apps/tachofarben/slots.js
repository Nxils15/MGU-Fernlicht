'use strict';
/**
 * slots.js - die Platz-Tabelle des Tachos, aus dem Status des Cluster renderers. Reine Logik.
 *
 * 0x203  ganzer Tacho; BMWs rechtes Feld (0x200) geht dabei aus.
 * 0x105  (manche Autos 0x103) der Platz von BMWs Abbiegepfeil; BMWs rechtes Feld bleibt an. Gefunden und am G05 bestaetigt
 *        von SzymonStach19 (github.com/SzymonStach19/m-logo-overlay). BMW zeigt dort auch den Gurt-Hinweis: blocked()
 *        sagt, wann die Farben dafuer weg muessen.
 */
const OURS = [0x10004f8, 0x1000400], ARROW = 0x1000310, FIELD = 0x200, BESIDE = ['0x105', '0x103'];

/** { platz: { status, rows: [{ id, klass, map }] } }; map 1, 2: zu sehen, 3: wartet dahinter, 0: nicht angemeldet. */
function table(text) {
    const o = {};
    String(text || '').split('\n').forEach((l) => {
        const m = /^slot 0x([0-9a-f]+) status (\d+): (.*)$/i.exec(l.trim());
        if (!m) return;
        const rows = []; m[3].replace(/0x([0-9a-f]+) class (\d+) map (\d+)/gi, (x, id, k, map) => { rows.push({ id: parseInt(id, 16), klass: Number(k), map: Number(map) }); return ''; });
        o[parseInt(m[1], 16)] = { status: Number(m[2]), rows };
    });
    return o;
}
const seen = (tab, slot, ours) => !!tab[slot] && tab[slot].rows.some((r) => (r.map === 1 || r.map === 2) && (OURS.indexOf(r.id) >= 0) === ours);
/**
 * Braucht BMW den Platz? Alles ausser unserer Ebene und dem Abbiegepfeil zaehlt: zu sehen immer; dahinter wartend nur ohne
 * Pfeil, denn mit Route liegt der Gurt-Hinweis staendig bereit (Regel wie in M Logo Place). arrow: auch der Pfeil geht vor.
 */
function blocked(tab, slot, arrow) {
    const t = tab[slot];
    if (!t) return false;
    const other = t.rows.filter((r) => r.map && OURS.indexOf(r.id) < 0), route = other.some((r) => r.id === ARROW);
    return other.some((r) => (r.id === ARROW ? !!arrow : r.map !== 3 || !route));
}
module.exports = { table, seen, blocked, BESIDE, FIELD, OURS };
