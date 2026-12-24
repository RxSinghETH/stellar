"""Tests the tests: plants one bug at a time in a copy of the contract and checks that the suite notices.

The random sequences are switched off here, so every bug must be caught by a fixed test and not by luck.

Run: python3 tools/plant_bugs.py. Run the tests once first, then this takes about a minute. Never touches the real source.
"""
import concurrent.futures as cf
import os
import subprocess
import sys
import tempfile
from pathlib import Path

SOURCE = Path(__file__).resolve().parent.parent / "contracts"
WORKERS = min(5, os.cpu_count() or 1)

# (file, code to replace, what to put there, what is wrong now)
BUGS = [
    ('lib.rs','reserve.lock(side, want)?;','let _ = reserve.lock(side, want);','ignore missing cover'),
    ('lib.rs','batch.remainder = (batch.sum(batch.short) - brought).max(0);','batch.remainder = batch.sum(batch.short) - brought;','allow negative remainder'),
    ('lib.rs','reserve.credit(short, brought + batch.remainder - batch.sum(short));','','lose rounding dust'),
    ('lib.rs','if elapsed >= config.auction_secs {','if elapsed > config.auction_secs {','auction one second too long'),
    ('lib.rs','if receive < min_receive {','if receive <= min_receive {','min_receive off by one'),
    ('lib.rs','reserve.spend_locked(batch.short, batch.remainder);','reserve.unlock(batch.short, batch.remainder);','reserve delivers for free'),
    ('lib.rs','timestamp() + config.lead) / config.period','timestamp()) / config.period','no order cut-off before the price'),
    ('lib.rs','if now < label {','if now + 60 < label {','clear before the label'),
    ('lib.rs','= price.filter(calm) else','= price else','no circuit breaker'),
    ('lib.rs','order.owner.require_auth();\n        if to ==','if to ==','anyone can redirect'),
    ('math.rs','(a + b - 1) / b','a / b','round down'),
    ('math.rs','cost(side, want, p, spread_ppm) + 2','cost(side, want, p, spread_ppm)','bound without slack'),
    ('oracle.rs','&& p.timestamp == label','','accept any label'),
    ('oracle.rs','now - p.timestamp <= 2 * config.period','true','accept stale price'),
]


def plant(worker, folder):
    """Runs every WORKERS-th bug in its own copy of the contracts."""
    copy = Path(folder) / str(worker)
    # A cheap copy that shares disk blocks where it can. It keeps the build and its file times, so that Cargo compiles
    # only the planted bug.
    how = ["-c"] if sys.platform == "darwin" else ["--reflink=auto"]
    subprocess.run(["cp", *how, "-pR", SOURCE, copy], check=True)
    results = []
    for file, code, broken, name in BUGS[worker::WORKERS]:
        path = copy / "midfix/src" / file
        original = path.read_text()
        if original.count(code) == 0:
            results.append((name, "NOT PLANTED: the code to break has changed"))
            continue
        path.write_text(original.replace(code, broken, 1))
        run = subprocess.run(["cargo", "test", "-p", "midfix"], cwd=copy, capture_output=True, text=True,
                             env=dict(os.environ, SEQUENCES="1"))
        failed = [line.split()[1].removeprefix("test::") for line in run.stdout.splitlines()
                  if line.startswith("test ") and line.endswith("FAILED")]
        if failed:
            results.append((name, f"caught by {failed[0]}" + (f" and {len(failed) - 1} more" if failed[1:] else "")))
        else:
            results.append((name, "NOT CAUGHT" if run.returncode == 0 else "NOT PLANTED: does not compile"))
        path.write_text(original)
    return results


# "python3 tools/plant_bugs.py 2/3" runs the second third of the list, so that CI can share the work between machines.
part, parts = map(int, sys.argv[1].split("/")) if len(sys.argv) > 1 else (1, 1)
BUGS = BUGS[part - 1 :: parts]

with tempfile.TemporaryDirectory() as folder, cf.ThreadPoolExecutor(WORKERS) as pool:
    results = [r for part in pool.map(lambda w: plant(w, folder), range(WORKERS)) for r in part]
for name, result in results:
    print(f"{name:36s} {result}")
caught = sum(result.startswith("caught") for _, result in results)
print(f"{caught} of {len(BUGS)} planted bugs caught")
sys.exit(caught != len(BUGS))
