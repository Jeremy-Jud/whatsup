# 📬 Briefkasten-Server (relay)

Cloudflare Worker `whatsup-relay` mit einem Durable Object pro WhatsUp-Code.

## Was er macht

- **Offline-Zustellung:** Speichert Ende-zu-Ende-verschlüsselte Nachrichten, bis der Empfänger online ist. Der Server kann sie nicht lesen.
- Nachrichten werden nach dem Abholen gelöscht, spätestens nach 30 Tagen.
- Jede Anfrage ist mit dem Schlüssel des Absenders bzw. Empfängers signiert.
- **Web-Push** an die Web-Version (iPhone/iPad), wenn eine Nachricht eintrifft. Der Push enthält keinen Nachrichteninhalt.
- Optional: Zugangsdaten für einen **TURN-Server**, damit Anrufe auch durch strenge Netzwerke kommen.

Mehr zum Sicherheitsmodell steht in der [Sicherheitsrichtlinie](../SECURITY.md).

## Hochladen

```bash
cd relay
npm install
npx wrangler deploy
```

Lokal testen: `npx wrangler dev`

## Secrets

Geheime Werte gehören **nicht** in `wrangler.toml`, sondern werden mit `npx wrangler secret put <NAME>` gesetzt:

| Name | Wofür |
|---|---|
| `VAPID_PUBLIC`, `VAPID_PRIVATE` | Web-Push an die Web-Version |
| `TURN_KEY_ID`, `TURN_KEY_TOKEN` | Optional: TURN für Anrufe (Cloudflare Realtime) |
