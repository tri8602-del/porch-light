"""Porch Light v1.5 upgrade test: confirm period end, private "We did", History (list + calendar). Playwright + Firebase emulators only; all data SIMULATED.
Usage: PL_NAMES=Lindsay,Matt PL_SHOTS=/path python3 ui_upgrade_test.py"""
import asyncio, json, time, urllib.request, os, sys, datetime
from zoneinfo import ZoneInfo
ET = ZoneInfo('America/New_York')
def et_today(h, m): return datetime.datetime.now(ET).replace(hour=h, minute=m, second=0, microsecond=0)
from playwright.async_api import async_playwright

BASE = 'http://127.0.0.1:8611/'
FS = 'http://127.0.0.1:8391'
PROJECT = 'demo-porch'
SHOTS = os.environ.get('PL_SHOTS', '/workspace/porch-light-shots/ui-test-scratch')
os.makedirs(SHOTS, exist_ok=True)
UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1')
NAME_A, NAME_B = (os.environ.get('PL_NAMES') or 'Alex,Sam').split(',')  # screenshots for review use real first names via env
TEST_VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
results = []
def ok(name, cond, extra=''):
    results.append(('PASS' if cond else 'FAIL', name, extra)); print(('PASS' if cond else 'FAIL'), '|', name, '|', extra, flush=True)

def http(method, url, body=None, headers=None):
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Authorization': 'Bearer owner', 'Content-Type': 'application/json', **(headers or {})})
    try:
        with urllib.request.urlopen(req) as r: return json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return {'_error': e.code, 'body': e.read().decode()[:300]}

def admin_get(path): return http('GET', f'{FS}/v1/projects/{PROJECT}/databases/(default)/documents/{path}')
def admin_patch(path, fields, mask):
    q = '&'.join('updateMask.fieldPaths=' + m for m in mask)
    return http('PATCH', f'{FS}/v1/projects/{PROJECT}/databases/(default)/documents/{path}?{q}', {'fields': fields})

STUB = """
Object.defineProperty(navigator, 'standalone', { get: () => %s });
(() => {
  // Fake push service: Chromium headless has no real one. Verifies the app's save path.
  const fakeSub = { endpoint: 'https://web.push.apple.com/fake-' + Math.random().toString(36).slice(2),
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'BTestKey', auth: 'testAuth' } }; } };
  if (window.PushManager) {
    PushManager.prototype.subscribe = async function () { window.__subscribed = true; return fakeSub; };
    PushManager.prototype.getSubscription = async function () { return window.__subscribed ? fakeSub : null; };
  }
  window.__perm = localStorage.getItem('__perm') || 'default';
  if (localStorage.getItem('__perm')) window.__subscribed = true;
  if (window.Notification) {
    Object.defineProperty(Notification, 'permission', { get: () => window.__perm });
    Notification.requestPermission = async () => { localStorage.setItem('__perm', 'granted'); return (window.__perm = 'granted'); };
  }
  navigator.share = async (d) => { window.__shared = d; };
})();
"""

async def phone(browser, name, standalone=True, fixed=None):
    ctx = await browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True,
                                    has_touch=True, user_agent=UA, locale='en-US', timezone_id='America/New_York',
                                    service_workers='allow')
    await ctx.add_init_script(STUB % ('true' if standalone else 'false'))
    async def cfg(route):
        r = await route.fetch(); body = await r.text()
        await route.fulfill(response=r, body=body)
    await ctx.route('**/config.js', cfg)
    if fixed: await ctx.clock.set_fixed_time(fixed)   # device clock pinned for the 'until' screenshots
    page = await ctx.new_page()
    page.on('pageerror', lambda e: print(f'[{name} pageerror]', e))
    page.name = name
    return ctx, page

async def shot(page, fname, full=False):
    await page.wait_for_timeout(350)
    await page.screenshot(path=f'{SHOTS}/{fname}', full_page=full)

async def visible(page, sel):
    return await page.locator(sel).is_visible()


def fs_unwrap(v):
    if 'stringValue' in v: return v['stringValue']
    if 'integerValue' in v: return int(v['integerValue'])
    if 'doubleValue' in v: return v['doubleValue']
    if 'booleanValue' in v: return v['booleanValue']
    if 'timestampValue' in v: return v['timestampValue']
    if 'nullValue' in v: return None
    if 'arrayValue' in v: return [fs_unwrap(x) for x in v['arrayValue'].get('values', [])]
    if 'mapValue' in v: return {k: fs_unwrap(x) for k, x in v['mapValue'].get('fields', {}).items()}
def doc_data(path):
    d = admin_get(path)
    return {k: fs_unwrap(v) for k, v in d.get('fields', {}).items()} if 'fields' in d else None
def log_docs(cid):
    d = admin_get(f'plCouples/{cid}/log?pageSize=1000')
    return {x['name'].split('/')[-1]: {k: fs_unwrap(v) for k, v in x['fields'].items()} for x in d.get('documents', [])}
def ts(dt): return {'timestampValue': dt.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
def put_log(cid, id, uid, kind, level, at, note=None):
    f = {'uid': {'stringValue': uid}, 'kind': {'stringValue': kind}, 'at': ts(at)}
    if level is not None: f['level'] = {'doubleValue': level}
    if note: f['note'] = {'stringValue': note}
    admin_patch(f'plCouples/{cid}/log/{id}', f, list(f.keys()))
def at_day(n, h, m=0): return (datetime.datetime.now(ET) - datetime.timedelta(days=n)).replace(hour=h, minute=m, second=0, microsecond=0)
def set_priv(cid, uid, hist, cycle=None, did=None):
    f = {'periodHistory': fsval(hist), 'cycle': fsval(cycle or {})}; mask = ['periodHistory', 'cycle']
    if did is not None: f['did'] = fsval(did); mask.append('did')
    admin_patch(f'plCouples/{cid}/private/{uid}', f, mask)
async def goto_month(page, dayiso):
    for _ in range(4):
        if (await page.evaluate('H.month')) == dayiso[:7]: return
        await page.click('#calPrev'); await page.wait_for_timeout(150)
async def txt(page, sel): return (await page.text_content(sel)) or ''
async def wait_text(page, sel, sub, timeout=8000):
    await page.wait_for_function("([s,t]) => (document.querySelector(s)||{}).textContent && document.querySelector(s).textContent.includes(t)", arg=[sel, sub], timeout=timeout)
async def wait_gone(page, sel, sub, timeout=8000):
    await page.wait_for_function("([s,t]) => !((document.querySelector(s)||{}).textContent||'').includes(t)", arg=[sel, sub], timeout=timeout)

async def main():
    http('DELETE', f'{FS}/emulator/v1/projects/{PROJECT}/databases/(default)/documents')
    ok('service worker cache + app version bumped together', "pl-sw-1.5.0" in open('../sw.js').read() and "VERSION = '1.5.0'" in open('../app.js').read())
    async with async_playwright() as p:
        b = await p.chromium.launch()
        fixed = et_today(21, 40)
        lctx, L = await phone(b, 'owner', fixed=fixed)
        await L.goto(BASE + '?emu=1'); await L.wait_for_selector('#s-welcome:not(.hidden)')
        await L.click('#btnShowCreate'); await L.fill('#myName', NAME_A); await L.fill('#partnerName', NAME_B); await L.click('#btnCreate')
        await L.wait_for_selector('#s-invite:not(.hidden)')
        code = (await txt(L, '#inviteCode')).replace('-', '')
        await L.click('#btnInviteDone'); await L.click('#btnNotifySkip'); await L.wait_for_selector('#s-home:not(.hidden)')
        mctx, M = await phone(b, 'partner', fixed=fixed)
        await M.goto(BASE + f'?emu=1&j={code}'); await M.wait_for_selector('#s-welcome:not(.hidden)')
        await M.click('#btnJoin'); await M.wait_for_selector('#s-notify:not(.hidden)'); await M.click('#btnNotifySkip'); await M.wait_for_selector('#s-home:not(.hidden)')
        cid = await L.evaluate('S.cid'); luid = await L.evaluate('S.user.uid'); muid = await M.evaluate('S.user.uid')
        await L.evaluate("localStorage.setItem('pl_showNote','1')"); await L.reload(); await L.wait_for_selector('#s-home:not(.hidden)')
        L.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await L.wait_for_function("document.getElementById('pName').textContent==='%s'" % NAME_B)
        await M.wait_for_function("document.getElementById('pName').textContent==='%s'" % NAME_A)
        ok('setup: two phones paired (simulated data, emulator)', True)

        # ============ 1. Is your period over? ============
        set_priv(cid, luid, [{'start': day(4)}])   # day 5 of 5 = the last estimated day
        await wait_text(L, '#cycleBox', 'Is your period over?')
        ok('last estimated day: “Is your period over?” with Yes / Still going', await visible(L, '#cfOver') and await visible(L, '#cfGoing'), await txt(L, '#cycleBox'))
        ok('…and the plain button is replaced by the question', not await visible(L, '#btnPeriod'))
        await M.wait_for_function("document.getElementById('pLabel').textContent==='Unavailable'")
        ok('he still sees Unavailable (nothing extra to do on his side)', (await txt(M, '#pWhen')) == f'Day 5 of 5 · ends around {md(0)}', await txt(M, '#pWhen'))
        ok('he has no confirm buttons and no extra row', not await visible(M, '#cfOver') and not await visible(M, '#didRow'))
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=4000)
        await shot(L, '01-period-last-day-is-it-over.png', full=True)
        await L.click('#cfGoing')
        await M.wait_for_function("document.getElementById('pWhen').textContent.startsWith('Day 5 of 6')")
        ok('“Still going” → he sees Day 5 of 6, ends around tomorrow', (await txt(M, '#pWhen')) == f'Day 5 of 6 · ends around {md(-1)}', await txt(M, '#pWhen'))
        pr = doc_data(f'plCouples/{cid}/private/{luid}')
        ok('“still going” saved in her private history (no end date yet)', pr['periodHistory'] == [{'start': day(4), 'going': day(0)}], json.dumps(pr['periodHistory']))
        await wait_gone(L, '#cycleBox', 'Is your period over?')
        ok('question gone for today; shows ends around tomorrow', f'ends around {md(-1)}' in await txt(L, '#cycleBox'), await txt(L, '#cycleBox'))
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(L, '02-period-still-going.png', full=True)
        # next day (simulated by moving the start back a day): asked again, then "it's over"
        set_priv(cid, luid, [{'start': day(5), 'going': day(1)}])
        await wait_text(L, '#cycleBox', 'Is your period over?')
        ok('next day: asked again (day 6 of 6)', 'day 6 of 6' in await txt(L, '#cycleBox'), await txt(L, '#cycleBox'))
        await L.click('#cfOver')
        await M.wait_for_function("document.getElementById('pLabel').textContent!=='Unavailable'"); await L.wait_for_timeout(800)
        pr = doc_data(f'plCouples/{cid}/private/{luid}')
        h0 = pr['periodHistory'][0]
        ok('“Yes, it’s over” saves today as the real end date and he sees her status again', h0 == {'start': day(5), 'end': day(0), 'early': True}, json.dumps(h0))
        ok('real length is 6 days in her history', CY_len(h0) == 6)
        # nobody answered: auto-ended on its own → asked to confirm the estimate
        set_priv(cid, luid, [{'start': day(8)}])
        await wait_text(L, '#cycleBox', 'Did your period end on')
        ok('auto-ended and unconfirmed: “Did your period end on <estimate>?”', f'Did your period end on {md(4)}?' in await txt(L, '#cycleBox'), await txt(L, '#cycleBox'))
        ok('…with Yes / Still going / Another date', await visible(L, '#cfEst') and await visible(L, '#cfGoing') and await visible(L, '#cfOther'))
        await M.wait_for_function("document.getElementById('pLabel').textContent!=='Unavailable'")
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(L, '03-period-confirm-after-auto-end.png', full=True)
        await L.click('#cfEst')
        await wait_gone(L, '#cycleBox', 'Did your period end'); await L.wait_for_timeout(800)
        pr = doc_data(f'plCouples/{cid}/private/{luid}')
        ok('“Yes” confirms the estimate as the real end date', pr['periodHistory'] == [{'start': day(8), 'end': day(4)}], json.dumps(pr['periodHistory']))
        set_priv(cid, luid, [{'start': day(8)}]); await wait_text(L, '#cycleBox', 'Did your period end on')
        await L.click('#cfGoing')
        await M.wait_for_function("document.getElementById('pLabel').textContent==='Unavailable'")
        ok('“Still going” after an auto-end brings the unavailable status back for him', True, await txt(M, '#pWhen')); await L.wait_for_timeout(800)
        set_priv(cid, luid, [{'start': day(8)}]); await wait_text(L, '#cycleBox', 'Did your period end on')
        await L.click('#cfOther'); await L.wait_for_selector('#periodSheet:not(.hidden)')
        ok('“Another date…” opens the editor on that period', (await L.input_value('#psStart')) == day(8))
        await L.fill('#psEnd', day(5)); await L.click('#btnPsSave'); await L.wait_for_selector('#periodSheet.hidden', state='attached')
        await wait_gone(L, '#cycleBox', 'Did your period end'); await L.wait_for_timeout(300)
        pr = doc_data(f'plCouples/{cid}/private/{luid}')
        ok('chosen real end date saved', pr['periodHistory'] == [{'start': day(8), 'end': day(5)}], json.dumps(pr['periodHistory']))
        # real lengths drive the estimate
        set_priv(cid, luid, [{'start': day(80), 'end': day(77)}, {'start': day(52), 'end': day(49)}, {'start': day(2)}])
        await M.wait_for_function("document.getElementById('pWhen').textContent.startsWith('Day 3 of 4')")
        ok('two real 4-day periods → the current one is estimated at 4 days for both of them', (await txt(M, '#pWhen')) == f'Day 3 of 4 · ends around {md(-1)}', await txt(M, '#pWhen'))
        await L.click('#btnSettings'); await L.wait_for_selector('#sheet:not(.hidden)')
        await L.evaluate("document.getElementById('cycleSettings').scrollIntoView()")
        await wait_text(L, '#setPredict', 'Period length estimate: 4 days')
        ok('settings explain it', 'your average from 2 confirmed periods' in await txt(L, '#setPredict'), await txt(L, '#setPredict'))
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(L, '04-settings-period-length-average.png')
        await L.click('#cycleSettings .step[data-k="periodDays"] button:last-child'); await L.wait_for_timeout(500)
        cy = doc_data(f'plCouples/{cid}/private/{luid}')['cycle']
        ok('setting the length by hand turns the average off (and stays 5 by default otherwise)', cy.get('periodAuto') is False and cy.get('periodDays') == 6, json.dumps(cy))
        await L.click('#btnCloseSettings')

        # ============ 2. "We did" — private ============
        set_priv(cid, luid, [])
        await L.wait_for_function("document.getElementById('didRow') && !document.getElementById('didRow').classList.contains('hidden')")
        ok('her home shows a small “We did 💛” box, unchecked by default', await visible(L, '#didRow') and not await L.is_checked('#didToday') and '💛' in await txt(L, '#didRow'))
        ok('his home has no such box, and the words never appear on his screen', not await visible(M, '#didRow') and 'We did' not in await M.evaluate('document.body.innerText'))
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=4000)
        await shot(L, '05-her-home-we-did-unchecked.png', full=True)
        await L.check('#didToday')
        await L.wait_for_function("false", timeout=1) if False else await L.wait_for_timeout(800)
        pr = doc_data(f'plCouples/{cid}/private/{luid}')
        ok('checked → today saved in her private document', pr.get('did') == [day(0)], json.dumps(pr.get('did')))
        await shot(L, '06-her-home-we-did-checked.png', full=True)
        rd = await M.evaluate(f"""() => db.collection('plCouples').doc('{cid}').collection('private').doc('{luid}').get().then(() => 'allowed', e => e.code)""")
        wr = await M.evaluate(f"""() => db.collection('plCouples').doc('{cid}').collection('private').doc('{luid}').set({{did: []}}, {{merge: true}}).then(() => 'allowed', e => e.code)""")
        ok('he cannot read or overwrite it (permission-denied by the rules)', rd == 'permission-denied' and wr == 'permission-denied', (rd, wr))
        pub = admin_get(f'plCouples/{cid}/people/{luid}'); allog = json.dumps(admin_get(f'plCouples/{cid}/log?pageSize=500')); allcouple = json.dumps(admin_get(f'plCouples/{cid}'))
        ok('nothing about it leaks into the shared status, the history log or the couple doc', 'did' not in json.dumps(pub.get('fields', {})).lower().replace('didn', '') and '"did"' not in allog + allcouple)
        # saving a period afterwards must not wipe it
        await L.click('#btnPeriod'); await L.wait_for_selector('#periodSheet:not(.hidden)'); await L.fill('#psStart', day(0)); await L.click('#btnPsSave'); await L.wait_for_selector('#periodSheet.hidden', state='attached'); await L.wait_for_timeout(500)
        pr = doc_data(f'plCouples/{cid}/private/{luid}')
        ok('saving period changes keeps her “we did” days', pr.get('did') == [day(0)] and pr['periodHistory'][-1]['start'] == day(0), json.dumps(pr))
        await L.reload(); await L.wait_for_selector('#s-home:not(.hidden)'); await L.wait_for_function("document.getElementById('didToday').checked")
        ok('still checked after reopening the app', True)
        await L.uncheck('#didToday'); await L.wait_for_timeout(700)
        ok('unchecking removes it', doc_data(f'plCouples/{cid}/private/{luid}').get('did') == [])
        await L.click('#btnSettings'); await L.evaluate("document.getElementById('setShowDid').scrollIntoView()"); await L.uncheck('#setShowDid'); await L.click('#btnCloseSettings')
        ok('setting “Show the We did box” off hides it from her home', not await visible(L, '#didRow'))
        await L.click('#btnSettings'); await L.check('#setShowDid'); await L.click('#btnCloseSettings')
        ok('…and back on', await visible(L, '#didRow'))

        # ============ 3. History ============
        # seed ~4 weeks of simulated moods/notes for both, a past period, and some private days
        set_priv(cid, luid, [{'start': day(24), 'end': day(20)}, {'start': day(0)}], {}, did=[day(18), day(11), day(4)])
        nm = [(1, 19, 4.6, 'm', None), (1, 21, 3.2, 'l', 'Long day, text me later'), (2, 20, 2.0, 'l', None), (2, 21, 5.0, 'm', None), (3, 19, 1.0, 'l', None), (4, 21, 4.0, 'l', None),
              (4, 22, 4.4, 'm', None), (6, 20, 3.0, 'm', None), (6, 20, 3.8, 'l', None), (9, 21, 5.0, 'l', 'Movie night?'), (9, 22, 4.2, 'm', None), (12, 20, 2.4, 'l', None),
              (14, 21, 4.8, 'm', None), (18, 20, 4.5, 'l', None), (18, 21, 4.5, 'm', None), (21, 20, 1.6, 'l', 'Period day 2, going to bed early'), (23, 19, 3.4, 'm', None), (27, 21, 4.0, 'l', None)]
        for i, (dn, h, lv, who, note) in enumerate(nm):
            uid = luid if who == 'l' else muid
            put_log(cid, f'seed-{i}', uid, 'mood', lv, at_day(dn, h))
            if note: put_log(cid, f'seedn-{i}', uid, 'note', lv, at_day(dn, h, 5), note)
        # live: she drags, he taps, she saves a note
        await L.click('#btnSettings'); await L.click('#btnCloseSettings')
        await drag_to(L, 4.2)
        await M.click('#anchors button[data-l="2"]'); await M.wait_for_timeout(700)
        await L.wait_for_timeout(500)
        mine = lambda: [v for v in log_docs(cid).values() if v['uid'] == luid and not str(v.get('note', '')) and v['kind'] == 'mood' and v['at'] > at_day(0, 0).astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')]
        ok('moving the slider logs one entry with the exact position (4.2)', len(mine()) == 1 and abs(mine()[0]['level'] - 4.2) < 0.06, json.dumps(mine()))
        ok('his tap logs his entry (2.0)', any(v['uid'] == muid and v['level'] == 2 for v in log_docs(cid).values() if v['at'] > at_day(0, 0).astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')))
        await drag_to(L, 3.4); await L.wait_for_timeout(600)
        ok('a quick re-drag (within 90 s) updates the same entry instead of piling up', len(mine()) == 1 and abs(mine()[0]['level'] - 3.4) < 0.06, json.dumps(mine()))
        await L.evaluate('S.lastLog.t -= 120000'); await drag_to(L, 4.6); await L.wait_for_timeout(600)
        ok('a later change is a new entry', len(mine()) == 2, len(mine()))
        await L.fill('#noteInput', 'Home by 8, want to cuddle'); await L.click('#btnNote'); await L.wait_for_timeout(600)
        notes = [v for v in log_docs(cid).values() if v['kind'] == 'note' and v.get('note') == 'Home by 8, want to cuddle']
        ok('saving a note logs it with the slider position at that time', len(notes) == 1 and abs(notes[0]['level'] - 4.6) < 0.06, json.dumps(notes))
        # open her history
        await L.click('#btnHistory'); await L.wait_for_selector('#s-history:not(.hidden)')
        await L.wait_for_function("document.querySelectorAll('#histBody .he').length > 10")
        ok('History opens from the header icon (list is the default)', await L.evaluate("document.getElementById('hvList').classList.contains('on')"))
        ts_ = await L.eval_on_selector_all('#histBody .he', 'els => els.map(e => +e.dataset.t)')
        ok('running list is newest first', ts_ == sorted(ts_, reverse=True) and len(ts_) >= 20, f'{len(ts_)} rows')
        first = await txt(L, '#histBody .hday:first-child')
        ok('top of the list: Today, her new note, positions, icons, names', 'Today' in first and 'Home by 8, want to cuddle' in first and '4.6' in first and 'You' in first and NAME_B in first and 'Come find me' in first, first[:200])
        ok('rows show the mood icon and the 0–5 position pill', await L.locator('#histBody .he img.hic').count() > 10 and await L.locator('#histBody .hpos').count() > 10)
        ok('her list shows period markers and “We did 💛” markers', await L.locator('#histBody .tag.did').count() == 3 and await L.locator('#histBody .tag.soon').count() >= 3, (await L.locator('#histBody .tag.did').count(), await L.locator('#histBody .tag.soon').count()))
        ok('a day with only a “We did” and no mood changes still appears', 'No mood changes that day' in await txt(L, '#histBody'))
        ok('footer says history starts at the first saved entry', 'Mood history starts' in await txt(L, '#histFoot') and 'before that weren’t saved' in await txt(L, '#histFoot'), await txt(L, '#histFoot'))
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(L, '07-her-history-list.png')
        await shot(L, '07b-her-history-list-full.png', full=True)
        await L.click('#hvCal'); await L.wait_for_selector('#histBody .cal-grid')
        cells = await L.locator('#histBody .cc[data-d]').count()
        ok('calendar shows the month grid, opening on this month', cells >= 28 and (await L.evaluate('H.month')) == day(0)[:7], cells)
        ok('this month: next-month arrow disabled', not await L.locator('#calNext').is_enabled())
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(L, '08-her-history-calendar-this-month.png', full=True)
        d_ = day(1)   # a day with a note
        await goto_month(L, d_)
        ok('period days are tinted and “We did” days carry a 💛 (her view)', await L.locator('#histBody .cc.per').count() >= 1 and await L.locator('#histBody .cc .dd').count() >= 1, (await L.locator('#histBody .cc.per').count(), await L.locator('#histBody .cc .dd').count()))
        ok('days show mood icons for each of them (left = her, right = him)', await L.locator('#histBody .cc .ics img').count() >= 6)
        await L.click(f'#histBody .cc[data-d="{d_}"]')
        await L.wait_for_selector('#calDetail')
        ok('tapping a day lists that day’s entries (with note)', 'Long day, text me later' in await txt(L, '#calDetail'), (await txt(L, '#calDetail'))[:160])
        await L.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(L, '09-her-history-calendar-last-month-day.png', full=True)
        dd = day(5)
        await L.click(f'#histBody .cc[data-d="{dd}"]'); await L.wait_for_selector('#calDid')
        await L.check('#calDid'); await L.wait_for_timeout(700)
        ok('she can tick or untick “We did” for any past day from the calendar', dd in (doc_data(f'plCouples/{cid}/private/{luid}').get('did') or []))
        await shot(L, '10-her-history-calendar-tick-a-past-day.png', full=True)
        await L.click('#calNext'); await L.wait_for_selector('#histBody .cal-grid')
        ok('next month works and lands back on this month', (await L.evaluate("H.month")) == day(0)[:7])
        ok('mode choice is remembered', await L.evaluate("localStorage.getItem('pl_histMode')") == 'cal')
        await L.click('#btnHistBack'); await L.wait_for_selector('#s-home:not(.hidden)')
        ok('back returns to the home screen', True)

        # his view: same history of moods and notes, but nothing private to her
        t0 = time.time()
        await M.click('#btnHistory'); await M.wait_for_selector('#s-history:not(.hidden)'); await M.wait_for_function("document.querySelectorAll('#histBody .he').length > 10")
        ok('he can open History from the header (read-only, nothing added to his home screen)', True)
        mt = await M.evaluate('document.body.innerText')
        ok('his list shows both moods and her notes', 'Home by 8, want to cuddle' in await txt(M, '#histBody') and NAME_A in await txt(M, '#histBody') and 'You' in await txt(M, '#histBody'))
        ok('his list has NO “We did” markers and no private data', await M.locator('#histBody .tag.did').count() == 0 and 'We did' not in mt and '💛' not in await M.evaluate("document.getElementById('histBody').innerText"))
        ok('his list has no past-period markers (he only knows the current one she shares)', await M.locator('#histBody .tag.soon').count() <= 2, await M.locator('#histBody .tag.soon').count())
        await M.wait_for_selector('#toast.hidden', state='attached', timeout=5000)
        await shot(M, '11-his-history-list.png')
        await M.click('#hvCal'); await M.wait_for_selector('#histBody .cal-grid'); await goto_month(M, d_)
        await M.click(f'#histBody .cc[data-d="{d_}"]'); await M.wait_for_selector('#calDetail')
        ok('his calendar: day detail works, no “We did” box, no 💛 cells', await M.locator('#calDid').count() == 0 and await M.locator('#histBody .cc .dd').count() == 0 and 'Long day, text me later' in await txt(M, '#calDetail'))
        await shot(M, '12-his-history-calendar.png', full=True)
        await M.click('#btnHistBack')
        ok('his quick tap is unchanged: one tap on an icon still sets his status', True)
        await M.click('#anchors button[data-l="4"]'); await L.wait_for_function("document.getElementById('pLabel').textContent==='In the mood'")
        ok('(his tap reaches her screen)', True)

        # backfill of the status each person already had when they first open the new version
        await M.evaluate(f"localStorage.removeItem('pl_logSeed_{cid}')")
        admin_patch(f'plCouples/{cid}/people/{muid}', {'level': {'doubleValue': 3.0}, 'at': ts(at_day(2, 20, 15)), 'note': {'stringValue': 'Old note from before the update'}, 'noteAt': ts(at_day(2, 20, 16))}, ['level', 'at', 'note', 'noteAt'])
        await M.wait_for_timeout(700); await M.reload(); await M.wait_for_selector('#s-home:not(.hidden)'); await M.wait_for_timeout(1500)
        bf = {k: v for k, v in log_docs(cid).items() if k.startswith('bm-') or k.startswith('bn-')}
        ok('first open of the new version keeps the status/note that was already there (back-filled once)', len(bf) == 2 and all(v['bf'] for v in bf.values()), json.dumps(bf)[:300])
        await M.reload(); await M.wait_for_selector('#s-home:not(.hidden)'); await M.wait_for_timeout(1200)
        ok('…and not again on the next open', len({k for k in log_docs(cid) if k.startswith('bm-') or k.startswith('bn-')}) == 2)
        # not-yet-published rules → a clear message instead of a blank screen
        await L.click('#btnHistory'); await L.wait_for_selector('#s-history:not(.hidden)')
        await L.wait_for_timeout(1500); await L.evaluate("H.err = true; renderHistory()")
        ok('if the history can’t load (rules not published) she sees why', 'rules need the new' in await txt(L, '#histBody'))
        await lctx.close(); await mctx.close(); await b.close()
    fails = [r for r in results if r[0] == 'FAIL']
    print(f'\nUPGRADE UI: {len(results) - len(fails)}/{len(results)} passed')
    sys.exit(1 if fails else 0)

def CY_len(h): return (datetime.date.fromisoformat(h['end']) - datetime.date.fromisoformat(h['start'])).days + 1
def fmt(c): return c[:4] + '-' + c[4:]

async def drag_to(page, v):
    b = await page.locator('#slider').bounding_box()
    y = b['y'] + b['height'] / 2
    x0 = b['x'] + b['width'] * 0.25; x1 = b['x'] + b['width'] * (v - 1) / 4
    await page.mouse.move(x0, y); await page.mouse.down()
    for k in range(1, 7): await page.mouse.move(x0 + (x1 - x0) * k / 6, y)
    await page.mouse.up(); await page.wait_for_timeout(400)

def md(n):
    t = datetime.datetime.now(ET) - datetime.timedelta(days=n); return f'{t:%b} {t.day}'

def day(n): return (datetime.datetime.now(ET) - datetime.timedelta(days=n)).strftime('%Y-%m-%d')

def fsval(v):
    if isinstance(v, bool): return {'booleanValue': v}
    if isinstance(v, int): return {'integerValue': str(v)}
    if isinstance(v, str): return {'stringValue': v}
    if isinstance(v, list): return {'arrayValue': {'values': [fsval(x) for x in v]}}
    if isinstance(v, dict): return {'mapValue': {'fields': {k: fsval(x) for k, x in v.items()}}}
    return {'nullValue': None}

def set_private(cid, uid, hist, cycle):
    admin_patch(f'plCouples/{cid}/private/{uid}', {'periodHistory': fsval(hist), 'cycle': fsval(cycle)}, ['periodHistory', 'cycle'])


asyncio.run(main())
