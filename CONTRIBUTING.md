# Mitmachen bei WhatsUp

Schön, dass du helfen willst!

## Fehler melden und Ideen vorschlagen

- **Fehler:** [Issue „Fehler melden“](https://github.com/Jeremy-Jud/whatsup/issues/new?template=fehler.yml) mit Version und Gerät
- **Idee:** [Issue „Idee vorschlagen“](https://github.com/Jeremy-Jud/whatsup/issues/new?template=idee.yml)
- **Sicherheitslücke:** bitte **nicht** öffentlich, sondern wie in der [Sicherheitsrichtlinie](SECURITY.md) beschrieben

## Code beitragen

1. Repo forken und einen eigenen Branch anlegen.
2. `npm install`, dann mit `npm start` testen.
3. `npm test` muss durchlaufen.
4. Pull Request nach `main` öffnen und kurz beschreiben, was sich ändert.

## Server

- [Briefkasten-Server](relay/README.md) (`relay/`): Offline-Zustellung und Push
- [Spieleserver](games/README.md) (`games/`): Kritzelpost

Gut zu wissen:
- Jeder Push auf `main` veröffentlicht sofort die Web-Version. Deshalb wird nichts direkt nach `main` gepusht.
- Texte in der App und in der Doku sind auf Deutsch.
- Empfangene Daten werden nie als HTML angezeigt. Bitte bei neuen Funktionen darauf achten.
