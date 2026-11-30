"""Down/up check of the newest migration (1764300000_djuu_health_seal) on a COPY of a pb_data folder.
Run: python test_migration.py <pocketbase binary> <pb_data folder>   (the folder itself is never changed)
With DJUU_DATA_KEY set: up encrypts the health fields (kid_care, members.checkups), down decrypts them again.
Checks: down removes members.checkups_consent_by/_at (the people stay), up brings them back."""
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile

PB, SRC = sys.argv[1], sys.argv[2]
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = '1764300000_djuu_health_seal.js'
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
        vals = [str(r[0]) for r in c.execute("select allergies from kid_care where allergies != ''")] if 'kid_care' in tables else []
        sealed = sum(v.startswith('enc1:') for v in vals)
        return 'checkups_consent_at' in cols, 'checkups_consent_by' in cols, NAME in applied, n_members, sealed, len(vals)
    finally:
        c.close()


try:
    key = len(os.environ.get('DJUU_DATA_KEY', '')) == 32
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    has_c, has_k, applied, n0, sealed, nv = state()
    check('up: members.checkups_consent_by and _at exist', r.returncode == 0 and has_c and has_k and applied, (r.returncode, has_c, has_k, applied, r.stderr[-300:]))
    if key: check(f'up: the emergency info is encrypted ({sealed} of {nv})', sealed == nv, (sealed, nv))
    r = subprocess.run([PB, 'migrate', 'down', '1', *args], input='y\n', capture_output=True, text=True, timeout=120)
    has_c, has_k, applied, n1, sealed, nv = state()
    check('down: the consent fields are gone, the migration is no longer applied', r.returncode == 0 and not has_c and not has_k and not applied,
          (r.returncode, has_c, has_k, applied, (r.stdout + r.stderr)[-300:]))
    check('down: the people stay', n1 == n0, (n0, n1))
    if key: check(f'down: the emergency info is plain again ({nv} values)', sealed == 0, (sealed, nv))
    r = subprocess.run([PB, 'migrate', 'up', *args], capture_output=True, text=True, timeout=120)
    has_c, has_k, applied, n2, sealed, nv = state()
    check('up again: the fields are back', r.returncode == 0 and has_c and has_k and applied and n2 == n0, (r.returncode, has_c, has_k, applied, r.stderr[-300:]))
    if key: check('up again: encrypted again', sealed == nv, (sealed, nv))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f'\n{sum(results)} of {len(results)} checks passed')
sys.exit(0 if all(results) else 1)
