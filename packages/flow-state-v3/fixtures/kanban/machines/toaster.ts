import { Option, Predicate, Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { archiveCard, restoreCard } from "../operations/writes.ts";
import { Preferences, TOASTS_AS_THEY_START } from "./preferences.ts";
import { Toast } from "./toast.ts";

/**
 * What a toast says it is: plain, a success, an error or still loading.
 */
export const Kind = Schema.Literals(["default", "success", "error", "loading"]);

/**
 * How long a toast shows: milliseconds, the member's preference, or until it is closed.
 */
export const Lasts = Schema.Union([Schema.Number, Schema.Literals(["default", "sticky"])]);

/**
 * A toast as the toaster lists it: its id, what it says, its kind, how long it shows, and the
 * card it is about, if any.
 */
export const Entry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.String,
  kind: Kind,
  lasts: Lasts,
  card: Schema.NullOr(Schema.String),
});

/**
 * Where a card's archive stands, as the toaster tells it: going out, done, refused with the
 * service's reason, its answer lost, or undone; each with the card's title.
 */
export const Archive = Schema.TaggedUnion({
  Archiving: { title: Schema.String },
  Archived: { title: Schema.String },
  Refused: { title: Schema.String, reason: Schema.String },
  Unsure: { title: Schema.String },
  Restored: { title: Schema.String },
});

const Id = { id: Schema.String };

/**
 * The tracker's toaster, one per page: the toasts showing, newest first, where the archive of each
 * card a toast is about stands, whether the pointer is over them and which toasts a finger or
 * pointer is pressing; how long a toast shows and how
 * many show at once are the member's preferences, read as context. A toast waits while it is
 * hovered, out of view, pressed, or its card's undo is out.
 */
export const Toaster = definition({
  id: "Kanban/Toaster",
  states: ["READY"],
  events: {
    Show: {
      id: Schema.String,
      title: Schema.String,
      description: Schema.String,
      kind: Kind,
      lasts: Lasts,
    },
    Update: { id: Schema.String, title: Schema.String, description: Schema.String, kind: Kind },
    Archive: { id: Schema.String, card: Schema.String, title: Schema.String },
    Archived: { id: Schema.String, card: Schema.String, title: Schema.String },
    Undo: Id,
    Dismiss: { id: Schema.String, how: Schema.Literals(["close", "swipe"]) },
    DismissAll: {},
    Hover: { over: Schema.Boolean },
    Press: Id,
    Release: { id: Schema.String, swiped: Schema.Boolean },
  },
  internalEvents: {
    Expired: Id,
    ArchiveDone: { card: Schema.String },
    ArchiveRefused: { card: Schema.String, reason: Schema.String },
    ArchiveUnsure: Flow.uncertain({ card: Schema.String }),
    Restored: { card: Schema.String },
    RestoreRefused: { card: Schema.String, reason: Schema.String },
    RestoreUnsure: Flow.uncertain({ card: Schema.String }),
  },
  memory: {
    toasts: Flow.initial(Schema.Array(Entry), []),
    archives: Flow.initial(Schema.Record(Schema.String, Archive), {}),
    hovered: Flow.initial(Schema.Boolean, false),
    pressed: Flow.initial(Schema.Array(Schema.String), []),
  },
  context: {
    showFor: Flow.context(Preferences.M.toastMs),
    visible: Flow.context(Preferences.M.visibleToasts),
  },
  emits: {
    Shown: { id: Schema.String, priority: Schema.Literals(["polite", "assertive"]) },
    Dismissed: {
      id: Schema.String,
      reason: Schema.Literals(["timeout", "close", "swipe"]),
    },
    DismissedAll: { ids: Schema.Array(Schema.String) },
    Focus: { target: Schema.String },
  },
  operations: ({ E }) => ({
    archiveCard: archiveCard.outcomes({
      success: E.ArchiveDone.from((_, { input }) => ({ card: input.card })),
      failure: {
        Refused: E.ArchiveRefused.from((e, { input }) => ({ card: input.card, reason: e.reason })),
      },
      unknown: E.ArchiveUnsure.from((_, { input }) => ({ card: input.card })),
    }),
    restoreCard: restoreCard.outcomes({
      success: E.Restored.from((_, { input }) => ({ card: input.card })),
      failure: {
        Refused: E.RestoreRefused.from((e, { input }) => ({ card: input.card, reason: e.reason })),
      },
      unknown: E.RestoreUnsure.from((_, { input }) => ({ card: input.card })),
    }),
  }),
  traits: { stack: Toast.each({ of: "toasts", by: "id", max: 50 }) },
  schedules: {
    expire: {
      key: Id,
      pausedBy: ["Hovered", "Hidden", "Pressing", "Undoing"],
      restartOn: Schema.Struct({ title: Schema.String, kind: Kind }),
    },
  },
});

type Memory = typeof Toaster.Memory.Type;

type Listed = typeof Entry.Type;

type Stand = typeof Archive.Type;

const entryOf = (memory: Memory, id: string) =>
  Option.fromUndefinedOr(memory.toasts.find((t) => t.id === id));

const isListed = (memory: Memory, id: string) => Option.isSome(entryOf(memory, id));

// The card a listed toast is about, if any.
const cardOf = (memory: Memory, id: string) =>
  Option.flatMap(entryOf(memory, id), (t) => Option.fromNullOr(t.card));

// The toast about a card, if one is listed.
const aboutCard = (memory: Memory, card: string) =>
  Option.fromUndefinedOr(memory.toasts.find((t) => t.card === card));

const standOf = (memory: Memory, card: string) => Option.fromUndefinedOr(memory.archives[card]);

const stands = (memory: Memory, card: string, tag: Stand["_tag"]) =>
  Option.exists(standOf(memory, card), (a) => a._tag === tag);

// What a toast about a card says for where its archive stands.
const wordsOf = (stand: Stand) => {
  const said = {
    Archiving: { title: `Archiving ${stand.title}`, description: "", kind: "loading" },
    Archived: { title: `Archived ${stand.title}`, description: "", kind: "success" },
    Refused: {
      title: `Couldn't archive ${stand.title}`,
      description: Archive.isAnyOf(["Refused"])(stand) ? stand.reason : "",
      kind: "error",
    },
    Unsure: { title: `Not sure ${stand.title} was archived`, description: "", kind: "error" },
    Restored: { title: `Restored ${stand.title}`, description: "", kind: "success" },
  } as const satisfies Record<Stand["_tag"], Pick<Listed, "title" | "description" | "kind">>;

  return said[stand._tag];
};

// The one writer of the list: every change of the toasts goes through it. A card toast's words are
// derived here from its card's archive, never written by an event; a press and a card's archive
// leave with the last toast about them, in the same turn.
const withToasts = (memory: Memory, toasts: ReadonlyArray<Listed>, archives = memory.archives) => ({
  toasts: toasts.map((t) =>
    t.card === null
      ? t
      : Option.match(Option.fromUndefinedOr(archives[t.card]), {
          onNone: () => t,
          onSome: (stand) => ({ ...t, ...wordsOf(stand) }),
        }),
  ),
  pressed: memory.pressed.filter((id) => toasts.some((t) => t.id === id)),
  archives: Object.fromEntries(
    Object.entries(archives).filter(([card]) => toasts.some((t) => t.card === card)),
  ),
});

// A toast shown: a new id is listed first; a known id is changed where it is.
const shownAfter = (memory: Memory, entry: Listed, archives = memory.archives) =>
  withToasts(
    memory,
    isListed(memory, entry.id)
      ? memory.toasts.map((t) => (t.id === entry.id ? entry : t))
      : [entry, ...memory.toasts],
    archives,
  );

// A card's first toast, listed under `id`, its archive standing as `stand`.
const aboutAfter = (memory: Memory, id: string, card: string, stand: Stand) =>
  shownAfter(
    memory,
    { id, ...wordsOf(stand), lasts: "default", card },
    { ...memory.archives, [card]: stand },
  );

// A card's archive moves on: its one toast says so, whatever id named it, its length kept.
const movedAfter = (memory: Memory, card: string, stand: Stand) =>
  withToasts(memory, memory.toasts, { ...memory.archives, [card]: stand });

// A card with a toast already: the event addresses that toast, whatever id it carries.
const hasToast = (memory: Memory, card: string) => Option.isSome(aboutCard(memory, card));

const titleOf = (memory: Memory, card: string) => Option.getOrThrow(standOf(memory, card)).title;

const removedAfter = (memory: Memory, id: string) =>
  withToasts(
    memory,
    memory.toasts.filter((t) => t.id !== id),
  );

const plainOf = (event: typeof Toaster.E.Show.Type) => ({ ...event, card: null });

// Where focus goes when a toast is closed by its button: the toast after it, else the one before,
// else the page.
const focusAfter = (memory: Memory, id: string) => {
  const at = memory.toasts.findIndex((t) => t.id === id);

  return memory.toasts[at + 1]?.id ?? memory.toasts[at - 1]?.id ?? "page";
};

// A toast about no card: its words are its own, and a swipe may take it.
const noCard = (memory: Memory, id: string) =>
  isListed(memory, id) && Option.isNone(cardOf(memory, id));

// The toasts that count down: neither loading nor sticky.
const timed = (memory: Memory) =>
  memory.toasts.filter((t) => t.kind !== "loading" && t.lasts !== "sticky");

const lengthOf = (memory: Memory, id: string, showFor: number) =>
  Option.match(entryOf(memory, id), {
    onNone: () => showFor,
    onSome: (t) => (Predicate.isNumber(t.lasts) ? t.lasts : showFor),
  });

/**
 * The toaster: a toast shown under a new id is listed first and announced, an error at once; shown
 * again under its id it changes in place. A toast counts down its own length, else the member's,
 * from when it is shown or its title or kind last changed; a loading or sticky toast never does. It
 * waits while the pointer is over the toaster, while it is out of view (past the member's count
 * from the newest), while it is pressed and while its card's undo is out, each reason on its own.
 * Closing one by its button moves focus to the toast after it, else the one before, else the page;
 * a swipe of a pressed toast, or one the view closes by a swipe, takes it without moving focus,
 * unless its card's undo is out; closing all empties the list and tells the view every id it
 * closed, newest first. A toast about a card says only what its archive says: an update or a show
 * under its id is refused, and so is an archive of another card, or of a card, under the id of a
 * toast about none or another. An archive shows its card's toast loading until the workspace
 * answers, then its result; an undo, offered once the card is archived and not while one is out,
 * brings the card back and says so, and a refused or lost undo shows on its toast. Each toast in
 * the list is placed as a `Toast`.
 */
export const ToasterMachine = machine(Toaster, ({ S, E, O, emits }) => ({
  default: S.READY,
  traits: { stack: { input: ({ item }) => ({ id: item.id }) } },
  on: {
    Show: [
      {
        guard: [({ memory, event }) => !isListed(memory, event.id) || deny("Listed")],
        updateMemory: ({ memory, event }) => shownAfter(memory, plainOf(event)),
        emit: [
          emits.Shown.from(({ event }) => ({
            id: event.id,
            priority: event.kind === "error" ? "assertive" : "polite",
          })),
        ],
      },
      {
        guard: [({ memory, event }) => noCard(memory, event.id) || deny("AboutACard")],
        updateMemory: ({ memory, event }) => shownAfter(memory, plainOf(event)),
      },
    ],
    Update: {
      guard: [
        ({ memory, event }) => isListed(memory, event.id) || deny("Closed"),
        ({ memory, event }) => noCard(memory, event.id) || deny("AboutACard"),
      ],
      updateMemory: ({ memory, event }) =>
        withToasts(
          memory,
          memory.toasts.map((t) => (t.id === event.id ? { ...t, ...event } : t)),
        ),
    },
    Archive: [
      {
        guard: [
          ({ memory, event }) => !isListed(memory, event.id) || deny("Listed"),
          ({ memory, event }) => !hasToast(memory, event.card) || deny("CardShown"),
        ],
        updateMemory: ({ memory, event }) =>
          aboutAfter(
            memory,
            event.id,
            event.card,
            Archive.cases.Archiving.make({ title: event.title }),
          ),
        emit: [emits.Shown.from(({ event }) => ({ id: event.id, priority: "polite" }))],
        actions: [O.archiveCard.commit(({ event }) => ({ card: event.card }))],
      },
      {
        guard: [({ memory, event }) => hasToast(memory, event.card) || deny("AboutACard")],
        updateMemory: ({ memory, event }) =>
          movedAfter(memory, event.card, Archive.cases.Archiving.make({ title: event.title })),
        actions: [O.archiveCard.commit(({ event }) => ({ card: event.card }))],
      },
    ],
    Archived: [
      {
        guard: [
          ({ memory, event }) => !isListed(memory, event.id) || deny("Listed"),
          ({ memory, event }) => !hasToast(memory, event.card) || deny("CardShown"),
        ],
        updateMemory: ({ memory, event }) =>
          aboutAfter(
            memory,
            event.id,
            event.card,
            Archive.cases.Archived.make({ title: event.title }),
          ),
        emit: [emits.Shown.from(({ event }) => ({ id: event.id, priority: "polite" }))],
      },
      {
        guard: [({ memory, event }) => hasToast(memory, event.card) || deny("AboutACard")],
        updateMemory: ({ memory, event }) =>
          movedAfter(memory, event.card, Archive.cases.Archived.make({ title: event.title })),
      },
    ],
    ArchiveDone: [
      {
        guard: [({ memory, event }) => stands(memory, event.card, "Archiving") || deny("NotOut")],
        updateMemory: ({ memory, event }) =>
          movedAfter(
            memory,
            event.card,
            Archive.cases.Archived.make({ title: titleOf(memory, event.card) }),
          ),
      },
      {},
    ],
    ArchiveRefused: [
      {
        guard: [({ memory, event }) => stands(memory, event.card, "Archiving") || deny("NotOut")],
        updateMemory: ({ memory, event }) =>
          movedAfter(
            memory,
            event.card,
            Archive.cases.Refused.make({
              title: titleOf(memory, event.card),
              reason: event.reason,
            }),
          ),
      },
      {},
    ],
    ArchiveUnsure: [
      {
        guard: [({ memory, event }) => stands(memory, event.card, "Archiving") || deny("NotOut")],
        updateMemory: ({ memory, event }) =>
          movedAfter(
            memory,
            event.card,
            Archive.cases.Unsure.make({ title: titleOf(memory, event.card) }),
          ),
        actions: [O.archiveCard.cancel],
      },
      { actions: [O.archiveCard.cancel] },
    ],
    Undo: {
      guard: [
        ({ memory, event }) =>
          Option.exists(cardOf(memory, event.id), (card) => stands(memory, card, "Archived")) ||
          deny("NothingToUndo"),
        O.restoreCard.idle(({ memory, event }) => ({
          card: Option.getOrThrow(cardOf(memory, event.id)),
        })),
      ],
      actions: [
        O.restoreCard.commit(({ memory, event }) => ({
          card: Option.getOrThrow(cardOf(memory, event.id)),
        })),
      ],
    },
    Restored: [
      {
        guard: [({ memory, event }) => stands(memory, event.card, "Archived") || deny("Gone")],
        updateMemory: ({ memory, event }) =>
          movedAfter(
            memory,
            event.card,
            Archive.cases.Restored.make({ title: titleOf(memory, event.card) }),
          ),
        raise: [
          E.stack.UndoDone.from(({ memory, event }) => ({
            id: Option.getOrThrow(aboutCard(memory, event.card)).id,
          })),
        ],
      },
      {},
    ],
    RestoreRefused: [
      {
        guard: [
          ({ memory, event }) => Option.isSome(aboutCard(memory, event.card)) || deny("Gone"),
        ],
        raise: [
          E.stack.UndoFailed.from(({ memory, event }) => ({
            id: Option.getOrThrow(aboutCard(memory, event.card)).id,
            reason: event.reason,
          })),
        ],
      },
      {},
    ],
    RestoreUnsure: [
      {
        guard: [
          ({ memory, event }) => Option.isSome(aboutCard(memory, event.card)) || deny("Gone"),
        ],
        raise: [
          E.stack.UndoFailed.from(({ memory, event }) => ({
            id: Option.getOrThrow(aboutCard(memory, event.card)).id,
            reason: "unsure",
          })),
        ],
        actions: [O.restoreCard.cancel],
      },
      { actions: [O.restoreCard.cancel] },
    ],
    Dismiss: [
      {
        guard: [
          ({ memory, event }) => isListed(memory, event.id) || deny("Closed"),
          ({ event }) => event.how === "close" || deny("Swiped"),
        ],
        updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
        emit: [
          emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "close" })),
          emits.Focus.from(({ memory, event }) => ({ target: focusAfter(memory, event.id) })),
        ],
      },
      {
        guard: [({ memory, event }) => noCard(memory, event.id) || deny("AboutACard")],
        updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
        emit: [emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "swipe" }))],
      },
      {
        guard: [
          ({ memory, event }) => Option.isSome(cardOf(memory, event.id)) || deny("Closed"),
          O.restoreCard.idle(({ memory, event }) => ({
            card: Option.getOrThrow(cardOf(memory, event.id)),
          })),
        ],
        updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
        emit: [emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "swipe" }))],
      },
    ],
    DismissAll: {
      updateMemory: ({ memory }) => withToasts(memory, []),
      emit: [emits.DismissedAll.from(({ memory }) => ({ ids: memory.toasts.map((t) => t.id) }))],
    },
    Expired: {
      guard: [({ memory, event }) => isListed(memory, event.id) || deny("Closed")],
      updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
      emit: [emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "timeout" }))],
    },
    Hover: { updateMemory: ({ event }) => ({ hovered: event.over }) },
    Press: {
      guard: [
        ({ memory, event }) => isListed(memory, event.id) || deny("Closed"),
        ({ memory, event }) => !memory.pressed.includes(event.id) || deny("Pressed"),
      ],
      updateMemory: ({ memory, event }) => ({ pressed: [...memory.pressed, event.id] }),
    },
    Release: [
      {
        guard: [
          ({ memory, event }) =>
            (event.swiped && memory.pressed.includes(event.id) && noCard(memory, event.id)) ||
            deny("Kept"),
        ],
        updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
        emit: [emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "swipe" }))],
      },
      {
        guard: [
          ({ memory, event }) =>
            (event.swiped &&
              memory.pressed.includes(event.id) &&
              Option.isSome(cardOf(memory, event.id))) ||
            deny("Kept"),
          O.restoreCard.idle(({ memory, event }) => ({
            card: Option.getOrThrow(cardOf(memory, event.id)),
          })),
        ],
        updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
        emit: [emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "swipe" }))],
      },
      {
        updateMemory: ({ memory, event }) => ({
          pressed: memory.pressed.filter((id) => id !== event.id),
        }),
      },
    ],
  },
  states: {
    READY: {
      schedules: {
        expire: {
          keys: ({ memory }) => timed(memory).map((t) => ({ id: t.id })),
          schedule: ({ key, memory, context }) =>
            lengthOf(memory, key.id, context.showFor ?? TOASTS_AS_THEY_START.showFor),
          restartOn: ({ key, memory }) =>
            Option.match(entryOf(memory, key.id), {
              onNone: () => ({ title: "", kind: "default" as const }),
              onSome: (t) => ({ title: t.title, kind: t.kind }),
            }),
          paused: {
            Hovered: ({ memory }) => memory.hovered,
            Hidden: ({ key, memory, context }) =>
              memory.toasts.findIndex((t) => t.id === key.id) >=
              (context.visible ?? TOASTS_AS_THEY_START.visible),
            Pressing: ({ key, memory }) => memory.pressed.includes(key.id),
            Undoing: ({ key, memory, operations }) =>
              Option.exists(cardOf(memory, key.id), (card) =>
                Option.exists(O.restoreCard.get(operations, { card }), (row) => row.pending),
              ),
          },
          send: E.Expired.from(({ key }) => ({ id: key.id })),
        },
      },
    },
  },
}));
