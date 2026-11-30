"""Down/up check of the newest migration (1764500000_djuu_alarms) on a COPY of a pb_data folder.
Run: python test_migration.py <pocketbase binary> <pb_data folder>   (the folder itself is never changed)
Checks: up turns cal_entries.alarm into a list of up to 3 (an old single value becomes a list of one), down goes back to
one value of the old three. (Earlier checks are in git history: 1764400000 in 85f4b53, 1764300000 in 681529a.)"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

PB, SRC = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = '1764500000_djuu_alarms.js'
results = []


def check(name, ok, info=''):
    results.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if not ok and info else ''))


tmp = tempfile.mkdtemp(prefix='djuu-mig-')
D = os.path.join(tmp, 'pb_data')
shutil.copytree(SRC, D)
args = ['--dir=' + D, '--migrationsDir=' + os.path.join(HERE, 'pb_migrations'), '--hooksDir=' + os.path.join(HERE, 'pb_hooks')]


def db():
    return sqlite3.connect(os.path.join(D, 'data.db'))


def state():
    c = db()
    try:
        applied = {r[0] for r in c.execute('select file from _migrations')}
        fields = json.loads(c.execute("select fields from _collections where name = 'cal_entries'").fetchone()[0])
        f = next(x for x in fields if x.get('name') == 'alarm')
        row = c.execute("select alarm from cal_entries where id = 'almtest00000001'").fetchone()
        return NAME in applied, f.get('maxSelect'), len(f.get('values') or []), row[0] if row else None
    finally:
        c.close()


try:
    # an entry with an old single value, written before the migration runs
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    r = subprocess.run([PB, 'migrate', 'down', '1', *args], input='y\n', capture_output=True, text=True, timeout=120)
    c = db()
    fam = c.execute('select id from families limit 1').fetchone()[0]
    c.execute("insert into cal_entries (id, family, kind, title, date, alarm) values ('almtest00000001', ?, 'event', 'Alt', '2026-12-01', 'PT1H')", (fam,))
    c.commit(); c.close()
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    applied, mx, nv, val = state()
    check('up: alarm takes up to 3 of 10 values', r.returncode == 0 and applied and mx == 3 and nv == 10, (r.returncode, applied, mx, nv, r.stderr[-300:]))
    check('up: an old single value becomes a list of one', val is not None and json.loads(val) == ['PT1H'], val)
    c = db(); c.execute("update cal_entries set alarm = ? where id = 'almtest00000001'", (json.dumps(['PT5M', 'P1D', 'P1W']),)); c.commit(); c.close()
    r = subprocess.run([PB, 'migrate', 'down', '1', *args], input='y\n', capture_output=True, text=True, timeout=120)
    applied, mx, nv, val = state()
    check('down: one value of the old three, the first old one kept', r.returncode == 0 and not applied and mx == 1 and nv == 3 and val in ('P1D', '["P1D"]'), (r.returncode, applied, mx, nv, val, (r.stdout + r.stderr)[-300:]))
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    applied, mx, nv, val = state()
    check('up again', r.returncode == 0 and applied and mx == 3 and json.loads(val) == ['P1D'], (r.returncode, applied, mx, val))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'\n{sum(results)} of {len(results)} checks passed')
sys.exit(0 if all(results) else 1)
