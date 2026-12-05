import { describe, expect, it } from "vite-plus/test";
import { Workspaces } from "../../fixtures/kanban/server/workspace.ts";
import { BUSY, menuStories } from "../../fixtures/kanban/stories/menu.ts";
import { under } from "../fragments.ts";
import { played } from "../rules/played.ts";
import { MenuAction } from "../../fixtures/kanban/machines/menu-action.ts";
import { evidenceOf } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";

// The kanban card menu: a local actor a view makes per card, OPEN holding its short-lived fields
// in the `MenuNav` trait, a running archive in the `MenuAction` subroutine and "Move to" in the
// `MoveTo` subroutine, which loads the workspace's boards. Expected results: Changes R12 (an
// instance started or ended settles inside its turn), R13 (instances by one function: a submenu
// and its trait end with the state they sit in), R16 and R17 (work an instance left behind
// still goes out, and its ending waits for its own subject, never a later opening's MAIN), R19 (an emit goes out
// with the turn that shows it), R20 (props patches served in order, never coalesced); I1, I2 and
// I11 are run rules every `played` run checks. The menu scenarios the catalog maps.

const S = menuStories;

const at = <N extends string>(
  run: { readonly checkpoints: Record<N, { readonly state: unknown }> },
  name: N,
) => run.checkpoints[name].state;

const inside = <N extends string>(
  run: { readonly checkpoints: Record<N, { readonly state: string }> },
  name: N,
  path: string,
) => under(run.checkpoints[name].state, path);

const calls = (run: Awaited<ReturnType<typeof played>>, endpoint: string) =>
  run.end.calls.filter((c) => c.server === "Workspaces" && c.endpoint === endpoint);

describe("the card menu opens, chooses and closes", () => {
  it("a button opens and toggles it; Escape closes it and gives focus back to that button; Rename tells the view and closes; the card's own board cannot be picked; a picked board tells where the card goes and closes the submenu with the menu", async () => {
    const run = await played(S.menuUsual);

    expect(at(run, "open")).toBe("OPEN.MAIN");
    expect(run.checkpoints.open.memory.opener).toBe("row-c1");
    expect(at(run, "toggled")).toBe("CLOSED.IDLE");
    expect(at(run, "renamed")).toBe("CLOSED.IDLE");
    expect(inside(run, "boards", "OPEN.MOVE")).toBe(true);
    expect(run.checkpoints.boards.memory.MOVE?.boards).toEqual([
      { id: "roadmap", title: "Roadmap" },
      { id: "bugs", title: "Bugs" },
      { id: "launch", title: "Launch" },
    ]);
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Denied")(e) ? [`${e.event} ${e.reasons.join(",")}`] : [],
      ),
    ).toEqual(["Pick SameBoard"]);
    expect(at(run, "moved")).toBe("CLOSED.IDLE");
    expect(run.checkpoints.moved.memory.MOVE).toBeUndefined();
    expect(run.checkpoints.moved.memory.nav).toBeUndefined();
  });

  it("a read-only board refuses a pick, Move to and Archive and leaves the menu as it was; a disabled menu never opens", async () => {
    const run = await played(S.menuReadOnly);

    expect(at(run, "read-only")).toBe("OPEN.MAIN");
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Denied")(e) ? [`${e.event} ${e.reasons.join(",")}`] : [],
      ),
    ).toEqual(["Pick ReadOnly", "Move ReadOnly", "Choose Archive,ReadOnly", "Open Disabled"]);
    expect(at(run, "disabled")).toBe("CLOSED.IDLE");
  });

  it("a priority asked for tells the view once and keeps the menu open; asking for the one the view already shows tells nothing", async () => {
    const run = await played(S.menuPriority);

    expect(at(run, "still open")).toBe("OPEN.MAIN");
  });
});

describe("an item's archive (Changes R12, R16, R17)", () => {
  it("Changes R12: the menu stays open while the archive is out, a second press starts nothing, and the archive done closes it", async () => {
    const run = await played(S.menuArchive);

    expect(inside(run, "pending", "OPEN.RUNNING")).toBe(true);
    expect(inside(run, "pressed again", "OPEN.RUNNING")).toBe(true);
    expect(calls(run, "archive")).toHaveLength(1);
    expect(at(run, "archived")).toBe("CLOSED.IDLE");
    expect(run.checkpoints.archived.read(Workspaces).archived).toEqual(["c1"]);
  });

  it("a refused archive keeps the menu open, shows the reason on the item and tells the view", async () => {
    const run = await played(S.menuArchiveRefused);

    expect(at(run, "refused")).toBe("OPEN.MAIN");
    expect(run.checkpoints.refused.memory.nav).toEqual({
      highlighted: null,
      failed: { item: "archive", reason: "locked" },
    });
  });

  it("Changes R16, R17: an archive left behind by a closed menu still goes out, and its answer neither closes the reopened menu nor shows on it. Wrong ending: a stale answer closes it", async () => {
    const run = await played(S.menuArchiveReopened);

    expect(at(run, "still open")).toBe("OPEN.MAIN");
    expect(run.checkpoints["still open"].memory.nav).toEqual({
      highlighted: "rename",
      failed: null,
    });
    expect(run.checkpoints["still open"].read(Workspaces).archived).toEqual(["c1"]);
  });

  it("a shortcut archives with the menu closed, starts nothing while its archive is out, and tells the view its refusal", async () => {
    const run = await played(S.menuShortcut);

    expect(inside(run, "running", "CLOSED.SHORTCUT")).toBe(true);
    expect(at(run, "done")).toBe("CLOSED.IDLE");
    expect(at(run, "refused")).toBe("CLOSED.IDLE");
    expect(calls(run, "archive")).toHaveLength(2);
    expect(evidenceOf(run, MenuAction.exits.Failed)).toHaveLength(1);
  });
});

describe("gestures and buttons (Schedules R11, R12)", () => {
  it("a touch held half a second opens the menu; a finger that moves off, a mouse, or a pen held while the menu is disabled opens nothing", async () => {
    const run = await played(S.menuLongPress);

    expect(at(run, "pressing")).toBe("CLOSED.PRESSING");
    expect(at(run, "opened")).toBe("OPEN.MAIN");
    expect(at(run, "scrolled")).toBe("CLOSED.IDLE");
    expect(at(run, "lifted")).toBe("CLOSED.IDLE");
    expect(at(run, "mouse")).toBe("CLOSED.IDLE");
    expect(at(run, "disabled")).toBe("CLOSED.IDLE");
    expect(
      run.evidence.flatMap((e) =>
        Evidence.$is("Denied")(e) ? [`${e.event} ${e.reasons.join(",")}`] : [],
      ),
    ).toEqual(["PressDown Mouse"]);
  });

  it("Schedules R11, R12: the menu closes fifty milliseconds after its own button leaves; the button mounted again at once or a millisecond later, or another button leaving, keeps it open", async () => {
    const run = await played(S.menuTriggerGone);

    expect(at(run, "other gone")).toBe("OPEN.MAIN");
    expect(at(run, "bound again")).toBe("OPEN.MAIN");
    expect(at(run, "bound a moment later")).toBe("OPEN.MAIN");
    expect(at(run, "leaving")).toBe("OPEN.MAIN");
    expect(at(run, "closed")).toBe("CLOSED.IDLE");
  });
});

describe("submenus (Changes R13, R17)", () => {
  it("Changes R13, R17: a submenu closed mid-load closes with its menu, gives focus back, and lets its load go; reopened it loads afresh, and Back returns with Move to highlighted. Wrong ending: a late answer fills a submenu nobody opened", async () => {
    const run = await played(S.menuMoveAbandoned);

    expect(inside(run, "loading", "OPEN.MOVE")).toBe(true);
    expect(run.checkpoints.loading.memory.MOVE?.boards).toEqual([]);
    expect(at(run, "let go")).toBe("CLOSED.IDLE");
    expect(run.checkpoints["let go"].read(Workspaces.boards).map((c) => c.status)).toEqual([
      "handled",
    ]);
    expect(inside(run, "loaded again", "OPEN.MOVE")).toBe(true);
    expect(run.checkpoints["loaded again"].memory.MOVE?.boards).toHaveLength(3);
    expect(at(run, "back")).toBe("OPEN.MAIN");
    expect(run.checkpoints.back.memory.nav).toEqual({ highlighted: "move", failed: null });
  });
});

describe("lost answers, failed loads and reloads (fixtures.md L3, E8)", () => {
  it("Changes R12: a lost archive answer leaves the menu open with the item unsure, and tells the view it is unsure, never archived", async () => {
    const run = await played(S.menuArchiveLost);

    expect(at(run, "unsure")).toBe("OPEN.MAIN");
    expect(run.checkpoints.unsure.memory.nav).toEqual({
      highlighted: null,
      failed: { item: "archive", reason: "unsure" },
    });
    expect(evidenceOf(run, MenuAction.exits.Failed)).toHaveLength(1);
  });

  it("Changes R13: a failed boards load leaves the submenu listed and empty, not stuck loading; Move to again loads afresh", async () => {
    const run = await played(S.menuBoardsFailed);

    expect(at(run, "failed")).toBe("OPEN.MOVE.LISTED");
    expect(run.checkpoints.failed.memory.MOVE?.boards).toEqual([]);
    expect(at(run, "loaded")).toBe("OPEN.MOVE.LISTED");
    expect(run.checkpoints.loaded.memory.MOVE?.boards).toHaveLength(3);
    expect(run.checkpoints.loaded.read(Workspaces.boards).map((c) => c.status)).toEqual([
      "dropped at request",
      "answered",
    ]);
  });

  it("Changes R19, I14: a reload mid-archive remakes the menu closed from its props, resumes no archive and tells nothing; it archives again from scratch", async () => {
    const run = await played(S.menuReloadMidArchive);

    expect(at(run, "remade")).toBe("CLOSED.IDLE");
    expect(run.checkpoints.remade.memory.opener).toBeNull();
    expect(at(run, "archived again")).toBe("CLOSED.IDLE");
    expect(run.checkpoints["archived again"].read(Workspaces).archived).toEqual(["c1"]);
    expect(calls(run, "archive")).toHaveLength(2);
  });
});

describe("the card menu under load (Changes I1, I2, I11)", () => {
  it("three hundred moves up to two milliseconds apart: every archive started is answered, and the menu ends closed or open, never in a submenu it left", async () => {
    const run = await played(S.menuBusy);

    expect(S.menuBusy.steps.length).toBeGreaterThanOrEqual(BUSY);
    expect(run.checkpoints.settled.unsettled).toEqual([]);
    expect(["CLOSED.IDLE", "OPEN.MAIN"]).toContain(at(run, "settled"));
    expect(calls(run, "archive").length).toBeGreaterThan(10);
    expect(
      run.evidence.filter((e) => Evidence.$is("Emitted")(e) && e.name === "Chose"),
    ).toHaveLength(calls(run, "archive").length);
  });
});
