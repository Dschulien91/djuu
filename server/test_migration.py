"""Down/up check of the newest migration (1764700000_djuu_place_icon) on a COPY of a pb_data folder.
Run: python test_migration.py <pocketbase binary> <pb_data folder>   (the folder itself is never changed)
Checks: up adds places.icon (max 20, lowercase only), down removes it and leaves the rest of places alone; up again works.
(Earlier checks are in git history: 1764600000 in 148497a, 1764500000 in 0b5842d, 1764400000 in 85f4b53, 1764300000 in 681529a.)"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

PB, SRC = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = '1764700000_djuu_place_icon.js'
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
        fields = json.loads(c.execute("select fields from _collections where name = 'places'").fetchone()[0])
        icon = next((x for x in fields if x.get('name') == 'icon'), None)
        return {'applied': applied, 'icon': icon, 'helpers': any(x.get('name') == 'helpers' for x in fields), 'n': len(fields)}
    finally:
        c.close()


def run(*a):
    return subprocess.run([PB, 'migrate', *a, *args], input='y\n', capture_output=True, text=True, timeout=120)


try:
    r = run('up')
    st = state()
    check('up: places.icon (max 20, lowercase only)', r.returncode == 0 and st['applied'] and st['icon'] and st['icon'].get('max') == 20 and st['icon'].get('pattern') == '^[a-z]*$', (r.returncode, st, r.stderr[-300:]))
    n_up = st['n']
    r = run('down', '1')
    st = state()
    check('down: the field is gone, the rest of places stays', r.returncode == 0 and not st['applied'] and not st['icon'] and st['helpers'] and st['n'] == n_up - 1, (r.returncode, st, (r.stdout + r.stderr)[-300:]))
    r = run('up')
    st = state()
    check('up again', r.returncode == 0 and st['applied'] and st['icon'], (r.returncode, st))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'\n{sum(results)} of {len(results)} checks passed')
sys.exit(0 if all(results) else 1)
