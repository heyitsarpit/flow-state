# Example 2: Reading Another Actor's State, and Safe History

General rule: orthogonal lifecycles are separate actors, and one reads the other's state through
a subscription. History resumes only a stable state, never an interrupted write or a state that
outside changes have made stale.

Rules: [SKILL.md](../../SKILL.md). Flow mapping: [flow-state.md](../flow-state.md). The code is
complete (no `…`).

Shows orthogonal actors (`Network` + `DocSync`) coordinated via `Flow.context` and
`onContext`, separating resumable `STABLE` states from both transient `SAVING` and
context-dependent `QUEUED_OFFLINE` so `.history` never resumes a dead write or a stale
offline queue. Every entry into `SAVING` commits the `serialize` save; `Pause` cancels it and
lands in `PAUSED_UNCERTAIN`, which sinks the save's late endings.

```ts
import { Context, Duration, Effect, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  transaction,
} from "flow-state";

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {}) {}

export class DocsApi extends Context.Service<
  DocsApi,
  {
    readonly save: (
      input: { readonly docId: string; readonly text: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<void, NoResponse>;
  }
>()("app/DocsApi") {}

export const saveDoc = transaction({
  id: "app/saveDoc",
  input: { docId: Schema.String, text: Schema.String },
  key: ["docId"],
  concurrency: "serialize",
  services: [DocsApi],
  commit: (input, { attempt }) =>
    DocsApi.use((api) => api.save(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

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
    online: Flow.context(Network.S.ONLINE),
  },
  schedules: { debounce: { restartOn: Schema.String } },
  operations: ({ E }) => ({
    saveDoc: saveDoc.outcomes({ success: E.Saved, failure: {}, unknown: E.SaveUnsure }),
  }),
});

export const DocSyncMachine = machine(DocSync, ({ S, E, C, O }) => ({
  default: S.ACTIVE,
  onContext: [C.online.change({ event: E.NetworkChanged.from((online) => ({ online })) })],
  on: { NetworkChanged: {} },
  states: {
    PAUSED_STABLE: {
      // Safe: only entered from SYNCED / DIRTY / UNCERTAIN.
      on: { Resume: S.ACTIVE.STABLE.history },
    },
    PAUSED_QUEUED: {
      // Safe: re-checks context.online on Resume rather than blindly re-entering QUEUED_OFFLINE.
      on: {
        Resume: [
          {
            guard: [({ context }) => context.online || deny("StillOffline")],
            target: S.ACTIVE.SAVING.CLEAN_IN_FLIGHT,
            actions: [
              O.saveDoc.commit(({ memory }) => ({ docId: memory.docId, text: memory.draft })),
            ],
          },
          { target: S.ACTIVE.QUEUED_OFFLINE },
        ],
      },
    },
    PAUSED_UNCERTAIN: {
      // Safe: Pause cancelled an in-flight save; force explicit reconciliation, and sink its
      // late endings.
      on: { Resume: S.ACTIVE.STABLE.UNCERTAIN, Saved: {}, SaveUnsure: {} },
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
                    actions: [
                      O.saveDoc.commit(({ memory }) => ({ docId: memory.docId, text: memory.draft })),
                    ],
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
              actions: [
                O.saveDoc.commit(({ memory }) => ({ docId: memory.docId, text: memory.draft })),
              ],
            },
          },
        },
        SAVING: {
          default: S.ACTIVE.SAVING.CLEAN_IN_FLIGHT,
          on: {
            Pause: {
              target: S.PAUSED_UNCERTAIN,
              actions: [O.saveDoc.cancel(({ memory }) => ({ docId: memory.docId }))],
            },
            SaveUnsure: S.ACTIVE.STABLE.UNCERTAIN,
          },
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
