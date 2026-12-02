// Schliessen = wie beendet: Beim Verstecken des Fensters stoppt die App alles und zeigt beim nächsten Öffnen die Chats.
// Solange das Fenster weg (versteckt oder minimiert) ist, spielt UpReels nichts ab – auch wenn Windows die Seite
// kurz für sichtbar hält (z. B. beim Anschliessen eines Bildschirms per HDMI).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('src/app.js'), main = read('main.js'), preload = read('preload.js'), shim = read('web/shim.js');

test('Fenster meldet, wenn es weg ist (versteckt oder minimiert)', () => {
  assert.ok(main.includes("win.webContents.send('win:away', !win.isVisible() || win.isMinimized())"));
  assert.ok(main.includes("['show', 'hide', 'minimize', 'restore'].forEach((ev) => win.on(ev, sendAway));"));
  assert.ok(preload.includes("onAway: (fn) => ipcRenderer.on('win:away', (_e, away) => fn(!!away)),"));
  assert.ok(shim.includes('onAway: noop,'), 'Web-Version hat die Funktion auch (macht nichts)');
});

test('UpReels spielt nicht, solange das Fenster weg ist', () => {
  assert.ok(app.includes("if (view !== 'viewReels' || document.hidden || winAway) { pauseAll(); return; }"));
  assert.ok(app.includes("if (away) releaseMedia(); else if (view === 'viewReels') reels.playVisible();"));
  const rel = app.match(/function releaseMedia\(\) \{[\s\S]*?\n {2}\}/);
  assert.ok(rel && rel[0].includes('reels.unloadAll()') && rel[0].includes('voice.release()'), 'Fenster weg: Reels und Sprachnachricht entladen');
  assert.ok(app.includes("v.pause(); if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }"), 'Videos werden entladen, nicht nur pausiert');
});

test('Schliessen setzt die App zurück auf die Chats und stoppt Wiedergaben', () => {
  const fn = app.match(/function resetForClose\(\) \{[\s\S]*?\n {2}\}/);
  assert.ok(fn, 'resetForClose gefunden');
  for (const part of ['reels.unloadAll()', 'voice.stop(false)', 'voice.stopPlayback(true)', 'video.close()', 'video.closePlayer()',
    'music.closePicker()', 'stories.viewer.close()', 'kritzel.minimize()', 'closeModal()', 'closeChat()', "show('viewList')"]) {
    assert.ok(fn[0].includes(part), part);
  }
  assert.ok(/onHidden\(\(\) => \{\s*resetForClose\(\);/.test(app), 'wird beim Schliessen aufgerufen');
  assert.ok(!/calls\./.test(fn[0]), 'Anrufe werden nicht beendet');
});
