import { Duration } from "effect";
import { Story } from "../../../src/host/testing/index.ts";
import { Preferences } from "../machines/preferences.ts";
import { Toaster } from "../machines/toaster.ts";
import { BoardsFake } from "../server/boards.ts";
import { Workspaces, WorkspaceFake } from "../server/workspace.ts";
import { kanbanUiSetup, preferences, toaster } from "../ui-app.ts";

const E = Toaster.E;

/**
 * The tracker's page with its toaster and the member's preferences as they start: a toast shows
 * for five seconds, three at once.
 */
export const toasterStory = (id: string) =>
  Story.app(kanbanUiSetup, { id, fixtures: [BoardsFake, WorkspaceFake] })
    .ensure(preferences)
    .ensure(toaster);

/**
 * A plain toast that shows for `lasts`.
 */
export const plain = (id: string, lasts: typeof Toaster.E.Show.Type.lasts = "default") =>
  E.Show({ id, title: id, description: "", kind: "default", lasts });

const shown = (id: string, priority: "polite" | "assertive" = "polite") =>
  ({ name: "Shown", payload: { id, priority } }) as const;

const dismissed = (id: string, reason: "timeout" | "close" | "swipe" | "all") =>
  ({ name: "Dismissed", payload: { id, reason } }) as const;

const focus = (target: string) => ({ name: "Focus", payload: { target } }) as const;

/**
 * "Saved" shows for the member's five seconds and goes; an error is announced at once and shows
 * for the eight seconds it asks; a loading toast stays until it is updated, then counts the
 * member's five seconds from its update.
 */
export const toasterUsual = toasterStory("kanban/toaster-usual")
  .send(
    toaster,
    E.Show({ id: "saved", title: "Saved", description: "", kind: "success", lasts: "default" }),
  )
  .emits(toaster, [shown("saved")])
  .advance("4999 millis")
  .checkpoint("showing")
  .advance("1 millis")
  .emits(toaster, [dismissed("saved", "timeout")])
  .checkpoint("gone")
  .send(
    toaster,
    E.Show({
      id: "sync",
      title: "Sync failed",
      description: "offline",
      kind: "error",
      lasts: 8000,
    }),
  )
  .send(
    toaster,
    E.Show({
      id: "upload",
      title: "Uploading",
      description: "",
      kind: "loading",
      lasts: "default",
    }),
  )
  .emits(toaster, [shown("sync", "assertive"), shown("upload")])
  .checkpoint("two")
  .advance("1 minute")
  .emits(toaster, [dismissed("sync", "timeout")])
  .checkpoint("loading stays")
  .send(
    toaster,
    E.Update({ id: "upload", title: "Uploaded", description: "report.pdf", kind: "success" }),
  )
  .emits(toaster, [])
  .checkpoint("updated")
  .advance("5 seconds")
  .emits(toaster, [dismissed("upload", "timeout")])
  .checkpoint("end");

/**
 * Three toasts listed newest first; "b" shown again under its id is changed in place, not added
 * nor announced; closing "a" by its button sends focus to the toast before it; closing all says
 * so for each, newest first; an update of a closed toast is refused and brings nothing back.
 */
export const toasterQueue = toasterStory("kanban/toaster-queue")
  .send(toaster, plain("a"))
  .send(toaster, plain("b"))
  .send(toaster, plain("c"))
  .emits(toaster, [shown("a"), shown("b"), shown("c")])
  .checkpoint("three")
  .send(
    toaster,
    E.Show({ id: "b", title: "b again", description: "now", kind: "success", lasts: 1000 }),
  )
  .emits(toaster, [])
  .checkpoint("b again")
  .send(toaster, E.Dismiss({ id: "a", how: "close" }))
  .emits(toaster, [dismissed("a", "close"), focus("b")])
  .send(toaster, E.DismissAll())
  .emits(toaster, [dismissed("c", "all"), dismissed("b", "all")])
  .send(toaster, E.Update({ id: "b", title: "late", description: "", kind: "default" }))
  .emits(toaster, [])
  .checkpoint("closed");

/**
 * The member asks for eight-second toasts, after asking for none at once and for a negative
 * length, both refused: a toast with no length of its own shows for eight seconds; a sticky one
 * stays until it is closed.
 */
export const toasterPreferences = toasterStory("kanban/toaster-preferences")
  .send(preferences, Preferences.E.SetToasts({ showFor: 8000, visible: 0 }))
  .send(preferences, Preferences.E.SetToasts({ showFor: -1, visible: 3 }))
  .send(preferences, Preferences.E.SetToasts({ showFor: 8000, visible: 3 }))
  .send(toaster, plain("a"))
  .send(toaster, plain("pinned", "sticky"))
  .advance("7999 millis")
  .checkpoint("before")
  .advance("1 millis")
  .emits(toaster, [shown("a"), shown("pinned"), dismissed("a", "timeout")])
  .advance("1 hour")
  .emits(toaster, [])
  .checkpoint("pinned stays");

/**
 * A four-second toast hovered after one second keeps its three seconds however long the pointer
 * stays; pressed too, it is held by both; the pointer leaving still leaves it held by the press;
 * the press let go, it counts down from its three seconds.
 */
export const toasterPaused = toasterStory("kanban/toaster-paused")
  .send(toaster, plain("a", 4000))
  .advance("1 second")
  .send(toaster, E.Hover({ over: true }))
  .advance("10 seconds")
  .checkpoint("hovered")
  .send(toaster, E.Press({ id: "a" }))
  .checkpoint("both")
  .send(toaster, E.Hover({ over: false }))
  .advance("5 seconds")
  .checkpoint("pressed")
  .send(toaster, E.Release({ id: "a", swiped: false }))
  .checkpoint("let go")
  .advance("2999 millis")
  .checkpoint("almost")
  .advance("1 millis")
  .emits(toaster, [shown("a"), dismissed("a", "timeout")])
  .checkpoint("end");

/**
 * With one toast on screen, "a" pushed out of view by "b" half a second in waits with its time;
 * "b" goes at its own two seconds; "a", back in view, counts down from its one and a half.
 */
export const toasterHidden = toasterStory("kanban/toaster-hidden")
  .send(preferences, Preferences.E.SetToasts({ showFor: 5000, visible: 1 }))
  .send(toaster, plain("a", 2000))
  .advance("500 millis")
  .send(toaster, plain("b", 2000))
  .checkpoint("pushed")
  .advance("2 seconds")
  .emits(toaster, [shown("a"), shown("b"), dismissed("b", "timeout")])
  .checkpoint("back")
  .advance("1499 millis")
  .checkpoint("almost")
  .advance("1 millis")
  .emits(toaster, [dismissed("a", "timeout")])
  .checkpoint("end");

/**
 * A one-second toast changed at 900 ms counts its second again; an update that changes nothing
 * does not; hovered, it waits; a sticky toast shown again with a length starts counting it.
 */
export const toasterUpdated = toasterStory("kanban/toaster-updated")
  .send(toaster, plain("a", 1000))
  .advance("900 millis")
  .send(toaster, E.Update({ id: "a", title: "a changed", description: "", kind: "default" }))
  .checkpoint("restarted")
  .advance("900 millis")
  .send(toaster, E.Update({ id: "a", title: "a changed", description: "more", kind: "default" }))
  .checkpoint("same title")
  .send(toaster, E.Hover({ over: true }))
  .advance("5 seconds")
  .send(toaster, E.Hover({ over: false }))
  .advance("100 millis")
  .emits(toaster, [shown("a"), dismissed("a", "timeout")])
  .send(toaster, plain("p", "sticky"))
  .advance("10 seconds")
  .send(toaster, plain("p", 1000))
  .checkpoint("p counts")
  .advance("1 second")
  .emits(toaster, [shown("p"), dismissed("p", "timeout")])
  .checkpoint("end");

/**
 * A card archived with its own toast: "Archiving <title>" loads while the archive is out and never
 * times out; the archive done, it reads "Archived <title>", a success shown for the member's five
 * seconds from then. A refused archive reads "Couldn't archive <title>", an error with the
 * service's reason; one whose answer is lost reads "Not sure <title> was archived", an error. A
 * toast closed while its archive is out stays closed, and the card is still archived.
 */
export const toasterArchive = toasterStory("kanban/toaster-archive")
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .checkpoint("archiving")
  .advance("1 minute")
  .checkpoint("still archiving")
  .world(Workspaces.archive.release())
  .checkpoint("archived")
  .advance("5 seconds")
  .checkpoint("archived gone")
  .world(Workspaces.refuse({ card: "c2", reason: "locked" }))
  .send(toaster, E.Archive({ id: "t2", card: "c2", title: "Pick a name" }))
  .checkpoint("refused")
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t3", card: "c3", title: "Fix the build" }))
  .send(toaster, E.Dismiss({ id: "t3", how: "close" }))
  .world(Workspaces.archive.release())
  .checkpoint("closed while out")
  .world(Workspaces.archive.drop({ at: "response" }))
  .send(toaster, E.Archive({ id: "t4", card: "c4", title: "Ship it" }))
  .checkpoint("unsure")
  .emits(toaster, [
    shown("t1"),
    dismissed("t1", "timeout"),
    shown("t2"),
    shown("t3"),
    dismissed("t3", "close"),
    focus("t2"),
    shown("t4"),
  ]);

/**
 * An archived card's toast offers Undo. While the undo is out the toast waits with its time
 * (`Undoing`), and a swipe lets go of the press but cannot take the toast; the card back, the
 * toast reads "Restored <title>" and counts five seconds again. A refused undo shows its reason on
 * the toast; the toast closed by its button and shown again under its id shows none. An undo refused after its toast was closed and its id taken by
 * another toast shows on none. Wrong ending: the refusal shows on a toast about another thing.
 */
export const toasterUndo = toasterStory("kanban/toaster-undo")
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .advance("1 second")
  .world(Workspaces.restore.hold())
  .send(toaster, E.Undo({ id: "t1" }))
  .send(toaster, E.Press({ id: "t1" }))
  .send(toaster, E.Release({ id: "t1", swiped: true }))
  .checkpoint("kept")
  .advance("10 seconds")
  .checkpoint("waiting")
  .world(Workspaces.restore.release())
  .checkpoint("restored")
  .advance("4999 millis")
  .checkpoint("counted again")
  .send(toaster, E.Archive({ id: "t2", card: "c2", title: "Pick a name" }))
  .world(Workspaces.refuse({ card: "c2", reason: "locked" }))
  .send(toaster, E.Undo({ id: "t2" }))
  .checkpoint("undo refused")
  .send(toaster, E.Dismiss({ id: "t2", how: "close" }))
  .send(toaster, plain("t2", "sticky"))
  .checkpoint("t2 again")
  .send(toaster, E.Archive({ id: "t3", card: "c3", title: "Fix the build" }))
  .world(Workspaces.restore.hold(), Workspaces.refuse({ card: "c3", reason: "gone" }))
  .send(toaster, E.Undo({ id: "t3" }))
  .send(toaster, E.Dismiss({ id: "t3", how: "close" }))
  .send(toaster, plain("t3", "sticky"))
  .world(Workspaces.restore.release())
  .checkpoint("late refusal")
  .emits(toaster, [
    shown("t1"),
    shown("t2"),
    dismissed("t2", "close"),
    focus("t1"),
    shown("t2"),
    shown("t3"),
    dismissed("t3", "close"),
    focus("t2"),
    shown("t3"),
  ]);

/**
 * An undo still out when its toast would have closed: the toast waits; the undo refused, the
 * toast shows why and closes with the four seconds it had left; a second toast's undo whose
 * answer is lost reads "unsure" and closes the same way. Wrong ending: a toast that never closes.
 */
export const toasterUndoLate = toasterStory("kanban/toaster-undo-late")
  .send(toaster, E.Archive({ id: "t4", card: "c4", title: "Ship it" }))
  .advance("1 second")
  .world(Workspaces.restore.hold(), Workspaces.refuse({ card: "c4", reason: "locked" }))
  .send(toaster, E.Undo({ id: "t4" }))
  .advance("10 seconds")
  .checkpoint("refused late")
  .world(Workspaces.restore.release())
  .checkpoint("t4 counts")
  .advance("4 seconds")
  .checkpoint("t4 closed")
  .send(toaster, E.Archive({ id: "t5", card: "c5", title: "Plan it" }))
  .advance("1 second")
  .world(Workspaces.restore.hold())
  .send(toaster, E.Undo({ id: "t5" }))
  .advance("10 seconds")
  .world(Workspaces.restore.lose())
  .checkpoint("t5 unsure")
  .advance("4 seconds")
  .emits(toaster, [
    shown("t4"),
    dismissed("t4", "timeout"),
    shown("t5"),
    dismissed("t5", "timeout"),
  ])
  .checkpoint("t5 closed");

/**
 * A toast whose kind changes, its title the same, counts its full time again.
 */
export const toasterKindChanged = toasterStory("kanban/toaster-kind-changed")
  .send(toaster, plain("k", 1000))
  .advance("600 millis")
  .send(toaster, E.Update({ id: "k", title: "k", description: "", kind: "success" }))
  .checkpoint("restarted")
  .advance("999 millis")
  .checkpoint("almost")
  .advance("1 millis")
  .emits(toaster, [shown("k"), dismissed("k", "timeout")])
  .checkpoint("end");

/**
 * With one toast on screen, "a" out of view and hovered at once: the hover leaving first, it
 * still waits out of view; back in view first, it still waits for the hover. Each reason clears
 * alone, and the time left never moves while either holds.
 */
export const toasterHiddenHovered = toasterStory("kanban/toaster-hidden-hovered")
  .send(preferences, Preferences.E.SetToasts({ showFor: 5000, visible: 1 }))
  .send(toaster, plain("a", 2000))
  .advance("500 millis")
  .send(toaster, plain("b", 2000))
  .send(toaster, E.Hover({ over: true }))
  .checkpoint("both")
  .send(toaster, E.Dismiss({ id: "b", how: "close" }))
  .checkpoint("hover holds")
  .send(toaster, E.Hover({ over: false }))
  .checkpoint("a resumes")
  .send(toaster, plain("c", 2000))
  .send(toaster, E.Hover({ over: true }))
  .checkpoint("both again")
  .send(toaster, E.Hover({ over: false }))
  .checkpoint("hidden holds")
  .advance("2 seconds")
  .checkpoint("c gone")
  .advance("1500 millis")
  .emits(toaster, [
    shown("a"),
    shown("b"),
    dismissed("b", "close"),
    focus("a"),
    shown("c"),
    dismissed("c", "timeout"),
    dismissed("a", "timeout"),
  ])
  .checkpoint("end");

/**
 * The member changes the preferences while two five-second toasts show: one at once and longer
 * toasts. Visibility applies at once, so the older toast waits out of view; the running toasts
 * keep their five seconds; a toast shown after counts eight, and puts the second out of view too.
 */
export const toasterPreferencesLive = toasterStory("kanban/toaster-preferences-live")
  .send(toaster, plain("a"))
  .send(toaster, plain("b"))
  .advance("1 second")
  .send(preferences, Preferences.E.SetToasts({ showFor: 8000, visible: 1 }))
  .checkpoint("changed")
  .send(toaster, plain("c"))
  .checkpoint("c shown")
  .emits(toaster, [shown("a"), shown("b"), shown("c")]);

/**
 * "b" then "a" shown in the same instant both run out in the same instant: each goes in its own
 * turn, "a" first, by its id.
 */
export const toasterSameDeadline = toasterStory("kanban/toaster-same-deadline")
  .send(toaster, plain("b", 1000))
  .send(toaster, plain("a", 1000))
  .advance("1 second")
  .emits(toaster, [shown("b"), shown("a"), dismissed("a", "timeout"), dismissed("b", "timeout")])
  .checkpoint("end");

/**
 * "x" closed a millisecond before its time and shown again: the old timer's firing does not take
 * the new toast, which shows its full second. Wrong ending: the new toast gone at once.
 */
export const toasterReshown = toasterStory("kanban/toaster-reshown")
  .send(toaster, plain("x", 1000))
  .advance("999 millis")
  .send(toaster, E.Dismiss({ id: "x", how: "close" }))
  .send(toaster, plain("x", 1000))
  .advance("1 millis")
  .checkpoint("old time")
  .advance("998 millis")
  .checkpoint("almost")
  .advance("1 millis")
  .emits(toaster, [
    shown("x"),
    dismissed("x", "close"),
    focus("page"),
    shown("x"),
    dismissed("x", "timeout"),
  ])
  .checkpoint("end");

/**
 * A toast pressed cannot be pressed again by a second finger; every toast closed under the press,
 * the press goes with them, so "a" shown again counts down. Wrong ending: a press left behind
 * holds the new "a" for good.
 */
export const toasterPressGone = toasterStory("kanban/toaster-press-gone")
  .send(toaster, plain("a", 1000))
  .send(toaster, E.Press({ id: "a" }))
  .send(toaster, E.Press({ id: "a" }))
  .checkpoint("pressed once")
  .send(toaster, E.DismissAll())
  .checkpoint("all closed")
  .send(toaster, plain("a", 1000))
  .checkpoint("shown again")
  .advance("1 second")
  .emits(toaster, [shown("a"), dismissed("a", "all"), shown("a"), dismissed("a", "timeout")])
  .checkpoint("end");

/**
 * A swipe takes a toast without moving focus; a press let go short of a swipe leaves it.
 */
export const toasterSwiped = toasterStory("kanban/toaster-swiped")
  .send(toaster, plain("a", "sticky"))
  .send(toaster, plain("b", "sticky"))
  .send(toaster, E.Press({ id: "a" }))
  .send(toaster, E.Release({ id: "a", swiped: false }))
  .send(toaster, E.Press({ id: "b" }))
  .send(toaster, E.Release({ id: "b", swiped: true }))
  .emits(toaster, [shown("a"), shown("b"), dismissed("b", "swipe")])
  .checkpoint("end");

/**
 * Closing by the button sends focus to the toast after it in the list, else the one before,
 * else back to the page.
 */
export const toasterFocus = toasterStory("kanban/toaster-focus")
  .send(toaster, plain("a", "sticky"))
  .send(toaster, plain("b", "sticky"))
  .send(toaster, plain("c", "sticky"))
  .emits(toaster, [shown("a"), shown("b"), shown("c")])
  .send(toaster, E.Dismiss({ id: "b", how: "close" }))
  .emits(toaster, [dismissed("b", "close"), focus("a")])
  .send(toaster, E.Dismiss({ id: "a", how: "close" }))
  .emits(toaster, [dismissed("a", "close"), focus("c")])
  .send(toaster, E.Dismiss({ id: "c", how: "close" }))
  .emits(toaster, [dismissed("c", "close"), focus("page")])
  .checkpoint("end");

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
 * While a card's archive is out its toast offers no undo, and an update of the loading toast does
 * not swallow the archive's answer.
 */
export const toasterArchiveOut = toasterStory("kanban/toaster-archive-out")
  .world(Workspaces.archive.hold())
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .send(toaster, E.Undo({ id: "t1" }))
  .send(toaster, E.Update({ id: "t1", title: "Still going", description: "", kind: "default" }))
  .world(Workspaces.archive.release())
  .checkpoint("archived")
  .emits(toaster, [shown("t1")]);

/**
 * While a card's undo is out, a swipe the view reports keeps its toast, and a release that was
 * never pressed takes nothing; the card back, its toast offers no second undo.
 */
export const toasterUndoOut = toasterStory("kanban/toaster-undo-out")
  .send(toaster, E.Archive({ id: "t1", card: "c1", title: "Write the spec" }))
  .world(Workspaces.restore.hold())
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
 * `Toast`, and the oldest is left out of the copies until one closes.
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
  .checkpoint("one closed");

/**
 * Every Story of the toaster, by name.
 */
export const toasterStories = {
  toasterUsual,
  toasterQueue,
  toasterPreferences,
  toasterPaused,
  toasterHidden,
  toasterUpdated,
  toasterArchive,
  toasterUndo,
  toasterSameDeadline,
  toasterReshown,
  toasterPressGone,
  toasterSwiped,
  toasterFocus,
  toasterArrivesHidden,
  toasterEdges,
  toasterUndoLate,
  toasterKindChanged,
  toasterHiddenHovered,
  toasterPreferencesLive,
  toasterArchiveOut,
  toasterUndoOut,
  toasterFarLength,
  toasterBurst,
  toasterFull,
};
