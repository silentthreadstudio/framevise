"""Takes turns between commands and times them. framevise python fair.py 12 "near=curl -s -o /dev/null https://a" "far=curl -s -o /dev/null https://b"
Prints middle, smallest, largest; writes fair.json with every try. The first round is a warm-up and does not count. Asks nobody: get a yes before you run it."""
import datetime, json, platform, statistics as st, subprocess as sp, sys, time
def main(n, jobs):
    if len(jobs) < 1 or any('=' not in j for j in jobs): sys.exit(__doc__)
    jobs = [j.split('=', 1) for j in jobs]; times = {k: [] for k, _ in jobs}; bad = {k: 0 for k, _ in jobs}
    for i in range(n + 1):
        for k, c in (jobs if i % 2 else jobs[::-1]):  # change who goes first
            a = time.perf_counter()
            try: ok = sp.run(c, shell=True, stdout=sp.DEVNULL, stderr=sp.DEVNULL, timeout=120).returncode == 0
            except sp.TimeoutExpired: ok = False
            if i == 0: continue
            if ok: times[k].append(time.perf_counter() - a)
            else: bad[k] += 1
        time.sleep(.3)
    for k, _ in jobs:
        t = times[k]; print(f'{k:12}' + (f' middle {st.median(t):.3f} s   smallest {min(t):.3f}   largest {max(t):.3f}   tries {len(t)}' if t else ' no good try') + (f'   failed {bad[k]}' if bad[k] else ''))
    json.dump({'when': datetime.datetime.now().astimezone().isoformat(timespec='seconds'), 'system': platform.platform(), 'commands': dict(jobs), 'seconds': times, 'failed': bad}, open('fair.json', 'w'), indent=1)
if __name__ == '__main__':
    if len(sys.argv) < 3: sys.exit(__doc__)
    main(int(sys.argv[1]), sys.argv[2:])
