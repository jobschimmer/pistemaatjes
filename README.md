# Pistemaatjes

Web-app voor een groep op wintersport in Montafon: pistekaart, elkaars locatie, koffie- en Weißbier-alarm, snelheidsmeter, sneeuw en weer, en een gedeelde après-ski afspeellijst.

- `app/` is de app zelf (statische bestanden, geen server nodig).
- `scripts/build-data.mjs` maakt `app/data/montafon.json` uit OpenStreetMap-gegevens.
- `scripts/test.mjs` test het snelheidsfilter, de versleuteling en de kaartgegevens: `node --test scripts/test.mjs`.

Groepsberichten worden op het toestel versleuteld met de groepscode (AES-GCM) en via openbare MQTT-diensten verstuurd. De groepscode staat niet in deze code.

Kaartgegevens © OpenStreetMap-bijdragers (ODbL). Leaflet (BSD-2), MQTT.js (MIT), qrcode-generator (MIT).
