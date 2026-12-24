# MGU-Fernlicht

Zwei Apps für die BMW-Headunit MGU (iDrive 7), gedacht für einen F40:

- **Track Flash**: Lichthupe ziehen und halten, Fernlicht und Nebler blitzen. Nur für Rennstrecke und Privatgelände.
- **Pops**: leichtes Blubbern aus den Lautsprechern, wenn du vom Gas gehst, zur laufenden CarPlay-Musik dazu.

Quelle im MGU Store: Einstellungen, Quelle hinzufügen, `Nxils15/MGU-Fernlicht`, Branch `main`. Die Quelle
`cauliflowermossgrape/idrive7-apps` muss drin bleiben: von dort kommen GPU renderer (ab 2.1.18) und Controller gate
(ab 1.1.0).

# Pops

Version 1.1.0 ist am PC gegen einen nachgebildeten CarPlay-Musikstrom getestet, aber **noch nie auf einem echten Auto**.

## Installieren

1. **Pops** installieren. Das Tool **Pops Audio** kommt mit.
2. **Headunit neu starten.** Vorher läuft der Tondienst nicht.
3. Musik über CarPlay oder Android Auto starten, in Pops auf **Probe**. Das geht im Stand mit Motor aus.

Drei grüne Punkte auf der Seite heißen: Tondienst läuft, Musik läuft, Fahrdaten kommen an.

## Was geht und was nicht

- Zu hören nur, während Musik über CarPlay oder Android Auto läuft. Radio, Bluetooth und Pause: still.
- Die hinteren Lautsprecher einzeln anzusteuern geht nicht: Der Ton steckt in der Musik und kommt aus allen. "Breit"
  verteilt die Schläge links und rechts, damit sie nicht alle aus der Mitte kommen.
- Lautstärke geht mit dem Musikregler mit. Die Musik läuft weiter, wird aber bei jedem Schlag für einen Moment leiser:
  Laute Musik ist voll ausgesteuert, sonst wäre er nicht zu hören.
- Jeder Schlag ist eine echte Aufnahme (Fehlzündungen und Anti-Lag, CC0), keine künstlich erzeugten Töne.
- Es blubbert, wenn du Gas gegeben hast und dann über etwa 2300 U/min ganz vom Gas gehst. Bei Tempomat, im
  Stadtverkehr und beim Beschleunigen bleibt es still. Beim Hochschalten unter Last knallt es einmal (abschaltbar).
- Nicht zusammen mit anderen Sound-Apps (Sound Drive, Active Sound) benutzen.

## Was es im Auto macht

- Liest drei Werte mit: Drehzahl, Motormoment, Gaspedal. Pops hat keinen Zugang zur Diagnose, sendet nichts an
  Steuergeräte und codiert nichts.
- Der Tondienst läuft als root, weil der Musikspeicher anders nicht erreichbar ist. Er schreibt nur in die Musikdaten
  der zwei Kanäle oben, und nur, während es blubbert. Passt der Aufbau des Speichers nicht genau, schreibt er nichts.
- Stürzt er ab, startet er selbst neu, nicht die Headunit. Klappt der Start zehnmal nicht, bleibt er bis zum nächsten
  Start der Headunit aus.

| Was passiert | Was tun |
|---|---|
| "Tondienst: läuft nicht" | Headunit neu starten |
| Probe geht, beim Fahren still | Seite Diagnose abfotografieren (Pedal, Moment) |
| Knistern | Seite Diagnose abfotografieren (Aussetzer, Vorlauf) |
| Zu leise | Lautstärke 100 %, Klang Sportlich oder Rallye |
| Zu laut oder nervig | Lautstärke 25 % oder AUS; ganz weg: Pops und Pops Audio im Store entfernen |

## Neu in 1.1.0

- Viel lauter: In der Standardeinstellung lag das Blubbern 16 dB unter lauter Musik, jetzt etwa 3 dB darüber.
- Echte Aufnahmen statt erzeugter Knaller, in Ketten mit Pausen.
- Knall beim Hochschalten ist jetzt an.

# Track Flash

**Nur für Rennstrecke und Privatgelände.**
Lichthupe ziehen und halten: Fernlicht und Nebler blitzen. Loslassen: aus. Dauerfernlicht bleibt normal.

In einem F40 118i blitzt 0.2.0 im Stand; beim Fahren lehnt das Lichtsteuergerät ab (NRC 22). 0.4.0 mit dem Weg für die
Fahrt ist nur gegen nachgebildete Autos getestet.

## Installieren

Quelle hinzufügen (siehe oben), dann Track Flash installieren. Gebaut wird auf der Headunit.

## Erster Test (im Stand, Motor an, Abblendlicht an, niemand vor dem Auto)

1. In **Ambient config** den Lever start und die Animationen ausschalten: beide Apps teilen sich dieselbe Verbindung
   zum Auto. Fernlichtassistent aus.
2. **Diagnose**, Test blitzen: blitzen beide Fernlichter und die Nebler?
3. **Einlernen**: etwa 45 Sekunden den Ansagen folgen. Am Ende fragt die App, ob das Fernlicht beim Ziehen geblitzt hat
   oder an blieb, und stellt danach den passenden Modus ein.
4. **Strecke**, Streckenmodus an. Hebel ziehen und halten, loslassen.
5. Dauerfernlicht nach vorn drücken: darf nicht blitzen.
6. Streckenmodus aus: Lichthupe, Abblendlicht und Fernlicht müssen sich ganz normal verhalten.
7. Am Tag mit Tagfahrlicht unterwegs: unter **Einlernen** einmal "Auch mit Tagfahrlicht".

| Was passiert | Was tun |
|---|---|
| "NRC 22" beim Fahren | Seite Einlernen: "Für die Fahrt einrichten". Bis dahin bleibt die Lichthupe normal |
| "NRC 22" im Stand | Das Auto erlaubt es gerade nicht. Motor an, Abblendlicht an, Fernlichtassistent aus, Ambient config: Strobe und Lever start aus. Bleibt es dabei: Seite Diagnose abfotografieren |
| Fernlicht bleibt beim Ziehen an | Bei der Frage "Antippen" oder "Halten, nur Nebler" wählen |
| Einlernen stellt selbst auf "Antippen" | Dein Auto meldet den Hebel nicht genau genug; Antippen geht trotzdem |
| "BDC antwortet nicht" oder "lehnt ab" | Seite Diagnose abfotografieren, dazu Settings, QR log |
| Nebler werden abgelehnt oder bleiben dunkel | Vielleicht sind keine verbaut; Lichter auf "Fernlicht" stellen |
| App spinnt | Settings, "Stop all", oder im Store entfernen |

## Schutz

- Der Streckenmodus ist nach jedem Neustart der Headunit und nach dem Verlassen des Autos aus. Dann sendet die App nichts.
- Jede Lampe bekommt höchstens einige Zehntelsekunden Zeit; das Auto schaltet sie selbst ab, auch wenn die App abstürzt.
- Das Abblendlicht wird nicht angesteuert. Höchstens 10 s pro Zug und 1 min in 5 min.
- Fällt das Hebelsignal aus, hört das Blitzen nach etwa einer Sekunde auf.

## Neu in 0.4.0: auch während der Fahrt

- Lehnt dein Auto das Blitzen beim Fahren ab (NRC 22), geht die App jetzt einen zweiten Weg: direkt über die beiden
  LED-Scheinwerfer. Einmal im Stand einrichten: Seite **Einlernen**, **Für die Fahrt einrichten** (Motor an,
  Abblendlicht an, niemand vor dem Auto).
- Dabei liest die App ab, welcher Kanal beim Ziehen angeht, und prüft, ob das Abblendlicht unverändert an bleibt. Tut es
  das nicht, bleibt dieser Weg gesperrt.
- Beim Fahren blitzt nur das Fernlicht, ohne Nebler, links und rechts versetzt und langsamer als im Stand: Jede Seite
  braucht einen eigenen Befehl, und es geht immer nur einer zugleich (etwa 0,2 s).
- Der Scheinwerfer nimmt jeden Befehl nach 1 s von selbst zurück, auch wenn die App abstürzt.
- Eine andere App mit Hebelstart (Light Flasher, Ambient config) vorher dort ausschalten, sonst reagieren beide.

## Neu in 0.3.0

- Lehnt das Auto das Fernlicht ab (NRC 22), öffnet die App die Diagnosesitzung einmal neu und versucht es noch einmal.
  Geht es dann nicht, blitzen die Nebler allein weiter, statt dass gar nichts passiert.
- Die App sagt, was los ist, und schreibt den Zustand des Autos ins Protokoll.

## Neu in 0.2.0

- Blitzte nach dem Loslassen bis zu 7,5 s weiter, wenn das Auto den Hebel 150 bis 200 ms verspätet meldet.
- Blitzte nie, wenn die zwei Lichtsignale kurz nacheinander ankommen.
- Einlernen scheiterte, wenn ein Signal erst beim ersten Ziehen kommt, und der erste Zug nach dem Start ging verloren.
- Eine verlorene Antwort beendete das Blitzen; ein einmal abgelehnter Nebler blieb für immer aus.
- Die Seite Settings (mit Protokoll und Stop all) öffnete sich nicht.
- Fragte den Hebel den ganzen Tag 10 Mal pro Sekunde ab, auch wenn der Streckenmodus aus war.
- Neu: Einlernen misst das Blitzen gleich mit, Tagfahrlicht, nur Nebler, Zahl der Blitze pro Antippen, Umlaute.

# Entwickeln

- Track Flash: `node test/test.js`, `node test/app.js` (`V=1` zeigt das Protokoll). `stalk.js` Hebel, `flasher.js` Licht,
  `heads.js` Weg für die Fahrt,
  `main.js` Oberfläche und Einlernen.
- Pops: `node test/pops/test_burble.js` (wann und wie laut), `test_e2e.js` (Dienst und Mischer in Echtzeit an einem
  nachgebildeten CarPlay), `test_app.js` (Signale bis Ton), `python3 test/pops/test_laut.py` (setzt es sich gegen laute
  Musik durch?). `tools/pops-audiod/`: `burble.js` Auslöser und Ketten,
  `klang/bank.py` baut die Klangbank, `engine.js` Dienst, `mix.py` Mischer.
- BMWs `oap-sdk` gehört nicht in dieses Repository.

Mischer und Dienst von Pops stammen aus Sound Drive von Nico1003, die schnelle Suche aus TomWrks Sound, beide MIT (siehe
`tools/pops-audiod/NOTICE`).

Basis: MGU App Kit und Ambient config aus idrive7-apps von cauliflowermossgrape, MIT (siehe `LICENSE`).
Kein BMW-Produkt.
