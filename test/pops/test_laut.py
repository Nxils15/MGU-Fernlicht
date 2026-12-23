#!/usr/bin/env python3
"""python3 test/pops/test_laut.py - setzt sich das Blubbern gegen laute Musik durch? Echter Dienst und Mischer an einem
nachgebildeten CarPlay-Strom mit voll ausgesteuerter Musik (Rauschen mit Musikspektrum und Beat). Braucht numpy, scipy.
Gemessen wird in 50-ms-Stuecken, wie viel lauter die Schlaege sind als die Musik darunter."""
import json, os, socket, subprocess, sys, tempfile, time
import numpy as np
from scipy.signal import butter, sosfilt
HERE = os.path.dirname(os.path.abspath(__file__)); TOOL = os.path.join(HERE, '..', '..', 'tools', 'pops-audiod'); SR = 48000; bad = 0
def music(sec=10):
    n = sec * SR; w = np.fft.rfft(np.random.default_rng(4).standard_normal(n)); f = np.fft.rfftfreq(n, 1 / SR); x = np.fft.irfft(w / np.maximum(f, 45) ** .62, n)
    x *= .62 + .38 * np.exp(-((np.arange(n) / SR * 2) % 1) / .16); x = np.tanh(x / x.std() * .42); return (x / np.abs(x).max() * 32000).astype('<i2')
def ear(x): return sosfilt(butter(1, [180, 6000], 'band', fs=SR, output='sos'), x)
MUS = music()
def lap(cfg, keep=None):
    d = tempfile.mkdtemp(prefix='popslaut-'); MUS.tofile(os.path.join(d, 'loop.s16')); so = os.path.join(d, 's')
    dm = subprocess.Popen(['node', os.path.join(TOOL, 'pops-audiod.js')], env=dict(os.environ, POPS_SHM_DIR=d, POPS_SOCKET=so, POPS_PYTHON=sys.executable), stdout=subprocess.DEVNULL); time.sleep(.6)
    s = socket.socket(socket.AF_UNIX); s.connect(so); put = lambda m: s.sendall((json.dumps(m) + '\n').encode()); put(dict(op='config', cfg=dict(dict(on=True, style='soft', level=75, shift=True), **cfg)))
    sim = subprocess.Popen([sys.executable, os.path.join(HERE, 'carplay_sim.py'), d, '9', '480', '8', 'h'], stdout=subprocess.PIPE); sim.stdout.readline(); t0 = time.time()
    while time.time() - t0 < 8.8:
        t = time.time() - t0
        if t < 1.5: p = (1800, .1, 50)
        elif t < 3.2: p = (2600 + 2000 * (t - 1.5), .9, 200)
        elif t < 3.35: p = (6000 - 10000 * (t - 3.2), .9, 150)
        elif t < 4.6: p = (4500 + 700 * (t - 3.35), .9, 200)
        else: p = (max(1200, 5400 - 900 * (t - 4.6)), 0, -20)
        put(dict(op='params', rpm=p[0], throttle=p[1], torque=p[2])); time.sleep(.04)
    sim.wait(); dm.terminate(); dm.wait()
    h, m = [np.fromfile(os.path.join(d, n), '<i2').reshape(-1, 2).astype(float) for n in ('heard.s16', 'music.s16')]; n = min(len(h), len(m)); h, m = h[:n].mean(1), m[:n].mean(1)
    if keep: h.astype('<i2').tofile(keep)
    def part(a, b):
        r = []
        for i in range(int(a * 20), int(b * 20)):
            # Anteil der Musik, der noch da ist (kleinste Quadrate); der Rest ist das Blubbern
            H, M = HE[i * 2400:(i + 1) * 2400], ME[i * 2400:(i + 1) * 2400]; g = (H @ M) / (M @ M); s2 = ((H - g * M) ** 2).mean()
            r.append((10 * np.log10(max(s2, 1e-9) / (g * g * (M ** 2).mean())), g))
        r = np.array(r); hit = r[r[:, 0] > -20]; return (np.median(np.sort(hit[:, 0])[-max(1, len(hit) // 2):]) if len(hit) else -99), len(hit) * 50, r[:, 1].min()
    HE, ME = ear(h), ear(m); rest = HE[: 48000] - ME[: 48000]
    return part(4.8, 7.4), part(3.2, 4.3), np.abs(rest).max()
def ok(c, m):
    global bad; bad += 0 if c else 1; print(('ok   ' if c else 'FAIL ') + m)
if __name__ == '__main__':
    res = {}
    for style, level in (('soft', 25), ('soft', 50), ('soft', 75), ('soft', 100), ('sport', 75), ('rally', 100)):
        b, s, rest = lap(dict(style=style, level=level), '/tmp/laut_%s%d.s16' % (style, level)); res[style, level] = b
        print('%-5s %3d %%: Blubbern %+5.1f dB gegen die Musik (%4d ms), Schaltknall %+5.1f dB, Musik gibt nach bis %.0f %%, vorher unveraendert %s' % (style, level, b[0], b[1], s[0], 100 * min(b[2], s[2]), rest < 2))
    ok(res['soft', 75][0] > 2, 'Standard: deutlich ueber lauter Musik'); ok(res['rally', 100][0] > 5, 'lauteste Einstellung: weit darueber'); ok(res['soft', 25][0] < res['soft', 50][0] < res['soft', 100][0], 'die Stufen sind zu hoeren')
    print('%d FEHLER' % bad if bad else 'alles ok'); sys.exit(1 if bad else 0)
