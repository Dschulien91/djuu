"""Down/up check of the newest migration (1764400000_djuu_pins_dentist) on a COPY of a pb_data folder.
Run: python test_migration.py <pocketbase binary> <pb_data folder>   (the folder itself is never changed)
Checks: down removes cal_entries.pin and the contacts role "zahnarzt" (the entries stay), up brings both back.
(The check of 1764300000_djuu_health_seal, encryption up and down, is in git history: commit 681529a.)"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

PB, SRC = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = '1764400000_djuu_pins_dentist.js'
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
        cols = {r[1] for r in c.execute('pragma table_info(cal_entries)')}
        applied = {r[0] for r in c.execute('select file from _migrations')}
        n = c.execute('select count(*) from cal_entries').fetchone()[0]
        fields = json.loads(c.execute("select fields from _collections where name = 'contacts'").fetchone()[0])
        roles = next((f.get('values') for f in fields if f.get('name') == 'role'), [])
        rule = c.execute("select listRule from _collections where name = 'cal_entries'").fetchone()[0] or ''
        return 'pin' in cols, 'zahnarzt' in roles, NAME in applied, n, 'pin = true' in rule
    finally:
        c.close()


try:
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    pin, zahn, applied, n0, rule = state()
    check('up: cal_entries.pin, the role "zahnarzt", the rule for named helpers', r.returncode == 0 and pin and zahn and applied and rule, (r.returncode, pin, zahn, applied, rule, r.stderr[-300:]))
    r = subprocess.run([PB, 'migrate', 'down', '1', *args], input='y\n', capture_output=True, text=True, timeout=120)
    pin, zahn, applied, n1, rule = state()
    check('down: all three gone, the migration is no longer applied', r.returncode == 0 and not pin and not zahn and not applied and not rule, (r.returncode, pin, zahn, applied, rule, (r.stdout + r.stderr)[-300:]))
    check('down: the calendar entries stay', n1 == n0, (n0, n1))
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    pin, zahn, applied, n2, rule = state()
    check('up again: back', r.returncode == 0 and pin and zahn and applied and rule and n2 == n0, (r.returncode, pin, zahn, applied, r.stderr[-300:]))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'\n{sum(results)} of {len(results)} checks passed')
sys.exit(0 if all(results) else 1)
