# Example 2: Reading Another Actor's State, and Safe History

General rule: orthogonal lifecycles are separate actors, and one reads the other's state through
a subscription. History resumes only a stable state, never an interrupted write or a state that
outside changes have made stale.

Rules: [SKILL.md](../../SKILL.md). Flow mapping: [flow-state.md](../flow-state.md). The code is
complete (no `…`).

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
