// Push aufs iPhone: Der Service Worker öffnet die wartende Nachricht selbst und zeigt, was wirklich passiert ist.
// Hier läuft der echte sw.js in einer Test-Umgebung mit nachgebautem Briefkasten-Server und IndexedDB.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('src/app.js'), shim = read('web/shim.js');
const subtle = webcrypto.subtle;
const te = new TextEncoder();
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; p.forEach((x) => { o.set(x, i); i += x.length; }); return o; };

// Wie relay.seal in der App
async function seal(senderSignPriv, recipientEncPubJwk, data) {
  const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const epk = new Uint8Array(await subtle.exportKey('raw', eph.publicKey));
  const theirs = await subtle.importKey('jwk', recipientEncPubJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: theirs }, eph.privateKey, 256);
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const aes = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: epk, info: te.encode('whatsup-relay-v1') }, ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aes, te.encode(JSON.stringify(data))));
  const head = cat(new Uint8Array([1]), epk, iv);
  const sig = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, senderSignPriv, cat(head, ct)));
  return cat(head, sig, ct);
}
const pub = async (k) => { const j = await subtle.exportKey('jwk', k); return { kty: 'EC', crv: 'P-256', x: j.x, y: j.y }; };

// Mini-IndexedDB: Datenbank 'chatbox' mit Stores (Map pro Store)
function fakeIdb(stores) {
  const done = (req, val) => setTimeout(() => { req.result = val; req.onsuccess && req.onsuccess(); }, 0);
  return {
    open: () => {
      const r = {};
      const d = {
        objectStoreNames: { contains: (n) => n in stores },
        close: () => {},
        transaction: (n) => {
          const t = {};
          t.objectStore = () => ({
            get: (k) => { const q = {}; done(q, stores[n].get(k)); return q; },
            put: (v, k) => { stores[n].set(k, v); setTimeout(() => t.oncomplete && t.oncomplete(), 0); },
          });
          return t;
        },
      };
      done(r, d);
      return r;
    },
  };
}

async function setup({ items, chats = {}, names = { SENDER: 'Mia' } }) {
  const meSign = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const meEnc = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const other = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const encPub = await pub(meEnc.publicKey);
  const bodies = {};
  const list = [];
  for (const [i, it] of items.entries()) {
    const id = i + 1;
    bodies[id] = await seal(it.forged ? (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])).privateKey : other.privateKey, encPub, it.data);
    list.push({ id, sender: it.sender || 'SENDER', ts: 1000 + id, size: it.size || bodies[id].length });
  }
  const stores = {
    keys: new Map(Object.entries({
      identity: { signPriv: meSign.privateKey, encPriv: meEnc.privateKey },
      pushCfg: { code: 'MEMEME', relay: 'https://relay.test', preview: true, sound: true },
      pushNames: names, pushKeys: { SENDER: await pub(other.publicKey) }, pushGroups: { G1: 'Familie' },
    })),
    chats: new Map(Object.entries(chats)),
  };
  const shown = [];
  const calls = [];
  const listeners = {};
  const self = {
    addEventListener: (t, fn) => { listeners[t] = fn; },
    registration: { showNotification: async (title, opts) => { shown.push({ title, ...opts }); } },
    clients: { matchAll: async () => [] },
    location: { origin: 'https://app.test' },
  };
  const fetch = async (url, opts = {}) => {
    calls.push(url);
    if (url.endsWith('/v1/inbox/MEMEME')) return { ok: true, json: async () => ({ items: list }) };
    const m = /\/v1\/get\/MEMEME\/(\d+)$/.exec(url);
    if (m) { assert.ok(opts.headers['X-Sig'], 'signiert'); return { ok: true, arrayBuffer: async () => bodies[m[1]].slice().buffer }; }
    return { ok: false, status: 404 };
  };
  const ctx = vm.createContext({ self, fetch, crypto: webcrypto, indexedDB: fakeIdb(stores), TextEncoder, TextDecoder, btoa, atob, setTimeout, clearTimeout, caches: {}, console, Promise, Uint8Array, JSON, Date, Math, String, Number, Array, Object, Set });
  vm.runInContext(read('web/sw.js'), ctx);
  const push = async (payload) => {
    let p;
    listeners.push({ data: { json: () => payload }, waitUntil: (x) => { p = x; } });
    await p;
  };
  return { push, shown, calls, stores };
}

test('Nachricht: Name und echter Text statt „Neue Nachricht“', async () => {
  const t = await setup({ items: [{ data: { type: 'msg', id: 'a1', text: 'Kommst du heute?', ts: 1 } }] });
  await t.push({ from: 'SENDER' });
  assert.equal(t.shown.length, 1);
  assert.equal(t.shown[0].title, 'Mia');
  assert.equal(t.shown[0].body, 'Kommst du heute?');
  assert.equal(t.shown[0].tag, 'm-a1', 'eigener Tag pro Nachricht: jede meldet sich');
  assert.equal(t.shown[0].data.chatId, 'u:SENDER');
  assert.ok(!t.calls.some((u) => u.includes('/v1/ack/')), 'Service Worker löscht nichts, das macht die App');
});

test('Zwei Pushs, zwei Nachrichten: jede wird einzeln gemeldet', async () => {
  const t = await setup({ items: [{ data: { type: 'msg', id: 'a1', text: 'Eins' } }, { data: { type: 'msg', id: 'a2', text: 'Zwei' } }] });
  await t.push({ from: 'SENDER' });
  await t.push({ from: 'SENDER' });
  assert.deepEqual(t.shown.map((n) => n.body), ['Eins', 'Zwei']);
});

test('Gruppe, Erwähnung, Bild', async () => {
  const t = await setup({ items: [
    { data: { type: 'gmsg', gid: 'G1', id: 'g1', text: 'Hallo alle' } },
    { data: { type: 'gmsg', gid: 'G1', id: 'g2', text: '@du schau', men: ['MEMEME'] } },
    { data: { type: 'msg', id: 'p1', text: '', media: { kind: 'image' } } },
  ] });
  for (let i = 0; i < 3; i++) await t.push({ from: 'SENDER' });
  assert.equal(t.shown[0].title, 'Familie – Mia');
  assert.equal(t.shown[0].data.chatId, 'g:G1');
  assert.equal(t.shown[1].title, 'Mia hat dich in „Familie“ erwähnt');
  assert.equal(t.shown[2].body, '📷 Bild');
});

test('Keine Geister-Nachrichten: Anruf, Spielzug und Status-Reaktion heissen so', async () => {
  const t = await setup({ items: [
    { data: { type: 'callring', callId: 'c1', video: false, ts: Date.now() } },
    { data: { type: 'mact', act: 'move', id: 'x', ts: 1 } },
    { data: { type: 'sreact', id: 's', emoji: '😂' } },
    { data: { type: 'callmiss', callId: 'c1', video: true } },
  ] });
  for (let i = 0; i < 4; i++) await t.push({ from: 'SENDER' });
  assert.match(t.shown[0].body, /Ruft dich an/);
  assert.match(t.shown[1].body, /du bist dran/);
  assert.match(t.shown[2].body, /Status reagiert 😂/);
  assert.equal(t.shown[3].body, 'Verpasster Videoanruf');
  assert.equal(t.shown[3].tag, t.shown[0].tag, '„Verpasst“ ersetzt „Ruft an“');
  assert.ok(t.shown.every((n) => !/Neue Nachricht/.test(n.body)));
});

test('Stille Profil-Hallos verdrängen die echte Nachricht nicht; Anfrage nur einmal', async () => {
  const hi = { type: 'hello', name: 'Mia', ctx: 'friend' };
  const t = await setup({ names: {}, items: [{ data: hi }, { data: hi }, { data: { type: 'msg', id: 'a1', text: 'Hi!' } }, { data: hi }, { data: hi }] });
  await t.push({ from: 'SENDER' });
  assert.equal(t.shown[0].body, 'Hi!');
  await t.push({ from: 'SENDER' });
  assert.match(t.shown[1].body, /Möchte mit dir chatten/, 'Freundschaftsanfrage eines Unbekannten');
  await t.push({ from: 'SENDER' });
  assert.ok(!/Möchte/.test(t.shown[2].body), 'kein zweites Mal');
});

test('Schon gelesene Nachricht (doppelt zugestellt): nur leiser Hinweis', async () => {
  const t = await setup({ items: [{ data: { type: 'msg', id: 'old', text: 'Schon gesehen' } }], chats: { 'u:SENDER': [{ id: 'old', text: 'Schon gesehen' }] } });
  await t.push({ from: 'SENDER' });
  assert.equal(t.shown.length, 1, 'iPhone verlangt immer eine Benachrichtigung');
  assert.equal(t.shown[0].silent, true);
  assert.equal(t.shown[0].tag, 'relay-SENDER');
});

test('Gefälschte Nachricht (falsche Unterschrift) wird nicht angezeigt', async () => {
  const t = await setup({ items: [{ forged: true, data: { type: 'msg', id: 'f', text: 'Gib mir dein Passwort' } }] });
  await t.push({ from: 'SENDER' });
  assert.equal(t.shown.length, 1);
  assert.notEqual(t.shown[0].body, 'Gib mir dein Passwort');
  assert.equal(t.shown[0].body, 'Neue Nachricht');
  assert.notEqual(t.shown[0].silent, true, 'unbekannter Inhalt meldet sich normal');
});

test('Server nicht erreichbar: trotzdem eine Benachrichtigung (sonst löscht das iPhone das Abo)', async () => {
  const t = await setup({ items: [] });
  t.stores.keys.delete('identity');
  await t.push({ from: 'SENDER' });
  assert.equal(t.shown.length, 1);
  assert.equal(t.shown[0].title, 'Mia');
});

test('Vorschau aus: kein Text in der Benachrichtigung', async () => {
  const t = await setup({ items: [{ data: { type: 'msg', id: 'a1', text: 'Geheim' } }] });
  t.stores.keys.set('pushCfg', { code: 'MEMEME', relay: 'https://relay.test', preview: false, sound: false });
  await t.push({ from: 'SENDER' });
  assert.equal(t.shown[0].body, 'Neue Nachricht');
  assert.equal(t.shown[0].silent, true, 'Ton aus');
});

test('App: Direktverbindungen im Hintergrund trennen (Web), damit sofort per Push zugestellt wird', () => {
  assert.ok(app.includes("document.addEventListener('visibilitychange', () => { if (document.hidden) { hiddenAt = Date.now(); goAway(); } else wake(false); });"));
  const fn = app.match(/function goAway\(\) \{[\s\S]*?\n {2}\}/)[0];
  assert.ok(fn.includes('if (!me || !webApp()) return;'), 'nur in der Web-Version');
  assert.ok(fn.includes('relayPending()') && fn.includes('allConns.forEach((c) => { try { c.close(); } catch {} });'), 'alle Verbindungen, auch ältere');
  assert.ok(app.includes("if (data.type === 'ping' && !awayNow())"), 'im Hintergrund keine Ping-Antwort');
  assert.ok(app.includes("const awayNow = () => webApp() && document.hidden && !calls.active();"), 'nicht während eines Anrufs');
  assert.ok(app.includes("else if (awayNow()) conn.close();"));
});

test('App: Push-Infos, Abo prüfen, abmelden, gelesene Benachrichtigungen wegräumen', () => {
  const fn = app.match(/function saveNamesNow\(\) \{[\s\S]*?\n {4}\}/)[0];
  for (const k of ["'pushKeys'", "'pushGroups'", "'pushCfg'", "'pushNames'"]) assert.ok(fn.includes(k), k);
  assert.ok(app.includes("if (!document.hidden) { poll().then(syncNotes); checkPush(); }"));
  assert.ok(app.includes("else relay.removePush();"));
  assert.ok(app.includes("tag: 'm-' + id,"), 'gleicher Tag wie der Push: ersetzt statt doppelt');
  assert.ok(shim.includes('clearNotifications: (keep) =>'));
  assert.ok(shim.includes('tag: n.tag || n.chatId || undefined'));
});
