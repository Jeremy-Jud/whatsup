// Service Worker der Web-Version: App offline startbar machen + Klicks auf Benachrichtigungen.
const CACHE = 'whatsup-__VERSION__';

self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('whatsup-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Erst Netz (damit Updates sofort da sind), sonst Cache
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // no-cache: immer beim Server nachfragen (sonst liefert der HTTP-Cache bis zu 10 Min. alte Dateien)
  e.respondWith(
    fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});

// Push vom Briefkasten-Server: Es liegt eine Nachricht bereit (der Server kennt nur den Absender, nicht den Inhalt).
// Der Service Worker holt sie sich kurz selbst ab (ohne sie zu löschen – das macht die App), öffnet sie mit dem
// eigenen Schlüssel und zeigt an, was wirklich passiert ist: Text, Reaktion, Anruf, Spielzug …
// iPhone/iPad verlangen zu JEDEM Push eine sichtbare Benachrichtigung (sonst ist das Abo nach 3 Mal weg).
// Darum endet jeder Weg hier mit showNotification, notfalls mit dem allgemeinen Text.
const RELAY_DEFAULT = 'https://whatsup-relay.whatsup-relay.workers.dev';
const PEEK_MAX = 1500000;  // grössere Nachrichten (Videos, grosse Bilder) nicht im Hintergrund laden
const PEEK_MS = 12000;     // so lange darf das Nachschauen dauern

function idb(store, key) {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open('chatbox');
      r.onerror = () => resolve(null);
      r.onsuccess = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(store)) { d.close(); resolve(null); return; }
        const q = d.transaction(store, 'readonly').objectStore(store).get(key);
        q.onsuccess = () => { d.close(); resolve(q.result == null ? null : q.result); };
        q.onerror = () => { d.close(); resolve(null); };
      };
    } catch { resolve(null); }
  });
}
function idbPut(store, key, value) {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open('chatbox');
      r.onerror = () => resolve(false);
      r.onsuccess = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(store)) { d.close(); resolve(false); return; }
        const t = d.transaction(store, 'readwrite');
        t.objectStore(store).put(value, key);
        t.oncomplete = () => { d.close(); resolve(true); };
        t.onerror = () => { d.close(); resolve(false); };
      };
    } catch { resolve(false); }
  });
}

const te = new TextEncoder(), td = new TextDecoder();
const b64u = (buf) => { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; p.forEach((x) => { o.set(x, i); i += x.length; }); return o; };
const pubJwk = (k) => (k && k.kty === 'EC' && k.crv === 'P-256' && typeof k.x === 'string' && typeof k.y === 'string' && !k.d ? { kty: 'EC', crv: 'P-256', x: k.x, y: k.y } : null);
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const dur = (s) => { s = Math.max(0, Math.round(Number(s) || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

// Gleiche Verschlüsselung wie in der App (relay.seal / relay.open)
async function openEnvelope(env, senderSign, encPrivs) {
  if (env.length < 143 || env[0] !== 1) return null;
  const head = env.subarray(0, 78), epk = env.subarray(1, 66), iv = env.subarray(66, 78);
  const sig = env.subarray(78, 142), ct = env.subarray(142);
  const vkey = await crypto.subtle.importKey('jwk', senderSign, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, vkey, sig, cat(head, ct)))) return null; // gefälscht
  const theirs = await crypto.subtle.importKey('raw', epk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  for (const priv of encPrivs) {
    try {
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, priv, 256);
      const ikm = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
      const aes = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: epk, info: te.encode('whatsup-relay-v1') }, ikm, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, ct)));
    } catch { /* nächster Schlüssel */ }
  }
  return null;
}

// Vorschau wie in der App (preview)
function previewOf(d) {
  if (d.poll && d.poll.q) return '📊 ' + clip(d.poll.q, 80);
  if (d.game) return '🎮 Neues Spiel';
  const m = d.media, t = d.text ? clip(d.text, 160) : '';
  if (!m) return t;
  const k = m.kind;
  const what = k === 'file' ? '📄 ' + clip(m.name, 40) : k === 'sticker' ? '🩷 Sticker' : k === 'audio' ? '🎤 Sprachnachricht (' + dur(m.dur) + ')'
    : k === 'video' ? '🎥 Video (' + dur(m.dur) + ')' : k === 'gif' ? '🎞️ GIF' : '📷 Bild';
  return what + (t ? ' ' + t : '');
}

// Was soll die Benachrichtigung sagen? null = nichts Anzeigewürdiges (z. B. Profil-Update)
// ctx: { me, name, groups, preview, known(chatId, id) }
async function describe(d, from, ctx) {
  if (!d || typeof d !== 'object') return null;
  const name = ctx.name || 'WhatsUp';
  switch (d.type) {
    case 'msg': case 'gmsg': {
      if (typeof d.id !== 'string') return null;
      const gid = d.type === 'gmsg' && typeof d.gid === 'string' ? d.gid : null;
      const chatId = gid ? 'g:' + gid : 'u:' + from;
      if (await ctx.known(chatId, d.id)) return { dup: true };
      const body = previewOf(d);
      if (!body) return null;
      const gname = gid ? (ctx.groups && ctx.groups[gid]) || 'Gruppe' : null;
      const forMe = gid && Array.isArray(d.men) && d.men.includes(ctx.me);
      const title = !gid ? name : forMe ? `${name} hat dich in „${gname}“ erwähnt` : `${gname} – ${name}`;
      return { title, body: ctx.preview ? body : 'Neue Nachricht', chatId, tag: 'm-' + d.id };
    }
    case 'sreact':
      return { title: name, body: `hat auf deinen Status reagiert ${clip(d.emoji, 8)}`, chatId: null, tag: 'sr-' + from };
    case 'callring': {
      const fresh = Math.abs(Date.now() - (Number(d.ts) || 0)) < 60000;
      return { title: name, body: fresh ? (d.video ? '🎥 Videoanruf … Tippe, um WhatsUp zu öffnen' : '📞 Ruft dich an … Tippe, um WhatsUp zu öffnen') : 'Hat versucht, dich anzurufen',
        chatId: 'u:' + from, tag: 'call-' + (d.callId || from) };
    }
    case 'callmiss':
      return { title: name, body: `Verpasster ${d.video ? 'Videoanruf' : 'Anruf'}`, chatId: 'u:' + from, tag: 'call-' + (d.callId || from) };
    case 'mact': {
      if (d.act !== 'move') return null;
      const chatId = typeof d.gid === 'string' ? 'g:' + d.gid : 'u:' + from;
      return { title: name, body: '🎮 Hat gezogen – du bist dran', chatId, tag: 'move-' + chatId };
    }
    case 'hello':
      if (ctx.isContact) return null; // Profil-Update eines Freundes
      return { title: clip(d.name, 24) || 'WhatsUp', body: '🤝 Möchte mit dir chatten', chatId: 'u:' + from, tag: 'hello-' + from, hello: true };
    default: return null;
  }
}

async function peek(from) {
  const [ident, cfg] = await Promise.all([idb('keys', 'identity'), idb('keys', 'pushCfg')]);
  if (!ident || !ident.signPriv || !ident.encPriv || !cfg || typeof cfg.code !== 'string') return null;
  const base = typeof cfg.relay === 'string' && /^https?:\/\//.test(cfg.relay) ? cfg.relay : RELAY_DEFAULT; // wie in der App (eigener Server möglich)
  const sign = async (text) => b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.signPriv, te.encode(text)));
  let ts = Date.now();
  const res = await fetch(`${base}/v1/inbox/${cfg.code}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ts, sig: await sign(`inbox|${cfg.code}|${ts}`) }) });
  if (!res.ok) return null;
  const all = ((await res.json()).items || []).filter((it) => !from || it.sender === from);
  if (!all.length) return { dup: true }; // schon abgeholt (App war offen)
  const shown = (await idb('keys', 'pushShown')) || [];
  const markOf = (it) => it.sender + ':' + it.id + ':' + it.ts; // Server-IDs können nach dem Leeren neu vergeben werden
  const items = all.filter((it) => it.size <= PEEK_MAX && !shown.includes(markOf(it)));
  if (!items.length) return all.every((it) => shown.includes(markOf(it))) ? { dup: true } : null; // zu gross: allgemeiner Hinweis
  const [names, keys, groups, old] = await Promise.all([idb('keys', 'pushNames'), idb('keys', 'pushKeys'), idb('keys', 'pushGroups'), idb('keys', 'identityOld')]);
  const encPrivs = [ident.encPriv, ...(old && old.encPriv ? [old.encPriv] : [])];
  const ctx = {
    me: cfg.code, groups: groups || {}, preview: cfg.preview !== false,
    known: async (chatId, id) => { const l = await idb('chats', chatId); return Array.isArray(l) && l.some((m) => m && m.id === id); },
  };
  // Im Briefkasten liegen auch stille Sachen (Profil-Hallos, Bestätigungen …). Eine echte Nachricht, ein Anruf
  // oder Spielzug hat darum Vorrang; ein Hallo eines Unbekannten (Freundschaftsanfrage) nur, wenn sonst nichts da ist.
  let dup = false, hello = null;
  const helloNames = {}; // Name eines noch Unbekannten aus seinem Hallo
  for (const it of items.slice(0, 10)) {
    shown.push(markOf(it));
    let sk = keys && pubJwk(keys[it.sender]);
    if (!sk) { // Unbekannter Absender (z. B. Freundschaftsanfrage): Schlüssel vom Server
      const kr = await fetch(`${base}/v1/keys/${it.sender}`).catch(() => null);
      sk = kr && kr.ok ? pubJwk((await kr.json().catch(() => ({}))).sign) : null;
      if (!sk) continue;
    }
    ts = Date.now();
    const r = await fetch(`${base}/v1/get/${cfg.code}/${it.id}`, { headers: { 'X-Ts': String(ts), 'X-Sig': await sign(`get|${cfg.code}|${ts}|${it.id}`) } });
    if (!r.ok) continue;
    const data = await openEnvelope(new Uint8Array(await r.arrayBuffer()), sk, encPrivs).catch(() => null);
    if (data && data.type === 'hello' && typeof data.name === 'string') helloNames[it.sender] = clip(data.name, 24);
    const n = await describe(data, it.sender, { ...ctx, name: (names && names[it.sender]) || helloNames[it.sender], isContact: !!(names && names[it.sender]) });
    if (n && n.dup) { dup = true; continue; }
    if (n && n.hello) { if (!hello && !shown.includes('hello:' + it.sender)) hello = { ...n, from: it.sender }; continue; }
    if (n) { await idbPut('keys', 'pushShown', shown.slice(-200)); return { ...n, from: it.sender }; }
  }
  if (hello) shown.push('hello:' + hello.from); // eine Anfrage pro Person reicht
  await idbPut('keys', 'pushShown', shown.slice(-200));
  return hello || (dup ? { dup: true } : null);
}

self.addEventListener('push', (e) => {
  let data = {};
  try { data = (e.data && e.data.json()) || {}; } catch {}
  const from = typeof data.from === 'string' && /^[A-Z0-9]{6}$/.test(data.from) ? data.from : null;
  e.waitUntil((async () => {
    if (data.test) {
      await self.registration.showNotification('WhatsUp', {
        body: 'So sehen deine Benachrichtigungen aus 👋', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'test', data: {},
      });
      return;
    }
    let note = null;
    let timer = 0;
    try { note = await Promise.race([peek(from), new Promise((r) => { timer = setTimeout(() => r(null), PEEK_MS); })]); } catch { note = null; }
    clearTimeout(timer);
    const who = (note && note.from) || from;
    const [names, icons, cfg] = await Promise.all([idb('keys', 'pushNames'), idb('keys', 'pushIcons'), idb('keys', 'pushCfg')]);
    const name = who && names ? names[who] : null;
    const avatar = who && icons ? icons[who] : null; // Profilbild (Android/PC; iPhone zeigt immer das App-Symbol)
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'relay-poll' })); // offene App holt sofort ab
    const quiet = !note || note.dup; // nichts Genaues gefunden
    const dup = !!(note && note.dup);   // schon abgeholt oder schon gemeldet
    await self.registration.showNotification(quiet ? name || 'WhatsUp' : note.title, {
      body: quiet ? (name ? 'Neue Nachricht' : 'Du hast eine neue Nachricht') : note.body,
      icon: avatar || 'icon-192.png',
      badge: 'icon-192.png',
      // Eigener Tag pro Nachricht: Jede neue Nachricht meldet sich (gleicher Tag würde still ersetzen).
      // Nichts Genaues gefunden? Dann den allgemeinen Hinweis dieses Absenders ersetzen (schon Gemeldetes still).
      tag: quiet ? 'relay-' + (who || 'x') : note.tag,
      silent: dup || (cfg && cfg.sound === false),
      data: { chatId: quiet ? (who ? 'u:' + who : null) : note.chatId, push: 1 },
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const chatId = e.notification.data && e.notification.data.chatId;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (list.length) {
      const c = list[0];
      await c.focus();
      if (chatId) c.postMessage({ type: 'open-chat', chatId });
      return;
    }
    await self.clients.openWindow(chatId ? './?chat=' + encodeURIComponent(chatId) : './');
  })());
});
