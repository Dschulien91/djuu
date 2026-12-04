"""Down/up check of the newest migration (1764600000_djuu_parity) on a COPY of a pb_data folder.
Run: python test_migration.py <pocketbase binary> <pb_data folder>   (the folder itself is never changed)
Checks: up adds invites.admin, members.phone, places.helpers and the new rules (admins are equal; helpers see places shared
with them), down removes them and brings back the founder rule and the old places rule; up again works.
(Earlier checks are in git history: 1764500000 in 0b5842d, 1764400000 in 85f4b53, 1764300000 in 681529a.)"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

PB, SRC = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = '1764600000_djuu_parity.js'
results = []


def check(name, ok, info=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if not ok and info else ''))


tmp = tempfile.mkdtemp(prefix='djuu-mig-')
D = os.path.join(tmp, 'pb_data')
shutil.copytree(SRC, D)
args = ['--dir=' + D, '--migrationsDir=' + os.path.join(HERE, 'pb_migrations'), '--hooksDir=' + os.path.join(HERE, 'pb_hooks')]


def state():
    c = sqlite3.connect(os.path.join(D, 'data.db'))
    try:
        applied = NAME in {r[0] for r in c.execute('select file from _migrations')}
        col = {n: (json.loads(f), rules) for n, f, *rules in c.execute("select name, fields, listRule, updateRule from _collections where name in ('invites', 'members', 'places')")}
        has = lambda coll, field: any(x.get('name') == field for x in col[coll][0])
        return {'applied': applied, 'admin': has('invites', 'admin'), 'phone': has('members', 'phone'), 'helpers': has('places', 'helpers'),
                'members_rule': col['members'][1][1] or '', 'places_rule': col['places'][1][0] or ''}
    finally:
        c.close()


def run(*a):
    return subprocess.run([PB, 'migrate', *a, *args], input='y\n', capture_output=True, text=True, timeout=120)


try:
    r = run('up')
    st = state()
    check('up: invites.admin, members.phone, places.helpers', r.returncode == 0 and st['applied'] and st['admin'] and st['phone'] and st['helpers'], (r.returncode, st, r.stderr[-300:]))
    check('up: admins are equal (no founder rule, every admin keeps their own record)', 'is_admin = false || id = @request.auth.member.id' in st['members_rule'] and 'family.founder' not in st['members_rule'], st['members_rule'][-200:])
    check('up: helpers see a place only when it is shared with them', 'helpers = true' in st['places_rule'], st['places_rule'])
    r = run('down', '1')
    st = state()
    check('down: the fields are gone', r.returncode == 0 and not st['applied'] and not st['admin'] and not st['phone'] and not st['helpers'], (r.returncode, st, (r.stdout + r.stderr)[-300:]))
    check('down: the founder rule and the old places rule are back', 'family.founder' in st['members_rule'] and 'helpers' not in st['places_rule'] and "grp != 'helper')" in st['places_rule'], (st['members_rule'][-200:], st['places_rule']))
    r = run('up')
    st = state()
    check('up again', r.returncode == 0 and st['applied'] and st['phone'] and st['helpers'] and st['admin'], (r.returncode, st))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'\n{sum(results)} of {len(results)} checks passed')
sys.exit(0 if all(results) else 1)
