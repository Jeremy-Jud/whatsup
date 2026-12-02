# 🎮 Spieleserver (games)

Cloudflare Worker `whatsup-games` für **Kritzelpost**, die Zeichen-Stille-Post in Gruppen.

## Wie er funktioniert

- Jedes Spiel ist ein eigener Raum (Durable Object `GameRoom`) mit Live-Verbindungen über WebSocket.
- Der Server steuert Runden und Timer und verteilt die Beiträge.
- Zeichnungen und Sätze sind **Ende-zu-Ende-verschlüsselt**. Den Schlüssel kennen nur die Gruppenmitglieder. Der Server sieht nur, wer mitspielt und wer wann dran ist.
- Wer mitspielt, beweist seinen WhatsUp-Code mit einer Signatur. Die öffentlichen Schlüssel holt der Server über ein Service Binding direkt vom [Briefkasten-Server](../relay/).
- Die Spiellogik ohne Server-Teile liegt in `logic.js`.

Der Spieleserver ist bewusst vom Briefkasten-Server getrennt: Ein Fehler hier trifft nie die Nachrichten-Zustellung.

## Hochladen

Der Ordner hat keine eigenen Abhängigkeiten und nutzt `wrangler` aus `relay/`:

```bash
cd relay && npm install && cd ../games
node ../relay/node_modules/wrangler/bin/wrangler.js deploy
```

Der Briefkasten-Server `whatsup-relay` muss im selben Cloudflare-Konto laufen.
