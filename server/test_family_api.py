"""Checks for the Wir features of round 2: more lists (lists + shop_items.list/assignee/due), emergency information
(kid_care), single occurrences of repeating calendar entries (cal_entries.changes, /api/djuu/cal-take, feed) and
followed lists with push messages (members.follow_lists, push_queue), wish lists (kind 'wish', wish fields of the entries,
children's sizes, push topic 'wish' and its reminder scan), linked calendars (cal_links: rules, hidden address, host
allowlist, 5 per person, cleanup when someone leaves; the iCalendar reader djuu_ics.js through a test route), including permission attacks
(helper, expired helper, other Wir, stranger).
Also "Wichtig" entries (cal_entries.pin, read by the named helper, reminders), the family's important contacts (contacts) and the children's Vorsorge (members.checkups, never seen by helpers, only
with an explicit consent), and that health data is stored encrypted (djuu_seal.js).
Run like test_api.py: python3 test_family_api.py http://<container-ip>:8090 <admin-email> <admin-password>
With DJUU_DB=<path of data.db> (read only) it also looks into the database: the health fields must be encrypted there.
Creates throwaway users and Wirs and deletes everything it created at the end (also when a check crashes)."""
import datetime
import json
import os
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request

BASE, ADMIN, PW = sys.argv[1], sys.argv[2], sys.argv[3]
results, skipped = [], []
DB = os.environ.get('DJUU_DB', '')


def db_row(table, rid, cols):
    """the raw values in the database (read only), or None without DJUU_DB"""
    if not DB: return None
    c = sqlite3.connect(f'file:{DB}?mode=ro', uri=True)
    try: return c.execute(f'select {", ".join(cols)} from {table} where id = ?', (rid,)).fetchone()
    finally: c.close()


def call(method, path, token=None, body=None, raw=False, headers=None):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={'Content-Type': 'application/json', **({'Authorization': token} if token else {}), **(headers or {})})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                data = r.read().decode()
                return r.status, (data if raw else (json.loads(data) if data else {}))
        except urllib.error.HTTPError as e:
            data = e.read().decode()
            try: return e.code, json.loads(data)
            except Exception: return e.code, data
        except (ConnectionResetError, ConnectionAbortedError) as e:  # a dropped connection after the rate limit: try again
            if attempt == 3: raise
            time.sleep(5.2)


def create(path, token, body):
    """POST that waits out the create rate limit instead of failing on it."""
    for _ in range(8):
        s, x = call('POST', path, token, body)
        if s != 429: return s, x
        time.sleep(5.2)
    return s, x


def check(name, ok, info=''):
    ok = bool(ok)
    results.append(ok)
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if not ok and info else ''))


def skip(name, why):
    skipped.append(name)
    print(f'SKIP {name}  ({why})')


def code(x):
    return x.get('code') if isinstance(x, dict) else None


REFUSED = (400, 403, 404)
s, a = call('POST', '/api/collections/_superusers/auth-with-password', body={'identity': ADMIN, 'password': PW})
check('superuser login', s == 200, a)
SU = a['token']
users, families = {}, []


def mkuser(k):
    email = f'test-fam2-{k.lower()}-{secrets.token_hex(3)}@example.invalid'
    pw = secrets.token_urlsafe(18)
    s, u = call('POST', '/api/collections/users/records', SU, {'email': email, 'password': pw, 'passwordConfirm': pw, 'verified': True})
    s2, t = call('POST', f"/api/collections/users/impersonate/{u.get('id')}", SU, {'duration': 3600})
    check(f'create user {k}', s == 200 and s2 == 200, (u, t))
    users[k] = {'id': u.get('id'), 'token': t.get('token')}
    return users[k]['token']


def items(path, token):
    s, l = call('GET', path, token)
    return l.get('items', []) if s == 200 and isinstance(l, dict) else None


def ymd(d): return d.isoformat()


try:
    A, B, H, D, X = (mkuser(k) for k in 'ABHDX')
    s, f = call('POST', '/api/djuu/family', A, {'myName': 'Anna'})
    FAM, MA = f.get('family'), f.get('member')
    families.append(FAM)
    s, inv = call('POST', '/api/djuu/invite', A, {'grp': 'family'})
    s, j = call('POST', '/api/djuu/join', B, {'token': inv.get('token'), 'myName': 'Ben'})
    MB = j.get('member')
    s, inv = call('POST', '/api/djuu/invite', A, {'grp': 'helper', 'role': 'Babysitter:in'})
    s, j = call('POST', '/api/djuu/join', H, {'token': inv.get('token'), 'myName': 'Hanna'})
    MH = j.get('member')
    s, f2 = call('POST', '/api/djuu/family', D, {'myName': 'Dora'})
    FAM2, MD = f2.get('family'), f2.get('member')
    families.append(FAM2)
    check('setup: Wir with admin, family member, helper; a second Wir', all([FAM, MA, MB, MH, FAM2, MD]), (FAM, MB, MH, FAM2))
    s, kid = create('/api/collections/members/records', A, {'family': FAM, 'name': 'Mia', 'kind': 'kid', 'birth_ym': '2021-05'})
    s, kid2 = create('/api/collections/members/records', D, {'family': FAM2, 'name': 'Dex', 'kind': 'kid', 'birth_ym': '2020'})
    KID, KID2 = kid.get('id'), kid2.get('id')
    check('setup: children in both Wirs', KID and KID2, (kid, kid2))

    # ---------------- lists ----------------
    s, ls = create('/api/collections/lists/records', A, {'family': FAM, 'name': 'Drogerie', 'kind': 'shop', 'sort': 1})
    check('admin creates a shopping list', s == 200, ls)
    s, lt = create('/api/collections/lists/records', A, {'family': FAM, 'name': 'To-dos', 'kind': 'todo', 'sort': 2})
    check('admin creates a to-do list', s == 200, lt)
    s, lp = create('/api/collections/lists/records', B, {'family': FAM, 'name': 'Kita-Tasche', 'kind': 'pack', 'sort': 3})
    check('family member creates a packing list', s == 200, lp)
    LS, LT, LP = ls.get('id'), lt.get('id'), lp.get('id')
    s, x = create('/api/collections/lists/records', H, {'family': FAM, 'name': 'Meins', 'kind': 'shop'})
    check('helper with "Ansehen" cannot create a list', s in REFUSED, (s, x))
    s, x = create('/api/collections/lists/records', A, {'family': FAM, 'name': 'X', 'kind': 'other'})
    check('unknown list kind refused', s in REFUSED, (s, x))
    s, x = create('/api/collections/lists/records', A, {'family': FAM, 'name': 'x' * 41, 'kind': 'shop'})
    check('list name longer than 40 refused', s in REFUSED, (s, x))
    l = items('/api/collections/lists/records', H)
    check('helper reads the lists (view)', l is not None and {LS, LT, LP} <= {r['id'] for r in l}, l)
    check('stranger and other Wir see no lists', items('/api/collections/lists/records', X) == [] and items('/api/collections/lists/records', D) == [], '')
    s, x = create('/api/collections/lists/records', D, {'family': FAM, 'name': 'Fremd', 'kind': 'shop'})
    check('other Wir cannot create a list in this Wir', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/lists/records/{LS}', A, {'kind': 'todo'})
    check('a list\'s kind is fixed', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/lists/records/{LS}', A, {'family': FAM2})
    check('a list cannot move to another Wir', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/lists/records/{LS}', B, {'name': 'Drogerie & Apotheke', 'archived': True})
    check('family member renames and archives a list', s == 200 and x.get('archived') is True, (s, x))

    s, i1 = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Zahnpasta', 'list': LS, 'added_by': MA})
    check('item in the shopping list', s == 200 and i1.get('list') == LS, i1)
    s, i0 = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Milch', 'added_by': MA})
    check('item without list = main list (as before)', s == 200 and i0.get('list') == '', i0)
    due = ymd(datetime.date.today() + datetime.timedelta(days=3))
    s, t1 = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Kita-Formular abgeben', 'list': LT, 'assignee': MB, 'due': due, 'added_by': MA})
    check('to-do with assignee and due date', s == 200 and t1.get('assignee') == MB and t1.get('due') == due, t1)
    s, x = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'X', 'list': LT, 'due': '24.11.2026'})
    check('due date must be YYYY-MM-DD', s in REFUSED, (s, x))
    s, x = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'X', 'list': LT, 'assignee': MD})
    check('assignee from another Wir refused', s in REFUSED, (s, x))
    s, lx = create('/api/collections/lists/records', D, {'family': FAM2, 'name': 'Doras', 'kind': 'shop'})
    s, x = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'X', 'list': lx.get('id')})
    check('item cannot point to a list of another Wir', s in REFUSED, (s, x))
    s, x = create('/api/collections/shop_items/records', D, {'family': FAM2, 'name': 'X', 'list': LS})
    check('other Wir cannot put items into this Wir\'s list', s in REFUSED, (s, x))
    s, x = call('PATCH', f"/api/collections/shop_items/records/{i1.get('id')}", A, {'list': LP})
    check('an item\'s list is fixed', s in REFUSED, (s, x))
    s, x = call('PATCH', f"/api/collections/shop_items/records/{t1.get('id')}", A, {'assignee': MD})
    check('assignee cannot be changed to another Wir\'s person', s in REFUSED, (s, x))
    l = items('/api/collections/shop_items/records', H)
    check('helper (view) reads items of all lists', l is not None and {i0.get('id'), i1.get('id'), t1.get('id')} <= {r['id'] for r in l}, l)
    s, x = create('/api/collections/shop_items/records', H, {'family': FAM, 'name': 'X', 'list': LT})
    check('helper with "Ansehen" cannot add a to-do', s in REFUSED, (s, x))

    # helper: Einkauf only view, Besorgungen (to-dos) edit
    s, x = call('POST', '/api/djuu/member', A, {'id': MH, 'perms': {'perm_shop': 'view', 'perm_errands': 'edit', 'perm_cal': 'view', 'perm_saved': 'none'}})
    check('admin gives the helper "Mitbearbeiten" for Besorgungen only', s == 200, x)
    s, x = create('/api/collections/shop_items/records', H, {'family': FAM, 'name': 'Wäsche', 'list': LT, 'added_by': MH})
    check('… helper adds a to-do', s == 200, x)
    s, x2 = create('/api/collections/shop_items/records', H, {'family': FAM, 'name': 'Brot', 'added_by': MH})
    check('… but not to the main shopping list', s in REFUSED, (s, x2))
    s, x2 = create('/api/collections/shop_items/records', H, {'family': FAM, 'name': 'Seife', 'list': LS})
    check('… nor to another shopping list', s in REFUSED, (s, x2))
    s, x2 = call('PATCH', f"/api/collections/shop_items/records/{t1.get('id')}", H, {'done': True, 'done_by': MH})
    check('… ticks a to-do off', s == 200 and x2.get('done') is True, (s, x2))
    s, x2 = call('PATCH', f"/api/collections/shop_items/records/{i0.get('id')}", H, {'done': True})
    check('… cannot tick a shopping item', s in REFUSED, (s, x2))
    s, x2 = create('/api/collections/lists/records', H, {'family': FAM, 'name': 'Hannas To-dos', 'kind': 'todo'})
    check('… may create a to-do list, not a shopping list', s == 200 and create('/api/collections/lists/records', H, {'family': FAM, 'name': 'N', 'kind': 'pack'})[0] in REFUSED, (s, x2))
    s, x2 = call('DELETE', f'/api/collections/lists/records/{LS}', H)
    check('… cannot delete a shopping list', s in REFUSED, (s, x2))

    # deleting a list deletes its entries
    s, _ = create('/api/collections/shop_items/records', B, {'family': FAM, 'name': 'Wechselwäsche', 'list': LP, 'added_by': MB})
    s, x = call('DELETE', f'/api/collections/lists/records/{LP}', B)
    left = items(f"/api/collections/shop_items/records?filter={urllib.request.quote(f'list={chr(39)}{LP}{chr(39)}')}", SU)
    check('deleting a list deletes its entries', s == 204 and left == [], (s, left))

    # ---------------- emergency information ----------------
    care = {'family': FAM, 'kid': KID, 'allergies': 'Erdnüsse', 'meds': 'Notfallspray im Rucksack', 'doctor': 'Dr. Weiß, 040 123456', 'notes': 'Mittagsschlaf 13 Uhr',
            'emergency_contacts': [{'name': 'Oma Inge', 'phone': '0171 22<b>33', 'rel': 'Oma'}] + [{'name': f'P{i}', 'phone': '1'} for i in range(6)], 'consent_by': MA}
    s, c1 = create('/api/collections/kid_care/records', A, {**care, 'consent_by': ''})
    check('emergency info without consent refused', s in REFUSED, (s, c1))
    s, c1 = create('/api/collections/kid_care/records', A, {**care, 'consent_by': MB})
    check('consent must be given by the admin who saves', s in REFUSED, (s, c1))
    s, c1 = create('/api/collections/kid_care/records', A, {**care, 'consent_at': '2000-01-01 00:00:00.000Z'})
    ec = c1.get('emergency_contacts') if isinstance(c1, dict) else None
    check('admin saves emergency info with consent', s == 200, c1)
    check('… the server notes the moment of consent itself', s == 200 and str(c1.get('consent_at', '')).startswith(str(datetime.date.today().year)), c1.get('consent_at'))
    check('… contacts are cleaned (max 5, phone digits only)', isinstance(ec, list) and len(ec) == 5 and ec[0]['phone'] == '0171 2233', ec)
    CARE = c1.get('id')
    s, x = create('/api/collections/kid_care/records', A, care)
    check('only one entry per child', s in REFUSED, (s, x))
    s, x = create('/api/collections/kid_care/records', A, {**care, 'kid': MB})
    check('emergency info only for children', s in REFUSED, (s, x))
    s, x = create('/api/collections/kid_care/records', A, {**care, 'kid': KID2})
    check('not for a child of another Wir', s in REFUSED, (s, x))
    s, x = create('/api/collections/kid_care/records', B, {**care, 'consent_by': MB})
    check('only one entry per child, also from a family member', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', B, {'allergies': 'Erdnüsse!', 'consent_by': MB})
    check('family member (Notfall-Infos "edit" by default) changes it with consent in their own name', s == 200 and x.get('consent_by') == MB, (s, x))
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', B, {'allergies': '-', 'consent_by': MA})
    check('… never in someone else\'s name', s in REFUSED, (s, x))
    check('family member reads it', [r['id'] for r in (items('/api/collections/kid_care/records', B) or [])] == [CARE], '')
    check('helper reads nothing by default (Notfall-Infos "none")', items('/api/collections/kid_care/records', H) == [], '')
    call('POST', '/api/djuu/member', A, {'id': MH, 'perms': {'perm_care': 'view'}})
    check('helper reads it once the admin allows "Ansehen"', [r['id'] for r in (items('/api/collections/kid_care/records', H) or [])] == [CARE], '')
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', H, {'allergies': '-', 'consent_by': MH})
    check('… but cannot change it', s in REFUSED, (s, x))
    call('POST', '/api/djuu/member', A, {'id': MB, 'perms': {'perm_care': 'view'}})
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', B, {'allergies': '-', 'consent_by': MB})
    check('family member with "Ansehen" cannot change it', s in REFUSED, (s, x))
    check('stranger and other Wir read nothing', items('/api/collections/kid_care/records', X) == [] and items('/api/collections/kid_care/records', D) == [], '')
    s, x = call('GET', f'/api/collections/kid_care/records/{CARE}', D)
    check('other Wir cannot open it by id', s == 404, (s, x))
    s, x = create('/api/collections/kid_care/records', D, {**care, 'family': FAM, 'consent_by': MD})
    check('other Wir cannot write into this Wir', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', A, {'allergies': 'Erdnüsse, Kiwi'})
    check('changing needs the consent again', s in REFUSED, (s, x))
    time.sleep(1.1)
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', A, {'allergies': 'Erdnüsse, Kiwi', 'consent_by': MA})
    check('admin changes it with consent, new consent time', s == 200 and x.get('consent_at') > c1.get('consent_at'), (s, x))
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', A, {'kid': KID2, 'consent_by': MA})
    check('the child of an entry is fixed', s in REFUSED, (s, x))
    s, x = call('DELETE', f'/api/collections/kid_care/records/{CARE}', B)
    check('family member cannot delete it', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', A, {'notes': 'Mittagsschlaf 12 Uhr', 'consent_by': MA})
    check('a change of one field keeps the others (stored encrypted, opened before the checks)', s == 200 and x.get('allergies') == 'Erdnüsse, Kiwi' and x.get('meds') == 'Notfallspray im Rucksack'
          and (x.get('emergency_contacts') or [{}])[0].get('name') == 'Oma Inge' and x.get('notes') == 'Mittagsschlaf 12 Uhr', (s, x))
    for f, n in (('allergies', 300), ('meds', 300), ('doctor', 200), ('notes', 500)):
        s, x = call('PATCH', f'/api/collections/kid_care/records/{CARE}', A, {f: 'ä' * (n + 1), 'consent_by': MA})
        check(f'emergency info: {f} at most {n} characters', s == 400, (s, x))
    s, x = call('GET', f'/api/collections/kid_care/records/{CARE}', B)
    check('… and nothing of it was saved', s == 200 and x.get('allergies') == 'Erdnüsse, Kiwi' and x.get('notes') == 'Mittagsschlaf 12 Uhr', (s, x))
    row = db_row('kid_care', CARE, ['allergies', 'meds', 'doctor', 'notes', 'emergency_contacts'])
    if row is None: skip('emergency info is encrypted in the database', 'DJUU_DB not set')
    else: check('emergency info is encrypted in the database (no plain value in data.db)', all(str(v).lstrip('"').startswith('enc1:') for v in row)
                and not any(w in ' '.join(map(str, row)) for w in ('Erdnüsse', 'Notfallspray', 'Weiß', 'Mittagsschlaf', 'Oma Inge')), row)

    # ---------------- single occurrences of repeating entries ----------------
    today = datetime.date.today()
    start = today + datetime.timedelta(days=(7 - today.weekday()) % 7 or 7)  # next Monday
    k1, k2, k3 = (ymd(start + datetime.timedelta(days=7 * n)) for n in (1, 2, 3))
    k2moved = ymd(start + datetime.timedelta(days=15))
    s, ev = create('/api/collections/cal_entries/records', A, {'family': FAM, 'kind': 'event', 'title': 'Training', 'date': ymd(start), 'time_from': '17:00', 'time_to': '18:00', 'repeat': 'weekly', 'who': [MA], 'added_by': MA})
    EV = ev.get('id')
    check('weekly entry', s == 200, ev)
    s, x = call('POST', '/api/djuu/cal-take', A, {'id': EV, 'chg': {k1: {'del': True}, k2: {'date': k2moved, 'from': '18:30', 'to': '19:30', 'title': 'Training (verlegt)', 'bogus': 1, 'who': [MA, MD]}, 'not-a-day': {'del': True}}})
    ch = x.get('changes') if isinstance(x, dict) else None
    check('one day removed, one day changed through cal-take', s == 200 and ch and ch.get(k1) == {'del': True} and ch.get(k2, {}).get('from') == '18:30', (s, x))
    check('… unknown fields and invalid days dropped, people of other Wirs removed', ch and 'bogus' not in ch.get(k2, {}) and 'not-a-day' not in ch and ch.get(k2, {}).get('who') == [MA], ch)
    s, x = call('POST', '/api/djuu/cal-take', H, {'id': EV, 'chg': {k3: {'del': True}}})
    check('helper with calendar "Ansehen" cannot change a day', s == 403 and code(x) == 'no_calendar_access', (s, x))
    s, x = call('POST', '/api/djuu/cal-take', D, {'id': EV, 'chg': {k3: {'del': True}}})
    check('other Wir cannot change a day', s == 404 and code(x) == 'entry_not_found', (s, x))
    s, x = call('POST', '/api/djuu/cal-take', X, {'id': EV, 'chg': {k3: {'del': True}}})
    check('stranger cannot change a day', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/cal_entries/records/{EV}', B, {'changes': {**ch, k3: {'title': 'x' * 300, 'evil': '<script>'}, 'junk': 1}})
    c3 = (x.get('changes') or {}).get(k3, {}) if isinstance(x, dict) else {}
    check('changes written through the records API are cleaned too', s == 200 and 'junk' not in x.get('changes', {}) and len(c3.get('title', '')) == 80 and 'evil' not in c3, (s, x))
    # many people change different days at the same moment: all stay
    days = [ymd(start + datetime.timedelta(days=7 * n)) for n in range(4, 10)]
    out = []
    def chg(k): out.append(call('POST', '/api/djuu/cal-take', A if days.index(k) % 2 else B, {'id': EV, 'chg': {k: {'note': 'n' + k}}})[0])
    ts = [threading.Thread(target=chg, args=(k,)) for k in days]
    [t.start() for t in ts]; [t.join() for t in ts]
    s, x = call('GET', f'/api/collections/cal_entries/records/{EV}', A)
    check('six days changed at the same moment are all kept', all(c == 200 for c in out) and all(k in x.get('changes', {}) for k in days), (out, list(x.get('changes', {}))))
    s, x = call('POST', '/api/djuu/cal-take', A, {'id': EV, 'chg': {days[0]: None}, 'chgdel': [days[1]]})
    check('a change can be taken back (null / chgdel)', s == 200 and days[0] not in x.get('changes', {}) and days[1] not in x.get('changes', {}) and k1 in x.get('changes', {}), x.get('changes'))
    s, x = call('POST', '/api/djuu/cal-take', A, {'id': EV, 'set': {k3: MB}})
    check('taking over a day still works (overrides untouched by changes)', s == 200 and x.get('overrides', {}).get(k3) == MB and k1 in x.get('changes', {}), x)
    # Abholen: a removed day and a changed time
    p1, p2 = ymd(today + datetime.timedelta(days=7)), ymd(today + datetime.timedelta(days=14))
    s, pk = create('/api/collections/cal_entries/records', A, {'family': FAM, 'kind': 'pickup', 'date': ymd(today), 'time_from': '15:00', 'repeat': 'weekly', 'who': [MB], 'kids': [KID], 'added_by': MA})
    s, x = call('POST', '/api/djuu/cal-take', A, {'id': pk.get('id'), 'chg': {p1: {'del': True}, p2: {'from': '16:30'}}})
    check('pickup: one day off, one day later', s == 200, x)
    s, ct = call('POST', '/api/djuu/calendar', A)
    s, feed = call('GET', f"/api/djuu/cal/{ct.get('token')}.ics", raw=True)
    flat = str(feed).replace('\r\n ', '')
    ck1, ck2 = k1.replace('-', ''), k2.replace('-', '')
    check('feed: removed day as EXDATE', f'EXDATE;TZID=Europe/Berlin:{ck1}T170000' in flat, flat[:400])
    check('feed: changed day as own event with RECURRENCE-ID and the new time', f'RECURRENCE-ID;TZID=Europe/Berlin:{ck2}T170000' in flat and f"DTSTART;TZID=Europe/Berlin:{k2moved.replace('-', '')}T183000" in flat and 'SUMMARY:Training (verlegt) (Anna)' in flat, '')
    check('feed: pickup day off is missing, changed day at 16:30', f"UID:{pk.get('id')}-{p1.replace('-', '')}@djuu" not in flat and f"DTSTART;TZID=Europe/Berlin:{p2.replace('-', '')}T163000" in flat and 'SUMMARY:Mia abholen: Ben' in flat, '')
    s, feed_en = call('GET', f"/api/djuu/cal/{ct.get('token')}.ics?lang=en&ferien=1", raw=True)
    hooks = ''
    try: hooks = open(__file__.replace('test_family_api.py', 'pb_hooks/djuu.pb.js'), encoding='utf-8').read()
    except Exception: pass
    if 'Pick up Mia' in str(feed_en) or 'get("lang")' in hooks or "get('lang')" in hooks:
        flat_en = str(feed_en).replace('\r\n ', '')
        check('feed in English (?lang=en)', 'SUMMARY:Pick up Mia: Ben' in flat_en and 'abholen' not in flat_en and '(school holidays)' in flat_en, flat_en[-600:])
    else:
        skip('feed in English (?lang=en)', 'the feed route does not pass lang through yet (server agent)')

    # ---------------- followed lists, push for new entries ----------------
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', B, {'follow_lists': ['main', LT, 'not valid!', 'main']})
    check('a person follows lists (cleaned)', s == 200 and x.get('follow_lists') == ['main', LT], (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', A, {'follow_lists': []})
    check('the admin cannot change whom someone follows', s == 403, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', A, {'role': 'Papa'})
    check('… other changes by the admin still work', s == 200, (s, x))
    s, cols = call('GET', '/api/collections?perPage=200', SU)
    names = {c['name'] for c in cols.get('items', [])} if isinstance(cols, dict) else set()
    if {'push_queue', 'push_subs'} <= names:
        s, sub = call('POST', '/api/collections/push_subs/records', SU, {'user': users['B']['id'], 'endpoint': 'https://fcm.googleapis.com/fcm/send/test-' + secrets.token_hex(8),
                                                                      'keys': {'p256dh': 'x', 'auth': 'y'}, 'topics': ['lists'], 'lang': 'de'})
        check('setup: B has a push subscription with "lists"', s == 200, sub)
        queue = lambda: items(f"/api/collections/push_queue/records?perPage=50&filter={urllib.request.quote(chr(116) + 'opic=' + chr(39) + 'lists' + chr(39))}", SU) or []
        before = len(queue())
        create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Äpfel', 'added_by': MA})
        create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Brot', 'added_by': MA})
        q = [r for r in queue() if r.get('user') == users['B']['id']]
        check('new entries in a followed list: one waiting message for B', len(queue()) == before + 1 and len(q) == 1 and q[0].get('body') == 'Anna: Äpfel, Brot' and q[0].get('url') == './#wir=shop', q)
        create('/api/collections/shop_items/records', B, {'family': FAM, 'name': 'Käse', 'added_by': MB})
        create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Seife', 'list': LS, 'added_by': MA})
        check('no message for own entries or lists not followed', len(queue()) == before + 1, queue())
        call('POST', '/api/djuu/member', A, {'id': MB, 'until': '2020-01-01'})
        create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Wasser', 'list': LT, 'added_by': MA})
        check('no message after the access ended', len(queue()) == before + 1, queue())
        call('POST', '/api/djuu/member', A, {'id': MB, 'until': ''})
    else:
        skip('push messages for followed lists', 'push_queue / push_subs not on this server yet (server agent)')

    # ---------------- Wunschlisten (migration 1764000000) ----------------
    s, kidw = create('/api/collections/members/records', A, {'family': FAM, 'name': 'Lotta', 'kind': 'kid', 'birth_ym': '2022-12', 'birth_day': 13})
    KIDW = kidw.get('id')
    wl = {'family': FAM, 'name': 'Lotta · 4. Geburtstag', 'kind': 'wish', 'kid': KIDW, 'occasion': 'birthday', 'date': '2026-12-13',
          'avoid': 'keine Süßigkeiten, wenig Plastik', 'surprise': True, 'sort': 9}
    s, lw = create('/api/collections/lists/records', A, wl)
    check('wish list for a child with occasion, date, "Bitte nicht" and surprise', s == 200 and lw.get('kind') == 'wish' and lw.get('kid') == KIDW and lw.get('occasion') == 'birthday'
          and lw.get('date') == '2026-12-13' and lw.get('avoid') == wl['avoid'] and lw.get('surprise') is True, (s, lw))
    LW = lw.get('id')
    s, lw2 = create('/api/collections/lists/records', B, {'family': FAM, 'name': 'Taufe', 'kind': 'wish', 'occasion': 'other', 'occasion_name': 'Taufe'})
    check('family member creates a wish list for the whole family (no child)', s == 200 and lw2.get('kid') == '' and lw2.get('occasion_name') == 'Taufe', (s, lw2))
    s, x = create('/api/collections/lists/records', A, {**wl, 'kid': KID2})
    check('wish list: the child must be of the same Wir', s in REFUSED, (s, x))
    s, x = create('/api/collections/lists/records', A, {**wl, 'kid': MB})
    check('wish list: … and a child, not an adult', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/lists/records/{LW}', A, {'kid': KID2})
    check('wish list: the child cannot be changed to another Wir\'s child', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/lists/records/{LW}', B, {'kid': KID, 'surprise': False})
    check('wish list: family member changes child and surprise', s == 200 and x.get('kid') == KID and x.get('surprise') is False, (s, x))
    call('PATCH', f'/api/collections/lists/records/{LW}', B, {'kid': KIDW, 'surprise': True})
    for bad, why in (({'date': '13.12.2026'}, 'date must be YYYY-MM-DD'), ({'avoid': 'x' * 301}, '"Bitte nicht" at most 300'), ({'occasion': 'ostern'}, 'unknown occasion'),
                     ({'occasion_name': 'x' * 41}, 'occasion name at most 40')):
        s, x = create('/api/collections/lists/records', A, {**wl, **bad})
        check(f'wish list: {why}', s in REFUSED, (s, x))
    s, x = create('/api/collections/lists/records', H, {**wl, 'name': 'H'})
    check('wish list: helper with "Ansehen" cannot create one', s in REFUSED, (s, x))
    check('wish list: other Wir and strangers do not see it', LW not in {r['id'] for r in (items('/api/collections/lists/records', D) or [])} and items('/api/collections/lists/records', X) == [], '')

    gv = [{'name': 'Oma Rita', 'member': '', 'by': MA, 'at': 1764300000000}, {'name': '', 'member': MB, 'by': MB, 'at': 1764300001000}]
    s, w1 = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'Duplo Zug', 'list': LW, 'added_by': MA, 'link': 'https://example.org/duplo?x=1#a',
                                                               'price': 'ca. 20 €', 'note': 'gebraucht ist okay', 'prio': True, 'givers': gv})
    g1 = (w1 or {}).get('givers') or []
    check('wish entry with link, price, note, prio and two givers', s == 200 and w1.get('link') == 'https://example.org/duplo?x=1#a' and w1.get('price') == 'ca. 20 €'
          and w1.get('note') == 'gebraucht ist okay' and w1.get('prio') is True and len(g1) == 2, (s, w1))
    check('… a giver from the Wir gets their name, the outsider keeps the typed name and who entered it',
          g1[:1] == [{'name': 'Oma Rita', 'member': '', 'by': MA, 'at': 1764300000000}] and g1[1:2] and g1[1]['name'] == 'Ben' and g1[1]['member'] == MB, g1)
    W1 = w1.get('id')
    for bad, why in (('http://example.org/x', 'http'), ('javascript:alert(1)', 'javascript:'), ('https://example.org/a b', 'space'), ('https://example.org/"><script>', 'quotes and brackets'),
                     ('https://localhost/x', 'no dot in the host'), ('https://user@example.org/', 'user in the address'), ('https://example.org/' + 'a' * 490, 'longer than 500'),
                     ('ftp://example.org', 'ftp'), (' https://example.org/ok', None)):
        s, x = create('/api/collections/shop_items/records', A, {'family': FAM, 'name': 'X', 'list': LW, 'link': bad})
        if why is None: check('wish link: spaces around a good link are trimmed', s == 200 and x.get('link') == 'https://example.org/ok', (s, x)); continue
        check(f'wish link refused: {why}', s == 400, (s, x))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', A, {'link': 'javascript:alert(1)'})
    check('wish link refused on change too, with a code for the app', s == 400 and code(x) == 'invalid_link', (s, x))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', A, {'link': ''})
    check('wish link can be removed', s == 200 and x.get('link') == '', (s, x))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', B, {'givers': gv + [{'name': 'Fremd', 'member': MD, 'by': MD}, {'name': ' ', 'member': 'nope'}]})
    gx = (x or {}).get('givers') or []
    check('givers: people of another Wir are dropped to a plain name, empty ones removed', s == 200 and len(gx) == 3 and gx[2]['name'] == 'Fremd' and gx[2]['member'] == '' and gx[2]['by'] == '', (s, gx))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', B, {'givers': [{'name': f'P{i}'} for i in range(7)]})
    check('givers: at most 6', s == 400 and code(x) == 'limit_reached', (s, x))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', B, {'givers': [{'name': 'x' * 60, 'at': 'soon'}]})
    gx = (x or {}).get('givers') or [{}]
    check('givers: names cut to 40, a missing time is the server\'s', s == 200 and len(gx[0].get('name', '')) == 40 and isinstance(gx[0].get('at'), int) and gx[0]['at'] > 1764000000000, (s, gx))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', B, {'givers': {'name': 'not a list'}})
    check('givers: something else than a list becomes no givers', s == 200 and x.get('givers') == [], (s, x))
    for bad, why in (({'price': 'x' * 31}, 'price at most 30'), ({'note': 'x' * 201}, 'note at most 200'), ({'wish_state': 'lost'}, 'unknown state')):
        s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', A, bad)
        check(f'wish entry: {why}', s == 400, (s, x))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', A, {'wish_state': 'received', 'givers': gv})
    check('wish entry marked received, givers kept', s == 200 and x.get('wish_state') == 'received' and len(x.get('givers') or []) == 2, (s, x))
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', B, {'done': True, 'done_by': MB})
    check('… thanked (done) by a family member', s == 200 and x.get('done') is True, (s, x))
    s, w2 = create('/api/collections/shop_items/records', B, {'family': FAM, 'name': 'Matschhose', 'list': LW, 'added_by': MB, 'note': 'Größe 104', 'wish_state': 'gone'})
    check('wish entry "nicht mehr nötig" is kept', s == 200 and w2.get('wish_state') == 'gone', (s, w2))
    check('helper with "Ansehen" reads the wish list and its entries', LW in {r['id'] for r in (items('/api/collections/lists/records', H) or [])}
          and W1 in {r['id'] for r in (items('/api/collections/shop_items/records', H) or [])}, '')
    s, x = call('PATCH', f'/api/collections/shop_items/records/{W1}', H, {'givers': [{'name': 'Hanna', 'member': MH, 'by': MH}]})
    check('… but cannot say "Das schenke ich" without "Mitbearbeiten"', s in REFUSED, (s, x))
    s, x = create('/api/collections/shop_items/records', D, {'family': FAM2, 'name': 'X', 'list': LW})
    check('other Wir cannot add to the wish list', s in REFUSED, (s, x))
    # a helper without access to "Einkauf"
    Q = mkuser('Q')
    s, inv = call('POST', '/api/djuu/invite', A, {'grp': 'helper', 'role': 'Nachbar:in'})
    s, j = call('POST', '/api/djuu/join', Q, {'token': inv.get('token'), 'myName': 'Quentin'})
    MQ = j.get('member')
    s, x = call('POST', '/api/djuu/member', A, {'id': MQ, 'perms': {'perm_shop': 'none', 'perm_errands': 'view', 'perm_cal': 'view', 'perm_saved': 'none'}})
    lq, iq = items('/api/collections/lists/records', Q) or [], items('/api/collections/shop_items/records', Q) or []
    check('helper without "Einkauf" reads no wish list and no wish entry', s == 200 and LW not in {r['id'] for r in lq} and not [r for r in lq if r['kind'] == 'wish']
          and W1 not in {r['id'] for r in iq} and LT in {r['id'] for r in lq}, (s, [r['kind'] for r in lq]))
    s, x = call('GET', f'/api/collections/lists/records/{LW}', Q)
    check('… not even by id', s == 404, (s, x))
    # children's sizes (members.size / members.shoe)
    s, x = call('PATCH', f'/api/collections/members/records/{KIDW}', B, {'size': '98/104', 'shoe': '25'})
    check('kid sizes: family member sets clothes and shoe size', s == 200 and x.get('size') == '98/104' and x.get('shoe') == '25', (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KIDW}', B, {'size': 'Gr. 98/104, eher 104', 'shoe': '25 (Weite M), bis 26'})
    check('kid sizes: up to 20 characters', s == 200 and len(x.get('size', '')) == 20 and len(x.get('shoe', '')) == 20, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KIDW}', B, {'size': 'x' * 21})
    check('kid sizes: more than 20 refused', s == 400, (s, x))
    call('PATCH', f'/api/collections/members/records/{KIDW}', B, {'size': '98/104', 'shoe': '25'})
    s, x = call('PATCH', f'/api/collections/members/records/{KIDW}', Q, {'size': '1'})
    check('kid sizes: a helper cannot change them', s in REFUSED, (s, x))
    s, kk = call('GET', '/api/djuu/kids', Q)
    lot = [k for k in (kk or {}).get('kids', []) if k['id'] == KIDW]
    check('kid sizes: helpers see them through /api/djuu/kids, still no birth date', s == 200 and lot and lot[0]['size'] == '98/104' and lot[0]['shoe'] == '25'
          and 'birth_ym' not in lot[0] and 'birth_day' not in lot[0], (s, kk))
    # push topic 'wish' and the reminders
    K1 = {'p256dh': 'BDCZrguB_ZyljgTnk0fFTogtGZqp3Tog4GgKg3EVgzfNKtP6NZO-vpqQkno1aVIPRC0YsnyWeh5C1LyU2yj_730', 'auth': 'BNupwalVgwX6jaANeGKxzg'}
    ep = lambda: 'https://fcm.googleapis.com/fcm/send/test-wish-' + secrets.token_hex(8)
    s, sw = create('/api/collections/push_subs/records', A, {'user': users['A']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['wish', 'lists', 'wish'], 'lang': 'de'})
    check('push: the topic "wish" is accepted', s == 200 and sw.get('topics') == ['wish', 'lists'], (s, sw))
    s, x = create('/api/collections/push_subs/records', A, {'user': users['A']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['wishes'], 'lang': 'de'})
    check('push: … unknown topics still refused', s == 400, (s, x))
    create('/api/collections/push_subs/records', B, {'user': users['B']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['wish'], 'lang': 'en'})
    create('/api/collections/push_subs/records', Q, {'user': users['Q']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['wish'], 'lang': 'de'})
    create('/api/collections/push_subs/records', D, {'user': users['D']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['wish'], 'lang': 'de'})
    s, x = call('POST', '/api/djuu/push/wish-scan', None, {'today': '2026-11-01'})
    check('push: the reminder scan route answers 404 without the secret', s == 404, (s, x))
    SECRET = os.environ.get('DJUU_PUSH_SECRET', '')
    if SECRET:
        wq = lambda k: items(f"/api/collections/push_queue/records?perPage=50&filter={urllib.request.quote('user=' + chr(39) + users[k]['id'] + chr(39) + ' && topic=' + chr(39) + 'wish' + chr(39))}", SU) or []
        s, x = call('POST', '/api/djuu/push/wish-scan', None, {'today': '2026-11-01'}, headers={'X-Djuu-Push': SECRET, 'X-Forwarded-For': '1.2.3.4'})
        check('push: … and not through the proxy', s == 404, (s, x))
        s, x = call('POST', '/api/djuu/push/wish-scan', None, {'today': '2026-11-01'}, headers={'X-Djuu-Push': SECRET})  # Lotta: 13 Dec = 1 Nov + 42 days
        s2, x2 = call('POST', '/api/djuu/push/wish-scan', None, {'today': '2026-11-01'}, headers={'X-Djuu-Push': SECRET})
        qa, qb, qq, qd = wq('A'), wq('B'), wq('Q'), wq('D')
        check('wish reminders: on 1 November and 42 days before the birthday, once per event (also when the scan runs twice)', s == 200 and s2 == 200 and len(qa) == 2 and x2.get('n') == 0, (x, x2, qa))
        check('… German texts and the link to the lists',
              {q['body'] for q in qa} == {'Bald ist Weihnachten. Möchtet ihr eine Wunschliste anlegen oder ergänzen?', 'Bald hat Lotta Geburtstag. Möchtet ihr eine Wunschliste anlegen oder ergänzen?'}
              and all(q['url'] == './#wir=lists' and q['title'] == 'Wunschliste' for q in qa), qa)
        check('… English for an English phone', {q['body'] for q in qb} == {'Christmas is coming. Would you like to start a wish list or add to one?', "Lotta's birthday is coming up. Would you like to start a wish list or add to one?"}, qb)
        check('… never for helpers', qq == [], qq)
        check('… another Wir: Christmas only (a child with the birth year only gets no birthday reminder)', len(qd) == 1 and qd[0]['body'].startswith('Bald ist Weihnachten'), qd)
        s, x = call('POST', '/api/djuu/push/wish-scan', None, {'today': '2026-11-02'}, headers={'X-Djuu-Push': SECRET})
        check('… nothing on other days', s == 200 and x.get('n') == 0 and len(wq('A')) == 2, (s, x))
        call('POST', '/api/djuu/member', A, {'id': MB, 'perms': {'perm_shop': 'none'}})
        s, x = call('POST', '/api/djuu/push/wish-scan', None, {'today': '2027-11-01'}, headers={'X-Djuu-Push': SECRET})
        check('… next year again (Christmas and birthday), but not for someone without "Einkauf"', s == 200 and len(wq('A')) == 4 and len(wq('B')) == 2, (x, len(wq('B'))))
        call('POST', '/api/djuu/member', A, {'id': MB, 'perms': {'perm_shop': 'edit'}})
    else:
        skip('wish reminders (cron scan)', 'set DJUU_PUSH_SECRET to run them (stop the push container meanwhile)')

    # ---------------- linked calendars: the iCalendar reader (djuu_ics.js) through the test route ----------------
    SECRET = os.environ.get('DJUU_PUSH_SECRET', '')
    NOW = '2026-11-28T12:00:00Z'

    def ics_of(*events, head=''):
        return ('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//DE\r\n' + head
                + ''.join('BEGIN:VEVENT\r\n' + '\r\n'.join(l.strip() for l in e.strip().splitlines()) + '\r\nEND:VEVENT\r\n' for e in events) + 'END:VCALENDAR\r\n')

    def parse(text, now=NOW):
        s, x = call('POST', '/api/djuu/push/cal-links-test', None, {'ics': text, 'now': now}, headers={'X-Djuu-Push': SECRET})
        return x if s == 200 and isinstance(x, dict) else {'ok': False, 'status': s, 'x': x}

    def ms(y, mo, d, h=0, mi=0): return int(datetime.datetime(y, mo, d, h, mi, tzinfo=datetime.timezone.utc).timestamp() * 1000)

    def evs(*events, now=NOW, head=''):
        r = parse(ics_of(*events, head=head), now)
        return r.get('events') if r.get('ok') else r

    if SECRET:
        s, x = call('POST', '/api/djuu/push/cal-links-test', None, {'ics': 'BEGIN:VCALENDAR', 'now': NOW})
        check('ics: the test route answers 404 without the secret', s == 404, (s, x))
        s, x = call('POST', '/api/djuu/push/cal-links-test', None, {'ics': 'BEGIN:VCALENDAR', 'now': NOW}, headers={'X-Djuu-Push': SECRET, 'X-Forwarded-For': '1.2.3.4'})
        check('ics: … and not through the proxy', s == 404, (s, x))
        r = parse(ics_of('''UID:a1
            DTSTART;TZID=Europe/Berlin:20261201T090000
            DTEND;TZID=Europe/Berlin:20261201T100000
            SUMMARY:Elternabend\\, Klasse 2b
            LOCATION:Schule\\; Aula
            DESCRIPTION:Geheime Notiz
            ATTENDEE;CN=Anna:mailto:anna@example.invalid
            ORGANIZER;CN=Ben:mailto:ben@example.invalid
            BEGIN:VALARM
            TRIGGER:-PT15M
            DESCRIPTION:Alarmtext
            END:VALARM'''))
        e1 = (r.get('events') or [{}])[0]
        check('ics: TZID Europe/Berlin in winter (09:00 = 08:00 UTC), escapes undone', r.get('ok') and len(r['events']) == 1 and e1.get('s') == ms(2026, 12, 1, 8) and e1.get('e') == ms(2026, 12, 1, 9)
              and e1.get('title') == 'Elternabend, Klasse 2b' and e1.get('loc') == 'Schule; Aula' and e1.get('allDay') is False, r)
        check('ics: only start, end, all day, title and place are kept (no description, attendees, organizer, alarm)',
              set(e1) == {'s', 'e', 'allDay', 'title', 'loc'} and 'Geheim' not in json.dumps(r) and 'example.invalid' not in json.dumps(r) and 'Alarmtext' not in json.dumps(r), r)
        x = parse('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:f\r\nDTSTART;TZID=Europe/Berlin:20261202T090000\r\nSUMMARY:Sehr langer Ti\r\n tel mit Fal\r\n\ttung\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n').get('events')
        check('ics: folded lines are joined', x and x[0]['title'] == 'Sehr langer Titel mit Faltung', x)
        x = evs('UID:s\nDTSTART;TZID=Europe/Berlin:20270601T090000\nDTEND;TZID=Europe/Berlin:20270601T093000\nSUMMARY:Sommer')
        check('ics: Europe/Berlin in summer time (09:00 = 07:00 UTC)', x and x[0]['s'] == ms(2027, 6, 1, 7) and x[0]['e'] == ms(2027, 6, 1, 7, 30), x)
        x = evs('UID:w\nDTSTART;TZID=Europe/Berlin:20270322T090000\nDTEND;TZID=Europe/Berlin:20270322T100000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:Kurs')
        check('ics: weekly across the switch to summer time stays at 09:00 local', [e['s'] for e in x or []] == [ms(2027, 3, 22, 8), ms(2027, 3, 29, 7), ms(2027, 4, 5, 7)]
              and all(e['e'] - e['s'] == 3600000 for e in x), x)
        x = evs('UID:w2\nDTSTART;TZID=Europe/Berlin:20261019T090000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:Kurs', now='2026-10-20T12:00:00Z')
        check('ics: … and across the switch back to winter time', [e['s'] for e in x or []] == [ms(2026, 10, 19, 7), ms(2026, 10, 26, 8), ms(2026, 11, 2, 8)], x)
        x = evs('UID:z\nDTSTART:20261203T150000Z\nDURATION:PT1H30M\nSUMMARY:UTC')
        check('ics: UTC time and DURATION', x and x[0]['s'] == ms(2026, 12, 3, 15) and x[0]['e'] == ms(2026, 12, 3, 16, 30), x)
        x = evs('UID:ad\nDTSTART;VALUE=DATE:20261224\nDTEND;VALUE=DATE:20261227\nSUMMARY:Oma besuchen', 'UID:ad2\nDTSTART;VALUE=DATE:20261205\nSUMMARY:Flohmarkt', 'UID:ad3\nDTSTART:20261206\nSUMMARY:Ohne VALUE')
        check('ics: all-day events (end exclusive in the file, inclusive in the result; one day without DTEND)',
              [(e['s'], e['e'], e['allDay']) for e in x or []] == [('2026-12-05', '2026-12-05', True), ('2026-12-06', '2026-12-06', True), ('2026-12-24', '2026-12-26', True)], x)
        x = evs('UID:m1\nDTSTART;TZID=Europe/Berlin:20261214T180000\nRRULE:FREQ=MONTHLY;BYDAY=2MO;COUNT=3\nSUMMARY:Elterncafe')
        check('ics: MONTHLY BYDAY=2MO (second Monday)', [e['s'] for e in x or []] == [ms(2026, 12, 14, 17), ms(2027, 1, 11, 17), ms(2027, 2, 8, 17)], x)
        x = evs('UID:m2\nDTSTART;TZID=Europe/Berlin:20261225T100000\nRRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3\nSUMMARY:Letzter Freitag')
        check('ics: MONTHLY BYDAY=-1FR (last Friday)', [e['s'] for e in x or []] == [ms(2026, 12, 25, 9), ms(2027, 1, 29, 9), ms(2027, 2, 26, 9)], x)
        x = evs('UID:m3\nDTSTART;VALUE=DATE:20261130\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3\nSUMMARY:Monatsende')
        check('ics: MONTHLY BYMONTHDAY=-1 (last day of the month)', [e['s'] for e in x or []] == ['2026-11-30', '2026-12-31', '2027-01-31'], x)
        x = evs('UID:m4\nDTSTART;VALUE=DATE:20261231\nRRULE:FREQ=MONTHLY;COUNT=3\nSUMMARY:Am 31.')
        check('ics: MONTHLY on the 31st skips shorter months', [e['s'] for e in x or []] == ['2026-12-31', '2027-01-31', '2027-03-31'], x)
        x = evs('UID:m5\nDTSTART;VALUE=DATE:20261115\nRRULE:FREQ=MONTHLY;BYMONTHDAY=15;UNTIL=20270115\nSUMMARY:Am 15.')
        check('ics: MONTHLY BYMONTHDAY=15 with a DATE UNTIL (inclusive)', [e['s'] for e in x or []] == ['2026-11-15', '2026-12-15', '2027-01-15'], x)
        x = evs('UID:m6\nDTSTART;VALUE=DATE:20261130\nRRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3\nSUMMARY:Letzter Werktag')
        check('ics: MONTHLY with BYSETPOS=-1 (last weekday)', [e['s'] for e in x or []] == ['2026-11-30', '2026-12-31', '2027-01-29'], x)
        x = evs('UID:y\nDTSTART;VALUE=DATE:20150310\nRRULE:FREQ=YEARLY\nSUMMARY:Geburtstag')
        check('ics: YEARLY from 2015: only the occurrence inside the window', [e['s'] for e in x or []] == ['2027-03-10'], x)
        x = evs('UID:y2\nDTSTART;TZID=Europe/Berlin:20240229T120000\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\nSUMMARY:Umstellung')
        check('ics: YEARLY BYMONTH=3;BYDAY=-1SU', [e['s'] for e in x or []] == [ms(2027, 3, 28, 10)], x)
        x = evs('UID:d\nDTSTART:20261201T080000Z\nRRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261207T235959Z\nSUMMARY:Jeden 2. Tag')
        check('ics: DAILY INTERVAL=2 with UNTIL', [e['s'] for e in x or []] == [ms(2026, 12, d, 8) for d in (1, 3, 5, 7)], x)
        x = evs('UID:wd\nDTSTART:20261130T070000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=5\nSUMMARY:Mo Mi Fr')
        check('ics: WEEKLY BYDAY=MO,WE,FR with COUNT', [e['s'] for e in x or []] == [ms(2026, 11, 30, 7), ms(2026, 12, 2, 7), ms(2026, 12, 4, 7), ms(2026, 12, 7, 7), ms(2026, 12, 9, 7)], x)
        x = evs('UID:wi\nDTSTART:20261130T070000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=4\nSUMMARY:Alle zwei Wochen')
        check('ics: WEEKLY INTERVAL=2 with two days', [e['s'] for e in x or []] == [ms(2026, 11, 30, 7), ms(2026, 12, 3, 7), ms(2026, 12, 14, 7), ms(2026, 12, 17, 7)], x)
        x = evs('UID:ex\nDTSTART;TZID=Europe/Berlin:20261130T090000\nRRULE:FREQ=WEEKLY;COUNT=4\nEXDATE;TZID=Europe/Berlin:20261207T090000,20261214T090000\nSUMMARY:Mit Ausnahmen')
        check('ics: EXDATE with TZID and two values', [e['s'] for e in x or []] == [ms(2026, 11, 30, 8), ms(2026, 12, 21, 8)], x)
        x = evs('UID:ex2\nDTSTART;VALUE=DATE:20261201\nRRULE:FREQ=WEEKLY;COUNT=3\nEXDATE;VALUE=DATE:20261208\nSUMMARY:Ganztags')
        check('ics: EXDATE on all-day events', [e['s'] for e in x or []] == ['2026-12-01', '2026-12-15'], x)
        x = evs('UID:rec1\nDTSTART;TZID=Europe/Berlin:20261201T170000\nDTEND;TZID=Europe/Berlin:20261201T180000\nRRULE:FREQ=WEEKLY;COUNT=3\nSUMMARY:Training',
                'UID:rec1\nRECURRENCE-ID;TZID=Europe/Berlin:20261208T170000\nDTSTART;TZID=Europe/Berlin:20261209T180000\nDTEND;TZID=Europe/Berlin:20261209T190000\nSUMMARY:Training (verlegt)',
                'UID:rec1\nRECURRENCE-ID:20261215T160000Z\nDTSTART:20261215T160000Z\nSTATUS:CANCELLED\nSUMMARY:Training')
        check('ics: RECURRENCE-ID moves one occurrence and cancels another', [(e['s'], e['title']) for e in x or []] == [(ms(2026, 12, 1, 16), 'Training'), (ms(2026, 12, 9, 17), 'Training (verlegt)')], x)
        x = evs('UID:c\nDTSTART;TZID=Europe/Berlin:20261202T090000\nSTATUS:CANCELLED\nSUMMARY:Abgesagt', 'UID:c2\nDTSTART;TZID=Europe/Berlin:20261202T100000\nSTATUS:CONFIRMED\nSUMMARY:Findet statt')
        check('ics: STATUS:CANCELLED is left out', [e['title'] for e in x or []] == ['Findet statt'], x)
        x = evs('UID:t1\nDTSTART;TZID=Mars/Olympus:20261201T090000\nSUMMARY:Unbekannt', 'UID:t2\nDTSTART;TZID=W. Europe Standard Time:20261201T100000\nSUMMARY:Windows',
                'UID:t3\nDTSTART;TZID=America/New_York:20261201T090000\nSUMMARY:New York', 'UID:t4\nDTSTART;TZID="/mozilla.org/20050126_1/Europe/Berlin":20261201T110000\nSUMMARY:Mozilla')
        check('ics: unknown TZID as Europe/Berlin, Windows and prefixed names, America/New_York',
              {e['title']: e['s'] for e in x or []} == {'Unbekannt': ms(2026, 12, 1, 8), 'Windows': ms(2026, 12, 1, 9), 'New York': ms(2026, 12, 1, 14), 'Mozilla': ms(2026, 12, 1, 10)}, x)
        x = evs('UID:fl\nDTSTART:20261202T100000\nSUMMARY:Floating', head='X-WR-TIMEZONE:UTC\r\n')
        x2 = evs('UID:fl\nDTSTART:20261202T100000\nSUMMARY:Floating')
        check('ics: floating times in the calendar\'s X-WR-TIMEZONE, else Europe/Berlin', x and x[0]['s'] == ms(2026, 12, 2, 10) and x2 and x2[0]['s'] == ms(2026, 12, 2, 9), (x, x2))
        x = evs('UID:old\nDTSTART;TZID=Europe/Berlin:20200106T090000\nRRULE:FREQ=WEEKLY\nSUMMARY:Seit 2020', 'UID:past\nDTSTART:20250101T100000Z\nSUMMARY:Lange her')
        lo, hi = ms(2026, 10, 29, 12), ms(2027, 6, 16, 12)
        check('ics: an old weekly series shows only -30 … +200 days, a past one-off nothing', x and 32 <= len(x) <= 34 and all(lo <= e['s'] < hi and e['title'] == 'Seit 2020' for e in x), (len(x or []), (x or [])[:2]))
        r = parse('<html><body>Login</body></html>')
        check('ics: something else than a calendar is refused with a reason', r.get('ok') is False and 'kein Kalender' in str(r.get('reason')), r)
        x = evs('UID:long\nDTSTART;TZID=Europe/Berlin:20261201T090000\nSUMMARY:' + 'ä' * 300 + '\nLOCATION:' + 'b' * 300)
        check('ics: title and place cut to 120 characters', x and len(x[0]['title']) == 120 and len(x[0]['loc']) == 120, x and (len(x[0]['title']), len(x[0]['loc'])))
        many = [f'UID:many{i}\nDTSTART;TZID=Europe/Berlin:20260101T0{i}0000\nDURATION:PT30M\nRRULE:FREQ=DAILY\nSUMMARY:Täglich {i}' for i in range(10)]
        x = evs(*many)
        check('ics: at most 1500 occurrences, the past days are dropped first', isinstance(x, list) and len(x) == 1500 and min(e['s'] for e in x) >= ms(2026, 11, 27, 12), (type(x), len(x or [])))
        big = [f'UID:big{i}\nDTSTART;TZID=Europe/Berlin:20261201T0{i}0000\nRRULE:FREQ=DAILY\nSUMMARY:{"T" * 120}\nLOCATION:{"L" * 120}' for i in range(8)]
        x = evs(*big)
        check('ics: at most about 300 KB of occurrences', isinstance(x, list) and 800 < len(x) < 1500 and len(json.dumps(x, separators=(',', ':'))) <= 300000, (len(x or []), len(json.dumps(x))))
    else:
        skip('linked calendars: the iCalendar reader', 'set DJUU_PUSH_SECRET to run it (stop the push container meanwhile)')

    # ---------------- linked calendars (cal_links, migration 1764100000) ----------------
    LINKS = '/api/collections/cal_links/records'
    gurl = lambda: f'webcal://calendar.google.com/calendar/ical/test-{secrets.token_hex(4)}%40group.calendar.google.com/private-{secrets.token_hex(8)}/basic.ics'
    flt = lambda f: '?perPage=50&filter=' + urllib.request.quote(f)
    s, lw = create(LINKS, A, {'family': FAM, 'member': MA, 'name': 'Arbeit Anna', 'color': '#1C7ED6', 'scope': 'wir', 'set_url': gurl()})
    LW = lw.get('id') if isinstance(lw, dict) else None
    check('cal_links: the owner links a calendar for the whole Wir', s == 200 and lw.get('scope') == 'wir' and lw.get('name') == 'Arbeit Anna' and lw.get('member') == MA, (s, lw))
    check('cal_links: the address is never in the answer, not even for the owner', 'url' not in lw and 'calendar.google' not in json.dumps(lw), lw)
    check('cal_links: read at once on save (a test address: it fails), with a reason for the owner',
          lw.get('status') == 'pending' or (lw.get('status') == 'error' and lw.get('last_error') and lw.get('events') == []), lw)
    s, lm = create(LINKS, A, {'family': FAM, 'member': MA, 'name': 'Nur für mich', 'color': '#D6336C', 'scope': 'me', 'set_url': gurl()})
    LM = lm.get('id') if isinstance(lm, dict) else None
    check('cal_links: … and one only for herself', s == 200 and lm.get('scope') == 'me', (s, lm))
    s, x = call('GET', f'{LINKS}/{LW}', A)
    check('cal_links: the owner reads it back without the address, with the reason', s == 200 and 'url' not in x and 'last_error' in x, (s, x))
    check('cal_links: the address cannot be used in a filter (no guessing it letter by letter)',
          items(LINKS + flt("url~'calendar'"), A) in (None, []) and items(LINKS + flt("url~'calendar'"), B) in (None, []) and items(LINKS + flt("url!=''"), B) in (None, []), '')
    lb = items(LINKS + '?perPage=50', B) or []
    check('cal_links: family member sees the Wir link, not the private one', [x['id'] for x in lb] == [LW], [x.get('name') for x in lb])
    check('cal_links: … without the address and without the owner\'s error text', lb and 'url' not in lb[0] and 'last_error' not in lb[0], lb)
    s, x = call('GET', f'{LINKS}/{LM}', B)
    check('cal_links: … and cannot open the private one by its id', s == 404, (s, x))
    lh = items(LINKS + '?perPage=50', H) or []
    check('cal_links: helper with calendar access sees the Wir link only', [x['id'] for x in lh] == [LW], [x.get('name') for x in lh])
    s, x = create(LINKS, H, {'family': FAM, 'member': MH, 'name': 'Hanna', 'scope': 'wir', 'set_url': gurl()})
    check('cal_links: someone who only views the calendar cannot share a link with the Wir', s in REFUSED, (s, x))
    s, x = create(LINKS, H, {'family': FAM, 'member': MH, 'name': 'Hanna privat', 'scope': 'me', 'set_url': gurl()})
    check('cal_links: … but can link one for themselves', s == 200, (s, x))
    if s == 200: call('DELETE', f"{LINKS}/{x['id']}", H)
    check('cal_links: another Wir and a stranger see nothing', items(LINKS, D) == [] and items(LINKS, X) == [] and call('GET', f'{LINKS}/{LW}', D)[0] == 404, '')
    s, x = create(LINKS, X, {'family': FAM, 'member': MA, 'name': 'Fremd', 'scope': 'me', 'set_url': gurl()})
    s2, x2 = create(LINKS, D, {'family': FAM, 'member': MD, 'name': 'Fremd', 'scope': 'me', 'set_url': gurl()})
    check('cal_links: a stranger or another Wir cannot add links to this Wir', s in REFUSED and s2 in REFUSED, (s, x, s2, x2))
    s, x = create(LINKS, A, {'family': FAM, 'member': MB, 'name': 'Für Ben', 'scope': 'me', 'set_url': gurl()})
    check('cal_links: nobody links a calendar in someone else\'s name', s in REFUSED, (s, x))
    s, x = call('PATCH', f'{LINKS}/{LW}', B, {'name': 'Übernommen'})
    s2, x2 = call('DELETE', f'{LINKS}/{LW}', B)
    check('cal_links: others cannot change or delete it (also an admin\'s family member)', s in REFUSED and s2 in REFUSED, (s, x, s2, x2))
    s, x = call('PATCH', f'{LINKS}/{LW}', A, {'events': [{'s': '2026-12-01', 'e': '2026-12-01', 'allDay': True, 'title': 'Fake', 'loc': ''}]})
    s2, x2 = call('PATCH', f'{LINKS}/{LW}', A, {'status': 'ok'})
    s3, x3 = create(LINKS, A, {'family': FAM, 'member': MA, 'name': 'Fake', 'scope': 'me', 'set_url': gurl(), 'last_ok': '2026-11-01 10:00:00.000Z'})
    check('cal_links: events, status and times are written by the server only', s in REFUSED and s2 in REFUSED and s3 in REFUSED, (s, x, s2, x2, s3, x3))
    bad_urls = ['https://calendar.google.com/url?q=http://172.18.0.1:8090/', 'https://outlook.live.com/owa/redir.aspx?url=x', 'https://p12-caldav.icloud.com/x/../published/2/a', 'http://calendar.google.com/calendar/ical/x/basic.ics', 'https://127.0.0.1/basic.ics', 'https://[::1]/basic.ics', 'https://2130706433/x', 'https://example.com/cal.ics',
                'https://calendar.google.com:8443/calendar/ical/x/basic.ics', 'https://evil@calendar.google.com/x', 'https://calendar.google.com.evil.example/x',
                'webcal://p12-caldav.icloud.com.evil.example/published/2/x', 'https://www.icloud.com/x', 'ftp://calendar.google.com/x', 'https://calendar.google.com\\@evil.example/', 'javascript:alert(1)', '']
    refused = [(u, create(LINKS, A, {'family': FAM, 'member': MA, 'name': 'Böse', 'scope': 'me', 'set_url': u})) for u in bad_urls]
    check('cal_links: http, IP addresses, other hosts, ports, user names and other schemes are refused with a reason',
          all(r[0] == 400 and code(r[1]) == 'cal_url' and r[1].get('message') for _, r in refused), [(u, r[0], code(r[1])) for u, r in refused if not (r[0] == 400 and code(r[1]) == 'cal_url')])
    s, x = create(LINKS, A, {'family': FAM, 'member': MA, 'name': 'Alt', 'scope': 'me', 'url': gurl()})
    check('cal_links: the hidden field itself cannot be written (the address comes as set_url)', s == 400 and code(x) == 'cal_url', (s, x))
    s, x = call('PATCH', f'{LINKS}/{LW}', A, {'set_url': 'https://169.254.169.254/latest/meta-data'})
    check('cal_links: … also when the owner replaces the address', s == 400 and code(x) == 'cal_url', (s, x))
    s, x = call('PATCH', f'{LINKS}/{LW}', A, {'set_url': gurl(), 'name': 'Arbeit Anna (neu) ' + 'x' * 40, 'color': 'red'})
    check('cal_links: the owner replaces the address (name cut to 40, an invalid colour replaced)', s == 200 and 'url' not in x and len(x.get('name', '')) == 40 and x.get('color', '').startswith('#'), (s, x))
    n_links, s = 2, 200
    while s == 200 and n_links < 8:
        s, x = create(LINKS, A, {'family': FAM, 'member': MA, 'name': f'Kalender {n_links + 1}', 'scope': 'me', 'set_url': gurl()})
        if s == 200: n_links += 1
    check('cal_links: at most 5 links per person', n_links == 5 and s == 400 and code(x) == 'limit_reached', (n_links, s, x))
    s, x = create(LINKS, B, {'family': FAM, 'member': MB, 'name': 'Ben', 'scope': 'wir', 'set_url': gurl()})
    check('cal_links: … the cap is per person (another one may still link)', s == 200, (s, x))
    LB = x.get('id') if isinstance(x, dict) else None
    call('POST', '/api/djuu/member', A, {'id': MB, 'perms': {'perm_cal': 'none'}})
    check('cal_links: without calendar access the links of the Wir are not shown (own ones stay readable for the owner)', [x['id'] for x in items(LINKS, B) or []] == [LB], items(LINKS, B))
    call('POST', '/api/djuu/member', A, {'id': MB, 'perms': {'perm_cal': 'edit'}})
    s, txt = call('GET', '/api/djuu/export', B, raw=True)
    try: exl = json.loads(txt)['wir']['collections'].get('cal_links', [])
    except Exception: exl = None
    check('cal_links: the data export carries the links without any address', s == 200 and exl and {x['id'] for x in exl} == {LW, LB} and all('url' not in x for x in exl)
          and 'calendar.google' not in str(txt), (s, str(txt)[:300]))
    if SECRET:
        T = lambda body: call('POST', '/api/djuu/push/cal-links-test', None, body, headers={'X-Djuu-Push': SECRET})
        d1, d2 = today + datetime.timedelta(days=1), today + datetime.timedelta(days=3)
        feed = ics_of(f'UID:x1\nDTSTART;TZID=Europe/Berlin:{d1.strftime("%Y%m%d")}T090000\nDTEND;TZID=Europe/Berlin:{d1.strftime("%Y%m%d")}T100000\nSUMMARY:Teammeeting\nLOCATION:Büro\nDESCRIPTION:vertraulich',
                      f'UID:x2\nDTSTART;VALUE=DATE:{d2.strftime("%Y%m%d")}\nSUMMARY:Dienstreise')
        s, x = T({'id': LW, 'ics': feed, 'now': (today - datetime.timedelta(days=5)).isoformat() + 'T12:00:00Z'})
        check('cal_links: a read stores the occurrences (test route)', s == 200 and x.get('status') == 'ok' and x.get('n') == 2, (s, x))
        lb = items(LINKS + '?perPage=50', B) or []
        ev = [l for l in lb if l['id'] == LW]
        check('cal_links: the Wir sees title, time and place, nothing else', ev and [e['title'] for e in ev[0]['events']] == ['Teammeeting', 'Dienstreise'] and ev[0]['events'][0]['loc'] == 'Büro'
              and 'vertraulich' not in json.dumps(ev) and ev[0]['status'] == 'ok' and ev[0]['last_ok'][:10] == ymd(today - datetime.timedelta(days=5)), ev)
        s, x = T({'id': LW, 'fail': 'Der Kalender war nicht erreichbar. Djuu versucht es in 30 Minuten wieder.'})
        s2, mine = call('GET', f'{LINKS}/{LW}', A)
        s3, other = call('GET', f'{LINKS}/{LW}', B)
        check('cal_links: a failed read keeps the last good occurrences and the time of the last good read', s == 200 and mine.get('status') == 'error' and len(mine.get('events') or []) == 2
              and mine.get('last_ok', '')[:10] == ymd(today - datetime.timedelta(days=5)), mine)
        check('cal_links: … the owner gets the reason, the others do not', mine.get('last_error', '').startswith('Der Kalender war nicht erreichbar') and 'last_error' not in other, (mine, other))
        s, x = T({'refresh': True})
        s2, mine = call('GET', f'{LINKS}/{LW}', A)
        check('cal_links: the 30-minute job reads every link (test addresses fail) and keeps the last good occurrences',
              s == 200 and x.get('n', 0) >= 3 and mine.get('status') == 'error' and len(mine.get('events') or []) == 2, (x, mine))
        s, x = T({'check': 'webcal://p45-caldav.icloud.com/published/2/abc'})
        s2, x2 = T({'check': 'https://outlook.office365.com/owa/calendar/x/y/calendar.ics'})
        s3, x3 = T({'check': 'https://calendar.proton.me/api/calendar/v1/url/x/calendar.ics?CacheKey=y'})
        s4, x4 = T({'check': 'https://outlook.live.com/owa/calendar/x/y/calendar.ics'})
        check('cal_links: iCloud (webcal), Outlook and Proton addresses are accepted', x.get('url') == 'https://p45-caldav.icloud.com/published/2/abc' and x2.get('ok') and x3.get('ok') and x4.get('ok'), (x, x2, x3, x4))
    else:
        skip('cal_links: reading through the test route', 'set DJUU_PUSH_SECRET to run it')
    # a person who leaves takes their links along
    E = mkuser('E')
    s, inv = call('POST', '/api/djuu/invite', A, {'grp': 'family'})
    s, j = call('POST', '/api/djuu/join', E, {'token': inv.get('token'), 'myName': 'Emil'})
    ME_ = j.get('member')
    s, le = create(LINKS, E, {'family': FAM, 'member': ME_, 'name': 'Emil', 'scope': 'wir', 'set_url': gurl()})
    had = items(LINKS + flt(f"member='{ME_}'"), SU)
    s2, x2 = call('POST', '/api/djuu/leave', E)
    check('cal_links: a person who leaves the Wir takes their links along', s == 200 and len(had or []) == 1 and s2 == 200 and items(LINKS + flt(f"member='{ME_}'"), SU) == [], (s, le, had, s2, x2))
    s, x = call('DELETE', f'{LINKS}/{LB}', B)
    check('cal_links: the owner deletes a link', s == 204 and call('GET', f'{LINKS}/{LB}', A)[0] == 404, (s, x))

    # ---------------- Wichtige Kontakte (contacts, migration 1764200000) ----------------
    CT = '/api/collections/contacts/records'
    kita = {'family': FAM, 'name': 'Kita Sonnenschein', 'role': 'kita', 'phone': '040 123456', 'email': 'kita@example.invalid', 'address': 'Weg 1, 20253 Hamburg',
            'note': 'Mo–Fr 7–17 Uhr, Türcode 4711', 'kid': KID, 'sort': 1}
    s, c1 = create(CT, A, kita)
    check('contacts: admin adds the Kita with phone, hours, door code and the child', s == 200 and c1.get('kid') == KID and c1.get('note') == kita['note'], (s, c1))
    s, c2 = create(CT, B, {'family': FAM, 'name': 'Dr. Weiß', 'role': 'arzt', 'phone': '+49 40 999'})
    check('contacts: family member adds the Kinderarzt', s == 200, (s, c2))
    CT1, CT2 = c1.get('id'), c2.get('id')
    s, x = call('PATCH', f'{CT}/{CT1}', B, {'phone': '040 654321'})
    check('contacts: family member changes a contact', s == 200 and x.get('phone') == '040 654321', (s, x))
    l = items(CT, H)
    check('contacts: the helper reads them (a babysitter needs the Kita number)', l is not None and {CT1, CT2} <= {r['id'] for r in l}, l)
    s, x = call('GET', f'{CT}/{CT1}?expand=kid', H)
    check('contacts: … but never the child\'s record through expand', s == 200 and not (x.get('expand') or {}).get('kid'), (s, x))
    s, x = create(CT, H, {'family': FAM, 'name': 'Meine Nummer', 'role': 'other'})
    check('contacts: the helper cannot add one', s in REFUSED, (s, x))
    s, x = call('PATCH', f'{CT}/{CT1}', H, {'phone': '0'})
    check('contacts: … nor change one', s in REFUSED, (s, x))
    s, x = call('DELETE', f'{CT}/{CT2}', H)
    check('contacts: … nor delete one', s in REFUSED, (s, x))
    check('contacts: stranger and other Wir see nothing', items(CT, X) == [] and items(CT, D) == [], '')
    s, x = call('GET', f'{CT}/{CT1}', D)
    check('contacts: other Wir cannot open one by id', s == 404, (s, x))
    s, x = create(CT, D, {'family': FAM, 'name': 'Fremd', 'role': 'other'})
    check('contacts: other Wir cannot write into this Wir', s in REFUSED, (s, x))
    s, x = call('PATCH', f'{CT}/{CT1}', D, {'name': 'X'})
    check('contacts: other Wir cannot change one', s in REFUSED, (s, x))
    s, x = call('PATCH', f'{CT}/{CT1}', A, {'family': FAM2})
    check('contacts: a contact cannot move to another Wir', s in REFUSED, (s, x))
    for bad, why in (({'kid': KID2}, 'the child must be of the same Wir'), ({'kid': MB}, '… and a child, not an adult'), ({'role': 'chef'}, 'unknown role'),
                     ({'name': 'x' * 61}, 'name at most 60'), ({'phone': '1' * 41}, 'phone at most 40'), ({'email': 'kein-mail'}, 'e-mail must look like one'),
                     ({'email': 'a@b.de' + 'x' * 120}, 'e-mail at most 120'), ({'address': 'x' * 161}, 'address at most 160'), ({'note': 'x' * 301}, 'note at most 300'), ({'name': ''}, 'a name is needed')):
        s, x = create(CT, A, {**kita, **bad})
        check(f'contacts: {why}', s in REFUSED, (s, x))
    s, x = call('PATCH', f'{CT}/{CT1}', A, {'kid': KID2})
    check('contacts: the child cannot be changed to another Wir\'s child', s in REFUSED, (s, x))
    s, kid3 = create('/api/collections/members/records', A, {'family': FAM, 'name': 'Ole', 'kind': 'kid', 'birth_ym': '2024'})
    s, c3 = create(CT, A, {'family': FAM, 'name': 'Oma Rita', 'role': 'familie', 'phone': '0171 1', 'kid': kid3.get('id')})
    s2, x = call('DELETE', f"/api/collections/members/records/{kid3.get('id')}", A)
    s3, x3 = call('GET', f"{CT}/{c3.get('id')}", A)
    check('contacts: removing the child keeps the contact, without the child', s2 == 204 and s3 == 200 and x3.get('kid') == '', (s2, s3, x3))
    # deleting the Wir deletes its contacts (the account route deletes the families record: cascade)
    Z = mkuser('Z')
    s, fz = call('POST', '/api/djuu/family', Z, {'myName': 'Zora'})
    s, cz = create(CT, Z, {'family': fz.get('family'), 'name': 'Kita Z', 'role': 'kita'})
    call('DELETE', f"/api/collections/families/records/{fz.get('family')}", SU)
    check('contacts: deleting the Wir deletes its contacts', s == 200 and call('GET', f"{CT}/{cz.get('id')}", SU)[0] == 404, (s, cz))

    # ---------------- Vorsorge (members.checkups, migration 1764200000) ----------------
    tomorrow2 = ymd(datetime.date.today() + datetime.timedelta(days=3))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', A, {'checkups': {'U1': True}})
    check('checkups: not without the explicit consent', s == 400 and code(x) == 'consent_needed', (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', A, {'checkups': {'U1': True}, 'checkups_consent_by': MB})
    check('checkups: the consent only in person (not in another adult\'s name)', s == 403, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', A, {'checkups': {'U1': True, 'U2': '2021-05-12', 'X9': True, 'U3': tomorrow2, 'U4': '2021-02-31', 'U5': 'bald'},
                                                                       'checkups_consent_by': MA, 'checkups_consent_at': '2000-01-01 00:00:00.000Z'})
    check('checkups: admin gives the consent and marks U1 and U2 done; unknown keys, future and impossible days are dropped', s == 200 and x.get('checkups') == {'U1': True, 'U2': '2021-05-12'} and x.get('checkups_consent_by') == MA, (s, x))
    check('checkups: … the server notes the moment of consent itself', s == 200 and str(x.get('checkups_consent_at', '')).startswith(str(datetime.date.today().year)), x.get('checkups_consent_at') if isinstance(x, dict) else x)
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups': {'U1': True, 'U2': '2021-05-12', 'U3': '2021-06-20', 'U7a': True}})
    check('checkups: a family adult writes them (the consent is there)', s == 200 and x.get('checkups') == {'U1': True, 'U2': '2021-05-12', 'U3': '2021-06-20', 'U7a': True}, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'size': '98'})
    check('checkups: a change of the child that leaves them out keeps them', s == 200 and (x.get('checkups') or {}).get('U3') == '2021-06-20' and x.get('checkups_consent_by') == MA, (s, x))
    row = db_row('members', KID, ['checkups'])
    if row is None: skip('checkups are encrypted in the database', 'DJUU_DB not set')
    else: check('checkups are encrypted in the database', str(row[0]).startswith('"enc1:') and '2021-06-20' not in str(row[0]), row)
    s, x = call('GET', f'/api/collections/members/records/{KID}', B)
    check('checkups: the family reads them', s == 200 and (x.get('checkups') or {}).get('U3') == '2021-06-20', (s, x))
    l = items('/api/collections/members/records?perPage=100', H)
    check('checkups: the helper gets no child record, no checkups', l is not None and all(m.get('kind') == 'adult' for m in l) and 'checkups' not in json.dumps([m for m in l if m.get('checkups')]), l)
    s, x = call('GET', f'/api/collections/members/records/{KID}', H)
    check('checkups: the helper cannot open the child by id', s == 404, (s, x))
    s, kk = call('GET', '/api/djuu/kids', H)
    check('checkups: /api/djuu/kids sends the helper name, age and sizes only', s == 200 and kk.get('kids') and all(set(k) == {'id', 'name', 'min', 'max', 'size', 'shoe'} for k in kk['kids']), (s, kk))
    s, x = call('GET', f'{CT}?expand=kid&perPage=50', H)
    hits = [r for r in (x.get('items', []) if isinstance(x, dict) else []) if (r.get('expand') or {}).get('kid')]
    check('checkups: not through expand either (contacts with expand=kid)', s == 200 and not hits and '2021-06-20' not in json.dumps(x), (s, hits))
    s, x = call('GET', f'/api/collections/shop_items/records?expand=added_by,assignee&perPage=200', H)
    check('checkups: … nor through other relations (shop_items expand)', s == 200 and '2021-06-20' not in json.dumps(x), s)
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', H, {'checkups': {'U4': True}})
    check('checkups: the helper cannot write them', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MH}', H, {'checkups': {'U1': True}})
    check('checkups: only on children (not on the own adult record)', s == 400, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', A, {'checkups': {'U1': True}})
    check('checkups: … also not set by an admin on an adult', s == 400, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', D, {'checkups': {'U4': True}})
    check('checkups: other Wir cannot write them', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups': {}})
    check('checkups: emptied again', s == 200 and not x.get('checkups'), (s, x))
    call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups': {'U1': True, 'U3': '2021-06-20'}})
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups_consent_by': ''})
    check('checkups: taking the consent back deletes them', s == 200 and not x.get('checkups') and not x.get('checkups_consent_by') and not x.get('checkups_consent_at'), (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups': {'U1': True}})
    check('checkups: … and without a new consent nothing is written', s == 400 and code(x) == 'consent_needed', (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups': {'U1': True, 'U3': '2021-06-20'}, 'checkups_consent_by': MB})
    check('checkups: a family adult gives the consent in their own name', s == 200 and x.get('checkups_consent_by') == MB and (x.get('checkups') or {}).get('U3') == '2021-06-20', (s, x))

    # export: contacts go out like the other collections; helpers get contacts but never the checkups
    def raw_get(path, token=None):
        for _ in range(6):  # waits out the server's request rate limit (the export's own limit is per person and 20 s)
            req = urllib.request.Request(BASE + path, headers={'Authorization': token} if token else {})
            try:
                with urllib.request.urlopen(req, timeout=60) as r: return r.status, r.read().decode()
            except urllib.error.HTTPError as e:
                st, body = e.code, e.read().decode()
                if st != 429: return st, body
                time.sleep(5.2)
        return st, body
    st, txt = raw_get('/api/djuu/export', B)
    exb = json.loads(txt) if st == 200 else {}
    cts = exb.get('wir', {}).get('collections', {}).get('contacts', [])
    kidrec = [m for m in exb.get('wir', {}).get('collections', {}).get('members', []) if m.get('id') == KID]
    check('export: the family\'s contacts are in it', st == 200 and {CT1, CT2} <= {c['id'] for c in cts}, (st, [c.get('id') for c in cts]))
    check('export: the family gets the child\'s checkups', kidrec and (kidrec[0].get('checkups') or {}).get('U3') == '2021-06-20', kidrec)
    st, txt = raw_get('/api/djuu/export', H)
    exh = json.loads(txt) if st == 200 else {}
    check('export (helper): the contacts, but no checkups', st == 200 and {CT1, CT2} <= {c['id'] for c in exh.get('wir', {}).get('collections', {}).get('contacts', [])}
          and not any(m.get('checkups') for m in exh['wir']['collections'].get('members', [])) and '2021-06-20' not in txt and KID not in json.dumps(exh['wir']['collections'].get('members', [])), (st, txt[:300]))
    st, txt = raw_get('/api/djuu/export', D)
    check('export (other Wir): none of these contacts', st == 200 and 'Kita Sonnenschein' not in txt and CT1 not in txt, st)

    # ---------------- Z1–Z6 (dentist), contacts "zahnarzt" (migration 1764400000) ----------------
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'checkups': {'U1': True, 'U3': '2021-06-20', 'Z1': '2021-12-01', 'Z7': True}})
    check('checkups: Z1 at the dentist is kept, unknown Z7 dropped', s == 200 and x.get('checkups') == {'U1': True, 'U3': '2021-06-20', 'Z1': '2021-12-01'}, (s, x))
    s, x = create(CT, A, {'family': FAM, 'name': 'Zahnarztpraxis Lächeln', 'role': 'zahnarzt', 'phone': '040 999', 'address': 'Osterstraße 1, 20259 Hamburg', 'kid': KID})
    check('contacts: the role "zahnarzt"', s == 200 and x.get('role') == 'zahnarzt', (s, x))

    # ---------------- "Wichtig" (cal_entries.pin) ----------------
    CE = '/api/collections/cal_entries/records'
    call('POST', '/api/djuu/member', A, {'id': MH, 'perms': {'perm_cal': 'none'}})
    in_days = lambda n: ymd(datetime.date.today() + datetime.timedelta(days=n))
    s, p1 = create(CE, A, {'family': FAM, 'kind': 'event', 'title': 'Weihnachtsmarkt', 'date': in_days(5), 'time_from': '15:00', 'who': [MH], 'kids': [KID], 'pin': True, 'added_by': MA})
    check('pin: a single event can be "Wichtig"', s == 200 and p1.get('pin') is True, (s, p1))
    s, p2 = create(CE, A, {'family': FAM, 'kind': 'event', 'title': 'U7 Kinderarzt', 'date': in_days(6), 'who': [MB], 'kids': [KID], 'pin': True, 'added_by': MA})
    s, p3 = create(CE, A, {'family': FAM, 'kind': 'event', 'title': 'Basteln', 'date': in_days(7), 'who': [MH], 'added_by': MA})
    s, pr = create(CE, A, {'family': FAM, 'kind': 'event', 'title': 'Turnen', 'date': in_days(1), 'repeat': 'weekly', 'pin': True, 'added_by': MA})
    check('pin: not on a repeating entry (saved without)', s == 200 and pr.get('pin') is False, (s, pr))
    s, pp = create(CE, A, {'family': FAM, 'kind': 'pickup', 'date': in_days(2), 'who': [MB], 'kids': [KID], 'pin': True, 'added_by': MA})
    check('pin: not on Bringen/Abholen', s == 200 and pp.get('pin') is False, (s, pp))
    seen = [r['id'] for r in (items(CE + '?perPage=200', H) or [])]
    check('pin: a helper without calendar access reads the pinned entry they are named in, nothing else', seen == [p1.get('id')], seen)
    s, x = call('GET', f"{CE}/{p3.get('id')}", H)
    check('pin: … not an entry they are named in without "Wichtig"', s == 404, (s, x))
    s, x = call('PATCH', f"{CE}/{p1.get('id')}", H, {'title': 'Weg'})
    check('pin: … and cannot change it', s in REFUSED, (s, x))
    check('pin: other Wir reads none of them', not [r for r in (items(CE + '?perPage=200', D) or []) if r['id'] in (p1.get('id'), p2.get('id'))], '')
    # reminders of a pinned entry (its own, here 1 hour and 1 week before): to the people named and the admins
    try:
        from zoneinfo import ZoneInfo
        pstart = datetime.datetime.now(ZoneInfo('Europe/Berlin')) + datetime.timedelta(minutes=50)
    except Exception:
        pstart = datetime.datetime.utcnow() + datetime.timedelta(hours=1, minutes=50)
    for k in 'ABH':
        create('/api/collections/push_subs/records', {'A': A, 'B': B, 'H': H}[k], {'user': users[k]['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['cal'], 'lang': 'de'})
    s, p4 = create(CE, A, {'family': FAM, 'kind': 'event', 'title': 'Laternelaufen', 'date': pstart.strftime('%Y-%m-%d'), 'time_from': pstart.strftime('%H:%M'), 'who': [MH], 'pin': True, 'alarm': ['PT1H', 'P1W'], 'added_by': MB})
    check('pin: a third coming one', s == 200 and p4.get('pin') is True, (s, p4))
    s, x = create(CE, A, {'family': FAM, 'kind': 'event', 'title': 'Zu viel', 'date': in_days(9), 'pin': True, 'added_by': MA})
    check('pin: at most 3 coming ones per Wir', s == 400 and code(x) == 'pin_limit', (s, x))
    s, x = call('PATCH', f"{CE}/{p3.get('id')}", A, {'pin': True})
    check('pin: … also when an existing entry gets it', s == 400 and code(x) == 'pin_limit', (s, x))
    s, x = call('PATCH', f"{CE}/{p1.get('id')}", A, {'title': 'Weihnachtsmarkt mit Oma'})
    check('pin: changing a pinned entry is not refused by the limit', s == 200 and x.get('pin') is True, (s, x))
    SECRET = os.environ.get('DJUU_PUSH_SECRET', '')
    if SECRET:
        cq = lambda k: [q for q in (items(f"/api/collections/push_queue/records?perPage=200&filter={urllib.request.quote('user=' + chr(39) + users[k]['id'] + chr(39) + ' && topic=' + chr(39) + 'cal' + chr(39))}", SU) or []) if 'Laternelaufen' in q.get('title', '')]
        s, x = call('POST', '/api/djuu/push/claim', None, {}, headers={'X-Djuu-Push': SECRET})
        qh, qa, qb = cq('H'), cq('A'), cq('B')
        check('pin: one hour before, the helper named gets "Nicht vergessen: …" (no calendar access needed)', s == 200 and len(qh) == 1 and qh[0]['title'] == 'Nicht vergessen: Laternelaufen' and qh[0]['url'] == './#wir', (s, qh))
        check('pin: … the admin too', len(qa) == 1 and qa[0]['url'] == './#wir=cal', qa)
        check('pin: … not the others of the family', qb == [], qb)
        s, x = call('POST', '/api/djuu/push/claim', None, {}, headers={'X-Djuu-Push': SECRET})
        check('pin: … and only once', len(cq('H')) == 1 and len(cq('A')) == 1, (cq('H'), cq('A')))
    else:
        skip('pin: reminders', 'set DJUU_PUSH_SECRET to run them (stop the push container meanwhile)')

    # ---------------- admins are equal, invite as admin, phone, places for helpers, "Wo bist du?" (migration 1764600000) ----------------
    P = mkuser('P')
    s, inv = call('POST', '/api/djuu/invite', A, {'grp': 'family', 'admin': True})
    s2, il = call('GET', '/api/djuu/invites', A)
    check('invite as admin: the list of open invites says so', s == 200 and any(i.get('admin') for i in (il or {}).get('invites', [])), il)
    s, info = call('GET', f"/api/djuu/invite-info/{inv.get('token')}")
    check('invite as admin: the invite page knows it', s == 200 and info.get('admin') is True, info)
    s, j = call('POST', '/api/djuu/join', P, {'token': inv.get('token'), 'myName': 'Paul'})
    MP = j.get('member')
    s, mp = call('GET', f'/api/collections/members/records/{MP}', A)
    check('invite as admin: joins as admin with full access', s == 200 and mp.get('is_admin') and all(mp.get(k) == 'edit' for k in ('perm_shop', 'perm_errands', 'perm_cal', 'perm_saved', 'perm_care')), mp)
    s, inv2 = call('POST', '/api/djuu/invite', A, {'grp': 'helper', 'admin': True})
    s, info = call('GET', f"/api/djuu/invite-info/{inv2.get('token')}")
    check('invite as admin: never for helpers', s == 200 and info.get('admin') is False, info)
    s, x = call('POST', '/api/djuu/member', A, {'id': MP, 'admin': False})
    check('admins are equal: the founder cannot demote another admin', s == 400 and code(x) == 'admin_equal', (s, x))
    s, x = call('POST', '/api/djuu/member', A, {'id': MP, 'until': '2030-01-01'})
    check('… nor change their access', s == 400 and code(x) == 'admin_equal', (s, x))
    s, x = call('POST', '/api/djuu/remove', P, {'id': MA})
    check('… the new admin cannot remove the founder', s == 400 and code(x) == 'admin_equal', (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MP}', A, {'name': 'Peter'})
    check('… nor rename them', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', P, {'work': 'Mo–Fr'})
    check('an admin still changes an adult who is not admin', s == 200 and x.get('work') == 'Mo–Fr', (s, x))
    # the phone number
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', B, {'phone': ' 0176\n123 '})
    check('phone: a person sets their own number, on one line', s == 200 and x.get('phone') == '0176 123', (s, x))
    s, x = call('GET', f'/api/collections/members/records/{MB}', H)
    check('phone: helpers see it', s == 200 and x.get('phone') == '0176 123', (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MB}', H, {'phone': '1'})
    check('phone: … but cannot change it', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{MP}', B, {'phone': '1'})
    check('phone: nor can another family member', s in REFUSED, (s, x))
    s, x = call('PATCH', f'/api/collections/members/records/{KID}', B, {'phone': '040 1'})
    check('phone: children have none', s == 200 and x.get('phone') == '', (s, x))
    # places shared with the helpers too
    PL = '/api/collections/places/records'
    s, p1 = create(PL, B, {'owner': users['B']['id'], 'family': FAM, 'name': 'Kita', 'plz': '20253', 'shared': True, 'helpers': True})
    s, p2 = create(PL, B, {'owner': users['B']['id'], 'family': FAM, 'name': 'Arbeit', 'plz': '20253', 'shared': True})
    s, p3 = create(PL, B, {'owner': users['B']['id'], 'family': '', 'name': 'Privat', 'plz': '20253', 'shared': False, 'helpers': True})
    hp, ap = {p['id'] for p in items(PL + '?perPage=50', H) or []}, {p['id'] for p in items(PL + '?perPage=50', A) or []}
    check('places: helpers see a place shared with them, not one shared with the family only', p1.get('id') in hp and p2.get('id') not in hp, (p1, p2, hp))
    check('places: the family sees both shared places, nobody the private one', {p1.get('id'), p2.get('id')} <= ap and p3.get('id') not in ap and p3.get('id') not in hp, ap)
    s, x = call('GET', f"{PL}/{p1.get('id')}", D)
    check('places: another Wir sees nothing', s == 404, (s, x))
    # the symbol of a place (migration 1764700000): kept, seen by the family, only short lowercase names
    s, x = call('PATCH', f"{PL}/{p1.get('id')}", B, {'icon': 'blocks'})
    check('places: the owner sets a symbol', s == 200 and x.get('icon') == 'blocks', (s, x))
    fam = {p['id']: p for p in items(PL + '?perPage=50', A) or []}
    check('places: the family sees the symbol of a shared place', fam.get(p1.get('id'), {}).get('icon') == 'blocks', fam.get(p1.get('id')))
    s, x = call('PATCH', f"{PL}/{p1.get('id')}", B, {'icon': '<b>x</b>'})
    check('places: a symbol is only a short lowercase name', s == 400, (s, x))
    s, x = call('PATCH', f"{PL}/{p1.get('id')}", B, {'icon': 'a' * 21})
    check('places: a symbol name has at most 20 letters', s == 400, (s, x))
    s, x = call('PATCH', f"{PL}/{p1.get('id')}", A, {'icon': 'house'})
    check('places: nobody else changes the symbol', s in REFUSED, (s, x))
    for pl in (p1, p2, p3): call('DELETE', f"{PL}/{pl.get('id')}", B)
    # "Wo bist du?" as a push message (topic "ask")
    s, x = create('/api/collections/push_subs/records', B, {'user': users['B']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['ask'], 'lang': 'de'})
    check('push: the topic "ask" is accepted', s == 200 and x.get('topics') == ['ask'], (s, x))
    create('/api/collections/push_subs/records', A, {'user': users['A']['id'], 'endpoint': ep(), 'keys': K1, 'topics': ['ask'], 'lang': 'en'})
    aq = lambda k: items(f"/api/collections/push_queue/records?perPage=50&filter={urllib.request.quote('user=' + chr(39) + users[k]['id'] + chr(39) + ' && topic=' + chr(39) + 'ask' + chr(39))}", SU) or []
    s, pg = create('/api/collections/pings/records', A, {'family': FAM, 'from': MA, 'to': MB})
    q = aq('B')
    check('Wo bist du?: the question goes to the person asked', s == 200 and len(q) == 1 and q[0]['title'] == 'Anna fragt: Wo bist du?', q)
    s, x = call('PATCH', f"/api/collections/pings/records/{pg.get('id')}", B, {'lat': 53.55, 'lon': 9.99, 'accuracy': 20, 'answered': '2026-12-04 12:00:00.000Z'})
    q = aq('A')
    check('Wo bist du?: the answer goes back, in English for an English phone', s == 200 and len(q) == 1 and q[0]['title'] == 'Ben sent their location.', q)
    s, pg2 = create('/api/collections/pings/records', B, {'family': FAM, 'from': MB, 'to': MA})
    call('PATCH', f"/api/collections/pings/records/{pg2.get('id')}", A, {'answered': '2026-12-04 12:05:00.000Z'})
    q = aq('B')
    check('Wo bist du?: a "not now" is said too', len(q) == 2 and any(x['title'] == 'Anna möchte den Standort gerade nicht senden.' for x in q), q)
    s, pg3 = create('/api/collections/pings/records', A, {'family': FAM, 'from': MA, 'to': MH})
    check('Wo bist du?: no message for someone without the topic', s == 200 and aq('H') == [], aq('H'))
    s, x = call('POST', '/api/djuu/leave', P)
    check('the second admin leaves; the founder stays the admin', s == 200, (s, x))

    # ---------------- expired helper ----------------
    s, x = call('POST', '/api/djuu/member', A, {'id': MH, 'until': '2020-01-01'})
    check('admin ends the helper\'s access', s == 200, x)
    check('expired helper: no contacts any more', items(CT, H) == [], '')
    check('expired helper: no lists, no entries, no emergency info', items('/api/collections/lists/records', H) == [] and items('/api/collections/shop_items/records', H) == []
          and items('/api/collections/kid_care/records', H) == [], '')
    s, x = create('/api/collections/shop_items/records', H, {'family': FAM, 'name': 'X', 'list': LT})
    check('expired helper cannot add to-dos any more', s in REFUSED, (s, x))
    s, x = call('POST', '/api/djuu/cal-take', H, {'id': EV, 'chg': {k3: {'del': True}}})
    check('expired helper cannot change calendar days', s == 403, (s, x))

    # ---------------- calendar limits (security review 21 Nov 2026) ----------------
    base = start + datetime.timedelta(days=7 * 20)
    many = {ymd(start + datetime.timedelta(days=7 * n)): {'title': f'x{n}'} for n in range(1, 62)}
    s, x = create('/api/collections/cal_entries/records', A, {'family': FAM, 'kind': 'event', 'title': 'Viele', 'date': ymd(start), 'repeat': 'weekly', 'changes': many, 'added_by': MA})
    check('calendar: more than 60 changed days per entry are refused', s == 400 and code(x) == 'limit_reached', (s, x))
    sixty = dict(list(many.items())[:60])
    old_day = ymd(today - datetime.timedelta(days=200))
    s, e60 = create('/api/collections/cal_entries/records', A, {'family': FAM, 'kind': 'event', 'title': 'Sechzig', 'date': ymd(today - datetime.timedelta(days=203)), 'repeat': 'weekly',
                                                                 'changes': {**sixty}, 'overrides': {old_day: MA}, 'added_by': MA})
    check('calendar: 60 changed days are fine; taken-over days long past are dropped', s == 200 and len(e60.get('changes', {})) == 60 and old_day not in (e60.get('overrides') or {}), (s, str(e60)[:200]))
    s, x = call('POST', '/api/djuu/cal-take', A, {'id': e60.get('id'), 'chg': {ymd(start + datetime.timedelta(days=7 * 70)): {'del': True}}})
    check('calendar: cal-take refuses a 61st changed day', s == 400 and code(x) == 'limit_reached', (s, x))
    s, x = call('PATCH', f"/api/collections/cal_entries/records/{e60.get('id')}", A, {'changes': {**sixty, ymd(today - datetime.timedelta(days=196)): {'del': True}}})
    check('calendar: changed days long past are dropped on save (they do not count)', s == 200 and len(x.get('changes', {})) == 60, (s, len((x or {}).get('changes', {}) or {})))
    far = ymd(start + datetime.timedelta(days=7 * 75))  # about 525 days ahead: outside the feed's window
    s, ef = create('/api/collections/cal_entries/records', A, {'family': FAM, 'kind': 'event', 'title': 'Fern', 'date': ymd(start), 'time_from': '09:00', 'repeat': 'weekly',
                                                                'changes': {far: {'title': 'Ganz fern'}, k1: {'title': 'Nah'}}, 'added_by': MA})
    s, feed = call('GET', f"/api/djuu/cal/{ct.get('token')}.ics", raw=True)
    flat = str(feed).replace('\r\n ', '')
    check('feed: changed days only within its window (-60 … +400 days)', 'SUMMARY:Nah' in flat and 'Ganz fern' not in flat, '')

    # reminders: at most 200 entries with an alarm per Wir; the alarm scan stays quick with many changed days
    s, l = call('GET', f"/api/collections/cal_entries/records?perPage=1&filter={urllib.request.quote('alarm:length>0')}", A)
    n_alarm, s, x = (l.get('totalItems', 0) if isinstance(l, dict) else 0), 200, {}
    t0 = time.time()
    while s == 200 and n_alarm < 205:
        d0 = today + datetime.timedelta(days=n_alarm % 7)
        chg = {ymd(d0 + datetime.timedelta(days=7 * n)): {'date': ymd(d0 + datetime.timedelta(days=7 * n)), 'title': 'x', 'from': '10:30'} for n in range(1, 61)}
        s, x = create('/api/collections/cal_entries/records', A, {'family': FAM, 'kind': 'event', 'title': f'Alarm {n_alarm}', 'date': ymd(d0), 'time_from': '10:00', 'repeat': 'weekly',
                                                                  'alarm': 'PT15M', 'changes': chg, 'added_by': MA})
        if s == 200: n_alarm += 1
    check('reminders: at most 200 entries with an alarm per Wir', n_alarm == 200 and s == 400 and code(x) == 'limit_reached', (n_alarm, s, x))
    s, x = call('PATCH', f"/api/collections/cal_entries/records/{EV}", A, {'alarm': 'PT1H'})
    check('reminders: … also when an alarm is added to an existing entry', s == 400 and code(x) == 'limit_reached', (s, x))
    t0 = time.time(); s, feed = call('GET', f"/api/djuu/cal/{ct.get('token')}.ics", raw=True); tf = time.time() - t0
    check('feed: quick with 200 entries of 60 changed days each', s == 200 and tf < 5 and str(feed).count('BEGIN:VEVENT') <= 3600, (s, round(tf, 2), str(feed).count('BEGIN:VEVENT')))
    SECRET = os.environ.get('DJUU_PUSH_SECRET', '')
    if SECRET:
        t0 = time.time(); s, x = call('POST', '/api/djuu/push/claim', None, {}, headers={'X-Djuu-Push': SECRET}); tc = time.time() - t0
        check('push: the alarm scan stays under a second with 200 such entries', s == 200 and tc < 1.0, (s, round(tc, 2)))
    else:
        skip('push: alarm scan time', 'set DJUU_PUSH_SECRET to run it (stop the push container meanwhile)')

    # ---------------- limit ----------------
    n, s = len(items('/api/collections/lists/records?perPage=200', A) or []), 200
    while s == 200 and n < 60:
        s, x = create('/api/collections/lists/records', A, {'family': FAM, 'name': f'L{n}', 'kind': 'todo'})
        n += 1
    check('at most 50 lists per Wir', s == 400 and code(x) == 'limit_reached' and n == 51, (n, s, x))
    s, x = call('DELETE', f'/api/collections/kid_care/records/{CARE}', A)
    check('admin deletes the emergency info', s == 204, (s, x))
finally:
    for fam in families:
        call('DELETE', f'/api/collections/families/records/{fam}', SU)
    for u in users.values():
        if u.get('id'): call('DELETE', f"/api/collections/users/records/{u['id']}", SU)

print(f'\n{sum(results)} of {len(results)} checks passed' + (f', {len(skipped)} skipped' if skipped else ''))
sys.exit(0 if all(results) else 1)
