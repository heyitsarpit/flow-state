# Example 3: Sub-flow with Typed Exits vs. Reusable Behaviour

General rule: reuse a unit with its own finite states as a sub-flow whose exits the host must
handle; reuse data, timers and handlers without states as a stateless behaviour.

Rules: [SKILL.md](../../SKILL.md). Flow mapping: [flow-state.md](../flow-state.md). The code is
complete (no `…`).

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
