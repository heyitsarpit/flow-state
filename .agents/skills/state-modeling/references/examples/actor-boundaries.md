# Example 1: Actor Boundaries, Compound States, Uncertainty, and Invariants

General rule: one owner per lifecycle. A list of items that each have their own modes becomes
one keyed actor per item, the item's modes become compound states, an unknown send gets its own
state, and a menu stores no data it doesn't own.

Rules: [SKILL.md](../../SKILL.md). Flow mapping: [flow-state.md](../flow-state.md). The code is
complete (no `…`).

### Before (anti-pattern: 1-state reducer + hidden machines + split-brain `Menu`)

```ts
import { Schema } from "effect";
import { definition, deny, Flow, machine } from "flow-state";

const ReplyDelivery = Schema.TaggedUnion({
  Idle: {},
  Sending: { body: Schema.String },
  Failed: { body: Schema.String, reason: Schema.String },
});

const ThreadItem = Schema.Struct({
  id: Schema.String,
  archived: Schema.Boolean,
  snoozedUntil: Schema.String,
  draft: Schema.String,
  replyDelivery: ReplyDelivery,
});

// BAD: 1-state machine holding threads[], two hidden lifecycles in memory
// (archived/snoozed + replyDelivery), status checks in guards, SendReply allowed
// when archived, and Menu separately storing snoozed[] (split-brain).
export const BadInbox = definition({
  id: "Support/BadInbox",
  states: ["READY"],
  events: {
    Archive: { threadId: Schema.String },
    SendReply: { threadId: Schema.String, body: Schema.String },
  },
  memory: {
    threads: Flow.initial(Schema.Array(ThreadItem), []),
    notice: Flow.initial(Schema.String, ""),
  },
});

export const BadInboxMachine = machine(BadInbox, ({ S }) => ({
  default: S.READY,
  on: {
    Archive: {
      guard: [
        ({ memory, event }) => {
          const t = memory.threads.find((x) => x.id === event.threadId);
          return (t !== undefined && !t.archived) || deny("AlreadyArchived");
        },
      ],
      updateMemory: ({ memory, event }) => ({
        threads: memory.threads.map((t) =>
          t.id === event.threadId ? { ...t, archived: true, snoozedUntil: "" } : t,
        ),
      }),
    },
    SendReply: {
      guard: [
        ({ event }) => event.body.trim().length > 0 || deny("EmptyReply"),
        ({ memory, event }) => {
          const t = memory.threads.find((x) => x.id === event.threadId);
          return (
            (t !== undefined && ReplyDelivery.guards.Idle(t.replyDelivery)) ||
            deny("ReplyBusy")
          );
        },
      ],
      updateMemory: ({ memory, event }) => ({
        threads: memory.threads.map((t) =>
          t.id === event.threadId
            ? {
                ...t,
                draft: "",
                replyDelivery: ReplyDelivery.cases.Sending.make({ body: event.body.trim() }),
              }
            : t,
        ),
      }),
    },
  },
}));
```

### After (keyed `Thread` actor + compound states + thin `Menu` + `.rules`)

Notice:
- `Archive` is handled per leaf in `OPEN` so `O.sendReply.cancel` only runs when a send is
  actually active (`SENDING` / `UNCERTAIN`), and `pendingBody` is restored into `draft`.
- `Menu` stores zero triage state; it closes and sends `Thread.E.Snooze` to the target
  actor (live, or `persist: true` and restored from its record).
- `commit`'s `select` reads memory after `updateMemory`, so the body comes from
  `pendingBody`; `memory.draft` is already `""` there.
- Snooze and archive are client-local here. When the server owns them, they are entity
  fields written through a `domain`, not actor states (Example 4).
- `SupportApi.sendReply` is assumed to fail with `ReplyRejected` (a refusal) or
  `ReplyNetworkError`; `failure:` may name only tags of the commit's error type.

```ts
import { Effect, Option, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  send,
  transaction,
} from "flow-state";
import { SupportApi } from "./services.ts";

export const sendReply = transaction({
  id: "Support/sendReply",
  input: { threadId: Schema.String, body: Schema.String },
  key: ["threadId"],
  concurrency: "reject",
  services: [SupportApi],
  commit: (input, { attempt }) =>
    SupportApi.use((api) => api.sendReply(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("ReplyNetworkError", (err) => Outcome.unknown(err)),
    ),
});

export const Thread = definition({
  id: "Support/Thread",
  persist: true,
  states: [{ OPEN: ["IDLE", "SENDING", "UNCERTAIN"] }, "SNOOZED", "ARCHIVED"],
  events: {
    DraftChanged: { body: Schema.String },
    SendReply: {},
    RetryReply: {},
    DiscardReply: {},
    Snooze: { until: Schema.String },
    Wake: {},
    Archive: {},
    Restore: {},
  },
  internalEvents: {
    ReplySent: { replyId: Schema.String, sentAt: Schema.String },
    ReplyRefused: { reason: Schema.String },
    ReplyUnsure: Flow.uncertain({ attemptId: Schema.String, reason: Schema.String }),
  },
  emits: {
    Notice: { kind: Schema.Literals(["sent", "refused", "uncertain"]), text: Schema.String },
  },
  memory: {
    threadId: Flow.input(Schema.String),
    draft: Flow.initial(Schema.String, ""),
    pendingBody: Flow.initial(Schema.Option(Schema.String), Option.none()),
    snoozedUntil: Flow.initial(Schema.Option(Schema.String), Option.none()),
    failureReason: Flow.initial(Schema.Option(Schema.String), Option.none()),
  },
  operations: ({ E }) => ({
    sendReply: sendReply.outcomes({
      success: E.ReplySent.from((done) => ({ replyId: done.replyId, sentAt: done.sentAt })),
      failure: {
        ReplyRejected: E.ReplyRefused.from((err) => ({ reason: err.why })),
      },
      notSent: E.ReplyRefused.from((reason) => ({ reason: reason._tag })),
      unknown: E.ReplyUnsure.from((u, { attempt }) => ({
        attemptId: attempt.id,
        reason: u._tag,
      })),
    }),
  }),
});

export const ThreadMachine = machine(Thread, ({ S, O, emits }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      default: S.OPEN.IDLE,
      states: {
        IDLE: {
          on: {
            DraftChanged: { updateMemory: ({ event }) => ({ draft: event.body }) },
            Snooze: {
              guard: [({ event }) => event.until.trim().length > 0 || deny("EmptyUntil")],
              target: S.SNOOZED,
              updateMemory: ({ event }) => ({ snoozedUntil: Option.some(event.until) }),
            },
            Archive: {
              target: S.ARCHIVED,
              updateMemory: () => ({ failureReason: Option.none() }),
            },
            SendReply: {
              guard: [({ memory }) => memory.draft.trim().length > 0 || deny("EmptyReply")],
              target: S.OPEN.SENDING,
              updateMemory: ({ memory }) => ({
                draft: "",
                pendingBody: Option.some(memory.draft.trim()),
                failureReason: Option.none(),
              }),
              actions: [
                O.sendReply.commit(({ memory }) => ({
                  threadId: memory.threadId,
                  body: Option.getOrElse(memory.pendingBody, () => ""),
                })),
              ],
            },
          },
        },
        SENDING: {
          on: {
            ReplySent: {
              target: S.OPEN.IDLE,
              updateMemory: () => ({ pendingBody: Option.none(), failureReason: Option.none() }),
              emit: [emits.Notice.from(() => ({ kind: "sent", text: "Reply sent" }))],
            },
            ReplyRefused: {
              target: S.OPEN.IDLE,
              updateMemory: ({ memory, event }) => ({
                draft: Option.getOrElse(memory.pendingBody, () => ""),
                pendingBody: Option.none(),
                failureReason: Option.some(event.reason),
              }),
              emit: [emits.Notice.from(({ event }) => ({ kind: "refused", text: event.reason }))],
            },
            ReplyUnsure: {
              target: S.OPEN.UNCERTAIN,
              updateMemory: ({ event }) => ({ failureReason: Option.some(event.reason) }),
              emit: [emits.Notice.from(({ event }) => ({ kind: "uncertain", text: event.reason }))],
            },
            Archive: {
              target: S.ARCHIVED,
              actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
              updateMemory: ({ memory }) => ({
                draft: Option.getOrElse(memory.pendingBody, () => memory.draft),
                pendingBody: Option.none(),
                failureReason: Option.none(),
              }),
            },
          },
        },
        UNCERTAIN: {
          on: {
            RetryReply: [
              {
                guard: [
                  O.sendReply.retryable(({ memory }) => ({ threadId: memory.threadId }), {
                    times: 3,
                  }),
                ],
                target: S.OPEN.SENDING,
                actions: [O.sendReply.retry(({ memory }) => ({ threadId: memory.threadId }))],
              },
              {
                target: S.OPEN.IDLE,
                updateMemory: ({ memory }) => ({
                  draft: Option.getOrElse(memory.pendingBody, () => ""),
                  pendingBody: Option.none(),
                }),
                actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
              },
            ],
            DiscardReply: {
              target: S.OPEN.IDLE,
              updateMemory: ({ memory }) => ({
                draft: Option.getOrElse(memory.pendingBody, () => ""),
                pendingBody: Option.none(),
                failureReason: Option.none(),
              }),
              actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
            },
            Archive: {
              target: S.ARCHIVED,
              actions: [O.sendReply.cancel(({ memory }) => ({ threadId: memory.threadId }))],
              updateMemory: ({ memory }) => ({
                draft: Option.getOrElse(memory.pendingBody, () => memory.draft),
                pendingBody: Option.none(),
                failureReason: Option.none(),
              }),
            },
          },
        },
      },
    },
    SNOOZED: {
      on: {
        Wake: { target: S.OPEN.IDLE, updateMemory: () => ({ snoozedUntil: Option.none() }) },
        Archive: { target: S.ARCHIVED, updateMemory: () => ({ snoozedUntil: Option.none() }) },
      },
    },
    ARCHIVED: {
      on: { Restore: S.OPEN.IDLE },
    },
  },
})).rules(({ S, E, turn }) => ({
  invariants: {
    SnoozedHasUntil: ({ state, memory }) =>
      state === "SNOOZED" ? Option.isSome(memory.snoozedUntil) : Option.isNone(memory.snoozedUntil),
    ActiveSendHasBody: ({ state, memory }) =>
      state === "OPEN.SENDING" || state === "OPEN.UNCERTAIN"
        ? Option.isSome(memory.pendingBody)
        : Option.isNone(memory.pendingBody),
    DraftEmptyWhileSending: {
      in: S.OPEN.SENDING,
      check: ({ memory }) => memory.draft === "",
    },
  },
  turns: {
    ArchiveRestoresPendingDraft: turn({
      on: E.Archive,
      check: ({ before, after }) =>
        after.state === "ARCHIVED" &&
        (Option.isSome(before.memory.pendingBody)
          ? after.memory.draft === Option.getOrThrow(before.memory.pendingBody)
          : true),
    }),
  },
}));

export const Menu = definition({
  id: "Support/Menu",
  states: ["CLOSED", "OPEN"],
  events: {
    Open: { threadId: Schema.String },
    Close: {},
    Snooze: { until: Schema.String },
  },
  memory: {
    openFor: Flow.initial(Schema.Option(Schema.String), Option.none()),
  },
});

export const MenuMachine = machine(Menu, ({ S }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: {
      on: {
        Open: {
          target: S.OPEN,
          updateMemory: ({ event }) => ({ openFor: Option.some(event.threadId) }),
        },
      },
    },
    OPEN: {
      on: {
        Close: { target: S.CLOSED, updateMemory: () => ({ openFor: Option.none() }) },
        Snooze: {
          guard: [({ memory }) => Option.isSome(memory.openFor) || deny("NoTarget")],
          target: S.CLOSED,
          actions: [
            send(
              ({ memory }) => actorRef(ThreadMachine, { threadId: Option.getOrThrow(memory.openFor) }),
              Thread.E.Snooze.from(({ event }) => ({ until: event.until })),
            ),
          ],
          updateMemory: () => ({ openFor: Option.none() }),
        },
      },
    },
  },
})).rules(() => ({
  invariants: {
    OpenHasTarget: ({ state, memory }) =>
      state === "OPEN" ? Option.isSome(memory.openFor) : Option.isNone(memory.openFor),
  },
}));

export const supportApp = app({
  id: "support-desk",
  machines: { thread: ThreadMachine, menu: MenuMachine },
});
```
