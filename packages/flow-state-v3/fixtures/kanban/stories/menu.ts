import { Duration } from "effect";
import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { CardMenu, CardMenuMachine } from "../machines/card-menu.ts";
import { Workspaces, WorkspaceFake } from "../server/workspace.ts";

const E = CardMenu.E;

/**
 * The menu a view makes for card "c1" on the roadmap, its row's "⋯" button and the board's
 * header button both mounted.
 */
export const menuStory = (id: string) =>
  Story.machine(CardMenuMachine, {
    id,
    input: { card: "c1", board: "roadmap", workspace: "acme" },
    props: { triggers: ["row-c1", "header"] },
    fixtures: [WorkspaceFake],
    runRules,
  });

const chose = (item: "rename" | "archive" | "copy-link") =>
  ({ name: "Chose", payload: { item } }) as const;

const notArchived = (reason: string) =>
  ({ name: "NotArchived", payload: { card: "c1", reason } }) as const;

const focus = (trigger: string) => ({ name: "Focus", payload: { trigger } }) as const;

/**
 * Opened by its button, the menu closes when the same button is pressed again; Escape closes it
 * and gives focus back to the button; Rename tells the view and closes at once, as the view
 * opens its own rename dialog; "Move to" from the header button loads the workspace's boards, the
 * card's own board refused, and Bugs picked tells the view where the card goes, closing the menu
 * and its submenu together and giving focus back to the header button.
 */
export const menuUsual = menuStory("kanban/menu-usual")
  .send(E.Open({ trigger: "row-c1" }))
  .checkpoint("open")
  .send(E.Open({ trigger: "row-c1" }))
  .checkpoint("toggled")
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Close({ reason: "escape" }))
  .emits([focus("row-c1")])
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "rename" }))
  .emits([chose("rename"), focus("row-c1")])
  .checkpoint("renamed")
  .send(E.Open({ trigger: "header" }))
  .send(E.Move())
  .checkpoint("boards")
  .send(E.Pick({ board: "roadmap" }))
  .send(E.Pick({ board: "bugs" }))
  .emits([{ name: "Moving", payload: { board: "bugs" } }, focus("header")])
  .checkpoint("moved");

/**
 * Archive keeps the menu open while the archive is out, and a second press of it starts no
 * second archive; the card archived, the menu closes and gives focus back to its button.
 */
export const menuArchive = menuStory("kanban/menu-archive")
  .world(Workspaces.archive.hold())
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "archive" }))
  .checkpoint("pending")
  .send(E.Choose({ item: "archive" }))
  .checkpoint("pressed again")
  .world(Workspaces.archive.release())
  .emits([chose("archive"), { name: "Archived", payload: { card: "c1" } }, focus("row-c1")])
  .checkpoint("archived");

/**
 * A refused archive keeps the menu open, shows the service's reason on the item and tells the view.
 */
export const menuArchiveRefused = menuStory("kanban/menu-archive-refused")
  .world(Workspaces.refuse({ card: "c1", reason: "locked" }))
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "archive" }))
  .emits([chose("archive"), notArchived("locked")])
  .checkpoint("refused");

/**
 * The menu closed while its archive is out, then opened again: the archive still goes out, and
 * its answer neither closes the reopened menu nor shows on it. Wrong ending: a stale answer closes
 * a menu the user just opened.
 */
export const menuArchiveReopened = menuStory("kanban/menu-archive-reopened")
  .world(Workspaces.archive.hold())
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "archive" }))
  .send(E.Close({ reason: "outside" }))
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Highlight({ item: "rename" }))
  .world(Workspaces.archive.release())
  .emits([chose("archive")])
  .checkpoint("still open");

/**
 * A board made read-only while "Move to" is open refuses the pick; on a read-only board, "Move to"
 * and Archive are refused and the menu stays as it was; a disabled menu refuses to open from any
 * button.
 */
export const menuReadOnly = menuStory("kanban/menu-read-only")
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Move())
  .props({ readOnly: true })
  .send(E.Pick({ board: "bugs" }))
  .send(E.Back())
  .send(E.Move())
  .send(E.Choose({ item: "archive" }))
  .checkpoint("read-only")
  .send(E.Close({ reason: "outside" }))
  .props({ disabled: true })
  .send(E.Open({ trigger: "row-c1" }))
  .emits([])
  .checkpoint("disabled");

/**
 * The card's priority is the view's: High asks the view once and leaves the menu open; the view
 * applies it, and High again asks nothing.
 */
export const menuPriority = menuStory("kanban/menu-priority")
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Priority({ level: "high" }))
  .emits([{ name: "Prioritized", payload: { level: "high" } }])
  .props({ priority: "high" })
  .send(E.Priority({ level: "high" }))
  .emits([])
  .checkpoint("still open");

/**
 * A finger held half a second on the card opens the menu; a finger that moves off to scroll, or
 * lifts before half a second, opens nothing; a mouse held there leaves it to the right click; a pen
 * held while the view disables the menu opens nothing.
 */
export const menuLongPress = menuStory("kanban/menu-long-press")
  .props({ triggers: ["row-c1", "header", "card-c1"] })
  .send(E.PressDown({ trigger: "card-c1", pointer: "touch" }))
  .advance("499 millis")
  .checkpoint("pressing")
  .advance("1 millis")
  .checkpoint("opened")
  .send(E.Close({ reason: "outside" }))
  .send(E.PressDown({ trigger: "card-c1", pointer: "touch" }))
  .send(E.PressMoved())
  .advance("500 millis")
  .checkpoint("scrolled")
  .send(E.PressDown({ trigger: "card-c1", pointer: "touch" }))
  .advance("300 millis")
  .send(E.PressUp())
  .advance("500 millis")
  .checkpoint("lifted")
  .send(E.PressDown({ trigger: "card-c1", pointer: "mouse" }))
  .advance("500 millis")
  .checkpoint("mouse")
  .send(E.PressDown({ trigger: "card-c1", pointer: "pen" }))
  .props({ disabled: true })
  .advance("500 millis")
  .checkpoint("disabled")
  .emits([]);

/**
 * The menu closes when the button that opened it leaves the page; the same button mounted again
 * at once, or a millisecond later, keeps it open; another button leaving keeps it open.
 */
export const menuTriggerGone = menuStory("kanban/menu-trigger-gone")
  .send(E.Open({ trigger: "row-c1" }))
  .props({ triggers: ["row-c1"] })
  .advance("1 second")
  .checkpoint("other gone")
  .props({ triggers: [] })
  .props({ triggers: ["row-c1"] })
  .advance("1 second")
  .checkpoint("bound again")
  .props({ triggers: [] })
  .advance("1 millis")
  .props({ triggers: ["row-c1"] })
  .advance("1 second")
  .checkpoint("bound a moment later")
  .props({ triggers: [] })
  .advance("49 millis")
  .checkpoint("leaving")
  .advance("1 millis")
  .checkpoint("closed")
  .emits([]);

/**
 * Archive's shortcut, with the menu closed, archives without opening it; pressed again while the
 * archive is out, it starts nothing; afterwards it archives again. Each archive it starts tells the
 * view, as a press would, and so does its end: archived, or refused with the service's reason.
 */
export const menuShortcut = menuStory("kanban/menu-shortcut")
  .world(Workspaces.archive.hold())
  .send(E.Shortcut({ item: "archive" }))
  .checkpoint("running")
  .send(E.Shortcut({ item: "archive" }))
  .world(Workspaces.archive.release())
  .checkpoint("done")
  .world(Workspaces.refuse({ card: "c1", reason: "locked" }))
  .send(E.Shortcut({ item: "archive" }))
  .checkpoint("refused")
  .emits([
    chose("archive"),
    { name: "Archived", payload: { card: "c1" } },
    chose("archive"),
    notArchived("locked"),
  ]);

/**
 * "Move to" opened while the boards are still loading, then the menu closed with Escape: the
 * submenu closes with it, focus goes back to the button, and the load is let go, so its answer
 * lands nowhere. Opened again, the submenu loads afresh; Back returns to the menu with "Move to"
 * highlighted. Wrong ending: a late answer fills a submenu nobody opened.
 */
export const menuMoveAbandoned = menuStory("kanban/menu-move-abandoned")
  .world(Workspaces.boards.hold())
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Move())
  .checkpoint("loading")
  .send(E.Close({ reason: "escape" }))
  .emits([focus("row-c1")])
  .world(Workspaces.boards.release())
  .checkpoint("let go")
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Move())
  .checkpoint("loaded again")
  .send(E.Back())
  .checkpoint("back")
  .send(E.Close({ reason: "outside" }))
  .emits([])
  .checkpoint("closed");

/**
 * L3: the archive's answer lost: the menu stays open, the item reads "unsure", and the view is told
 * it is not sure, never that the card was archived. Wrong ending: a lost answer told as an archive.
 */
export const menuArchiveLost = menuStory("kanban/menu-archive-lost")
  .world(Workspaces.archive.drop({ at: "response" }))
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "archive" }))
  .emits([chose("archive"), notArchived("unsure")])
  .checkpoint("unsure");

/**
 * L3: "Move to" whose boards load fails: the submenu stays, empty; Back and "Move to" again load
 * afresh and list the boards. Wrong ending: a failed load leaves the submenu stuck loading.
 */
export const menuBoardsFailed = menuStory("kanban/menu-boards-failed")
  .world(Workspaces.boards.drop())
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Move())
  .checkpoint("failed")
  .send(E.Back())
  .send(E.Move())
  .checkpoint("loaded");

/**
 * E8: the page reloads while the menu's archive is out: the view makes the menu again from its
 * props, closed; the archive, a local actor's work, is not resumed and its answer is nobody's;
 * the menu archives again from scratch. Wrong ending: the remade menu opens itself, or tells of
 * an archive it did not start.
 */
export const menuReloadMidArchive = menuStory("kanban/menu-reload-mid-archive")
  .world(Workspaces.archive.hold())
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "archive" }))
  .emits([chose("archive")])
  .reload()
  .checkpoint("remade")
  .emits([])
  .send(E.Open({ trigger: "row-c1" }))
  .send(E.Choose({ item: "archive" }))
  .emits([chose("archive"), { name: "Archived", payload: { card: "c1" } }, focus("row-c1")])
  .checkpoint("archived again");

/**
 * How many moves the busy menu makes.
 */
export const BUSY = 300;

const busyStep = (story: ReturnType<typeof menuStory>, n: number) => {
  const steps = [
    (s: typeof story) => s.send(E.Open({ trigger: n % 2 === 0 ? "row-c1" : "header" })),
    (s: typeof story) => s.send(E.Highlight({ item: n % 3 === 0 ? "rename" : "archive" })),
    (s: typeof story) => s.send(E.Move()),
    (s: typeof story) => s.send(E.Back()),
    (s: typeof story) => s.send(E.Choose({ item: "archive" })),
    (s: typeof story) => s.send(E.Close({ reason: n % 2 === 0 ? "escape" : "outside" })),
    (s: typeof story) => s.props({ triggers: n % 5 === 0 ? ["header"] : ["row-c1", "header"] }),
    (s: typeof story) => s.send(E.Priority({ level: n % 2 === 0 ? "low" : "high" })),
  ] as const;

  const step = steps[n % steps.length] ?? steps[0];

  return step(story).advance(Duration.millis(n % 3));
};

/**
 * Load, L5: three hundred opens, highlights, submenus, archives, closes, button changes and
 * priorities up to two milliseconds apart, with a hundred and three boards to list: every archive
 * started is answered and told once, and after a quiet minute the menu is closed or open, never
 * inside a submenu it left.
 */
export const menuBusy = Array.from({ length: BUSY }, (_, n) => n)
  .reduce(busyStep, menuStory("kanban/load-menu-busy").world(Workspaces.addBoards({ count: 100 })))
  .checkpoint("busy")
  .advance("1 minute")
  .checkpoint("settled");

/**
 * Every Story of the card menu, by name.
 */
export const menuStories = {
  menuUsual,
  menuArchive,
  menuArchiveRefused,
  menuArchiveReopened,
  menuReadOnly,
  menuPriority,
  menuLongPress,
  menuTriggerGone,
  menuShortcut,
  menuMoveAbandoned,
  menuArchiveLost,
  menuBoardsFailed,
  menuReloadMidArchive,
  menuBusy,
};

/**
 * What a board's view does with a card's menu, for generated runs: opening it, choosing,
 * prioritizing and closing, and the props at their edges (no triggers, 200 of them, read-only and
 * disabled, a priority the Schema refuses, and each prop back to its default).
 */
export const cardMenuSamples = samplesOf({
  id: "kanban-card-menu",
  story: menuStory("kanban-card-menu/samples"),
  names: { setup: "CardMenuMachine", fixtures: ["WorkspaceFake"] },
  actors: {},
  servers: { Workspaces },
  failures: [],
  landedFailures: [],
  controls: [],
  values: {},
  steps: (story) =>
    story
      .send(CardMenu.E.Open({ trigger: "row-c1" }))
      .send(CardMenu.E.Highlight({ item: "archive" }))
      .send(CardMenu.E.Choose({ item: "rename" }))
      .send(CardMenu.E.Priority({ level: "high" }))
      .send(CardMenu.E.Close({ reason: "escape" }))
      .props({ triggers: [] })
      .props({ triggers: Array.from({ length: 200 }, (_, n) => `row-${n}`) })
      .props({ triggers: ["row-c1", "header"] })
      .props({ readOnly: true })
      .props({ disabled: true })
      // @ts-expect-error a priority the Schema refuses, as an untyped view sends it (E7)
      .props({ priority: "urgent" })
      .props({ priority: undefined })
      .props({ readOnly: undefined })
      .props({ disabled: undefined }),
});
