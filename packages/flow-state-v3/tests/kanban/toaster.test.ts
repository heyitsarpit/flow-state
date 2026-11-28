import { Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { toaster } from "../../fixtures/kanban/ui-app.ts";
import { Workspaces } from "../../fixtures/kanban/server/workspace.ts";
import {
  BURST,
  toasterStoriesFirst,
  toasterStoriesRest,
} from "../../fixtures/kanban/stories/toaster-load.ts";
import { type Cut, evidenceOf, type StoryRun, turnsOf } from "../../src/host/testing/index.ts";
import { Preferences } from "../../fixtures/kanban/machines/preferences.ts";
import { Toaster } from "../../fixtures/kanban/machines/toaster.ts";
import { sweptClean } from "../fragments.ts";
import { played } from "../rules/played.ts";
import { timersOf } from "../timers.ts";
import { Evidence } from "../../src/host/internals.ts";

// The kanban toaster: a shared actor listing toasts, each placed as a `Toast` copy, one keyed
// `expire` timer per toast held by named reasons. Expected results: Schedules R8 (timers are
// independent), R11 (starts, stops and steps; a re-armed key inherits nothing), R12 (a firing
// names its arming; equal deadlines by key text, each its own turn; a denied send is the
// machine's answer), Changes R19 (an emit goes out with the turn that shows it), the toaster
// decisions (restartOn selects a toast's title and kind; keys leave out loading toasts; a shared
// toaster's visible count is context), and the toast scenarios the catalog maps.

const S = { ...toasterStoriesFirst, ...toasterStoriesRest };

// A cut without the toaster fails the test.
const memoryAt = (cut: Cut) => {
  const snapshot = cut.read(toaster);

  if (snapshot === undefined) throw new Error("the toaster has no snapshot at this cut");

  return snapshot.memory;
};

const ids = (cut: Cut) => memoryAt(cut).toasts.map((t) => t.id);

const expireAt = (cut: Cut) => {
  const timers = timersOf(cut.read(toaster));

  return Predicate.hasProperty(timers, "expire") ? timers.expire : [];
};

// How many toasts count down at a cut: timers due, not held.
const counting = (cut: Cut) => {
  const list = expireAt(cut);

  return Array.isArray(list)
    ? Array.from<unknown>(list).filter((t) => Predicate.hasProperty(t, "dueAt")).length
    : 0;
};

const issuesAt = (cut: Cut) =>
  (cut.read(toaster)?.issues ?? []).map(
    (i) => `${String(i.path.at(-1))} ${String(i.details["slot"])}`,
  );

const due = (id: string, dueAt: number) => ({ key: { id }, dueAt });

const held = (id: string, left: number, pausedBy: ReadonlyArray<string>) => ({
  key: { id },
  left,
  pausedBy,
});

// Schedules I5: each toast's timer fires at most once per arming, so a toast shown once is closed
// by its timer at most once between its Shown and the next Shown of its id.
const firedTwice = (run: StoryRun) => {
  const emitted = run.evidence.flatMap((e) =>
    Evidence.$is("Emitted")(e) && Predicate.hasProperty(e.payload, "id")
      ? [{ name: e.name, id: String(e.payload.id) }]
      : [],
  );

  const open = new Map<string, number>();

  return emitted.flatMap(({ name, id }) => {
    if (name === "Shown") open.set(id, 0);

    if (name !== "Dismissed") return [];
    const closes = (open.get(id) ?? 0) + 1;
    open.set(id, closes);

    return closes > 1 ? [`${id} closed twice`] : [];
  });
};

describe("the toaster's queue", () => {
  it("toasts list newest first; an id shown again changes in place and is not announced again; a close reports its reason and moves focus; close all reports each; an update of a closed toast is refused", async () => {
    const run = await played(S.toasterQueue);

    expect(ids(run.checkpoints.three)).toEqual(["c", "b", "a"]);
    expect(memoryAt(run.checkpoints["b again"]).toasts).toEqual([
      expect.objectContaining({ id: "c" }),
      { id: "b", title: "b again", description: "now", kind: "success", lasts: 1000, card: null },
      expect.objectContaining({ id: "a" }),
    ]);
    expect(ids(run.checkpoints.closed)).toEqual([]);
    expect(evidenceOf(run, Toaster.E.Update).filter(Evidence.$is("Denied"))).toHaveLength(1);
  });

  it("a toast with no length of its own shows for the member's length; an error is announced at once; a loading toast stays until updated, then counts from the update", async () => {
    const run = await played(S.toasterUsual);

    expect(expireAt(run.checkpoints.showing)).toEqual([due("saved", 5000)]);
    expect(ids(run.checkpoints.gone)).toEqual([]);
    expect(expireAt(run.checkpoints.two)).toEqual([due("sync", 13_000)]);
    expect(ids(run.checkpoints["loading stays"])).toEqual(["upload"]);
    expect(expireAt(run.checkpoints.updated)).toEqual([due("upload", 70_000)]);
    expect(ids(run.checkpoints.end)).toEqual([]);
  });

  it("the member's preferences, read as context, set the default length, none visible or a negative length refused; a sticky toast is never timed", async () => {
    const run = await played(S.toasterPreferences);

    expect(
      evidenceOf(run, Preferences.E.SetToasts).flatMap((e) =>
        Evidence.$is("Denied")(e) ? e.reasons : [],
      ),
    ).toEqual(["NoneVisible", "NegativeLength"]);

    expect(expireAt(run.checkpoints.before)).toEqual([due("a", 8000)]);
    expect(ids(run.checkpoints["pinned stays"])).toEqual(["pinned"]);
    expect(expireAt(run.checkpoints["pinned stays"])).toEqual([]);
  });

  it("closing by the button moves focus to the toast after it, else the one before, else the page", async () => {
    await played(S.toasterFocus);
  });
});

describe("the toaster's timers (Schedules R8, R11, R12)", () => {
  it("Schedules R8: pausing keeps the time left, reasons hold separately and in declaration order, and the countdown resumes from what was left", async () => {
    const run = await played(S.toasterPaused);

    expect(expireAt(run.checkpoints.hovered)).toEqual([held("a", 3000, ["Hovered"])]);
    expect(expireAt(run.checkpoints.both)).toEqual([held("a", 3000, ["Hovered", "Pressing"])]);
    expect(expireAt(run.checkpoints.pressed)).toEqual([held("a", 3000, ["Pressing"])]);
    expect(expireAt(run.checkpoints["let go"])).toEqual([due("a", 19_000)]);
    expect(ids(run.checkpoints.almost)).toEqual(["a"]);
    expect(ids(run.checkpoints.end)).toEqual([]);
  });

  it("Schedules R8: a toast pushed out of view waits with its time while another counts; back in view it resumes", async () => {
    const run = await played(S.toasterHidden);

    expect(expireAt(run.checkpoints.pushed)).toEqual([held("a", 1500, ["Hidden"]), due("b", 2500)]);
    expect(expireAt(run.checkpoints.back)).toEqual([due("a", 4000)]);
    expect(ids(run.checkpoints.almost)).toEqual(["a"]);
  });

  it("Schedules R11: a changed title restarts the full length, an update that changes neither title nor kind does not, and a sticky toast given a length starts counting it", async () => {
    const run = await played(S.toasterUpdated);

    expect(expireAt(run.checkpoints.restarted)).toEqual([due("a", 1900)]);
    expect(expireAt(run.checkpoints["same title"])).toEqual([due("a", 1900)]);
    expect(expireAt(run.checkpoints["p counts"])).toEqual([due("p", 17_900)]);
  });

  it("Schedules R12: equal deadlines fire by key text, each in its own turn", async () => {
    const run = await played(S.toasterSameDeadline);

    expect(turnsOf(run, Toaster.E.Expired)).toHaveLength(2);
    expect(ids(run.checkpoints.end)).toEqual([]);
  });

  it("Schedules R12: the old timer's firing never takes a toast shown again under its id. Wrong ending: the new toast gone at once", async () => {
    const run = await played(S.toasterReshown);

    expect(ids(run.checkpoints["old time"])).toEqual(["x"]);
    expect(expireAt(run.checkpoints["old time"])).toEqual([due("x", 1999)]);
    expect(ids(run.checkpoints.almost)).toEqual(["x"]);
    expect(ids(run.checkpoints.end)).toEqual([]);
  });

  it("a second press of a pressed toast is refused; a press goes with its toast, so the toast shown again counts down. Wrong ending: a press left behind holds it for good", async () => {
    const run = await played(S.toasterPressGone);

    expect(expireAt(run.checkpoints["pressed once"])).toEqual([held("a", 1000, ["Pressing"])]);
    expect(memoryAt(run.checkpoints["shown again"]).pressed).toEqual([]);
    expect(expireAt(run.checkpoints["shown again"])).toEqual([due("a", 1000)]);
    expect(ids(run.checkpoints.end)).toEqual([]);
  });

  it("a swipe takes the toast and moves no focus; a press let go short of a swipe leaves it", async () => {
    const run = await played(S.toasterSwiped);

    expect(ids(run.checkpoints.end)).toEqual(["a"]);
  });
});

describe("the archive and its undo (Changes R17; Schedules R12)", () => {
  it("a loading toast waits for the archive, then shows its result for a fresh five seconds; a refusal is an error with its reason; a toast closed while its archive is out stays closed and the card is archived", async () => {
    const run = await played(S.toasterArchive);

    expect(memoryAt(run.checkpoints.archiving).toasts).toEqual([
      {
        id: "t1",
        title: "Archiving Write the spec",
        description: "",
        kind: "loading",
        lasts: "default",
        card: "c1",
      },
    ]);
    expect(expireAt(run.checkpoints["still archiving"])).toEqual([]);
    expect(memoryAt(run.checkpoints.archived).toasts).toEqual([
      {
        id: "t1",
        title: "Archived Write the spec",
        description: "",
        kind: "success",
        lasts: "default",
        card: "c1",
      },
    ]);
    expect(expireAt(run.checkpoints.archived)).toEqual([due("t1", 65_000)]);
    expect(ids(run.checkpoints["archived gone"])).toEqual([]);
    expect(memoryAt(run.checkpoints.refused).toasts).toEqual([
      {
        id: "t2",
        title: "Couldn't archive Pick a name",
        description: "locked",
        kind: "error",
        lasts: "default",
        card: "c2",
      },
    ]);
    expect(ids(run.checkpoints["closed while out"])).toEqual(["t2"]);
    expect(run.checkpoints["closed while out"].read(Workspaces).archived).toEqual(["c1", "c3"]);
    expect(memoryAt(run.checkpoints.unsure).toasts[0]).toEqual({
      id: "t4",
      title: "Not sure Ship it was archived",
      description: "",
      kind: "error",
      lasts: "default",
      card: "c4",
    });
  });

  it("Schedules R6, R8: while its undo is out a toast waits (Undoing) and a swipe lets go of the press without taking it; the card back, it says so and counts again; a refused undo shows on the toast and goes with it", async () => {
    const run = await played(S.toasterUndo);

    expect(ids(run.checkpoints.kept)).toEqual(["t1"]);
    expect(memoryAt(run.checkpoints.kept).pressed).toEqual([]);
    expect(expireAt(run.checkpoints.kept)).toEqual([held("t1", 4000, ["Undoing"])]);
    expect(evidenceOf(run, Toaster.E.Release).filter(Evidence.$is("Denied"))).toEqual([]);
    expect(ids(run.checkpoints.waiting)).toEqual(["t1"]);
    expect(expireAt(run.checkpoints.waiting)).toEqual([held("t1", 4000, ["Undoing"])]);
    expect(memoryAt(run.checkpoints.restored).toasts).toEqual([
      expect.objectContaining({ id: "t1", title: "Restored Write the spec", kind: "success" }),
    ]);
    expect(expireAt(run.checkpoints.restored)).toEqual([due("t1", 16_000)]);
    expect(ids(run.checkpoints["counted again"])).toEqual(["t1"]);
    expect(run.checkpoints["counted again"].read(Workspaces).archived).toEqual([]);
    expect(memoryAt(run.checkpoints["undo refused"]).stack).toEqual([
      { key: "t2", id: "t2", failed: "locked" },
      { key: "t1", id: "t1", failed: null },
    ]);
    expect(memoryAt(run.checkpoints["t2 again"]).stack).toEqual([
      { key: "t2", id: "t2", failed: null },
      { key: "t1", id: "t1", failed: null },
    ]);
    expect(memoryAt(run.checkpoints["late refusal"]).stack).toEqual([
      { key: "t3", id: "t3", failed: null },
      { key: "t2", id: "t2", failed: null },
      { key: "t1", id: "t1", failed: null },
    ]);
  });
});

describe("undo, kind, overlapping reasons and live preferences (Schedules R6, R7, R8)", () => {
  it("Schedules R6: an undo out past the toast's time holds it; refused or lost, the toast shows why and closes with the time it had left. Wrong ending: a toast that never closes", async () => {
    const run = await played(S.toasterUndoLate);

    expect(expireAt(run.checkpoints["refused late"])).toEqual([held("t4", 4000, ["Undoing"])]);
    expect(memoryAt(run.checkpoints["t4 counts"]).stack).toEqual([
      { key: "t4", id: "t4", failed: "locked" },
    ]);
    expect(expireAt(run.checkpoints["t4 counts"])).toEqual([due("t4", 15_000)]);
    expect(ids(run.checkpoints["t4 closed"])).toEqual([]);
    expect(memoryAt(run.checkpoints["t5 unsure"]).stack).toEqual([
      { key: "t5", id: "t5", failed: "unsure" },
    ]);
    expect(expireAt(run.checkpoints["t5 unsure"])).toEqual([due("t5", 30_000)]);
    expect(ids(run.checkpoints["t5 closed"])).toEqual([]);
  });

  it("Schedules R7: a kind changed under the same title restarts the full time", async () => {
    const run = await played(S.toasterKindChanged);

    expect(expireAt(run.checkpoints.restarted)).toEqual([due("k", 1600)]);
    expect(ids(run.checkpoints.almost)).toEqual(["k"]);
  });

  it("Schedules R6, I3: out of view and hovered at once, the toast waits until both clear, in either order, its time left unmoved", async () => {
    const run = await played(S.toasterHiddenHovered);

    expect(expireAt(run.checkpoints.both)).toEqual([
      held("a", 1500, ["Hovered", "Hidden"]),
      held("b", 2000, ["Hovered"]),
    ]);
    expect(expireAt(run.checkpoints["hover holds"])).toEqual([held("a", 1500, ["Hovered"])]);
    expect(expireAt(run.checkpoints["a resumes"])).toEqual([due("a", 2000)]);
    expect(expireAt(run.checkpoints["both again"])).toEqual([
      held("a", 1500, ["Hovered", "Hidden"]),
      held("c", 2000, ["Hovered"]),
    ]);
    expect(expireAt(run.checkpoints["hidden holds"])).toEqual([
      held("a", 1500, ["Hidden"]),
      due("c", 2500),
    ]);
    expect(expireAt(run.checkpoints["c gone"])).toEqual([due("a", 4000)]);
  });

  it("the preferences changed while toasts show: visibility applies at once, running toasts keep their time, and a toast shown after counts the new length", async () => {
    const run = await played(S.toasterPreferencesLive);

    expect(expireAt(run.checkpoints.changed)).toEqual([
      held("a", 4000, ["Hidden"]),
      due("b", 5000),
    ]);
    expect(expireAt(run.checkpoints["c shown"])).toEqual([
      held("a", 4000, ["Hidden"]),
      held("b", 4000, ["Hidden"]),
      due("c", 9000),
    ]);
  });
});

describe("when an undo is offered (Changes R17; Schedules R6)", () => {
  it("while the archive is out an undo is refused, and an update, a show or an archive of another card under its id is refused, so the toast keeps the archive's answer", async () => {
    const run = await played(S.toasterArchiveOut);

    expect(memoryAt(run.checkpoints.archived).toasts).toEqual([
      expect.objectContaining({ id: "t1", title: "Archived Write the spec", kind: "success" }),
    ]);
    expect(expireAt(run.checkpoints.archived)).toEqual([due("t1", 7000)]);
    expect(
      evidenceOf(run, Toaster.E.Undo).flatMap((e) => (Evidence.$is("Denied")(e) ? e.reasons : [])),
    ).toEqual(["NothingToUndo"]);
    expect(
      [Toaster.E.Update, Toaster.E.Show, Toaster.E.Archived, Toaster.E.Archive].map((token) =>
        evidenceOf(run, token).flatMap((e) => (Evidence.$is("Denied")(e) ? e.reasons : [])),
      ),
    ).toEqual([
      ["AboutACard"],
      ["Listed", "AboutACard"],
      ["Listed", "AboutACard"],
      ["Listed", "AboutACard"],
    ]);
  });

  it("two cards archived while the first's archive is out each load their own toast, newest first, and each is told its own archive", async () => {
    const run = await played(S.toasterTwoArchivesOut);

    expect(memoryAt(run.checkpoints["both out"]).toasts).toEqual([
      expect.objectContaining({ id: "t2", title: "Archiving Pick a name", kind: "loading" }),
      expect.objectContaining({ id: "t1", title: "Archiving Write the spec", kind: "loading" }),
    ]);
    expect(memoryAt(run.checkpoints["both archived"]).toasts).toEqual([
      expect.objectContaining({ id: "t2", title: "Archived Pick a name", kind: "success" }),
      expect.objectContaining({ id: "t1", title: "Archived Write the spec", kind: "success" }),
    ]);
    expect(run.checkpoints["both archived"].read(Workspaces).archived.toSorted()).toEqual([
      "c1",
      "c2",
    ]);
  });

  it("a toast closed by its button frees its id: an archive under it again loads a new toast, told its own archive", async () => {
    const run = await played(S.toasterArchiveAfterClose);

    expect(ids(run.checkpoints.closed)).toEqual([]);
    expect(memoryAt(run.checkpoints["archiving again"]).toasts).toEqual([
      expect.objectContaining({
        id: "t1",
        title: "Archiving Fix the build",
        kind: "loading",
        card: "c3",
      }),
    ]);
    expect(memoryAt(run.checkpoints["archived again"]).toasts).toEqual([
      expect.objectContaining({
        id: "t1",
        title: "Archived Fix the build",
        kind: "success",
        card: "c3",
      }),
    ]);
    expect(run.checkpoints["archived again"].read(Workspaces).archived).toEqual(["c1", "c3"]);
  });

  it("while the undo is out a second undo is refused, and a reported swipe and an unpressed release keep the toast; the card back, another undo is refused", async () => {
    const run = await played(S.toasterUndoOut);

    expect(ids(run.checkpoints.kept)).toEqual(["t1"]);
    expect(memoryAt(run.checkpoints.restored).toasts).toEqual([
      expect.objectContaining({ id: "t1", title: "Restored Write the spec" }),
    ]);
    expect(
      [Toaster.E.Undo, Toaster.E.Dismiss, Toaster.E.Release].map(
        (token) => evidenceOf(run, token).filter(Evidence.$is("Denied")).length,
      ),
    ).toEqual([2, 1, 0]);
    expect(run.checkpoints.restored.read(Workspaces.restore)).toHaveLength(1);
    expect(run.checkpoints.restored.read(Workspaces).archived).toEqual([]);
  });
});

describe("the toaster under load and at its edges (Schedules I5, I7, I15; Changes I14)", () => {
  it("Schedules I5, I7: two hundred toasts over forty ids, hovered, pressed, swiped and closed at most four milliseconds apart: each toast is closed at most once per showing, and after a quiet minute none is left and no timer is", async () => {
    const run = await played(S.toasterBurst);

    expect(S.toasterBurst.steps.length).toBeGreaterThanOrEqual(BURST);
    expect(
      run.evidence.filter((e) => Evidence.$is("Emitted")(e) && e.name === "Shown").length,
    ).toBeGreaterThanOrEqual(40);
    expect(firedTwice(run)).toEqual([]);
    expect(
      run.evidence.filter((e) => Evidence.$is("Emitted")(e) && e.name === "Dismissed").length,
    ).toBe(run.evidence.filter((e) => Evidence.$is("Emitted")(e) && e.name === "Shown").length);
    expect(counting(run.checkpoints.burst) <= 3).toBe(true);
    expect(ids(run.checkpoints.quiet)).toEqual([]);
    expect(expireAt(run.checkpoints.quiet)).toEqual([]);
    expect(memoryAt(run.checkpoints.quiet).pressed).toEqual([]);
  });

  it("E4: fifty-one toasts place the fifty newest as copies; one closed, the oldest is placed; closing all leaves none past the copies' bound", async () => {
    const run = await played(S.toasterFull);

    expect(memoryAt(run.checkpoints["at fifty"]).stack).toHaveLength(50);
    expect(memoryAt(run.checkpoints["at fifty"]).stack.map((t) => t.id)).toContain("s0");
    expect(memoryAt(run.checkpoints.full).stack).toHaveLength(50);
    expect(memoryAt(run.checkpoints.full).stack.map((t) => t.id)).not.toContain("s0");
    expect(memoryAt(run.checkpoints["one closed"]).stack.map((t) => t.id)).toContain("s0");
    expect(ids(run.checkpoints["all closed"])).toEqual([]);
    expect(memoryAt(run.checkpoints["all closed"]).stack).toEqual([]);
  });

  it("Schedules I15: closing all leaves no timer armed", async () => {
    const run = await played(S.toasterPressGone);

    expect(expireAt(run.checkpoints["all closed"])).toEqual([]);
    expect(ids(run.checkpoints["all closed"])).toEqual([]);
  });

  it("Schedules R11: a toast arriving out of view is armed held with its full time and counts only once in view", async () => {
    const run = await played(S.toasterArrivesHidden);

    expect(expireAt(run.checkpoints.arrived)).toEqual([
      held("a", 3000, ["Hidden"]),
      due("b", 1000),
      due("c", 2000),
    ]);
    expect(expireAt(run.checkpoints["b gone"])).toEqual([due("a", 4000), due("c", 2000)]);
    expect(ids(run.checkpoints.end)).toEqual([]);
  });

  it("E1, E5: an empty toaster refuses what names a toast; 0 and −1 ms run out at once, 2^31 − 1 ms is armed, and 2^31 ms is shown with its timer refused and the issue showing", async () => {
    const run = await played(S.toasterEdges);

    const issues = issuesAt(run.checkpoints["ran out"]);

    expect(ids(run.checkpoints.empty)).toEqual([]);
    expect(
      [Toaster.E.Dismiss, Toaster.E.Press, Toaster.E.Update].map((token) =>
        evidenceOf(run, token).some(Evidence.$is("Denied")),
      ),
    ).toEqual([true, true, true]);
    expect(ids(run.checkpoints["ran out"])).toEqual(["past", "longest"]);
    expect(expireAt(run.checkpoints["ran out"])).toEqual([due("longest", 2 ** 31 - 1)]);
    expect(issues).toEqual([
      'schedule expire {"id":"past"} states.READY.schedules.expire.schedule',
    ]);
  });

  it("Schedules R5, R11: a toast too long to time has its issue raised once; it stands through later ticks and answers, and no occasion is taken for a refused turn", async () => {
    const run = await played(S.toasterFarLength);

    expect(issuesAt(run.checkpoints["still standing"])).toEqual([
      'schedule expire {"id":"past"} states.READY.schedules.expire.schedule',
    ]);
    expect(run.evidence.filter(Evidence.$is("Issue"))).toHaveLength(1);
  });

  it("Changes I14: a reload at sampled steps of the toaster's Stories breaks no run rule", async () => {
    await sweptClean(Object.values(S).filter((story) => story !== S.toasterBurst));
  });
});
