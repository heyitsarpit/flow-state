# Statechart Modeling — Complete Examples

Companion to [SKILL.md](../SKILL.md). Each example is complete (no `…`) and illustrates one
core modeling lesson in Flow State.

---

## Example 1: Actor Boundaries, Compound States, `Flow.uncertain`, and `.rules`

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
  actor (which must be live or `persist: true`).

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
                  body: memory.draft.trim(),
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

---

## Example 2: Reactive `Flow.context` + `onContext` & Safe `.history`

Shows orthogonal actors (`Network` + `DocSync`) coordinated via `Flow.context` and
`onContext`, separating resumable `STABLE` states from both transient `SAVING` and
context-dependent `QUEUED_OFFLINE` so `.history` never resumes a dead write or a stale
offline queue.

```ts
import { Duration, Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine } from "flow-state";

export const Network = definition({
  id: "app/Network",
  states: ["ONLINE", "OFFLINE"],
  events: { Lost: {}, Restored: {} },
  memory: {},
});

export const NetworkMachine = machine(Network, ({ S }) => ({
  default: S.ONLINE,
  states: {
    ONLINE: { on: { Lost: S.OFFLINE } },
    OFFLINE: { on: { Restored: S.ONLINE } },
  },
}));

export const networkRef = actorRef(NetworkMachine, "main");

export const DocSync = definition({
  id: "app/DocSync",
  states: [
    "PAUSED_STABLE",
    "PAUSED_QUEUED",
    "PAUSED_UNCERTAIN",
    {
      ACTIVE: [
        { STABLE: ["SYNCED", "DIRTY", "UNCERTAIN"] },
        "QUEUED_OFFLINE",
        { SAVING: ["CLEAN_IN_FLIGHT", "DIRTY_IN_FLIGHT"] },
      ],
    },
  ],
  events: { Edit: { text: Schema.String }, Pause: {}, Resume: {} },
  internalEvents: {
    AutosaveTick: {},
    NetworkChanged: { online: Schema.Boolean },
    Saved: {},
    SaveUnsure: Flow.uncertain({}),
  },
  memory: {
    docId: Flow.input(Schema.String),
    draft: Flow.initial(Schema.String, ""),
  },
  context: {
    online: Flow.context(Schema.Boolean, {
      reads: { state: Network.state },
      select: ({ state }) => state === "ONLINE",
    }),
  },
  schedules: { debounce: { restartOn: Schema.String } },
});

export const DocSyncMachine = machine(DocSync, ({ S, E, C }) => ({
  default: S.ACTIVE,
  onContext: [C.online.change({ event: E.NetworkChanged.from((online) => ({ online })) })],
  states: {
    PAUSED_STABLE: {
      // Safe: only entered from SYNCED / DIRTY / UNCERTAIN.
      on: { Resume: S.ACTIVE.STABLE.history },
    },
    PAUSED_QUEUED: {
      // Safe: re-checks live context.online on Resume instead of blindingly re-entering QUEUED_OFFLINE.
      on: {
        Resume: [
          {
            guard: [({ context }) => context.online || deny("StillOffline")],
            target: S.ACTIVE.SAVING.CLEAN_IN_FLIGHT,
          },
          { target: S.ACTIVE.QUEUED_OFFLINE },
        ],
      },
    },
    PAUSED_UNCERTAIN: {
      // Safe: Pause interrupted SAVING; force explicit reconciliation.
      on: { Resume: S.ACTIVE.STABLE.UNCERTAIN },
    },
    ACTIVE: {
      default: S.ACTIVE.STABLE,
      states: {
        STABLE: {
          default: S.ACTIVE.STABLE.SYNCED,
          on: { Pause: S.PAUSED_STABLE },
          states: {
            SYNCED: {
              on: {
                Edit: {
                  target: S.ACTIVE.STABLE.DIRTY,
                  updateMemory: ({ event }) => ({ draft: event.text }),
                },
              },
            },
            DIRTY: {
              schedules: {
                debounce: {
                  schedule: Duration.millis(500),
                  restartOn: ({ memory }) => memory.draft,
                  send: E.AutosaveTick,
                },
              },
              on: {
                Edit: { updateMemory: ({ event }) => ({ draft: event.text }) },
                AutosaveTick: [
                  {
                    guard: [({ context }) => context.online || deny("Offline")],
                    target: S.ACTIVE.SAVING.CLEAN_IN_FLIGHT,
                  },
                  { target: S.ACTIVE.QUEUED_OFFLINE },
                ],
              },
            },
            UNCERTAIN: {
              on: {
                Edit: {
                  target: S.ACTIVE.STABLE.DIRTY,
                  updateMemory: ({ event }) => ({ draft: event.text }),
                },
              },
            },
          },
        },
        QUEUED_OFFLINE: {
          on: {
            Pause: S.PAUSED_QUEUED,
            Edit: { updateMemory: ({ event }) => ({ draft: event.text }) },
            NetworkChanged: {
              guard: [({ event }) => event.online || deny("StillOffline")],
              target: S.ACTIVE.SAVING.CLEAN_IN_FLIGHT,
            },
          },
        },
        SAVING: {
          default: S.ACTIVE.SAVING.CLEAN_IN_FLIGHT,
          on: { Pause: S.PAUSED_UNCERTAIN, SaveUnsure: S.ACTIVE.STABLE.UNCERTAIN },
          states: {
            CLEAN_IN_FLIGHT: {
              on: {
                Edit: {
                  target: S.ACTIVE.SAVING.DIRTY_IN_FLIGHT,
                  updateMemory: ({ event }) => ({ draft: event.text }),
                },
                Saved: S.ACTIVE.STABLE.SYNCED,
              },
            },
            DIRTY_IN_FLIGHT: {
              on: {
                Edit: { updateMemory: ({ event }) => ({ draft: event.text }) },
                Saved: S.ACTIVE.STABLE.DIRTY,
              },
            },
          },
        },
      },
    },
  },
})).rules(({ E, turn }) => ({
  turns: {
    SaveOnlyStartsOnline: turn({
      on: E.AutosaveTick,
      check: ({ before, after }) =>
        before.context.online
          ? after.state === "ACTIVE.SAVING.CLEAN_IN_FLIGHT"
          : after.state === "ACTIVE.QUEUED_OFFLINE",
    }),
  },
}));

export const docApp = app({
  id: "docs",
  machines: {
    network: NetworkMachine,
    docSync: { machine: DocSyncMachine, context: { online: networkRef } },
  },
});
```

---

## Example 3: `subroutine` (Stateful Sub-Flow) vs. `trait` (Stateless Behavior)

Use a **`subroutine`** when the reusable unit has **finite states and typed `exits`**;
use a **`trait`** when it only needs **memory + schedules + handlers** (no finite states).

```ts
import { Duration, Schema } from "effect";
import { definition, deny, Flow, machine, subroutine, trait } from "flow-state";

export const Debounce = trait(
  {
    id: "common/Debounce",
    hostEvents: { Input: { value: Schema.String } },
    internalEvents: { Settle: {} },
    memory: {
      draft: Flow.initial(Schema.String, ""),
      settled: Flow.initial(Schema.String, ""),
    },
    schedules: { wait: { restartOn: Schema.String } },
  },
  ({ E }) => ({
    schedules: {
      wait: {
        schedule: Duration.millis(300),
        restartOn: ({ memory }) => memory.draft,
        send: E.Settle,
      },
    },
    on: {
      Input: { updateMemory: ({ event }) => ({ draft: event.value }) },
      Settle: { updateMemory: ({ memory }) => ({ settled: memory.draft }) },
    },
  }),
);

export const ConfirmPublic = subroutine(
  {
    id: "share/ConfirmPublic",
    states: ["WARN_IMPACT", "TYPE_PHRASE"],
    default: "WARN_IMPACT",
    hostEvents: { Proceed: {}, Back: {}, Type: { text: Schema.String }, Confirm: {}, Cancel: {} },
    exits: {
      Confirmed: Flow.exit({}),
      Cancelled: Flow.exit({}),
    },
    memory: { typed: Flow.initial(Schema.String, "") },
  },
  ({ S, exits }) => ({
    states: {
      WARN_IMPACT: {
        on: { Proceed: S.TYPE_PHRASE, Cancel: exits.Cancelled },
      },
      TYPE_PHRASE: {
        on: {
          Back: S.WARN_IMPACT,
          Type: { updateMemory: ({ event }) => ({ typed: event.text }) },
          Confirm: {
            guard: [({ memory }) => memory.typed.trim() === "MAKE PUBLIC" || deny("PhraseMismatch")],
            target: exits.Confirmed,
          },
          Cancel: exits.Cancelled,
        },
      },
    },
  }),
);

export const ShareModal = definition({
  id: "share/Modal",
  states: ["CLOSED", "READY", { CONFIRMING: ConfirmPublic }, "PUBLISHING"],
  events: {
    Open: {},
    RequestPublic: {},
    Proceed: {},
    Back: {},
    Type: { text: Schema.String },
    Confirm: {},
    Cancel: {},
  },
  internalEvents: {
    Published: {},
    PublishFailed: {},
  },
  memory: {},
});

export const ShareModalMachine = machine(ShareModal, ({ S, E }) => ({
  default: S.CLOSED,
  states: {
    CLOSED: { on: { Open: S.READY } },
    READY: { on: { RequestPublic: S.CONFIRMING, Cancel: S.CLOSED } },
    CONFIRMING: {
      exits: { Confirmed: S.PUBLISHING, Cancelled: S.READY },
      on: {
        Proceed: { raise: [E.CONFIRMING.Proceed] },
        Back: { raise: [E.CONFIRMING.Back] },
        Type: { raise: [E.CONFIRMING.Type.from(({ event }) => event)] },
        Confirm: { raise: [E.CONFIRMING.Confirm] },
        Cancel: { raise: [E.CONFIRMING.Cancel] },
      },
    },
    PUBLISHING: {
      on: {
        Published: S.CLOSED,
        PublishFailed: S.READY,
      },
    },
  },
})).rules(({ E, turn }) => ({
  turns: {
    PublishClosesModal: turn({
      on: E.Published,
      check: ({ after }) => after.state === "CLOSED",
    }),
  },
}));
```
