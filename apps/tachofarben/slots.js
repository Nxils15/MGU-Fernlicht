'use strict';
/**
 * slots.js - die Platz-Tabelle des Tachos, aus dem Status des Cluster renderers. Reine Logik.
 *
 * 0x203  ganzer Tacho; BMWs rechtes Feld (0x200) geht dabei aus.
 * 0x105  (manche Autos 0x103, so der F40) der Platz von BMWs Abbiegepfeil; BMWs rechtes Feld bleibt an. Ohne Pfeil zeigt
 *        BMW dort das M-Logo: das fehlt, solange wir den Platz haben. Gefunden und am G05 bestaetigt
 *        von SzymonStach19 (github.com/SzymonStach19/m-logo-overlay). BMW zeigt dort auch den Gurt-Hinweis: blocked()
 *        sagt, wann die Farben dafuer weg muessen.
 * 0x104  am F40 frei, BMWs Feld bleibt an; wo der Tacho ihn hinzeichnet, ist offen.
 * 0x101, 0x102  am F40 liegt dort staendig etwas von BMW (0x1000311, 0x1000313), auch wenn das M-Logo zu sehen ist: sie
 *        belegen den Platz des Logos also nicht. Es sind die Abbiegekarten von BMWs eigenem Navi, oben uebereinander
 *        (robertnisipeanu/idrive-apps, Issue 277); ohne BMW-Route sind sie leer. Wir legen uns davor (OVER).
 * 0x201, 0x202  nie: beide nehmen BMWs rechtes Feld weg (Hyperionism/idrive7-cockpit-plus).
 */
const OURS = [0x10004f8, 0x1000400], ARROW = 0x1000310, FIELD = 0x200, BESIDE = ['0x105', '0x103'], MORE = ['0x102', '0x104', '0x101'];
/** Was auf 0x101 und 0x102 hinter uns darf, sonst nichts: kommt dort etwas anderes, gehen die Farben weg. Der Gurt-Hinweis (0x1000314) gehoert nie dazu. */
const OVER = [0x1000311, 0x1000312, 0x1000313];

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
function blocked(tab, slot, arrow, over) {
    const t = tab[slot];
    if (!t) return false;
    const other = t.rows.filter((r) => r.map && OURS.indexOf(r.id) < 0), route = other.some((r) => r.id === ARROW);
    if (BESIDE.indexOf('0x' + slot.toString(16)) < 0) return other.some((r) => (over || []).indexOf(r.id) < 0);
    return other.some((r) => (r.id === ARROW ? !!arrow : r.map !== 3 || !route));
}
/** BMWs Abbiegepfeil (CarPlay) auf seinem Platz, sonst was in over steht: there angemeldet, shown zu sehen. */
function arrowOn(tab, slot, over) {
    const ids = BESIDE.indexOf('0x' + slot.toString(16)) >= 0 ? [ARROW] : over || [], rows = tab[slot] && tab[slot].status !== 0 ? tab[slot].rows.filter((r) => ids.indexOf(r.id) >= 0 && r.map) : [];
    return { there: rows.length > 0, shown: rows.some((r) => r.map !== 3) };
}
const FRONT = ['0x101', '0x102'], overOf = (slot) => (FRONT.indexOf(slot) >= 0 ? OVER : null);
/** 0x101, 0x102: eingeschaltet, und dort liegt nur, was hinter uns darf. */
const front = (tab, slot) => !!tab[slot] && tab[slot].status !== 0 && !tab[slot].rows.some((r) => r.map && OVER.indexOf(r.id) < 0);
/** Der Tacho meldet den Platz frei: eingeschaltet, und nichts darauf angemeldet. */
const free = (tab, slot) => !!tab[slot] && tab[slot].status === 1 && !tab[slot].rows.some((r) => r.map);
module.exports = { table, seen, blocked, arrowOn, free, front, overOf, BESIDE, MORE, FRONT, OVER, FIELD, OURS };
