# MGU-Fernlicht

Fünf Apps für die BMW-Headunit MGU (iDrive 7), gedacht für einen F40:

- **Track Flash**: Lichthupe ziehen und halten, Fernlicht und Nebler blitzen. Nur für Rennstrecke und Privatgelände.
- **Pops**: leichtes Blubbern aus den Lautsprechern, wenn du vom Gas gehst, zur laufenden CarPlay-Musik dazu.
- **Track Day**: Coach für die Rennstrecke. Reifen warm? Druck zu hoch? Zeit für eine Abkühlrunde?
- **Stage 1**: zeichnet Vollgasfahrten vor und nach dem Tuning auf, vergleicht sie und warnt, wenn etwas aus der Reihe fällt.
- **Tacho Farben**: färbt den digitalen Tacho um, mit leuchtendem Verlauf links und rechts, eigener Zahlenfarbe und
  eigenen Farben je Fahrmodus.

Quelle im MGU Store: Einstellungen, Quelle hinzufügen, `Nxils15/MGU-Fernlicht`, Branch `main`. Die Quelle
`cauliflowermossgrape/idrive7-apps` muss drin bleiben: von dort kommen GPU renderer (ab 2.1.18) und Controller gate
(ab 1.1.0).

# Tacho Farben

Version 0.9.0: Farben, BMWs rechtes Feld (Spotify, Bordcomputer, Reifen) und das M-Logo laufen auf dem F40 zusammen
(Platz 0x101, im Auto bestätigt). Neu ist der Start mit der Headunit, siehe **Autostart**. Der ist nur am PC geprüft.

## Installieren

1. Im MGU Store zusätzlich die Quelle `robertnisipeanu/idrive-apps` hinzufügen, falls sie fehlt: von dort kommt der
   **Cluster renderer** (ab 0.8.1), der auf den Tacho zeichnet.
2. **Tacho Farben** installieren.
3. Auto steht, Zündung an: Seite **Einrichten**, **Test starten**. Antworten, welche Zahlen pink sind.
4. **Grüne Hilfslinie** einschalten und den Ring links und rechts ausrichten.
5. Unter **Farben** oder **Vorlagen** aussuchen, oben den Fahrmodus wählen.

## Gut zu wissen

- Gebaut für das M-Layout des Tachos (iDrive 7, voll digital). Bei einem anderen Layout passt der Ring nicht genau.
- Es wird kein Tacho nachgebaut: Nadeln, Werte und Warnungen kommen weiter von BMW. Codiert oder an Steuergeräte
  gesendet wird nichts. App aus oder entfernt: Der BMW-Tacho ist wieder da.
- Solange eine App auf den Tacho zeichnet, schaltet der Tacho BMWs rechtes Feld ab (Bordcomputer, Medien, Reifen). Siehe
  **BMW-Feld behalten**. Bis dahin holt die BC-Taste das Feld: Die Farben gehen aus, etwa 10 s nach dem letzten Druck
  kommen sie wieder.
- Bei grünen oder blauen Zahlen wird eine rote Nadel dort, wo sie über die Zahlen läuft, dunkler. Am Ring bleibt sie hell.
- Andere Tacho-Apps (G's Dash, Cluster Themes) nicht gleichzeitig benutzen.

| Was passiert | Was tun |
|---|---|
| Beim Test ist keine Seite pink | "Keine Seite" drücken und ein Foto vom Tacho machen |
| Dunkler oder heller Streifen hinter den Zahlen | Settings, "Hintergrund ausgleichen" |
| "Verbinde mit Cluster renderer" | Cluster renderer im Store installieren, Headunit neu starten |
| Ring liegt daneben | Einrichten, Ring ausrichten |

## Autostart

Die App startet mit der Headunit, sie muss nicht geöffnet werden. Drei Fälle sind ab 0.9.0 (mit **Tacho Test** 0.4.1) behoben:

- Das Auto meldet seinen Zustand doppelt, und eine der Meldungen steht noch auf "abgestellt".
- Die Meldung "Motor läuft" geht beim Hochfahren verloren. Die App liest nach, und spätestens beim Fahren kommen die Farben.
- Der gemerkte Platz ist noch nicht eingestellt. Die App wartet bis zu 90 Sekunden darauf, statt BMWs rechtes Feld zu
  verdrängen, und Tacho Test versucht es etwa 10 Minuten lang weiter.

Kommen die Farben trotzdem nicht: Auf der Seite **BMW-Feld** steht ein QR-Code mit dem Ablauf des Starts.

## BMW-Feld behalten

Normal zeichnen Tacho-Apps über den ganzen Tacho (Platz 0x203), und dann schaltet BMW sein rechtes Feld ab. Auf dem Platz
des Abbiegepfeils (0x105, bei manchen Autos 0x103) bleibt es an. Entdeckt hat das SzymonStach19 mit
[M Logo](https://github.com/SzymonStach19/m-logo-overlay).

1. Im MGU Store **Tacho Farben** und **Tacho Test** (ab 0.4.0) installieren oder aktualisieren. Headunit neu starten.
2. Auto steht, Zündung an, angeschnallt, Türen zu, Navigation aus. Mit der BC-Taste rechts eine BMW-Seite einblenden.
3. In Tacho Farben: **BMW-Feld**, **Versuch starten** (läuft es schon, heißt der Knopf **M-Logo suchen**).
4. Fragt die App nach: auf den Tacho schauen, BC drücken, antworten. **Alles da** beendet die Suche. **M-Logo fehlt** wird
   gemerkt, und die App sucht weiter. Findet sie nichts Besseres, bleibt das Gemerkte.
5. Danach steht das Ergebnis als QR-Code auf der Seite: mit dem Handy scannen und weitergeben.
6. **Einmal prüfen:** im Stand abschnallen, Motor an. BMWs Gurt-Hinweis muss wie gewohnt kommen. Wenn nicht: **Zurück zur
   normalen Einstellung**.

- **Ansehen: Platz 104, 102, 101** (nur im Stand) legt die Farben für höchstens 85 Sekunden dorthin, dazu ein Gitter mit
  Zahlen. Auf dem Foto ist abzulesen, wohin der Tacho den Platz zeichnet. Danach gilt wieder das Gemerkte.
- **Probiert werden** zuerst 0x101 und 0x102, dann der Platz des Abbiegepfeils (CarPlay), 0x104 und andere Inhaltsklassen.
  Auf 0x101 und 0x102 liegen die Abbiegekarten von BMWs eigenem Navi. Bleiben die Farben dort, sind diese Karten verdeckt:
  Wer mit dem BMW-Navi fährt, nimmt besser einen anderen Platz. CarPlay und Android Auto sind davon nicht betroffen. Legt BMW
  dort etwas anderes hin, gehen die Farben weg.
- **Schwarzer Kasten im Tacho:** Der Tacho legt ihn über alles, wenn eine App unten die Gangstufe abdeckt. Ab 0.6.1 zeichnet
  Tacho Farben ab y 640 nichts mehr, auch das Gitter nicht. Kommt er trotzdem: Zündung aus, Tür auf, dann ist er weg.
- **Tür auf, Warnungen:** Der Tacho sperrt den Platz, die Farben sind so lange weg und kommen danach wieder.
- **Gurt-Hinweis:** BMW zeigt ihn auf demselben Platz. Die App gibt den Platz dafür frei, die Farben sind so lange weg.
- **Abbiegepfeil (CarPlay):** Bei einer Route bleiben die Farben an, und BMWs Kasten mit der Richtungsanweisung liegt
  dahinter, wie sonst auch, wenn der Cluster renderer ihn ausblendet. Zu Beginn der Route ist er ein paar Sekunden zu sehen. Settings,
  "Bei Navigation: BMWs Abbiegepfeil zeigen" dreht das um. Sind die Farben ganz aus, erscheint der Kasten.
- Der Tacho kann beim Versuch kurz flackern oder neu starten. Geändert wird nur eine Einstellung des Cluster renderers, und
  nur bis zum nächsten Neustart der Headunit; dauerhaft erst nach deiner Bestätigung. Ohne Treffer, bei Abbruch und beim Losfahren
  gilt sofort wieder das, was vorher war.
- Andere Tacho-Apps landen dann auf demselben Platz und wissen nichts vom Gurt-Hinweis: vorher ausschalten.
- **Zurück zur normalen Einstellung** macht alles rückgängig, ebenso Tacho Test entfernen und die Headunit neu starten.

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

# Track Day

Version 1.0.0 ist am PC gegen einen nachgebildeten Streckentag getestet, aber **noch nie auf einem echten Auto**. Die App
liest nur Werte mit, die das Auto ohnehin verschickt. Sie sendet nichts.

- **Coach**: eine große Ansage, das Wichtigste zuerst: Reifen verliert Luft, Motor oder Öl überhitzt, Abkühlrunde,
  Reifen zu warm oder noch kalt, Öl noch kalt, Sprit knapp, Druck zu hoch. Dazu Reifen, Öl, Wasser, Sprit und Stintzeit.
- Ein Stint beginnt von selbst, sobald du etwa 20 Sekunden flott fährst, und endet beim Ausrollen. Der Knopf geht auch.
- **Reifendruck**: nach einem Stint mit warmen Reifen steht da, auf welchen Druck du jetzt an der Box und am nächsten
  Morgen am kalten Reifen stellst, damit er warm am Ziel liegt. Nie unter 2,0 bar am kalten Reifen.
- **Protokoll**: die letzten 20 Stints mit Dauer, Höchsttempo, Querkraft und Höchstwerten.
- Einstellbar: Minuten bis zur Abkühlrunde, Öl-Grenze, Zieldruck vorne und hinten.

Gut zu wissen: Gemessen wird die Luft im Reifen, nicht die Lauffläche; der Wert kommt verspätet und liegt tiefer. Alle
Grenzen sind Richtwerte (Reifen warm ab 45 °C, zu warm ab 95 °C, Kühlwasser ab 112 °C). Prüfe den Druck mit einem
Luftdruckprüfer und **pumpe vor der Heimfahrt wieder auf**. Meldet dein Auto keine Reifenwerte, bleibt dieser Teil leer.

# Stage 1

Version 1.0.0 ist am PC gegen einen nachgebildeten 118i mit bekannter Leistung und eingebauten Defekten getestet, aber
**noch nie auf einem echten Auto**.

## So geht es

1. **Vor dem Tuning**: unter "Motor ist gerade" steht **Serie**. Warm fahren (Öl ab 80 °C), Gang von Hand halten, dann
   Vollgas von etwa 2500 bis 6000 U/min. Drei bis fünf Mal, möglichst auf derselben Strecke in dieselbe Richtung.
2. **Nach dem Tuning** auf **Stage 1** umstellen und dasselbe im selben Gang wiederholen.
3. **Vergleich** zeigt beide Kurven und den Gewinn. **Wächter** prüft ab jetzt jede Vollgasfahrt gegen die ersten fünf.

Aufgezeichnet wird von selbst, die App muss nicht offen sein. Es zählt nur Vollgas in einem Gang über mindestens 1500
U/min. **Nur dort messen, wo Tempo und Verkehr es erlauben**; auf den Bildschirm schaust du danach.

## Was der Wächter ansieht

| Wert | Gelb | Rot |
|---|---|---|
| Leistung | etwa 5 % unter Referenz | etwa 10 % darunter |
| Ladedruck zum Soll | 0,15 bar zu wenig, 0,20 zu viel | 0,30 / 0,35 |
| Benzindruck | 12 % unter Referenz | 25 % |
| Klopfregelung | ab 3° Rücknahme | ab 6° |
| Zündaussetzer | ab 3 in einer Fahrt | ab 20 |
| Ladeluft | ab 60 °C | ab 75 °C |
| Öl | ab 125 °C, oder kalt unter 70 °C | ab 135 °C |
| Kühlwasser | ab 112 °C | ab 118 °C |

Drei gelbe Motorwerte zugleich ergeben Rot. Das sind Richtwerte, keine Vorgaben von BMW: Frag deinen Tuner nach den
Grenzen für sein Kennfeld. Nach einem neuen Kennfeld auf **Referenz neu** drücken.

## Gut zu wissen

- Die PS sind aus Beschleunigung, Tempo und Gewicht gerechnet. Der Unterschied vorher/nachher ist aussagekräftiger als
  die Zahl selbst; Wind und Steigung machen einige Prozent aus. Deshalb mehrere Fahrten.
- Das Gewicht in den Settings einmal einstellen und dann so lassen: Fahrten mit anderem Gewicht werden nicht gemischt.
- Welche Motorwerte es gibt, hängt vom Motorsteuergerät ab. Was fehlt, steht als "nicht lesbar" da. Bei einer
  Tuning-Box statt eines Kennfelds sieht das Steuergerät verfälschte Werte, der Wächter ist dann nur bedingt brauchbar.
- Diagnose nur lesend: Die App nutzt eine Verbindung, die alles außer Lesen ablehnt. Gefragt wird einmal bei laufendem
  Motor, etwa alle 15 Minuten der Luftdruck, und während und kurz nach einer Vollgasfahrt. Codiert wird nichts.
- Zusammen mit Track Flash auf der Strecke: "Motorwerte mitlesen" ausschalten, sonst teilen sich beide die Verbindung und
  das Blitzen beim Fahren wird langsamer.

# Entwickeln

- Track Day und Stage 1: `node test/strecke/trackday.js` (ein Streckentag), `node test/strecke/stage1.js` (Serie, Stage 1,
  Defekte). `coach.js` Ansagen und Druck, `pulls.js` Fahrten und Vergleich, `watch.js` Urteile, `ecu.js` Motorwerte,
  `live.js` Fahrdaten (in beiden Apps gleich), `physics.js` Leistung (aus Virtual Dyno).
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

Leistungsrechnung (`physics.js`) und die Kennungen der Motorwerte: Virtual Dyno, Live Data und M Vitals aus idrive7-apps.

Basis: MGU App Kit und Ambient config aus idrive7-apps von cauliflowermossgrape, MIT (siehe `LICENSE`).
Kein BMW-Produkt.
