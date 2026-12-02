// Firestore rules tests for Porch Light (run against the emulator on 127.0.0.1:8391).
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, collection, getDocs, query, where, arrayUnion, arrayRemove, Timestamp, serverTimestamp } from 'firebase/firestore';
import fs from 'node:fs';

const env = await initializeTestEnvironment({
  projectId: 'demo-porch-rules',
  firestore: { host: '127.0.0.1', port: 8391, rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') },
});
await env.clearFirestore();
const L = env.authenticatedContext('ownerA').firestore();
const M = env.authenticatedContext('partnerB').firestore();
const X = env.authenticatedContext('stranger').firestore();
const U = env.unauthenticatedContext().firestore();
const results = [];
async function t(name, p) { try { await p; results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message]); } }
const future = () => Timestamp.fromMillis(Date.now() + 7 * 864e5);

await t('owner creates couple', assertSucceeds(setDoc(doc(L, 'plCouples/c1'), { members: ['ownerA'], owner: 'ownerA', names: { owner: 'A', partner: 'B' }, tracker: 'ownerA', createdAt: serverTimestamp() })));
await t('cannot create couple listing someone else', assertFails(setDoc(doc(X, 'plCouples/c2'), { members: ['stranger', 'ownerA'], owner: 'stranger', names: {} })));
await t('cannot create couple owned by someone else', assertFails(setDoc(doc(X, 'plCouples/c3'), { members: ['stranger'], owner: 'ownerA', names: {} })));
await t('owner writes own people doc', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 5, at: serverTimestamp(), checkinOn: true, checkinTime: '19:30', tz: 'America/New_York', staleHours: 8 })));
await t('slider value 3.65 accepted', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 3.65 }, { merge: true })));
await t('slider value 5.5 rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 5.5 }, { merge: true })));
await t('slider value 0.5 rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 0.5 }, { merge: true })));
await t('text level rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 'high' }, { merge: true })));
await t('whole-number level still accepted', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 5 }, { merge: true })));
// "Ping to update": pingAt = server time, once per 30 min
await t('ping: set pingAt to server time', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { pingAt: serverTimestamp() }, { merge: true })));
await t('ping: second ping within 30 min rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { pingAt: serverTimestamp() }, { merge: true })));
await t('ping: other updates keep working (pingAt unchanged)', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 3.5 }, { merge: true })));
await t('ping: client-chosen time rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { pingAt: Timestamp.fromMillis(Date.now() - 3600e3) }, { merge: true })));
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'plCouples/c1/people/ownerA'), { pingAt: Timestamp.fromMillis(Date.now() - 31 * 60e3) }, { merge: true }));
await t('ping: allowed again after 30 min', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { pingAt: serverTimestamp() }, { merge: true })));
await t('level out of range rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { level: 9 }, { merge: true })));
await t('unknown field rejected', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { secret: 1 }, { merge: true })));
await t('stranger cannot make invite for c1', assertFails(setDoc(doc(X, 'plInvites/STRANGE1'), { cid: 'c1', expires: future() })));
await t('owner makes invite', assertSucceeds(setDoc(doc(L, 'plInvites/ABCDEFGH'), { cid: 'c1', expires: future(), createdAt: serverTimestamp() })));
await t('invite expiry > 8 days rejected', assertFails(setDoc(doc(L, 'plInvites/LONGLONG'), { cid: 'c1', expires: Timestamp.fromMillis(Date.now() + 30 * 864e5) })));
await t('owner stores joinCode while alone', assertSucceeds(updateDoc(doc(L, 'plCouples/c1'), { joinCode: 'ABCDEFGH' })));
await t('invites cannot be listed', assertFails(getDocs(collection(X, 'plInvites'))));
await t('unauthenticated cannot read invite', assertFails(getDoc(doc(U, 'plInvites/ABCDEFGH'))));
await t('stranger cannot read couple before join', assertFails(getDoc(doc(X, 'plCouples/c1'))));
await t('join with wrong code fails', assertFails(updateDoc(doc(M, 'plCouples/c1'), { members: arrayUnion('partnerB'), joinCode: 'ZZZZZZZZ' })));
await t('partner joins with code', assertSucceeds(updateDoc(doc(M, 'plCouples/c1'), { members: arrayUnion('partnerB'), joinCode: 'ABCDEFGH' })));
await t('third person cannot join a full couple', assertFails(updateDoc(doc(X, 'plCouples/c1'), { members: arrayUnion('stranger'), joinCode: 'ABCDEFGH' })));
await t('partner deletes used invite', assertSucceeds(deleteDoc(doc(M, 'plInvites/ABCDEFGH'))));
await t('partner reads couple', assertSucceeds(getDoc(doc(M, 'plCouples/c1'))));
await t('partner finds couple by query', assertSucceeds(getDocs(query(collection(M, 'plCouples'), where('members', 'array-contains', 'partnerB')))));
await t('partner writes own people doc', assertSucceeds(setDoc(doc(M, 'plCouples/c1/people/partnerB'), { level: 4, at: serverTimestamp() })));
await t('partner sets an until time (timestamp)', assertSucceeds(setDoc(doc(M, 'plCouples/c1/people/partnerB'), { until: Timestamp.fromMillis(Date.now() + 3600e3) }, { merge: true })));
await t('partner clears until (null)', assertSucceeds(setDoc(doc(M, 'plCouples/c1/people/partnerB'), { until: null }, { merge: true })));
await t('until must be a timestamp', assertFails(setDoc(doc(M, 'plCouples/c1/people/partnerB'), { until: '9pm' }, { merge: true })));
await t("partner cannot write owner's people doc", assertFails(setDoc(doc(M, 'plCouples/c1/people/ownerA'), { level: 1 }, { merge: true })));
await t("partner reads owner's status (incl. period)", assertSucceeds(getDoc(doc(M, 'plCouples/c1/people/ownerA'))));
await t('owner reads partner status', assertSucceeds(getDoc(doc(L, 'plCouples/c1/people/partnerB'))));
await t('owner writes private period history', assertSucceeds(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { periodHistory: [{ start: '2026-11-16' }], cycle: { periodDays: 5 } })));
await t('owner reads own private doc', assertSucceeds(getDoc(doc(L, 'plCouples/c1/private/ownerA'))));
await t('partner cannot read her private doc', assertFails(getDoc(doc(M, 'plCouples/c1/private/ownerA'))));
await t('partner cannot write her private doc', assertFails(setDoc(doc(M, 'plCouples/c1/private/ownerA'), { periodHistory: [] })));
await t('stranger cannot read private doc', assertFails(getDoc(doc(X, 'plCouples/c1/private/ownerA'))));
await t('private doc rejects unknown fields', assertFails(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { notes: 'x' })));
await t('private history capped at 60', assertFails(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { periodHistory: Array.from({ length: 61 }, (_, i) => ({ start: '2020-01-01' })) })));
await t('owner publishes shared cycle view on status', assertSucceeds(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { cyclePub: { cur: { start: '2026-11-16' }, periodDays: 5, soon: null, fertile: null } }, { merge: true })));
await t('old period field no longer accepted on status', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { periodHistory: [] }, { merge: true })));
await t('stranger cannot read couple', assertFails(getDoc(doc(X, 'plCouples/c1'))));
await t('stranger cannot read statuses', assertFails(getDoc(doc(X, 'plCouples/c1/people/ownerA'))));
await t('stranger cannot list statuses', assertFails(getDocs(collection(X, 'plCouples/c1/people'))));
await t('stranger query finds nothing of theirs / denied for others', assertFails(getDocs(query(collection(X, 'plCouples'), where('members', 'array-contains', 'ownerA')))));
await t('stranger cannot write a status into couple', assertFails(setDoc(doc(X, 'plCouples/c1/people/stranger'), { level: 5 })));
await t('unauthenticated cannot read couple', assertFails(getDoc(doc(U, 'plCouples/c1'))));
await t('unauthenticated cannot read statuses', assertFails(getDoc(doc(U, 'plCouples/c1/people/ownerA'))));
await t('push sub: own write ok', assertSucceeds(setDoc(doc(M, 'plCouples/c1/subs/partnerB'), { endpoints: { k: { endpoint: 'https://x', keys: {} } } })));
await t("push sub: partner cannot read other's", assertFails(getDoc(doc(L, 'plCouples/c1/subs/partnerB'))));
await t('push sub: stranger cannot read', assertFails(getDoc(doc(X, 'plCouples/c1/subs/partnerB'))));
await t('server state: clients cannot read', assertFails(getDoc(doc(L, 'plCouples/c1/server/state'))));
await t('server state: clients cannot write', assertFails(setDoc(doc(M, 'plCouples/c1/server/state'), { matchActive: false })));
await t('partner cannot change owner', assertFails(updateDoc(doc(M, 'plCouples/c1'), { owner: 'partnerB' })));
await t('partner cannot remove owner', assertFails(updateDoc(doc(M, 'plCouples/c1'), { members: ['partnerB'] })));
await t('partner may edit names', assertSucceeds(updateDoc(doc(M, 'plCouples/c1'), { names: { owner: 'A', partner: 'B2' } })));
await t('stranger cannot edit names', assertFails(updateDoc(doc(X, 'plCouples/c1'), { names: { owner: 'x', partner: 'y' } })));
await t('partner cannot delete couple', assertFails(deleteDoc(doc(M, 'plCouples/c1'))));
// ---- "We did" (private doc) ----
await t('did: she saves private "we did" days', assertSucceeds(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { did: ['2026-12-01'] }, { merge: true })));
await t('did: arrayUnion / arrayRemove work', (async () => { await assertSucceeds(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { did: arrayUnion('2026-12-02') }, { merge: true })); await assertSucceeds(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { did: arrayRemove('2026-12-02') }, { merge: true })); })());
await t('did: partner cannot read it', assertFails(getDoc(doc(M, 'plCouples/c1/private/ownerA'))));
await t('did: partner cannot write it', assertFails(setDoc(doc(M, 'plCouples/c1/private/ownerA'), { did: ['2026-12-03'] }, { merge: true })));
await t('did: partner cannot write one under his own uid either (not a place for it)', assertFails(setDoc(doc(M, 'plCouples/c1/private/partnerB'), { did: ['2026-12-03'], extra: 1 })));
await t('did: stranger cannot read it', assertFails(getDoc(doc(X, 'plCouples/c1/private/ownerA'))));
await t('did: must be a list', assertFails(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { did: 'yes' }, { merge: true })));
await t('did: size is capped', assertFails(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { did: Array.from({ length: 3001 }, (_, i) => 'd' + i) }, { merge: true })));
await t('did: not allowed on the shared status doc', assertFails(setDoc(doc(L, 'plCouples/c1/people/ownerA'), { did: true }, { merge: true })));
await t('did: period history still saves next to it', assertSucceeds(setDoc(doc(L, 'plCouples/c1/private/ownerA'), { periodHistory: [{ start: '2026-11-16', going: '2026-11-20' }] }, { merge: true })));
await t('did: and the did list is still there afterwards', (async () => { const d = (await getDoc(doc(L, 'plCouples/c1/private/ownerA'))).data(); if (!(d.did || []).includes('2026-12-01')) throw new Error('did lost'); })());
// ---- history log ----
const entry = (uid, o = {}) => ({ uid, kind: 'mood', level: 3.4, at: serverTimestamp(), ...o });
await t('log: she adds her mood entry', assertSucceeds(setDoc(doc(L, 'plCouples/c1/log/e1'), entry('ownerA'))));
await t('log: he adds his mood entry', assertSucceeds(setDoc(doc(M, 'plCouples/c1/log/e2'), entry('partnerB', { level: 5 }))));
await t('log: both can read all entries', (async () => { await assertSucceeds(getDocs(collection(L, 'plCouples/c1/log'))); await assertSucceeds(getDoc(doc(L, 'plCouples/c1/log/e2'))); await assertSucceeds(getDoc(doc(M, 'plCouples/c1/log/e1'))); })());
await t('log: stranger cannot read', assertFails(getDocs(collection(X, 'plCouples/c1/log'))));
await t('log: unauthenticated cannot read', assertFails(getDoc(doc(U, 'plCouples/c1/log/e1'))));
await t('log: cannot write an entry as the other person', assertFails(setDoc(doc(M, 'plCouples/c1/log/e3'), entry('ownerA'))));
await t('log: stranger cannot write', assertFails(setDoc(doc(X, 'plCouples/c1/log/e4'), entry('stranger'))));
await t('log: level out of range rejected', assertFails(setDoc(doc(L, 'plCouples/c1/log/e5'), entry('ownerA', { level: 6 }))));
await t('log: mood entry needs a level', assertFails(setDoc(doc(L, 'plCouples/c1/log/e6'), { uid: 'ownerA', kind: 'mood', at: serverTimestamp() })));
await t('log: note entry ok (with and without level)', (async () => { await assertSucceeds(setDoc(doc(L, 'plCouples/c1/log/n1'), { uid: 'ownerA', kind: 'note', level: 4, note: 'hi', at: serverTimestamp() })); await assertSucceeds(setDoc(doc(L, 'plCouples/c1/log/n2'), { uid: 'ownerA', kind: 'note', level: null, note: 'hi', at: serverTimestamp() })); })());
await t('log: note over 140 chars rejected', assertFails(setDoc(doc(L, 'plCouples/c1/log/n3'), { uid: 'ownerA', kind: 'note', note: 'x'.repeat(141), at: serverTimestamp() })));
await t('log: empty note entry rejected', assertFails(setDoc(doc(L, 'plCouples/c1/log/n4'), { uid: 'ownerA', kind: 'note', note: '', at: serverTimestamp() })));
await t('log: unknown field rejected (no place to hide a "we did")', assertFails(setDoc(doc(L, 'plCouples/c1/log/e7'), entry('ownerA', { did: true }))));
await t('log: unknown kind rejected', assertFails(setDoc(doc(L, 'plCouples/c1/log/e8'), entry('ownerA', { kind: 'other' }))));
await t('log: an entry time in the future rejected', assertFails(setDoc(doc(L, 'plCouples/c1/log/e9'), entry('ownerA', { at: Timestamp.fromMillis(Date.now() + 3600e3) }))));
await t('log: a back-filled earlier time is accepted', assertSucceeds(setDoc(doc(L, 'plCouples/c1/log/bm-1'), entry('ownerA', { at: Timestamp.fromMillis(Date.now() - 3600e3), bf: true }))));
await t('log: she can update her own entry (quick re-drag)', assertSucceeds(updateDoc(doc(L, 'plCouples/c1/log/e1'), { level: 4.2, at: serverTimestamp() })));
await t('log: he cannot change her entry', assertFails(updateDoc(doc(M, 'plCouples/c1/log/e1'), { level: 1 })));
await t('log: he cannot delete her entry', assertFails(deleteDoc(doc(M, 'plCouples/c1/log/e1'))));
await t('log: she can delete her own entry', assertSucceeds(deleteDoc(doc(L, 'plCouples/c1/log/n2'))));
await t('owner can disconnect partner', assertSucceeds(updateDoc(doc(L, 'plCouples/c1'), { members: ['ownerA'], joinCode: '' })));
await t('disconnected partner can no longer read', assertFails(getDoc(doc(M, 'plCouples/c1/people/ownerA'))));
await t('disconnected partner can no longer read the history log', assertFails(getDocs(collection(M, 'plCouples/c1/log'))));
await t('expired invite cannot be used', (async () => {
  await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'plInvites/OLDOLDOL'), { cid: 'c1', expires: Timestamp.fromMillis(Date.now() - 1000) }); });
  await assertFails(updateDoc(doc(X, 'plCouples/c1'), { members: arrayUnion('stranger'), joinCode: 'OLDOLDOL' }));
})());

await env.cleanup();
const fail = results.filter(r => r[0] === 'FAIL');
for (const r of results) console.log(r.join(' | '));
console.log(`\nRULES: ${results.length - fail.length}/${results.length} passed`);
process.exit(fail.length ? 1 : 0);
