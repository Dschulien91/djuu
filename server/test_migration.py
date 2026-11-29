"""Down/up check of the newest migration (1764200000_djuu_contacts_checkups) on a COPY of a pb_data folder.
Run: python test_migration.py <pocketbase binary> <pb_data folder>   (the folder itself is never changed)
Checks: down removes the contacts table and members.checkups (records of other collections stay), up brings both back."""
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

PB, SRC = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = '1764200000_djuu_contacts_checkups.js'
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
        tables = {r[0] for r in c.execute("select name from sqlite_master where type='table'")}
        cols = {r[1] for r in c.execute('pragma table_info(members)')}
        applied = {r[0] for r in c.execute('select file from _migrations')}
        n_members = c.execute('select count(*) from members').fetchone()[0]
        return 'contacts' in tables, 'checkups' in cols, NAME in applied, n_members
    finally:
        c.close()


try:
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    has_c, has_k, applied, n0 = state()
    check('up: contacts table and members.checkups exist', r.returncode == 0 and has_c and has_k and applied, (r.returncode, has_c, has_k, applied, r.stderr[-300:]))
    r = subprocess.run([PB, 'migrate', 'down', '1', *args], input='y\n', capture_output=True, text=True, timeout=120)
    has_c, has_k, applied, n1 = state()
    check('down: contacts table and members.checkups are gone, the migration is no longer applied', r.returncode == 0 and not has_c and not has_k and not applied,
          (r.returncode, has_c, has_k, applied, (r.stdout + r.stderr)[-300:]))
    check('down: the people stay', n1 == n0, (n0, n1))
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    has_c, has_k, applied, n2 = state()
    check('up again: both are back', r.returncode == 0 and has_c and has_k and applied and n2 == n0, (r.returncode, has_c, has_k, applied, r.stderr[-300:]))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'\n{sum(results)} of {len(results)} checks passed')
sys.exit(0 if all(results) else 1)
