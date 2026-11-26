"""Naive eviction of old working records (the user, 2026-11-26; @epic.V3, Records and commands).

Deletes, without judging worth: every comment on done and tombstone Tasks; comments older than the horizon on open
Tasks, except user decision and deferral tags; V3.log notes older than the horizon, replaced by one pointer note.
Proposals, unlinked proposal folders and old pages are deleted with --files (git rm); a file a live record still
links is restored by hand after `wk check` names the dangling link. Run with --write to change files; default is a dry run.
"""

import datetime
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
TASKS = ROOT / "wiki/tasks/V3"
PROPOSALS = ROOT / "wiki/plans/flow/references/proposals"
PAGES = ROOT / "wiki/plans/flow/references/pages"
HORIZON_DAYS = 3
KEEP_TAGS = ("[decided: user", "[deferred: user")

write = "--write" in sys.argv
now = datetime.datetime.now(datetime.timezone.utc)
cutoff = now - datetime.timedelta(days=HORIZON_DAYS)
head = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip()


def stamp(text):
    return datetime.datetime.strptime(text.strip(), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc)


def evict_task_file(path):
    lines = path.read_text().split("\n")
    out, status, dropped, kept = [], None, 0, 0
    i = 0
    while i < len(lines):
        line = lines[i]
        if re.fullmatch(r"    T\d+", line):
            status = None
            j = i + 1
            while j < len(lines) and not re.fullmatch(r"    T\d+", lines[j]):
                m = re.match(r"        status\s+(\S+)", lines[j])
                if m:
                    status = m.group(1)
                    break
                j += 1
        m = re.match(r"        comment\s+(\S+)$", line)
        if m:
            j = i + 1
            while j < len(lines) and (lines[j].startswith("            ") or lines[j] == ""):
                if lines[j] == "" and (j + 1 >= len(lines) or not lines[j + 1].startswith("            ")):
                    break
                j += 1
            body = "\n".join(lines[i + 1 : j])
            closed = status in ("done", "tombstone")
            old = stamp(m.group(1)) < cutoff
            keep = not closed and (not old or any(t in body for t in KEEP_TAGS))
            if keep:
                out.extend(lines[i:j])
                kept += 1
            else:
                dropped += 1
            i = j
            continue
        out.append(line)
        i += 1
    if write and dropped:
        path.write_text("\n".join(out))
    return dropped, kept


def evict_log(path):
    text = path.read_text()
    parts = re.split(r"(?m)^(?=note \d{4}-\d\d-\d\dT)", text)
    preamble, notes = parts[0], parts[1:]
    keep = [n for n in notes if stamp(n.split("\n", 1)[0][5:]) >= cutoff]
    dropped = len(notes) - len(keep)
    if write and dropped:
        pointer = (
            f"note {now.strftime('%Y-%m-%dT%H:%M:%SZ')}\n"
            f"    Evicted {dropped} notes older than {cutoff.date()} (naive eviction, the user, 2026-11-26); commit\n"
            f"    {head} holds them.\n\n"
        )
        path.write_text(preamble + "".join(keep).rstrip("\n") + "\n\n" + pointer.rstrip("\n") + "\n")
    return dropped, len(keep)


def files_to_delete():
    gone = []
    for p in sorted(PROPOSALS.glob("*.md")):
        head_lines = p.read_text().split("\n", 6)[:6]
        if any(re.match(r"status (merged|rejected|superseded)\b", h) for h in head_lines):
            gone.append(p)
    for d in sorted(x for x in PROPOSALS.iterdir() if x.is_dir()):
        linked = subprocess.run(
            ["rg", "-l", "--glob", "!wiki/plans/flow/references/proposals/**", f"proposals/{d.name}", "wiki", "packages"],
            cwd=ROOT, capture_output=True, text=True,
        ).stdout.strip()
        if not linked:
            gone.append(d)
    def created(page):
        out = subprocess.run(
            ["git", "log", "--diff-filter=A", "--format=%ct", "--", str(page)],
            cwd=ROOT, capture_output=True, text=True,
        ).stdout.split()
        return int(out[-1]) if out else int(now.timestamp())  # the first add, not a later restore

    pages = sorted(PAGES.glob("*.md"), key=created)
    gone.extend(p for p in pages[:-2] if created(p) < cutoff.timestamp())  # recent pages may be unread
    return gone


total = 0
for f in sorted(TASKS.glob("*.task")):
    d, k = evict_task_file(f)
    total += d
    print(f"{f.name}: {d} comments evicted, {k} kept")
d, k = evict_log(TASKS / "V3.log")
print(f"V3.log: {d} notes evicted, {k} kept")
if "--files" in sys.argv:
    for p in files_to_delete():
        print("delete", p.relative_to(ROOT))
        if write:
            subprocess.run(["git", "-C", str(ROOT), "rm", "-rqf", "--", str(p)], check=True)
print("written" if write else "dry run")
