import { Duration } from "effect";
import { Preferences } from "../machines/preferences.ts";
import { Toaster } from "../machines/toaster.ts";
import { Workspaces } from "../server/workspace.ts";
import { preferences, toaster } from "../ui-app.ts";
import * as usual from "./toaster.ts";

const E = Toaster.E;

const { plain, toasterStory } = usual;

const shown = (id: string) => ({ name: "Shown", payload: { id, priority: "polite" } }) as const;

const dismissed = (id: string, reason: "timeout") =>
  ({ name: "Dismissed", payload: { id, reason } }) as const;

/**
 * With two toasts on screen, three shown in the same instant: the oldest arrives out of view and
 * waits with its full time from the start; it never counts until one in view closes.
 */
export const toasterArrivesHidden = toasterStory("kanban/toaster-arrives-hidden")
  .send(preferences, Preferences.E.SetToasts({ showFor: 5000, visible: 2 }))
  .send(toaster, plain("a", 3000))
  .send(toaster, plain("b", 1000))
  .send(toaster, plain("c", 2000))
  .checkpoint("arrived")
  .advance("1 second")
  .checkpoint("b gone")
  .advance("3 seconds")
  .emits(toaster, [
    shown("a"),
    shown("b"),
    shown("c"),
    dismissed("b", "timeout"),
    dismissed("c", "timeout"),
    dismissed("a", "timeout"),
  ])
  .checkpoint("end");

/**
 * E1 and E5: on an empty toaster, closing all, closing, pressing and updating an unknown toast do
 * nothing and are refused where they name one; lengths of 0 and −1 ms run out at once, in the next
 * turn; 2^31 − 1 ms is armed; 2^31 ms is shown with its timer refused and its issue showing.
 */
export const toasterEdges = toasterStory("kanban/toaster-edges")
  .send(toaster, E.DismissAll())
  .send(toaster, E.Dismiss({ id: "none", how: "close" }))
  .send(toaster, E.Press({ id: "none" }))
  .send(toaster, E.Update({ id: "none", title: "x", description: "", kind: "default" }))
  .checkpoint("empty")
  .send(toaster, plain("zero", 0))
  .send(toaster, plain("negative", -1))
  .send(toaster, plain("longest", 2 ** 31 - 1))
  .send(toaster, plain("past", 2 ** 31))
  .advance("1 millis")
  .checkpoint("ran out");

/**
 * A toast too long to time, shown beside an archive whose answer comes two minutes later: its
 * issue is raised once and stands through every later tick and answer, never raised again as if a
 * turn had been refused.
 */
export const toasterFarLength = toasterStory("kanban/toaster-far-length")
  .world(Workspaces.archive.hold())
  .send(toaster, plain("past", 2 ** 31))
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .advance("2 minutes")
  .world(Workspaces.archive.release())
  .advance("2 minutes")
  .checkpoint("still standing");

/**
 * While a card's archive is out its toast offers no undo, and its words are the archive's alone: an
 * update, a show, or an archive of another card under its id is refused, so the toast neither times
 * out nor loses the answer; the card archived elsewhere is told on its one toast, whatever id names it.
 */
export const toasterArchiveOut = toasterStory("kanban/toaster-archive-out")
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .send(toaster, E.Undo({ id: "t1" }))
  .send(toaster, E.Update({ id: "t1", title: "Still going", description: "", kind: "default" }))
  .send(toaster, plain("t1", 1000))
  .send(toaster, E.Archived({ id: "t1", card: "c9", title: "Another card" }))
  .send(toaster, E.Archive({ id: "t1", card: "c9", title: "Another card" }))
  .advance("2 seconds")
  .send(toaster, E.Archived({ id: "t2", card: "c1", title: "Write the spec" }))
  .world(Workspaces.archive.release())
  .checkpoint("archived")
  .emits(toaster, [shown("t1")]);

/**
 * Two cards archived while the first's archive is out: each has its own loading toast, and each
 * reads "Archived <title>" once its own archive is done. Wrong ending: the second archive takes
 * the first's toast, or one toast is never told.
 */
export const toasterTwoArchivesOut = toasterStory("kanban/toaster-two-archives-out")
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t2", card: "c2", title: "Pick a name" }))
  .checkpoint("both out")
  .world(Workspaces.archive.release())
  .world(Workspaces.archive.release())
  .checkpoint("both archived");

/**
 * A card's toast closed by its button, and its id archived again for another card: the id is free,
 * so a new toast loads and is told its own archive. Wrong ending: the closed toast's archive
 * answers the new one, or the new archive is refused as if the id were taken.
 */
export const toasterArchiveAfterClose = toasterStory("kanban/toaster-archive-after-close")
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .send(toaster, E.Dismiss({ id: "t1", how: "close" }))
  .checkpoint("closed")
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t1", card: "c3", title: "Fix the build" }))
  .checkpoint("archiving again")
  .world(Workspaces.archive.release())
  .checkpoint("archived again");

/**
 * While a card's undo is out, a second undo is refused, a swipe the view reports keeps its toast,
 * and a release that was never pressed takes nothing; the card back, its toast offers no second undo.
 */
export const toasterUndoOut = toasterStory("kanban/toaster-undo-out")
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .world(Workspaces.restore.hold())
  .send(toaster, E.Undo({ id: "t1" }))
  .send(toaster, E.Undo({ id: "t1" }))
  .send(toaster, E.Dismiss({ id: "t1", how: "swipe" }))
  .send(toaster, E.Release({ id: "t1", swiped: true }))
  .checkpoint("kept")
  .world(Workspaces.restore.release())
  .send(toaster, E.Undo({ id: "t1" }))
  .checkpoint("restored")
  .emits(toaster, [shown("t1")]);

/**
 * How many steps of toasts the burst takes: each shows one, and some also hover, press or close.
 */
export const BURST = 200;

const burstStep = (story: ReturnType<typeof toasterStory>, n: number) => {
  const id = `t${String(n % 40)}`;
  const shownStory = story.send(toaster, plain(id, 500 + (n % 7) * 250));

  const hovered =
    n % 9 === 0 ? shownStory.send(toaster, E.Hover({ over: n % 18 === 0 })) : shownStory;

  const pressed =
    n % 11 === 0
      ? hovered
          .send(toaster, E.Press({ id }))
          .send(toaster, E.Release({ id, swiped: n % 22 === 0 }))
      : hovered;

  const closed = n % 13 === 0 ? pressed.send(toaster, E.Dismiss({ id, how: "close" })) : pressed;

  return closed.advance(Duration.millis(n % 5));
};

/**
 * Load, L5 and S8: two hundred toasts over forty ids at most four milliseconds apart, three on
 * screen, the pointer coming and going, presses, swipes and closes among them, then a quiet
 * minute: every toast shown is closed exactly once, at most three count down at a time, and
 * nothing is left on screen and no timer is left.
 */
export const toasterBurst = Array.from({ length: BURST }, (_, n) => n)
  .reduce(burstStep, toasterStory("kanban/load-toaster-burst"))
  .checkpoint("burst")
  .send(toaster, E.Hover({ over: false }))
  .advance("1 minute")
  .checkpoint("quiet");

/**
 * Fifty-one sticky toasts, one past the toaster's fifty: the fifty newest are placed, each its own
 * `Toast`, and the oldest is left out of the copies until one closes; fifty-two closed all at once
 * leave none, placed or not.
 */
export const toasterFull = Array.from({ length: 50 }, (_, n) => n)
  .reduce(
    (story, n) => story.send(toaster, plain(`s${String(n)}`, "sticky")),
    toasterStory("kanban/toaster-full"),
  )
  .checkpoint("at fifty")
  .send(toaster, plain("s50", "sticky"))
  .checkpoint("full")
  .send(toaster, E.Dismiss({ id: "s50", how: "close" }))
  .checkpoint("one closed")
  .send(toaster, plain("s51", "sticky"))
  .send(toaster, plain("s52", "sticky"))
  .send(toaster, E.DismissAll())
  .checkpoint("all closed");

/**
 * The first half of the toaster's Stories, by name.
 */
export const toasterStoriesFirst = {
  toasterUsual: usual.toasterUsual,
  toasterQueue: usual.toasterQueue,
  toasterPreferences: usual.toasterPreferences,
  toasterPaused: usual.toasterPaused,
  toasterHidden: usual.toasterHidden,
  toasterUpdated: usual.toasterUpdated,
  toasterArchive: usual.toasterArchive,
  toasterUndo: usual.toasterUndo,
  toasterSameDeadline: usual.toasterSameDeadline,
  toasterReshown: usual.toasterReshown,
  toasterPressGone: usual.toasterPressGone,
  toasterSwiped: usual.toasterSwiped,
  toasterFocus: usual.toasterFocus,
};

/**
 * The rest of the toaster's Stories, by name; split so neither object's type grows past what the
 * compiler serializes.
 */
export const toasterStoriesRest = {
  toasterArrivesHidden,
  toasterEdges,
  toasterUndoLate: usual.toasterUndoLate,
  toasterKindChanged: usual.toasterKindChanged,
  toasterHiddenHovered: usual.toasterHiddenHovered,
  toasterPreferencesLive: usual.toasterPreferencesLive,
  toasterArchiveOut,
  toasterTwoArchivesOut,
  toasterArchiveAfterClose,
  toasterUndoOut,
  toasterFarLength,
  toasterBurst,
  toasterFull,
};
