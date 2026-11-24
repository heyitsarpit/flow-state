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

const Id = { id: Schema.String };

/**
 * The tracker's toaster, one per page: the toasts showing, newest first, the title of each card a
 * toast is about, whether the pointer is over them and which toasts a finger or pointer is pressing; how long a toast shows and how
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
    subjects: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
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
      reason: Schema.Literals(["timeout", "close", "swipe", "all"]),
    },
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

const entryOf = (memory: Memory, id: string) =>
  Option.fromUndefinedOr(memory.toasts.find((t) => t.id === id));

const isListed = (memory: Memory, id: string) => Option.isSome(entryOf(memory, id));

// The card a listed toast is about, if any.
const cardOf = (memory: Memory, id: string) =>
  Option.flatMap(entryOf(memory, id), (t) => Option.fromNullOr(t.card));

// The toast about a card, if one is listed.
const aboutCard = (memory: Memory, card: string) =>
  Option.fromUndefinedOr(memory.toasts.find((t) => t.card === card));

const isLoadingAbout = (memory: Memory, card: string) =>
  Option.exists(aboutCard(memory, card), (t) => t.kind === "loading");

// The one writer of the list: every change of the toasts goes through it, so a press and a card's
// title leave with the last toast about them, in the same turn.
const withToasts = (memory: Memory, toasts: ReadonlyArray<Listed>, titles = memory.subjects) => ({
  toasts,
  pressed: memory.pressed.filter((id) => toasts.some((t) => t.id === id)),
  subjects: Object.fromEntries(
    Object.entries(titles).filter(([card]) => toasts.some((t) => t.card === card)),
  ),
});

// A toast shown: a new id is listed first; a known id is changed where it is.
const shownAfter = (memory: Memory, entry: Listed, titles = memory.subjects) =>
  withToasts(
    memory,
    isListed(memory, entry.id)
      ? memory.toasts.map((t) => (t.id === entry.id ? entry : t))
      : [entry, ...memory.toasts],
    titles,
  );

// A toast about a card, shown: the card's title is kept for what the toast says next.
const aboutAfter = (memory: Memory, entry: Listed, card: string, title: string) =>
  shownAfter(memory, entry, { ...memory.subjects, [card]: title });

const removedAfter = (memory: Memory, id: string) =>
  withToasts(
    memory,
    memory.toasts.filter((t) => t.id !== id),
  );

// The toast about a card says something new: its words from the card's title, its length kept.
const saidAfter = (
  memory: Memory,
  card: string,
  say: (title: string) => Pick<Listed, "title" | "description" | "kind">,
) =>
  withToasts(
    memory,
    memory.toasts.map((t) => (t.card === card ? { ...t, ...say(memory.subjects[card] ?? "") } : t)),
  );

const plainOf = (event: typeof Toaster.E.Show.Type) => ({ ...event, card: null });

const archivingOf = (event: typeof Toaster.E.Archive.Type) => ({
  id: event.id,
  title: `Archiving ${event.title}`,
  description: "",
  kind: "loading" as const,
  lasts: "default" as const,
  card: event.card,
});

const archivedOf = (event: typeof Toaster.E.Archived.Type) => ({
  id: event.id,
  title: `Archived ${event.title}`,
  description: "",
  kind: "success" as const,
  lasts: "default" as const,
  card: event.card,
});

// Where focus goes when a toast is closed by its button: the toast after it, else the one before,
// else the page.
const focusAfter = (memory: Memory, id: string) => {
  const at = memory.toasts.findIndex((t) => t.id === id);

  return memory.toasts[at + 1]?.id ?? memory.toasts[at - 1]?.id ?? "page";
};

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
 * from when it is shown or its title or kind last changed; a loading or sticky toast never does.
 * It waits while the pointer is over the toaster, while it is out of view (past the member's count
 * from the newest), while it is pressed and while its card's undo is out, each reason on its own.
 * Closing one by its button moves focus to the toast after it, else the one before, else the
 * page; a swipe takes it, unless its card's undo is out; closing all tells the view of each, one
 * toast at a time, in list order. An archive shows its card's toast loading until the workspace
 * answers, then its result; an undo brings the card back and says so, and a refused or lost undo
 * shows on its toast. Each toast in the list is placed as a `Toast`.
 */
export const ToasterMachine = machine(Toaster, ({ S, E, O, emits }) => ({
  default: S.READY,
  traits: {
    stack: {
      input: ({ item }) => ({ id: item.id }),
      callbacks: {
        onClosed: {
          updateMemory: ({ memory, payload }) => removedAfter(memory, payload.id),
          emit: [emits.Dismissed.from(({ payload }) => ({ id: payload.id, reason: "all" }))],
        },
      },
    },
  },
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
      { updateMemory: ({ memory, event }) => shownAfter(memory, plainOf(event)) },
    ],
    Update: {
      guard: [({ memory, event }) => isListed(memory, event.id) || deny("Closed")],
      updateMemory: ({ memory, event }) =>
        withToasts(
          memory,
          memory.toasts.map((t) => (t.id === event.id ? { ...t, ...event } : t)),
        ),
    },
    Archive: [
      {
        guard: [({ memory, event }) => !isListed(memory, event.id) || deny("Listed")],
        updateMemory: ({ memory, event }) =>
          aboutAfter(memory, archivingOf(event), event.card, event.title),
        emit: [emits.Shown.from(({ event }) => ({ id: event.id, priority: "polite" }))],
        actions: [O.archiveCard.commit(({ event }) => ({ card: event.card }))],
      },
      {
        updateMemory: ({ memory, event }) =>
          aboutAfter(memory, archivingOf(event), event.card, event.title),
        actions: [O.archiveCard.commit(({ event }) => ({ card: event.card }))],
      },
    ],
    Archived: [
      {
        guard: [({ memory, event }) => !isListed(memory, event.id) || deny("Listed")],
        updateMemory: ({ memory, event }) =>
          aboutAfter(memory, archivedOf(event), event.card, event.title),
        emit: [emits.Shown.from(({ event }) => ({ id: event.id, priority: "polite" }))],
      },
      {
        updateMemory: ({ memory, event }) =>
          aboutAfter(memory, archivedOf(event), event.card, event.title),
      },
    ],
    ArchiveDone: [
      {
        guard: [({ memory, event }) => isLoadingAbout(memory, event.card) || deny("NotLoading")],
        updateMemory: ({ memory, event }) =>
          saidAfter(memory, event.card, (title) => ({
            title: `Archived ${title}`,
            description: "",
            kind: "success",
          })),
      },
      {},
    ],
    ArchiveRefused: [
      {
        guard: [({ memory, event }) => isLoadingAbout(memory, event.card) || deny("NotLoading")],
        updateMemory: ({ memory, event }) =>
          saidAfter(memory, event.card, (title) => ({
            title: `Couldn't archive ${title}`,
            description: event.reason,
            kind: "error",
          })),
      },
      {},
    ],
    ArchiveUnsure: [
      {
        guard: [({ memory, event }) => isLoadingAbout(memory, event.card) || deny("NotLoading")],
        updateMemory: ({ memory, event }) =>
          saidAfter(memory, event.card, (title) => ({
            title: `Not sure ${title} was archived`,
            description: "",
            kind: "error",
          })),
      },
      {},
    ],
    Undo: {
      guard: [
        ({ memory, event }) => Option.isSome(cardOf(memory, event.id)) || deny("NothingToUndo"),
      ],
      actions: [
        O.restoreCard.commit(({ memory, event }) => ({
          card: Option.getOrThrow(cardOf(memory, event.id)),
        })),
      ],
    },
    Restored: [
      {
        guard: [
          ({ memory, event }) => Option.isSome(aboutCard(memory, event.card)) || deny("Gone"),
        ],
        updateMemory: ({ memory, event }) =>
          saidAfter(memory, event.card, (title) => ({
            title: `Restored ${title}`,
            description: "",
            kind: "success",
          })),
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
      },
      {},
    ],
    Dismiss: {
      guard: [({ memory, event }) => isListed(memory, event.id) || deny("Closed")],
      updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
      emit: [
        emits.Dismissed.from(({ event }) => ({ id: event.id, reason: event.how })),
        emits.Focus.from(({ memory, event }) => ({ target: focusAfter(memory, event.id) })),
      ],
    },
    DismissAll: { raise: [E.stack.Close] },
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
            (event.swiped &&
              isListed(memory, event.id) &&
              Option.isNone(cardOf(memory, event.id))) ||
            deny("Kept"),
        ],
        updateMemory: ({ memory, event }) => removedAfter(memory, event.id),
        emit: [emits.Dismissed.from(({ event }) => ({ id: event.id, reason: "swipe" }))],
      },
      {
        guard: [
          ({ memory, event }) =>
            (event.swiped && Option.isSome(cardOf(memory, event.id))) || deny("Kept"),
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
