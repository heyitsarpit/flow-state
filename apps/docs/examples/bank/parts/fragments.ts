import { Schema } from "effect";
import { deny, Flow, subroutine, trait } from "flow-state";

// [!region debounce]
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
        schedule: "300 millis", // [!code hl]
        restartOn: ({ memory }) => memory.draft,
        send: E.Settle,
      },
    },
    on: {
      Input: { updateMemory: ({ event }) => ({ draft: event.value }) },
      Settle: {
        guard: [({ memory }) => memory.draft !== memory.value || deny("Unchanged")],
        updateMemory: ({ memory }) => ({ value: memory.draft }),
      },
    },
  }),
);
// [!endregion debounce]

// [!region retry-cooldown]
export const RetryCooldown = trait(
  {
    id: "Common/RetryCooldown",
    hostEvents: { Failed: {}, Retry: {} },
    internalEvents: { Cooled: {} },
    memory: { cooling: Flow.initial(Schema.Boolean, false) },
    schedules: { cooldown: {} },
  },
  ({ E }) => ({
    schedules: { cooldown: { schedule: "5 seconds", armOn: [E.Failed], send: E.Cooled } },
    on: {
      Failed: { updateMemory: () => ({ cooling: true }) },
      Cooled: { updateMemory: () => ({ cooling: false }) },
      Retry: { guard: [({ memory }) => !memory.cooling || deny("CoolingDown")] },
    },
  }),
);
// [!endregion retry-cooldown]

// [!region verify-code]
export const VerifyCode = subroutine(
  {
    id: "Common/VerifyCode",
    states: ["SENDING_CODE", "AWAITING", "LOCKED"],
    default: "SENDING_CODE",
    hostEvents: { Sent: {}, Submit: { code: Schema.String }, Cancel: {} },
    exits: { Verified: Flow.exit({}), Cancelled: Flow.exit({}), Locked: Flow.exit({}) }, // [!code hl]
    memory: { tries: Flow.initial(Schema.Number, 0) },
    callbacks: { onAbandoned: Flow.optional(Flow.callback({})) },
  },
  ({ S, exits, callbacks }) => ({
    whenAbandoned: [callbacks.onAbandoned],
    states: {
      SENDING_CODE: { on: { Sent: S.AWAITING, Cancel: exits.Cancelled } },
      AWAITING: {
        on: {
          Submit: [
            {
              guard: [({ event }) => event.code === "1234" || deny("WrongCode")],
              target: exits.Verified,
            },
            { guard: [({ memory }) => memory.tries >= 4 || deny("TryAgain")], target: S.LOCKED },
            { target: S.AWAITING, updateMemory: ({ memory }) => ({ tries: memory.tries + 1 }) },
          ],
          Cancel: exits.Cancelled,
        },
      },
      LOCKED: { on: { Cancel: exits.Locked } },
    },
  }),
);
// [!endregion verify-code]
