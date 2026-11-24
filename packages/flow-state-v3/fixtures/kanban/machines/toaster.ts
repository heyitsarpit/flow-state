import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { archiveCard, restoreCard } from "../operations/writes.ts";
import { Preferences } from "./preferences.ts";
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
 * The tracker's toaster, one per page: the toasts showing, newest first, whether the pointer is
 * over them and which toasts a finger or pointer is pressing; how long a toast shows and how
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

/**
 * The toaster: each toast in its list placed as a `Toast`.
 */
export const ToasterMachine = machine(Toaster, ({ S }) => ({
  default: S.READY,
  traits: { stack: { input: ({ item }) => ({ id: item.id }) } },
}));
