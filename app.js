/* Porch Light — a private two-person status app. */
'use strict';
const VERSION = '1.5.0';
const CY = window.PLCycle;
const CFG = window.PL_CONFIG || {};
const LEVELS = [null,
  { label: 'Not tonight',   icon: 'moon' },
  { label: 'Just cuddles',  icon: 'heart' },
  { label: 'Maybe, ask me', icon: 'chat' },
  { label: 'In the mood',   icon: 'sun' },
  { label: 'Come find me',  icon: 'sparkle' },
];
const iconSrc = n => `icons/moods/${n}.webp`;
const ICON = n => `<img class="ic" src="${iconSrc(n)}" alt="">`;
// Mood is a number from 1.0 (Not tonight) to 5.0 (Come find me); older saves are whole numbers.
const isLv = v => typeof v === 'number' && isFinite(v) && v >= 1 && v <= 5;
const nearest = v => Math.min(5, Math.max(1, Math.round(v)));
function betweenText(v) {
  const n = nearest(v); if (Math.abs(v - n) < 0.2) return '';
  const lo = Math.floor(v), hi = Math.ceil(v);
  return `Between ${LEVELS[lo].label.replace(', ask me', '')} and ${LEVELS[hi].label.replace(', ask me', '')}`;
}
const MATCH_MIN = 4, DEFAULT_STALE = 8, DEFAULT_CHECKIN = '19:30';
const CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const $ = id => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const EMU = qs.has('emu') || sessionStorage.getItem('pl_emu') === '1';
if (EMU) sessionStorage.setItem('pl_emu', '1');

const S = { user: null, cid: null, couple: null, people: {}, unsub: [], saving: false };

// ---------- helpers ----------
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('hidden', s.id !== id));
  window.scrollTo(0, 0);
}
function toast(msg, ms = 1800) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}
function cleanCode(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); }
function fmtCode(c) { return c && c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : (c || ''); }
function newCode() { const b = new Uint32Array(8); crypto.getRandomValues(b); return [...b].map(x => CODE_ALPHA[x % CODE_ALPHA.length]).join(''); }
function ms(t) { if (!t) return null; if (typeof t === 'number') return t; if (t.toMillis) return t.toMillis(); if (t.seconds != null) return t.seconds * 1000; return null; }
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function parseDay(s) { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); }
function fmtDay(s) { return parseDay(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function dayKey(t) { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function dayDiff(a, b) { return Math.round((parseDay(b) - parseDay(a)) / 864e5); }
// "Updated Today · 9:12 PM" / "Yesterday · 8:40 PM" / "Tue, Nov 17 · 8:40 PM"
function fmtUpdated(t) {
  const d = new Date(t), now = new Date();
  const key = x => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  const time = fmtTime(t);
  if (key(d) === key(now)) return `Updated Today · ${time}`;
  if (key(d) === key(y)) return `Updated Yesterday · ${time}`;
  const o = { weekday: 'short', month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) o.year = 'numeric';
  return `Updated ${d.toLocaleDateString(undefined, o)} · ${time}`;
}
const PING_COOLDOWN_MIN = 30;   // also enforced in firestore.rules
function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isStandalone() { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; }
function myTZ() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch { return 'America/New_York'; } }
async function sha(s) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(h)].slice(0, 10).map(b => b.toString(16).padStart(2, '0')).join(''); }

// Status rules shared with the sender: 0 = unavailable (period), null = not set / faded.
function effLevel(p, isTracker) {
  if (!p) return null;
  if (isTracker && CY.publicNow(p.cyclePub, today()).active) return 0;
  if (!isLv(p.level)) return null;
  const at = ms(p.at), st = (Number(p.staleHours) > 0 ? Number(p.staleHours) : DEFAULT_STALE) * 3600e3;
  if (at == null || Date.now() - at > st) return null;
  if (isExpired(p)) return 1;
  return p.level;
}
// Optional expiry: "In the mood until 9:00 PM", then it counts as Not tonight.
function untilMs(p) { return p ? ms(p.until) : null; }
function isExpired(p) { const u = untilMs(p); return u != null && Date.now() >= u; }
function fmtTime(t) { return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); }
function untilOptions(now = Date.now()) {
  // the next three whole hours at least 30 minutes away
  const d = new Date(now); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1);
  if (d.getTime() - now < 30 * 60e3) d.setHours(d.getHours() + 1);
  const out = []; for (let i = 0; i < 3; i++) { out.push(d.getTime()); d.setHours(d.getHours() + 1); }
  return out;
}
function isStale(p) {
  if (!p || !isLv(p.level)) return false;
  const at = ms(p.at), st = (Number(p.staleHours) > 0 ? Number(p.staleHours) : DEFAULT_STALE) * 3600e3;
  return at != null && Date.now() - at > st;
}

// ---------- Firebase ----------
let db, auth;
function initFirebase() {
  const fcfg = EMU ? { apiKey: 'demo-key', projectId: CFG.emulator.projectId, authDomain: 'localhost' } : CFG.firebase;
  firebase.initializeApp(fcfg);
  auth = firebase.auth(); db = firebase.firestore();
  if (EMU) { auth.useEmulator(CFG.emulator.auth, { disableWarnings: true }); db.useEmulator(CFG.emulator.firestoreHost, CFG.emulator.firestorePort); }
}
const FV = () => firebase.firestore.FieldValue;
async function ensureUser() {
  if (auth.currentUser) return auth.currentUser;
  const r = await auth.signInAnonymously();
  return r.user;
}
const coupleRef = () => db.collection('plCouples').doc(S.cid);
const meRef = () => coupleRef().collection('people').doc(S.user.uid);
// Her full period history + cycle settings: readable only by her.
const privRef = () => coupleRef().collection('private').doc(S.user.uid);
// Mood + note history: one small entry per change (both of you can read it; you only write your own).
const logCol = () => coupleRef().collection('log');

// ---------- invite code from link ----------
let linkCode = cleanCode(qs.get('j') || '');
if (linkCode.length !== 8) linkCode = '';
if (linkCode) {
  localStorage.setItem('pl_linkCode', linkCode);
  // Ask iOS to open the Home Screen app with the code already filled in (falls back to typing it).
  try {
    const base = new URL('./', location.href).href;
    const m = { name: 'Porch Light', short_name: 'Porch Light', start_url: base + '?j=' + linkCode, scope: base, display: 'standalone',
      background_color: '#ecebf2', theme_color: '#ecebf2',
      icons: [{ src: base + 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: base + 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: base + 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] };
    $('manifestLink').href = URL.createObjectURL(new Blob([JSON.stringify(m)], { type: 'application/manifest+json' }));
  } catch (e) {}
}
if (qs.has('j') || qs.has('from')) {
  const keep = EMU ? '?emu=1' : '';
  history.replaceState(null, '', location.pathname + keep);
}

// ---------- start ----------
async function start() {
  $('verText').textContent = 'Porch Light ' + VERSION;
  if ('serviceWorker' in navigator && !EMU) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (EMU && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const forceInstall = qs.has('install');
  if (forceInstall || (isIOS() && !isStandalone() && !localStorage.getItem('pl_skipInstall'))) {
    const code = linkCode || '';
    if (code) { $('installCode').classList.remove('hidden'); $('installCodeText').textContent = fmtCode(code); }
    show('s-install');
    return;
  }
  initFirebase();
  auth.onAuthStateChanged(async u => {
    if (!u) { showWelcome(); return; }
    S.user = u;
    try {
      const q = await db.collection('plCouples').where('members', 'array-contains', u.uid).limit(1).get();
      if (q.empty) { showWelcome(); return; }
      openCouple(q.docs[0].id);
      if (!localStorage.getItem('pl_notifyAsked')) show('s-notify'); else show('s-home');
    } catch (e) { showWelcome(); }
  });
}
function showWelcome() {
  const c = linkCode || localStorage.getItem('pl_linkCode') || '';
  if (c) $('joinCode').value = fmtCode(c);
  $('createWrap').classList.toggle('hidden', !!c);   // arriving with a code: just Join
  show('s-welcome');
}

$('btnSkipInstall').onclick = () => { localStorage.setItem('pl_skipInstall', '1'); location.replace(location.pathname + (EMU ? '?emu=1' : '')); };
$('btnShowCreate').onclick = () => { $('createCard').classList.remove('hidden'); $('myName').focus(); };
$('joinCode').addEventListener('input', e => { const c = cleanCode(e.target.value); e.target.value = c.length > 4 ? c.slice(0, 4) + '-' + c.slice(4) : c; });

$('btnCreate').onclick = async () => {
  const me = $('myName').value.trim(), partner = $('partnerName').value.trim();
  $('createErr').textContent = '';
  if (!me || !partner) { $('createErr').textContent = 'Add both first names.'; return; }
  $('btnCreate').disabled = true;
  try {
    const u = await ensureUser(); S.user = u;
    const ref = db.collection('plCouples').doc();
    await ref.set({ members: [u.uid], owner: u.uid, names: { owner: me, partner }, tracker: $('trackMine').checked ? u.uid : null, createdAt: FV().serverTimestamp() });
    S.cid = ref.id;
    await meRef().set({ checkinOn: true, checkinTime: DEFAULT_CHECKIN, tz: myTZ(), staleHours: DEFAULT_STALE, level: null });
    localStorage.setItem('pl_showNote', '1');
    await makeInvite();
    openCouple(ref.id);
    show('s-invite');
  } catch (e) { console.error(e); $('createErr').textContent = 'Could not set up just now. Check your connection and try again.'; }
  $('btnCreate').disabled = false;
};

async function makeInvite() {
  const code = newCode();
  const expires = firebase.firestore.Timestamp.fromMillis(Date.now() + 7 * 864e5);
  await db.collection('plInvites').doc(code).set({ cid: S.cid, expires, createdAt: FV().serverTimestamp() });
  await coupleRef().update({ joinCode: code });
  S.inviteCode = code;
  $('inviteCode').textContent = fmtCode(code);
  $('inviteExp').textContent = 'Works for 7 days, one time.';
  return code;
}
function inviteLink(code) { return new URL('./?j=' + code, location.href.split('?')[0]).href; }
async function shareInvite(code) {
  const url = inviteLink(code);
  const text = `Here's that app I mentioned. Open it in Safari, add it to your Home Screen, then type code ${fmtCode(code)}.`;
  try {
    if (navigator.share) { await navigator.share({ title: 'Porch Light', text, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); toast('Invite copied — paste it in a text'); }
  catch { prompt('Copy this invite:', text + ' ' + url); }
}
$('btnShare').onclick = () => shareInvite(S.inviteCode);
$('btnInviteDone').onclick = () => { if (!localStorage.getItem('pl_notifyAsked')) show('s-notify'); else show('s-home'); };

$('btnJoin').onclick = async () => {
  const code = cleanCode($('joinCode').value);
  $('joinErr').textContent = '';
  if (code.length !== 8) { $('joinErr').textContent = 'The code has 8 letters and numbers.'; return; }
  $('btnJoin').disabled = true;
  try {
    const u = await ensureUser(); S.user = u;
    const inv = await db.collection('plInvites').doc(code).get();
    if (!inv.exists) throw new Error('nocode');
    const { cid, expires } = inv.data();
    if (ms(expires) < Date.now()) throw new Error('expired');
    await db.collection('plCouples').doc(cid).update({ members: FV().arrayUnion(u.uid), joinCode: code });
    S.cid = cid;
    await meRef().set({ checkinOn: true, checkinTime: DEFAULT_CHECKIN, tz: myTZ(), staleHours: DEFAULT_STALE, level: null });
    await db.collection('plInvites').doc(code).delete().catch(() => {});
    localStorage.removeItem('pl_linkCode');
    if (localStorage.getItem('pl_showNote') == null) localStorage.setItem('pl_showNote', '0');
    openCouple(cid);
    show('s-notify');
  } catch (e) {
    console.error(e);
    $('joinErr').textContent = e.message === 'expired' ? 'That code has expired — ask for a new one.' :
      e.message === 'nocode' ? "That code didn't work. Check it, or ask for a new one." : "Couldn't join. The code may be used already — ask for a new one.";
  }
  $('btnJoin').disabled = false;
};

// ---------- notifications ----------
function b64ToBytes(b64) { const p = '='.repeat((4 - b64.length % 4) % 4); const s = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); }
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error(isIOS() && !isStandalone() ? 'Open Porch Light from your Home Screen to turn these on.' : "This browser can't receive notifications.");
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are off. You can allow them in iPhone Settings → Notifications → Porch Light.');
  if (!CFG.vapidPublicKey) throw new Error('Notifications are not set up on the server yet.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(CFG.vapidPublicKey) });
  const j = sub.toJSON();
  const key = await sha(j.endpoint);
  await coupleRef().collection('subs').doc(S.user.uid).set({ endpoints: { [key]: { endpoint: j.endpoint, keys: j.keys, at: Date.now() } } }, { merge: true });
  localStorage.setItem('pl_pushOn', '1');
  return true;
}
$('btnNotifyOn').onclick = async () => {
  $('notifyErr').textContent = ''; $('btnNotifyOn').disabled = true;
  try { await enablePush(); localStorage.setItem('pl_notifyAsked', '1'); toast('Check-ins are on 🌙'); show('s-home'); }
  catch (e) { $('notifyErr').textContent = e.message; }
  $('btnNotifyOn').disabled = false;
};
$('btnNotifySkip').onclick = () => { localStorage.setItem('pl_notifyAsked', '1'); show('s-home'); };

// ---------- couple + live updates ----------
function openCouple(cid) {
  S.cid = cid;
  S.unsub.forEach(f => f()); S.unsub = [];
  S.unsub.push(coupleRef().onSnapshot(d => {
    if (!d.exists) return;
    S.couple = d.data();
    if (!S.couple.members.includes(S.user.uid)) return;
    render();
  }, () => {}));
  S.unsub.push(coupleRef().collection('people').onSnapshot(q => {
    q.docChanges().forEach(ch => { if (ch.type === 'removed') delete S.people[ch.doc.id]; else S.people[ch.doc.id] = ch.doc.data({ serverTimestamps: 'estimate' }); });
    render();
    if (S.people[S.user.uid] && !q.metadata.fromCache) backfillLog();
  }, () => {}));
  S.priv = {};
  S.unsub.push(privRef().onSnapshot(d => { S.priv = d.exists ? d.data() : {}; S.privLoaded = true; render(); }, () => {}));
  // keep my time zone current for the evening check-in
  setTimeout(() => meRef().set({ tz: myTZ() }, { merge: true }).catch(() => {}), 500);
  clearInterval(S.tick); S.tick = setInterval(render, 60000);
}

function roles() {
  const c = S.couple || {}, uid = S.user && S.user.uid;
  const isOwner = c.owner === uid;
  const partnerUid = (c.members || []).find(x => x !== uid) || null;
  const names = c.names || {};
  return { c, uid, isOwner, partnerUid, myName: isOwner ? names.owner : names.partner, partnerName: (isOwner ? names.partner : names.owner) || 'Partner' };
}

// ---------- mood slider ----------
const SL = { v: null, drag: false, lastAnchor: null };
function buildAnchors() {
  const box = $('anchors'); box.innerHTML = '';
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button'); b.dataset.l = i; b.style.left = ((i - 1) * 25) + '%';
    b.innerHTML = `<img src="${iconSrc(LEVELS[i].icon)}" alt="">${LEVELS[i].label}`;
    b.onclick = () => { showSlider(i, true); setLevel(i); };
    box.appendChild(b);
  }
}
buildAnchors();
function showSlider(v, set) {
  const sl = $('slider');
  sl.classList.toggle('unset', v == null);
  const shown = v == null ? 3 : v, pct = (shown - 1) * 25;
  $('sliderThumb').style.left = pct + '%'; $('sliderFill').style.width = pct + '%';
  sl.setAttribute('aria-valuenow', v == null ? '' : String(v));
  const n = v == null ? null : nearest(v);
  sl.setAttribute('aria-valuetext', n ? LEVELS[n].label : 'Not set');
  document.querySelectorAll('#anchors button').forEach(b => b.classList.toggle('near', Number(b.dataset.l) === n));
  if (n) { $('moodIcon').src = iconSrc(LEVELS[n].icon); $('moodIcon').style.opacity = 1; $('moodLabel').textContent = LEVELS[n].label; $('moodSub').textContent = betweenText(v); }
  else { $('moodIcon').style.opacity = .35; $('moodLabel').textContent = 'Slide to set'; $('moodSub').textContent = ''; }
  if (set) SL.v = v;
}
function valueAt(clientX) {
  const r = $('slider').getBoundingClientRect();
  let v = 1 + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * 4;
  const n = Math.round(v);
  if (Math.abs(v - n) < 0.12) v = n;           // gentle snap to the five anchors
  return Math.round(v * 20) / 20;               // 0.05 steps
}
(() => {
  const sl = $('slider');
  sl.addEventListener('pointerdown', e => { if (!S.cid) return; SL.drag = true; sl.classList.add('drag'); sl.setPointerCapture(e.pointerId); const v = valueAt(e.clientX); showSlider(v, true); SL.lastAnchor = Number.isInteger(v) ? v : null; e.preventDefault(); });
  sl.addEventListener('pointermove', e => {
    if (!SL.drag) return; const v = valueAt(e.clientX); showSlider(v, true);
    if (Number.isInteger(v) && v !== SL.lastAnchor) { SL.lastAnchor = v; try { navigator.vibrate && navigator.vibrate(6); } catch (err) {} }
  });
  const end = () => { if (!SL.drag) return; SL.drag = false; sl.classList.remove('drag'); if (SL.v != null) setLevel(SL.v); };
  sl.addEventListener('pointerup', end); sl.addEventListener('pointercancel', end);
  sl.addEventListener('keydown', e => {
    const d = { ArrowRight: .25, ArrowUp: .25, ArrowLeft: -.25, ArrowDown: -.25 }[e.key]; if (!d) return;
    e.preventDefault(); const v = Math.min(5, Math.max(1, Math.round(((SL.v || 3) + d) * 20) / 20)); showSlider(v, true); clearTimeout(SL.kt); SL.kt = setTimeout(() => setLevel(v), 500);
  });
})();

async function setLevel(v) {
  if (!S.cid) return;
  v = Math.min(5, Math.max(1, Math.round(v * 20) / 20));
  S.people[S.user.uid] = { ...(S.people[S.user.uid] || {}), level: v, at: Date.now(), until: null };
  render(); flashSaved();
  try { await meRef().set({ level: v, at: FV().serverTimestamp(), until: null }, { merge: true }); logEvent('mood', v); }
  catch (e) { toast("Couldn't save — check your connection"); }
}
// ---------- history log (starts with this version; nothing older was ever stored) ----------
// Quick re-drags within 90 seconds update the same entry instead of adding a new one.
async function logEvent(kind, level, note) {
  if (!S.cid || !S.user) return;
  try {
    const L = S.lastLog;
    if (kind === 'mood' && L && L.kind === 'mood' && Date.now() - L.t < 90e3) {
      L.t = Date.now();
      await logCol().doc(L.id).update({ level, at: FV().serverTimestamp() });
      return;
    }
    const ref = logCol().doc();
    S.lastLog = { id: ref.id, kind, t: Date.now() };
    const d = { uid: S.user.uid, kind, level: isLv(level) ? level : null, at: FV().serverTimestamp() };
    if (kind === 'note') d.note = note;
    await ref.set(d);
  } catch (e) { console.warn('history entry not saved', e && e.code); }
}
// One-time: keep the status each person already had when this version first opened, so the log doesn't start empty.
async function backfillLog() {
  const R = roles(), me = S.people[R.uid], key = 'pl_logSeed_' + S.cid;
  if (!me || localStorage.getItem(key)) return;
  localStorage.setItem(key, '1');
  const short = R.uid.slice(0, 8);
  try {
    const at = ms(me.at);
    if (isLv(me.level) && at) await logCol().doc(`bm-${short}-${at}`).set({ uid: R.uid, kind: 'mood', level: me.level, at: firebase.firestore.Timestamp.fromMillis(at), bf: true });
    const nAt = ms(me.noteAt);
    if (me.note && nAt) await logCol().doc(`bn-${short}-${nAt}`).set({ uid: R.uid, kind: 'note', level: isLv(me.level) ? me.level : null, note: me.note, at: firebase.firestore.Timestamp.fromMillis(nAt), bf: true });
  } catch (e) { localStorage.removeItem(key); }
}
async function setUntil(t) {
  if (!S.cid) return;
  S.people[S.user.uid] = { ...(S.people[S.user.uid] || {}), until: t };
  render();
  try { await meRef().set({ until: t ? firebase.firestore.Timestamp.fromMillis(t) : null }, { merge: true }); toast(t ? 'Until ' + fmtTime(t) : 'No end time'); }
  catch (e) { toast("Couldn't save — check your connection"); }
}
function renderUntil(me, myLv) {
  const row = $('untilRow');
  const R = roles(); const onPer = R.c.tracker === R.uid && cyc().current;
  const show = isLv(myLv) && nearest(myLv) >= 2 && !isExpired(me) && !onPer;
  row.classList.toggle('hidden', !show);
  if (!show) return;
  const cur = untilMs(me);
  const opts = untilOptions();
  if (cur && !opts.includes(cur)) opts.unshift(cur);
  const box = $('untilChips'); box.innerHTML = '';
  for (const t of opts.slice(0, 4)) {
    const b = document.createElement('button'); b.className = 'chip' + (cur === t ? ' on' : ''); b.dataset.t = t;
    b.textContent = fmtTime(t).replace(':00', ''); b.onclick = () => setUntil(t); box.appendChild(b);
  }
  const n = document.createElement('button'); n.className = 'chip' + (!cur ? ' on' : ''); n.dataset.t = '0';
  n.textContent = 'No end'; n.onclick = () => setUntil(null); box.appendChild(n);
  const c = document.createElement('button'); c.className = 'chip'; c.id = 'chipCustom'; c.textContent = 'Custom…'; c.onclick = openUntilSheet; box.appendChild(c);
}
// ---------- custom "good until": a time, or a duration ----------
const US = { mode: 'time', dur: 60 };
function usTarget() {
  if (US.mode === 'dur') return Date.now() + US.dur * 60e3;
  const v = $('usTimeInput').value; if (!/^\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(); d.setHours(+v.slice(0, 2), +v.slice(3), 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);   // earlier than now = tomorrow (e.g. 1:00 AM)
  return d.getTime();
}
function usRender() {
  $('usTabTime').classList.toggle('on', US.mode === 'time'); $('usTabDur').classList.toggle('on', US.mode === 'dur');
  $('usTime').classList.toggle('hidden', US.mode !== 'time'); $('usDur').classList.toggle('hidden', US.mode !== 'dur');
  $('usH').children[1].textContent = Math.floor(US.dur / 60); $('usM').children[1].textContent = US.dur % 60;
  document.querySelectorAll('#usDur .quick button').forEach(b => b.classList.toggle('on', +b.dataset.m === US.dur));
  const t = usTarget();
  $('usResult').textContent = t ? `Until ${fmtTime(t)}${new Date(t).getDate() !== new Date().getDate() ? ' tomorrow' : ''}` : '';
  $('btnUsSet').disabled = !t || (US.mode === 'dur' && US.dur < 5);
}
function openUntilSheet() {
  const cur = untilMs(S.people[S.user.uid] || {});
  const d = new Date(cur && cur > Date.now() ? cur : Date.now() + 90 * 60e3);
  if (!cur) { d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); }
  $('usTimeInput').value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  usRender(); $('untilSheet').classList.remove('hidden');
}
$('usTabTime').onclick = () => { US.mode = 'time'; usRender(); };
$('usTabDur').onclick = () => { US.mode = 'dur'; usRender(); };
$('usTimeInput').addEventListener('input', usRender); $('usTimeInput').addEventListener('change', usRender);
document.querySelectorAll('#usDur .quick button').forEach(b => b.onclick = () => { US.dur = +b.dataset.m; usRender(); });
$('usH').children[0].onclick = () => { US.dur = Math.max(0, US.dur - 60); usRender(); };
$('usH').children[2].onclick = () => { US.dur = Math.min(23 * 60 + 45, US.dur + 60); usRender(); };
$('usM').children[0].onclick = () => { US.dur = Math.max(0, US.dur - 15); usRender(); };
$('usM').children[2].onclick = () => { US.dur = Math.min(23 * 60 + 45, US.dur + 15); usRender(); };
$('btnUsClose').onclick = () => $('untilSheet').classList.add('hidden');
$('untilSheet').addEventListener('click', e => { if (e.target.id === 'untilSheet') $('untilSheet').classList.add('hidden'); });
$('btnUsSet').onclick = () => { const t = usTarget(); if (!t) return; $('untilSheet').classList.add('hidden'); setUntil(Math.round(t / 60e3) * 60e3); };

function flashSaved() { const t = $('savedTick'); t.textContent = '✓ Saved'; clearTimeout(flashSaved._t); flashSaved._t = setTimeout(() => { t.textContent = ''; }, 2500); }

$('btnNote').onclick = async () => {
  const note = $('noteInput').value.trim().slice(0, 140);
  try {
    await meRef().set({ note, noteAt: FV().serverTimestamp() }, { merge: true }); toast(note ? 'Note saved' : 'Note cleared');
    const me = S.people[S.user.uid] || {};
    if (note) logEvent('note', isLv(me.level) && !isStale(me) ? me.level : null, note);
  }
  catch { toast("Couldn't save — check your connection"); }
};

// ---------- period + cycle (owner side) ----------
function cyc() { return CY.summary((S.priv || {}).periodHistory, (S.priv || {}).cycle, today()); }
async function savePriv(patch) {
  const next = { periodHistory: CY.clean((S.priv || {}).periodHistory), cycle: CY.cfgOf((S.priv || {}).cycle), ...patch };
  next.periodHistory = CY.clean(next.periodHistory).slice(-48);
  S.priv = { ...(S.priv || {}), ...next }; render();
  await privRef().set(next, { merge: true });   // merge: never touches the private "did" list
  await publishCycle(true);
}
// Share only what she allows (current period, and optionally "starting soon" / fertile dates).
async function publishCycle(force) {
  const R = roles(); if (!S.user || !S.privLoaded && !force) return;
  const me = S.people[R.uid] || {};
  const pub = R.c.tracker === R.uid ? CY.publicView((S.priv || {}).periodHistory, (S.priv || {}).cycle, today()) : null;
  if (JSON.stringify(pub) === JSON.stringify(me.cyclePub == null ? null : me.cyclePub)) return;
  S.people[R.uid] = { ...me, cyclePub: pub };
  // update() replaces the whole map (a merge would keep stale nested fields like an old end date)
  await meRef().update({ cyclePub: pub }).catch(() => meRef().set({ cyclePub: pub }, { merge: true }).catch(() => {}));
}
let psMode = null, psOrig = null;
function openPeriodSheet(mode, entry) {
  psMode = mode; psOrig = entry ? entry.start : null;
  const t = today(), cfg = cyc().cfg;
  $('psTitle').textContent = mode === 'start' ? 'Period started' : mode === 'add' ? 'Add a past period' : 'Edit period';
  $('psStart').max = t; $('psEnd').max = t;
  $('psStart').value = entry ? entry.start : t;
  $('psEnd').value = entry && entry.end ? entry.end : '';
  $('psEndRow').classList.toggle('hidden', mode === 'start');
  $('btnPsDelete').classList.toggle('hidden', mode !== 'edit');
  $('psHint').textContent = mode === 'start' ? `Pick an earlier day if you forgot to mark it. You'll show as unavailable for ${cfg.periodDays} days from the start, unless you tap Period’s over sooner.`
    : `Leave the end date blank to count ${cfg.periodDays} days.`;
  $('periodSheet').classList.remove('hidden');
}
$('btnPsClose').onclick = () => $('periodSheet').classList.add('hidden');
$('periodSheet').addEventListener('click', e => { if (e.target.id === 'periodSheet') $('periodSheet').classList.add('hidden'); });
$('btnPsSave').onclick = async () => {
  const st = $('psStart').value, en = $('psEnd').value, t = today();
  if (!st || st > t) { toast('Pick a start date up to today'); return; }
  if (en && (en < st || en > t)) { toast('End date must be between the start and today'); return; }
  let hist = CY.clean((S.priv || {}).periodHistory).filter(e => e.start !== psOrig && e.start !== st);
  const e = { start: st }; if (en) e.end = en;
  hist.push(e);
  try { await savePriv({ periodHistory: hist }); $('periodSheet').classList.add('hidden'); toast(psMode === 'start' ? 'Marked — you show as unavailable' : 'Saved'); if (!$('sheet').classList.contains('hidden')) fillSettings(true); }
  catch { toast("Couldn't save — check your connection"); }
};
$('btnPsDelete').onclick = async () => {
  if (!confirm('Delete this period?')) return;
  try { await savePriv({ periodHistory: CY.clean((S.priv || {}).periodHistory).filter(e => e.start !== psOrig) }); $('periodSheet').classList.add('hidden'); toast('Deleted'); fillSettings(true); }
  catch { toast("Couldn't save"); }
};
// Confirm how it really went. "Period's over" saves today as the real last day (she shows as available again right away);
// "Still going" keeps her unavailable one more day and asks again then; a late "yes it ended <estimate>" just confirms the estimate.
async function setPeriodEnd(kind) {
  const c = cyc(), t = today(), tgt = c.current || (c.confirm && c.last);
  if (!tgt) return;
  const hist = c.history.map(e => {
    if (e.start !== tgt.start) return e;
    if (kind === 'over') return { start: e.start, end: t, early: true };
    if (kind === 'est') return { start: e.start, end: CY.effEnd(e, c.cfgEff) };
    return { start: e.start, going: t };
  });
  try { await savePriv({ periodHistory: hist }); toast(kind === 'going' ? 'Okay — still going. I’ll ask again tomorrow' : 'Saved — thanks for confirming'); }
  catch { toast("Couldn't save — check your connection"); }
}
$('btnPeriod').onclick = async () => {
  const c = cyc();
  if (!c.current) { openPeriodSheet('start'); return; }
  setPeriodEnd('over');
};
$('btnAddPast').onclick = () => openPeriodSheet('add');

// ---------- one-time history import (paste a code; nothing leaves the phone except her own private doc) ----------
let importParsed = null;
function resetImport() { importParsed = null; $('importPrev').classList.add('hidden'); $('btnImportGo').classList.add('hidden'); }
$('btnImport').onclick = () => { $('importBox').classList.toggle('hidden'); resetImport(); if (!$('importBox').classList.contains('hidden')) $('importCode').focus(); };
$('btnImportCancel').onclick = () => { $('importBox').classList.add('hidden'); $('importCode').value = ''; resetImport(); };
$('importCode').addEventListener('input', resetImport);
$('btnImportPreview').onclick = () => {
  const r = CY.parseImport($('importCode').value, today());
  const prev = $('importPrev'); prev.classList.remove('hidden');
  if (!r.entries.length) { prev.innerHTML = "That code didn't have any periods in it. Check that you pasted all of it."; return; }
  const plan = CY.importPlan((S.priv || {}).periodHistory, (S.priv || {}).cycle, r.entries);
  const existing = CY.clean((S.priv || {}).periodHistory).map(e => e.start);
  const replaced = r.entries.filter(e => existing.includes(e.start)).length;
  importParsed = { r, plan };
  prev.innerHTML = `<b>${r.entries.length} periods</b> · ${fmtDayY(r.entries[0].start)} – ${fmtDayY(r.entries[r.entries.length - 1].start)}<br>`
    + `Average cycle ${plan.avgCycle} days · typical period ${plan.typicalLength} days`
    + (replaced ? `<br>${replaced} already in your history (same start date) will be updated` : '')
    + (r.bad.length ? `<br><span class="err">${r.bad.length} entr${r.bad.length > 1 ? 'ies' : 'y'} skipped</span>` : '')
    + '<div style="margin-top:6px">' + r.entries.slice().reverse().map(e => `<div class="h"><span>${fmtDayY(e.start)}</span><span class="muted">${CY.diff(e.start, e.end) + 1} days</span></div>`).join('') + '</div>'
    + `<div class="hint">Will also set: unavailable ${plan.cycle.periodDays} days · cycle length from your average · "starting soon" from day ${plan.cycle.soonDay}. You can change these anytime.</div>`;
  $('btnImportGo').classList.remove('hidden');
};
$('btnImportGo').onclick = async () => {
  if (!importParsed) return;
  const { plan } = importParsed;
  try {
    await savePriv({ periodHistory: plan.merged, cycle: plan.cycle });
    $('importBox').classList.add('hidden'); $('importCode').value = ''; resetImport();
    if (location.hash.startsWith('#import=')) history.replaceState(null, '', location.pathname + location.search);
    fillSettings(true); toast('History imported ✓');
  } catch { toast("Couldn't import — check your connection"); }
};
function fmtDayY(s) { return parseDay(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
// Optional: a link ending in #import=... pre-fills the box (the code lives only in the URL hash, never sent to a server).
let importHashDone = '';
function maybeOpenImportFromHash() {
  if (!location.hash.startsWith('#import=') || importHashDone === location.hash) return;
  if (!S.couple || !S.privLoaded || $('s-home').classList.contains('hidden')) return;
  const R = roles(); if (R.c.tracker !== R.uid) return;
  importHashDone = location.hash;
  fillSettings(true); $('sheet').classList.remove('hidden');
  $('importBox').classList.remove('hidden'); $('importCode').value = decodeURIComponent(location.hash.slice(8));
  $('btnImportPreview').click();
  setTimeout(() => $('importBox').scrollIntoView({ block: 'center' }), 50);
}

function render() {
  if (!S.couple || !S.user) return;
  const R = roles();
  const me = S.people[R.uid] || {};
  const pp = R.partnerUid ? S.people[R.partnerUid] : null;
  const iTrack = R.c.tracker === R.uid, pTracks = R.partnerUid && R.c.tracker === R.partnerUid;
  const pNow = pTracks && pp ? CY.publicNow(pp.cyclePub, today()) : { active: false };
  const C = iTrack ? cyc() : null;
  if (iTrack && S.privLoaded) publishCycle(false);

  // Partner card
  $('pName').textContent = R.partnerName;
  const card = $('partnerCard');
  card.classList.remove('stale');
  $('pNote').classList.add('hidden'); $('pWait').classList.add('hidden'); $('pMini').classList.add('hidden'); $('pUpdated').classList.add('hidden');
  if (!R.partnerUid) {
    $('pEmoji').textContent = '✉️'; $('pLabel').textContent = 'Not joined yet'; $('pWhen').textContent = '';
    const w = $('pWait'); w.classList.remove('hidden');
    w.innerHTML = R.isOwner && R.c.joinCode ? `Their code: <b>${fmtCode(R.c.joinCode)}</b> &nbsp;<button class="btn small" id="btnShareWait">Send invite</button>` : 'Waiting for your partner to join.';
    const b = $('btnShareWait'); if (b) b.onclick = () => shareInvite(R.c.joinCode);
  } else if (pNow.active) {
    $('pEmoji').innerHTML = `<img src="${iconSrc('drop')}" alt="">`; $('pLabel').textContent = 'Unavailable';
    $('pWhen').textContent = `Day ${pNow.day} of ${pNow.length} · ends around ${fmtDay(pNow.endsOn)}`;
  } else if (!pp || !isLv(pp.level)) {
    $('pEmoji').textContent = '💭'; $('pLabel').textContent = 'No update yet'; $('pWhen').textContent = '';
  } else {
    const exp = isExpired(pp), pu = untilMs(pp);
    const pv = exp ? 1 : pp.level, L = LEVELS[nearest(pv)];
    $('pEmoji').innerHTML = `<img src="${iconSrc(L.icon)}" alt="">`; $('pLabel').textContent = L.label;
    $('pMini').classList.remove('hidden'); $('pMiniDot').style.left = ((pv - 1) * 25) + '%';
    const st = isStale(pp);
    const bits = [];
    if (exp) bits.push(`“${LEVELS[nearest(pp.level)].label}” ended at ${fmtTime(pu)}`);
    else if (st) bits.push('May be out of date');
    else {
      if (betweenText(pp.level)) bits.push(betweenText(pp.level).toLowerCase().replace(/^b/, 'B'));
      if (pu) bits.push(`until ${fmtTime(pu)}`);
    }
    $('pWhen').textContent = bits.join(' · ');
    if (ms(pp.at)) { $('pUpdated').textContent = fmtUpdated(ms(pp.at)); $('pUpdated').classList.remove('hidden'); }
    $('pWhen').classList.toggle('until', !!(pu && !exp && !st));
    if (st) card.classList.add('stale');
    const nAt = ms(pp.noteAt);
    if (pp.note && nAt && !st && !exp && Date.now() - nAt < (Number(pp.staleHours) || DEFAULT_STALE) * 3600e3) { $('pNote').textContent = '“' + pp.note + '”'; $('pNote').classList.remove('hidden'); }
  }

  // gentle shared cycle notes on the partner card
  const tags = [];
  if (R.partnerUid && pNow.soon) tags.push(`<span class="tag soon">${ICON('drop')}Period may start soon${pNow.soonStart ? ` · ${fmtDay(pNow.soonStart)} – ${fmtDay(pNow.soonEnd)}` : ''}</span>`);
  if (R.partnerUid && pNow.fertile) tags.push(`<span class="tag fertile">${ICON('leaf')}Fertile window · through ${fmtDay(pNow.fertileTo)}</span>`);
  $('pTags').innerHTML = tags.join(''); $('pTags').classList.toggle('hidden', !tags.length);
  renderPing(R, me, pp);

  // Match
  const lvMe = effLevel(me, iTrack), lvP = R.partnerUid ? effLevel(pp, pTracks) : null;
  $('matchBanner').classList.toggle('hidden', !(lvMe != null && lvP != null && lvMe >= MATCH_MIN && lvP >= MATCH_MIN));

  // My buttons
  const myExp = !isStale(me) && isLv(me.level) && isExpired(me);
  const myLv = isStale(me) || !isLv(me.level) ? null : (myExp ? 1 : me.level);
  if (!SL.drag) showSlider(myLv, true);
  $('youTitle').textContent = myExp ? `“${LEVELS[nearest(me.level)].label}” ended at ${fmtTime(untilMs(me))}` : myLv ? 'How are you feeling?' : (isLv(me.level) ? 'Still feeling the same? Slide to update' : 'How are you feeling?');
  renderUntil(me, myLv);
  const myAt = ms(me.at);
  $('myUpdated').classList.toggle('hidden', !(myAt && isLv(me.level)));
  if (myAt) $('myUpdated').textContent = fmtUpdated(myAt);
  const onPeriod = !!(C && C.current);
  $('mood').classList.toggle('dim', !!onPeriod);
  $('periodOverlay').classList.toggle('hidden', !onPeriod);

  // Note (optional, mostly for the owner)
  const showNote = localStorage.getItem('pl_showNote') === '1';
  $('noteRow').classList.toggle('hidden', !showNote);
  if (showNote && document.activeElement !== $('noteInput')) $('noteInput').value = me.note || '';

  // Period toggle
  const asking = !!(C && C.confirm);   // the "is it over?" question below replaces the button on the last day
  $('btnPeriod').classList.toggle('hidden', !iTrack || !!(asking && C.confirm.ongoing));
  $('btnPeriod').classList.toggle('on', onPeriod);
  $('btnPeriod').querySelector('span').textContent = onPeriod ? 'Period’s over' : 'Period started';
  // "We did 💛": her side only, never written anywhere her partner can read
  const showDid = iTrack && localStorage.getItem('pl_showDid') !== '0';
  $('didRow').classList.toggle('hidden', !showDid);
  if (showDid) $('didToday').checked = didSet().has(today());
  const box = $('cycleBox');
  if (C) {
    const L = [];
    if (C.current) L.push(`<div class="ln soon">${ICON('drop')} <span><b>Period · day ${C.day} of ${CY.diff(C.current.start, C.endsOn) + 1}</b> · ends around ${fmtDay(C.endsOn)}</span></div>`);
    else if (C.soon) L.push(`<div class="ln soon">${ICON('drop')} <span><b>Period starting soon</b> · expected ${fmtDay(C.next)} – ${fmtDay(C.nextEnd)}</span></div>`);
    else if (C.next) L.push(`<div class="ln muted"><span>Next period expected ${fmtDay(C.next)} – ${fmtDay(C.nextEnd)}</span></div>`);
    else L.push('<div class="ln muted"><span>Tap <b>Period started</b> to begin tracking.</span></div>');
    if (C.fertile && !C.current) {
      const t = today();
      if (C.inFertile) L.push(`<div class="ln fert">${ICON('leaf')} <span><b>Fertile window</b> · ends ${fmtDay(C.fertile.to)}</span></div>`);
      else if (t < C.fertile.from) L.push(`<div class="ln fert">${ICON('leaf')} <span>Fertile window · ${fmtDay(C.fertile.from)} – ${fmtDay(C.fertile.to)}</span></div>`);
    }
    if (C.confirm) {
      const cf = C.confirm;
      L.push(cf.ongoing
        ? `<div class="confirm"><div>Is your period over?</div><div class="cbtns"><button class="btn small" id="cfOver">Yes, it’s over</button><button class="btn small ghost" id="cfGoing">Still going</button></div></div>`
        : `<div class="confirm"><div>Did your period end on ${fmtDay(cf.estEnd)}?</div><div class="cbtns"><button class="btn small" id="cfEst">Yes, ${fmtDay(cf.estEnd)}</button><button class="btn small ghost" id="cfGoing">Still going</button><button class="btn small ghost" id="cfOther">Another date…</button></div></div>`);
    }
    box.innerHTML = L.join(''); box.classList.remove('hidden');
    const b = id => $(id);
    if (b('cfOver')) b('cfOver').onclick = () => setPeriodEnd('over');
    if (b('cfEst')) b('cfEst').onclick = () => setPeriodEnd('est');
    if (b('cfGoing')) b('cfGoing').onclick = () => setPeriodEnd('going');
    if (b('cfOther')) b('cfOther').onclick = () => openPeriodSheet('edit', C.last);
  } else box.classList.add('hidden');

  // flip an "until" status to Not tonight right when its time passes
  const next = [untilMs(me), pp ? untilMs(pp) : null].filter(t => t && t > Date.now()).sort((a, b) => a - b)[0];
  clearTimeout(S.untilTimer); if (next) S.untilTimer = setTimeout(render, Math.min(next - Date.now() + 300, 2 ** 31 - 1));
  if (!$('sheet').classList.contains('hidden')) fillSettings(false);
  renderHistory();
  maybeOpenImportFromHash();
}

// ---------- "We did 💛": private to her (stored only in her private document) ----------
const didSet = () => new Set(Array.isArray((S.priv || {}).did) ? S.priv.did : []);
async function setDid(day, on) {
  if (!S.user || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const cur = didSet(); if (on) cur.add(day); else cur.delete(day);
  S.priv = { ...(S.priv || {}), did: [...cur].sort() }; render();
  try { await privRef().set({ did: on ? FV().arrayUnion(day) : FV().arrayRemove(day) }, { merge: true }); }
  catch (e) {
    const back = didSet(); if (on) back.delete(day); else back.add(day);
    S.priv = { ...(S.priv || {}), did: [...back].sort() }; render();
    toast("Couldn't save — check your connection");
  }
}
$('didToday').onchange = e => setDid(today(), e.target.checked);

// ---------- History: running list or month calendar ----------
const H = { mode: localStorage.getItem('pl_histMode') === 'cal' ? 'cal' : 'list', month: null, sel: null, docs: new Map(), unsub: null, err: false, loaded: false };
function openHistory() {
  H.month = today().slice(0, 7); H.sel = today(); H.err = false; H.loaded = false;
  if (H.unsub) H.unsub();
  H.unsub = logCol().orderBy('at', 'desc').limit(1000).onSnapshot(q => {
    H.docs = new Map(); H.loaded = true; H.err = false;
    q.forEach(d => { const x = d.data({ serverTimestamps: 'estimate' }); H.docs.set(d.id, { id: d.id, uid: x.uid, kind: x.kind, level: x.level, note: x.note, t: ms(x.at) || Date.now() }); });
    renderHistory();
  }, () => { H.err = true; H.loaded = true; renderHistory(); });
  show('s-history'); renderHistory();
}
function closeHistory() { if (H.unsub) H.unsub(); H.unsub = null; show('s-home'); }
$('btnHistory').onclick = openHistory;
$('btnHistBack').onclick = closeHistory;
$('hvList').onclick = () => { H.mode = 'list'; localStorage.setItem('pl_histMode', 'list'); renderHistory(); };
$('hvCal').onclick = () => { H.mode = 'cal'; localStorage.setItem('pl_histMode', 'cal'); renderHistory(); };

// Period markers: her own phone uses her full private history; his phone only knows the current period she shares.
function periodInfo(R) {
  const iTrack = R.c.tracker === R.uid;
  if (iTrack) {
    const C = cyc();
    return day => { for (const e of C.history) { if (day >= e.start && day <= CY.effEnd(e, C.cfgEff)) return { n: CY.diff(e.start, day) + 1, est: !e.end }; } return null; };
  }
  const pp = R.partnerUid ? S.people[R.partnerUid] : null, pub = pp && pp.cyclePub;
  if (R.c.tracker === R.partnerUid && pub && pub.cur) {
    const cfg = CY.cfgOf({ periodDays: pub.periodDays }), e = pub.cur, end = CY.effEnd(e, cfg);
    return day => (day >= e.start && day <= end ? { n: CY.diff(e.start, day) + 1, est: !e.end } : null);
  }
  return () => null;
}
function histRow(e, R) {
  const mine = e.uid === R.uid, who = mine ? 'You' : R.partnerName, n = isLv(e.level) ? nearest(e.level) : null;
  const icon = n ? `<img class="hic" src="${iconSrc(LEVELS[n].icon)}" alt="">` : '<span class="hic hnote" aria-hidden="true">✎</span>';
  const lab = n ? `<div class="hl">${esc(LEVELS[n].label)}<span class="hpos">${e.level.toFixed(1)}</span>${betweenText(e.level) ? `<span class="hbt">${esc(betweenText(e.level))}</span>` : ''}</div>` : '';
  const note = e.note ? `<div class="hn">“${esc(e.note)}”</div>` : '';
  return `<div class="he ${mine ? 'me' : 'them'}" data-t="${e.t}">${icon}<div class="hb"><div class="hh"><b>${esc(who)}</b> · ${esc(fmtTime(e.t))}${e.kind === 'note' && n ? ' · note' : ''}</div>${lab}${note}</div></div>`;
}
function dayMarks(day, pi, did, R) {
  const p = pi(day), m = [];
  if (p) m.push(`<span class="tag soon">${ICON('drop')}Period · day ${p.n}${p.est ? ' (est.)' : ''}</span>`);
  if (did && did.has(day)) m.push('<span class="tag did">We did 💛</span>');
  return m.join('');
}
function fullDay(day) { return parseDay(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: parseDay(day).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }); }
function renderHistory() {
  if ($('s-history').classList.contains('hidden') || !S.couple || !S.user) return;
  const R = roles(), iTrack = R.c.tracker === R.uid, pi = periodInfo(R), did = iTrack ? didSet() : null;
  $('hvList').classList.toggle('on', H.mode === 'list'); $('hvCal').classList.toggle('on', H.mode === 'cal');
  const all = [...H.docs.values()].sort((a, b) => b.t - a.t);
  const body = $('histBody');
  if (H.err) { body.innerHTML = '<div class="hist-empty glass">History can’t load right now. If this keeps happening, the app’s Firebase rules need the new <code>log</code> block published.</div>'; $('histFoot').textContent = ''; return; }
  if (!H.loaded) { body.innerHTML = '<div class="hist-empty muted">Loading…</div>'; return; }
  const first = all.length ? all[all.length - 1].t : null;
  $('histFoot').textContent = first ? `Mood history starts ${fullDay(dayKey(first))}. Changes before that weren’t saved.` : 'Mood history starts from the first change you make after this update.';
  if (H.mode === 'list') {
    const byDay = new Map();
    for (const e of all) { const k = dayKey(e.t); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    if (did) for (const d of did) if (!byDay.has(d)) byDay.set(d, []);
    const days = [...byDay.keys()].sort().reverse();
    body.innerHTML = days.length ? days.map(d => `<div class="hday"><div class="hd"><span>${esc(d === today() ? 'Today' : fullDay(d))}</span><span class="hmk">${dayMarks(d, pi, did, R)}</span></div>${byDay.get(d).map(e => histRow(e, R)).join('') || '<div class="hnone">No mood changes that day</div>'}</div>`).join('')
      : '<div class="hist-empty glass">Nothing logged yet. Each time you move the slider or save a note, it will show up here.</div>';
    body.querySelectorAll('.hday').forEach(el => { el.classList.add('glass'); });
    return;
  }
  // ---- calendar ----
  const [y, mo] = H.month.split('-').map(Number), firstDow = new Date(y, mo - 1, 1).getDay(), dim = new Date(y, mo, 0).getDate();
  const perDay = new Map();   // day -> { uid -> latest mood entry }, plus note flag
  for (const e of all) {
    const k = dayKey(e.t); if (k.slice(0, 7) !== H.month) continue;
    const o = perDay.get(k) || { by: {}, note: false, list: [] }; perDay.set(k, o); o.list.push(e);
    if (e.kind === 'note') o.note = true;
    if (e.kind === 'mood' && !o.by[e.uid]) o.by[e.uid] = e;   // all is newest first
  }
  const t = today(), cur = t.slice(0, 7);
  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<span class="cc blank"></span>';
  for (let d = 1; d <= dim; d++) {
    const day = `${H.month}-${String(d).padStart(2, '0')}`, o = perDay.get(day), p = pi(day), w = did && did.has(day);
    const ic = u => { const e = o && o.by[u]; return e ? `<img class="${u === R.uid ? 'me' : 'th'}" src="${iconSrc(LEVELS[nearest(e.level)].icon)}" alt="">` : '<i></i>'; };
    cells += `<button class="cc${p ? ' per' : ''}${day === t ? ' today' : ''}${day === H.sel ? ' sel' : ''}${day > t ? ' fut' : ''}" data-d="${day}" aria-label="${esc(fullDay(day))}"><span class="dn">${d}</span><span class="ics">${ic(R.uid)}${R.partnerUid ? ic(R.partnerUid) : ''}</span>${w ? '<span class="dd">💛</span>' : ''}${o && o.note ? '<span class="dnote"></span>' : ''}</button>`;
  }
  const title = new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const sel = H.sel && H.sel.slice(0, 7) === H.month ? H.sel : null;
  let detail = '';
  if (sel) {
    const o = perDay.get(sel), rows = o ? o.list : [];
    detail = `<div class="hday glass cal-detail" id="calDetail"><div class="hd"><span>${esc(sel === t ? 'Today' : fullDay(sel))}</span><span class="hmk">${dayMarks(sel, pi, did, R)}</span></div>`
      + (rows.map(e => histRow(e, R)).join('') || '<div class="hnone">No mood changes that day</div>')
      + (iTrack && sel <= t ? `<label class="did in-cal"><input type="checkbox" id="calDid" ${did.has(sel) ? 'checked' : ''}><span>We did 💛</span></label>` : '') + '</div>';
  }
  body.innerHTML = `<div class="cal glass"><div class="cal-h"><button class="iconbtn" id="calPrev" aria-label="Previous month">‹</button><b>${esc(title)}</b><button class="iconbtn" id="calNext" aria-label="Next month" ${H.month >= cur ? 'disabled' : ''}>›</button></div>`
    + `<div class="cal-dow">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<span>${x}</span>`).join('')}</div><div class="cal-grid">${cells}</div>`
    + `<div class="cal-key"><span><b class="kme">Left: you</b> · <b class="kth">right: ${esc(R.partnerName)}</b></span><span class="k-per">${ICON('drop')}Period</span>${iTrack ? '<span>💛 We did</span>' : ''}</div></div>` + detail;
  const shift = n => { const d = new Date(y, mo - 1 + n, 1); H.month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; H.sel = null; renderHistory(); };
  $('calPrev').onclick = () => shift(-1); $('calNext').onclick = () => shift(1);
  body.querySelectorAll('.cc[data-d]').forEach(b => b.onclick = () => { H.sel = b.dataset.d; renderHistory(); $('calDetail') && $('calDetail').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  if ($('calDid')) $('calDid').onchange = e => setDid(sel, e.target.checked);
}
// ---------- ping: ask your partner to refresh their status ----------
// Writes pingAt on your own status doc; the scheduled sender (every ~5–15 min) sends them a discreet push.
function renderPing(R, me, pp) {
  const row = $('pPingRow'), btn = $('btnPing'), msg = $('pPingMsg');
  row.classList.toggle('hidden', !R.partnerUid);
  if (!R.partnerUid) return;
  const last = ms(me.pingAt), wait = last ? last + PING_COOLDOWN_MIN * 60e3 - Date.now() : 0;
  const answered = last && pp && ms(pp.at) > last;
  if (wait > 0) {
    btn.disabled = true; btn.textContent = answered ? 'Ping to update' : 'Pinged ✓';
    msg.textContent = answered ? `Ping again after ${fmtTime(last + PING_COOLDOWN_MIN * 60e3)}` : (Date.now() - last < 15 * 60e3 ? 'They’ll get a nudge in a few minutes' : `Ping again after ${fmtTime(last + PING_COOLDOWN_MIN * 60e3)}`);
    clearTimeout(S.pingTimer); S.pingTimer = setTimeout(render, Math.min(wait + 500, 15 * 60e3));
  } else { btn.disabled = false; btn.textContent = 'Ping to update'; msg.textContent = ''; }
}
async function sendPing() {
  const btn = $('btnPing'); if (btn.disabled) return;
  btn.disabled = true;
  try { await meRef().set({ pingAt: FV().serverTimestamp() }, { merge: true }); toast('Pinged'); }
  catch (e) { toast('You can ping again in a bit'); btn.disabled = false; }
}
$('btnPing').onclick = sendPing;
window.addEventListener('hashchange', () => maybeOpenImportFromHash());

// ---------- settings ----------
function fillSettings(all = true) {
  const R = roles(); const me = S.people[R.uid] || {};
  if (all) {
    $('setCheckinOn').checked = me.checkinOn !== false;
    $('setCheckinTime').value = me.checkinTime || DEFAULT_CHECKIN;
    $('setStale').value = String(me.staleHours || DEFAULT_STALE);
    $('setShowNote').checked = localStorage.getItem('pl_showNote') === '1';
    $('setMyName').value = R.myName || ''; $('setPartnerName').value = R.partnerName === 'Partner' ? '' : R.partnerName;
    $('setTracker').checked = R.c.tracker === R.uid;
  }
  const pushOn = localStorage.getItem('pl_pushOn') === '1' && 'Notification' in window && Notification.permission === 'granted';
  $('notifyState').textContent = 'Notifications: ' + (pushOn ? 'on' : 'off');
  $('btnNotifyAgain').textContent = pushOn ? 'Re-check' : 'Turn on';
  const iTrack = R.c.tracker === R.uid;
  // Period section only for the person who tracks (or the owner, who can turn it on)
  $('setPeriodGroup').classList.toggle('hidden', !(iTrack || R.isOwner));
  $('cycleSettings').classList.toggle('hidden', !iTrack);
  if (iTrack) {
    const C = cyc(), cfg = C.cfg;
    document.querySelectorAll('#cycleSettings .step').forEach(el => { el.querySelector('span').textContent = cfg[el.dataset.k]; });
    $('setCycleAuto').checked = cfg.cycleAuto;
    $('setPeriodAuto').checked = cfg.periodAuto;
    $('setShowDid').checked = localStorage.getItem('pl_showDid') !== '0';
    $('cycleManualRow').classList.toggle('hidden', cfg.cycleAuto);
    $('setShareFertile').checked = cfg.shareFertile; $('setShareSoon').checked = cfg.shareSoon;
    const bits = [];
    bits.push(C.estAuto ? `Period length estimate: ${C.est} days (your average from ${C.estFrom} confirmed periods).` : `Period length estimate: ${C.est} days${cfg.periodAuto ? ' until you have 2 confirmed periods' : ''}.`);
    if (C.next) bits.push(`Next period expected ${fmtDay(C.next)} – ${fmtDay(C.nextEnd)} (${C.cycleAvg ? 'your ' + C.cycleLen + '-day average' : C.cycleLen + '-day cycle'}).`);
    if (C.fertile) bits.push(`Fertile window ${fmtDay(C.fertile.from)} – ${fmtDay(C.fertile.to)}.`);
    $('setPredict').textContent = bits.join(' ');
    const hist = C.history.slice().reverse();
    $('periodHist').innerHTML = hist.length ? hist.slice(0, 12).map(h => {
      const end = CY.effEnd(h, C.cfgEff), n = CY.diff(h.start, end) + 1;
      return `<div class="h" data-s="${h.start}"><span>${fmtDay(h.start)} – ${fmtDay(end)}${h.end ? '' : ' <span class="muted small">(auto)</span>'}</span><span>${n} day${n > 1 ? 's' : ''} ›</span></div>`;
    }).join('') : '<div class="hint">No periods yet.</div>';
    $('periodHist').querySelectorAll('.h').forEach(el => el.onclick = () => openPeriodSheet('edit', C.history.find(e => e.start === el.dataset.s)));
  }
  $('ownerTools').classList.toggle('hidden', !R.isOwner);
}
$('btnSettings').onclick = () => { fillSettings(true); $('sheet').classList.remove('hidden'); };
$('btnCloseSettings').onclick = () => $('sheet').classList.add('hidden');
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') $('sheet').classList.add('hidden'); });
const saveMe = patch => meRef().set(patch, { merge: true }).then(() => toast('Saved'), () => toast("Couldn't save"));
$('setCheckinOn').onchange = e => saveMe({ checkinOn: e.target.checked });
$('setCheckinTime').onchange = e => { if (/^\d{2}:\d{2}$/.test(e.target.value)) saveMe({ checkinTime: e.target.value, tz: myTZ() }); };
$('setStale').onchange = e => saveMe({ staleHours: Number(e.target.value) });
$('setShowNote').onchange = e => { localStorage.setItem('pl_showNote', e.target.checked ? '1' : '0'); render(); };
$('setTracker').onchange = async e => {
  try { await coupleRef().update({ tracker: e.target.checked ? S.user.uid : null }); S.couple.tracker = e.target.checked ? S.user.uid : null; await publishCycle(true); toast('Saved'); fillSettings(false); render(); }
  catch { toast("Couldn't save"); }
};
const saveCycle = patch => savePriv({ cycle: { ...CY.cfgOf((S.priv || {}).cycle), ...patch } }).then(() => { fillSettings(true); toast('Saved'); }, () => toast("Couldn't save"));
document.querySelectorAll('#cycleSettings .step').forEach(el => {
  const [minus, , plus] = el.children;
  const bump = d => { const cfg = CY.cfgOf((S.priv || {}).cycle), k = el.dataset.k; const v = Math.min(+el.dataset.max, Math.max(+el.dataset.min, cfg[k] + d)); if (v !== cfg[k]) saveCycle(k === 'periodDays' ? { [k]: v, periodAuto: false } : { [k]: v }); };   // setting the length by hand turns the average off
  minus.onclick = () => bump(-1); plus.onclick = () => bump(1);
});
$('setCycleAuto').onchange = e => saveCycle({ cycleAuto: e.target.checked });
$('setPeriodAuto').onchange = e => saveCycle({ periodAuto: e.target.checked });
$('setShowDid').onchange = e => { localStorage.setItem('pl_showDid', e.target.checked ? '1' : '0'); render(); };
$('setShareFertile').onchange = e => saveCycle({ shareFertile: e.target.checked });
$('setShareSoon').onchange = e => saveCycle({ shareSoon: e.target.checked });
function saveNames() {
  const R = roles();
  const mine = $('setMyName').value.trim().slice(0, 24), theirs = $('setPartnerName').value.trim().slice(0, 24);
  const names = { ...(R.c.names || {}) };
  if (R.isOwner) { if (mine) names.owner = mine; if (theirs) names.partner = theirs; } else { if (mine) names.partner = mine; if (theirs) names.owner = theirs; }
  coupleRef().update({ names }).then(() => toast('Saved'), () => toast("Couldn't save"));
}
$('setMyName').onchange = saveNames; $('setPartnerName').onchange = saveNames;
$('btnNotifyAgain').onclick = async () => { try { await enablePush(); toast('Notifications are on'); fillSettings(false); } catch (e) { toast(e.message, 3500); } };
$('btnReinvite').onclick = async () => {
  if (S.couple.members.length > 1) { toast('Your partner is already connected'); return; }
  try { const c = await makeInvite(); $('sheet').classList.add('hidden'); shareInvite(c); } catch { toast("Couldn't make a code"); }
};
$('btnUnpair').onclick = async () => {
  if (S.couple.members.length < 2) { toast('No partner connected'); return; }
  if (!confirm('Disconnect your partner? They will need a new code to join again.')) return;
  try { await coupleRef().update({ members: [S.user.uid], joinCode: '' }); toast('Disconnected'); } catch { toast("Couldn't disconnect"); }
};

document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
start();
