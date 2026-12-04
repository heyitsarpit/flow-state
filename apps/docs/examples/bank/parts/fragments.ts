import { Duration, Schema } from "effect";
import { deny, Flow, subroutine, trait } from "flow-state";

export const Debounce = trait(
  {
    id: "Common/Debounce",
    hostEvents: { Input: { value: Schema.String } },
    internalEvents: { Settle: {} },
    memory: { draft: Flow.initial(Schema.String, ""), value: Flow.initial(Schema.String, "") },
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
      Settle: { updateMemory: ({ memory }) => ({ value: memory.draft }) },
    },
  }),
);

export const RetryCooldown = trait(
  {
    id: "Common/RetryCooldown",
    hostEvents: { Failed: {}, Retry: {} },
    internalEvents: { Cooled: {} },
    memory: { cooling: Flow.initial(Schema.Boolean, false) },
    schedules: { cooldown: {} },
  },
  ({ E }) => ({
    schedules: { cooldown: { schedule: Duration.seconds(5), armOn: [E.Failed], send: E.Cooled } },
    on: {
      Failed: { updateMemory: () => ({ cooling: true }) },
      Cooled: { updateMemory: () => ({ cooling: false }) },
      Retry: { guard: [({ memory }) => !memory.cooling || deny("CoolingDown")] },
    },
  }),
);

export const VerifyCode = subroutine(
  {
    id: "Common/VerifyCode",
    states: ["SENDING", "AWAITING", "CHECKING", "LOCKED"],
    default: "SENDING",
    hostEvents: { Sent: {}, Submit: { code: Schema.String }, Cancel: {} },
    internalEvents: { Valid: {}, Wrong: {} },
    exits: { Verified: Flow.exit({}), Cancelled: Flow.exit({}), Locked: Flow.exit({}) },
    memory: { tries: Flow.initial(Schema.Number, 0) },
  },
  ({ S, exits }) => ({
    states: {
      SENDING: { on: { Sent: S.AWAITING, Cancel: exits.Cancelled } },
      AWAITING: { on: { Submit: S.CHECKING, Cancel: exits.Cancelled } },
      CHECKING: {
        on: {
          Valid: exits.Verified,
          Wrong: [
            { guard: [({ memory }) => memory.tries >= 4 || deny("TryAgain")], target: S.LOCKED },
            { target: S.AWAITING, updateMemory: ({ memory }) => ({ tries: memory.tries + 1 }) },
          ],
        },
      },
      LOCKED: { on: { Cancel: exits.Locked } },
    },
  }),
);
