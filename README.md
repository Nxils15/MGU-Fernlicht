# Track Flash

App für die BMW-Headunit MGU (iDrive 7), gedacht für einen F40. **Nur für Rennstrecke und Privatgelände.**
Lichthupe ziehen und halten: Fernlicht und Nebler blitzen. Loslassen: aus. Dauerfernlicht bleibt normal.

Version 0.2.0 ist gegen 20 verschieden nachgebildete Autos und im Emulator des App-Baukastens getestet, aber **noch nie
auf einem echten Auto**.

## Installieren

1. Im MGU Store: Einstellungen, Quelle hinzufügen, `Nxils15/MGU-Fernlicht`, Branch `main`.
2. Track Flash installieren. Gebaut wird auf der Headunit. Die Quelle `cauliflowermossgrape/idrive7-apps` muss drin
   bleiben: von dort kommen GPU renderer (ab 2.1.18) und Controller gate (ab 1.1.0).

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

## Neu in 0.2.0

- Blitzte nach dem Loslassen bis zu 7,5 s weiter, wenn das Auto den Hebel 150 bis 200 ms verspätet meldet.
- Blitzte nie, wenn die zwei Lichtsignale kurz nacheinander ankommen.
- Einlernen scheiterte, wenn ein Signal erst beim ersten Ziehen kommt, und der erste Zug nach dem Start ging verloren.
- Eine verlorene Antwort beendete das Blitzen; ein einmal abgelehnter Nebler blieb für immer aus.
- Die Seite Settings (mit Protokoll und Stop all) öffnete sich nicht.
- Fragte den Hebel den ganzen Tag 10 Mal pro Sekunde ab, auch wenn der Streckenmodus aus war.
- Neu: Einlernen misst das Blitzen gleich mit, Tagfahrlicht, nur Nebler, Zahl der Blitze pro Antippen, Umlaute.

## Entwickeln

`node test/test.js` und `node test/app.js` prüfen die Logik (`V=1` zeigt das Protokoll). `apps/trackflash/`: `stalk.js`
Hebel, `flasher.js` Licht, `main.js` Oberfläche und Einlernen. BMWs `oap-sdk` gehört nicht in dieses Repository.

Basis: MGU App Kit und Ambient config aus idrive7-apps von cauliflowermossgrape, MIT (siehe `LICENSE`).
Kein BMW-Produkt.
