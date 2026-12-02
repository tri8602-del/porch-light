// Unit tests for the shared cycle math (cycle.js).
import { createRequire } from 'node:module';
const CY = createRequire(import.meta.url)('../cycle.js');
const res = []; const ok = (n, c, x = '') => { res.push(c); console.log(c ? 'PASS' : 'FAIL', '|', n, x ? '| ' + x : ''); };
const T = '2026-11-20';
const d = n => CY.addDays(T, -n);
let s = CY.summary([{ start: d(2) }], {}, T);
ok('defaults: 5 days unavailable, day 3', s.current && s.day === 3 && s.endsOn === d(-2), JSON.stringify([s.day, s.endsOn]));
ok('next period has an estimated end (start + length − 1)', CY.summary([{ start: d(25) }], {}, T).nextEnd === d(-7));
ok('next period end follows her length setting', CY.summary([{ start: d(25) }], { periodDays: 7 }, T).nextEnd === d(-9));
{ const n = CY.publicNow(CY.publicView([{ start: d(1) }], {}, T), T);
  ok('partner: day 2 of 5, ends around (start + 4)', n.day === 2 && n.length === 5 && n.endsOn === d(-3), JSON.stringify(n)); }
{ const n = CY.publicNow(CY.publicView([{ start: d(1), end: d(-5) }], {}, T), T);
  ok('partner: her own end date wins (day 2 of 7)', n.length === 7 && n.endsOn === d(-5), JSON.stringify(n)); }
{ const n = CY.publicNow(CY.publicView([{ start: d(25) }], {}, T), T);
  ok('partner: soon carries start – end', n.soon && n.soonStart === d(-3) && n.soonEnd === d(-7), JSON.stringify(n)); }
{ const n = CY.publicNow(CY.publicView([{ start: d(12) }], {}, T), T);
  ok('partner: fertile carries its end', n.fertile && n.fertileTo === d(-3), JSON.stringify(n)); }
ok('partner: nothing shared → no dates', CY.publicNow(null, T).endsOn === null && CY.publicNow(null, T).soonEnd === null);
ok('auto-ends after day 5', !CY.summary([{ start: d(5) }], {}, T).current);
ok('period length adjustable (7)', CY.summary([{ start: d(5) }], { periodDays: 7 }, T).day === 6);
ok('ended early today → not current', !CY.summary([{ start: d(2), end: T, early: true }], {}, T).current);
ok('explicit end date counts through that day', CY.summary([{ start: d(3), end: T }], {}, T).current);
ok('history cleaned: bad dates dropped, sorted, deduped', JSON.stringify(CY.clean([{ start: 'x' }, { start: d(40) }, { start: d(10) }, { start: d(10) }, { start: d(5), end: d(9) }]).map(e => e.start)) === JSON.stringify([d(40), d(10), d(5)]));
ok('end before start is ignored', !('end' in CY.clean([{ start: d(5), end: d(9) }]).find(e => e.start === d(5))));
// cycle length
ok('default cycle 28 with one period', CY.summary([{ start: d(10) }], {}, T).cycleLen === 28);
ok('average of history (30, 32 → 31)', CY.summary([{ start: d(72) }, { start: d(42) }, { start: d(10) }], {}, T).cycleLen === 31);
ok('manual cycle length overrides average', CY.summary([{ start: d(72) }, { start: d(42) }, { start: d(10) }], { cycleAuto: false, cycleDays: 26 }, T).cycleLen === 26);
ok('odd gaps (>45 days) ignored in average', CY.summary([{ start: d(110) }, { start: d(40) }, { start: d(10) }], {}, T).cycleLen === 30);
// starting soon
ok('day 24 → not soon (default 25)', !CY.summary([{ start: d(23) }], {}, T).soon);
ok('day 25 → starting soon', CY.summary([{ start: d(24) }], {}, T).soon);
ok('soon day adjustable (22)', CY.summary([{ start: d(21) }], { soonDay: 22 }, T).soon);
ok('soon stops a week after expected', !CY.summary([{ start: d(36) }], {}, T).soon);
ok('soon not shown during a period', !CY.summary([{ start: d(30) }, { start: d(1) }], {}, T).soon);
// fertile window
s = CY.summary([{ start: d(12) }], {}, T);
ok('fertile window = ovulation (next−14) −5 … +1', s.fertile.ovulation === CY.addDays(d(12), 14) && s.fertile.from === CY.addDays(d(12), 9) && s.fertile.to === CY.addDays(d(12), 15), JSON.stringify(s.fertile));
ok('today in fertile window (day 13)', s.inFertile);
ok('fertile offsets adjustable (−2/+0)', (() => { const f = CY.summary([{ start: d(12) }], { fertileBefore: 2, fertileAfter: 0 }, T).fertile; return f.from === CY.addDays(d(12), 12) && f.to === CY.addDays(d(12), 14); })());
ok('fertile follows average cycle length', CY.summary([{ start: d(72) }, { start: d(42) }, { start: d(10) }], {}, T).fertile.ovulation === CY.addDays(d(10), 31 - 14));
ok('settings clamped to sane ranges', (() => { const c = CY.cfgOf({ periodDays: 99, soonDay: 1, cycleDays: 'x', fertileBefore: -3 }); return c.periodDays === 10 && c.soonDay === 15 && c.cycleDays === 28 && c.fertileBefore === 0; })());
// what the partner sees
let pub = CY.publicView([{ start: d(40) }, { start: d(12) }], {}, T);
ok('shared view has only current period + dates, no history', JSON.stringify(Object.keys(pub)) === JSON.stringify(['cur', 'periodDays', 'soon', 'fertile']) && pub.cur.start === d(12));
ok('partner: fertile shown when shared', CY.publicNow(pub, T).fertile === true);
pub = CY.publicView([{ start: d(12) }], { shareFertile: false, shareSoon: false }, T);
ok('sharing off → no fertile/soon dates published', pub.fertile === null && pub.soon === null && CY.publicNow(pub, T).fertile === false);
pub = CY.publicView([{ start: d(2) }], { periodDays: 4 }, T);
ok('partner: period day + auto-end use her length', CY.publicNow(pub, T).day === 3 && CY.publicNow(pub, CY.addDays(T, 2)).active === false);
ok('partner: starting soon from her soon day', CY.publicNow(CY.publicView([{ start: d(25) }], {}, T), T).soon === true);
ok('null shared view is safe', CY.publicNow(null, T).active === false);
// import codes (made-up dates)
const fake = [{ start: '2025-03-03', end: '2025-03-07' }, { start: '2025-03-30', end: '2025-04-02' }, { start: '2025-04-24', end: '2025-04-29' }];
const code = CY.encodeImport(fake);
ok('encode → compact code', code === 'PL1:250303.5-250330.4-250424.6', code);
ok('parse round-trips', JSON.stringify(CY.parseImport(code, '2025-05-10').entries) === JSON.stringify(fake));
ok('parse accepts a pasted link with #import=', CY.parseImport('https://x/porch-light/#import=' + code, '2025-05-10').entries.length === 3);
ok('parse accepts "YYYY-MM-DD N" lines', CY.parseImport('2025-03-03 5\n2025-03-30, 4', '2025-05-10').entries.length === 2);
ok('parse rejects bad dates / future / silly lengths', (() => { const r = CY.parseImport('PL1:250231.5-990101.5-250303.30-250303.5', '2025-05-10'); return r.entries.length === 1 && r.bad.length === 3; })());
const plan = CY.importPlan([{ start: '2025-03-30', end: '2025-04-05' }, { start: '2025-02-01' }], { periodDays: 7, soonDay: 30 }, CY.parseImport(code, '2025-05-10').entries);
ok('import merges: same start replaced, others kept, sorted', JSON.stringify(plan.merged.map(e => e.start + '/' + (e.end || ''))) === JSON.stringify(['2025-02-01/', '2025-03-03/2025-03-07', '2025-03-30/2025-04-02', '2025-04-24/2025-04-29']));
ok('import sets typical length (median 5), average on, soon = avg − 3', plan.cycle.periodDays === 5 && plan.cycle.cycleAuto === true && plan.avgCycle === 27 && plan.cycle.soonDay === 24, JSON.stringify([plan.cycle, plan.avgCycle]));
ok('fertile window rolls to the next cycle once this one has passed', (() => { const f = CY.summary([{ start: d(24) }], {}, T).fertile; return f.ovulation === CY.addDays(d(24), 28 + 14); })());

// ---- confirm / extend / real lengths ----
{ const sm = CY.summary([{ start: d(4) }], {}, T);   // today is day 5 of 5 → last estimated day
  ok('last estimated day: asks "is it over?" (still unavailable)', sm.current && sm.confirm && sm.confirm.ongoing === true && sm.confirm.estEnd === T, JSON.stringify(sm.confirm));
  ok('earlier days: no question yet', !CY.summary([{ start: d(2) }], {}, T).confirm);
  const g = CY.summary([{ start: d(4), going: T }], {}, T);
  ok('"Still going" on the last day → unavailable one more day (day 5 → ends tomorrow)', g.current && g.endsOn === CY.addDays(T, 1) && !g.confirm, JSON.stringify([g.endsOn, g.confirm]));
  const g2 = CY.summary([{ start: d(4), going: T }], {}, CY.addDays(T, 1));
  ok('next day: asks again (day 6)', g2.current && g2.day === 6 && g2.confirm && g2.confirm.ongoing, JSON.stringify([g2.day, g2.confirm]));
  const g3 = CY.summary([{ start: d(4), going: T }], {}, CY.addDays(T, 2));
  ok('ignored for a day → auto-ends, and asks to confirm', !g3.current && g3.confirm && g3.confirm.ongoing === false && g3.confirm.estEnd === CY.addDays(T, 1), JSON.stringify(g3.confirm));
  ok('partner: "still going" extends what he sees (ends around tomorrow, day 5 of 6)', (() => { const n = CY.publicNow(CY.publicView([{ start: d(4), going: T }], {}, T), T); return n.active && n.endsOn === CY.addDays(T, 1) && n.length === 6 && n.day === 5; })());
  const p1 = CY.summary([{ start: d(8) }], {}, T);
  ok('auto-ended 3 days ago with no confirmation → pending confirm, not unavailable', !p1.current && p1.confirm && p1.confirm.estEnd === d(4), JSON.stringify(p1.confirm));
  ok('a confirmed end (even the same date) clears the question', !CY.summary([{ start: d(8), end: d(4) }], {}, T).confirm);
  ok('an old unconfirmed period (over a week ago) is not asked about', !CY.summary([{ start: d(20) }], {}, T).confirm);
  ok('early end today: no question, available', (() => { const e = CY.summary([{ start: d(4), end: T, early: true }], {}, T); return !e.current && !e.confirm; })());
  ok('clean keeps "going" only while there is no confirmed end', JSON.stringify(CY.clean([{ start: d(4), going: T }, { start: d(40), end: d(36), going: d(37) }])) === JSON.stringify([{ start: d(40), end: d(36) }, { start: d(4), going: T }]));
  ok('going before the start is dropped', !('going' in CY.clean([{ start: d(4), going: d(9) }])[0]));
}
{ const h = [{ start: d(80), end: d(77) }, { start: d(52), end: d(48) }];   // real lengths 4 and 5
  const a = CY.summary([{ start: d(2) }, ...h].sort((x, y) => x.start.localeCompare(y.start)), {}, T);
  ok('two real lengths (4, 5) → estimate follows the average (5)', a.estAuto && a.est === 5 && a.estFrom === 2, JSON.stringify([a.est, a.estAuto]));
  const h4 = [{ start: d(80), end: d(77) }, { start: d(52), end: d(49) }, { start: d(2) }];   // 4 and 4
  const b = CY.summary(h4, {}, T);
  ok('real lengths 4 and 4 → current period is estimated at 4 days (ends in 1 day)', b.est === 4 && b.endsOn === CY.addDays(d(2), 3) && b.nextEnd === CY.addDays(b.next, 3), JSON.stringify([b.est, b.endsOn]));
  ok('partner sees the same estimate', CY.publicNow(CY.publicView(h4, {}, T), T).length === 4);
  ok('with only one real length the 5-day default stays', (() => { const x = CY.summary([{ start: d(52), end: d(49) }, { start: d(2) }], {}, T); return x.est === 5 && !x.estAuto; })());
  ok('"use my average" off → the setting wins', CY.summary(h4, { periodAuto: false, periodDays: 6 }, T).est === 6);
  ok('average is capped at 10 days and uses the last 6', (() => { const big = [0, 1, 2, 3, 4, 5, 6].map(i => ({ start: d(300 - i * 30), end: CY.addDays(d(300 - i * 30), i < 1 ? 13 : 3) })); const x = CY.summary(big, {}, T); return x.estFrom === 6 && x.est === 4; })());
}

console.log(`\nCYCLE: ${res.filter(Boolean).length}/${res.length} passed`);
process.exit(res.every(Boolean) ? 0 : 1);
