import { Schema } from "effect";
import { Flow, subroutine } from "../../../src/index.ts";

/**
 * The bank's card check, a step the checkout goes into when its payment asks for one: the bank's
 * page, a help page over it, and the bank's answer. The bank's yes passes, its no declines, and
 * five minutes with no answer time the check out. Left any other way while open, it tells the
 * checkout the bank's page may still answer.
 */
export const ThreeDSecure = subroutine(
  {
    id: "Shop/ThreeDSecure",
    states: [{ OPEN: ["BANK", "WAITING"] }, "HELP"],
    default: "OPEN",
    hostEvents: {
      Shown: {},
      Help: {},
      CloseHelp: {},
      Answered: { authId: Schema.String },
      Failed: { code: Schema.String },
    },
    internalEvents: { GiveUp: {} },
    exits: {
      Passed: Flow.exit({ authId: Schema.String }),
      Declined: Flow.exit({ code: Schema.String }),
      TimedOut: Flow.exit({}),
    },
    callbacks: { onLeftOpen: Flow.callback({ intentId: Schema.String }) },
    memory: {
      intentId: Flow.input(Schema.String),
      helpOpened: Flow.initial(Schema.Number, 0),
    },
    schedules: { expire: {} },
  },
  ({ S, E, exits, callbacks }) => ({
    on: {
      Answered: exits.Passed.from(({ event }) => ({ authId: event.authId })),
      Failed: exits.Declined.from(({ event }) => ({ code: event.code })),
    },
    states: {
      OPEN: {
        default: S.OPEN.BANK,
        schedules: { expire: { schedule: "5 minutes", send: E.GiveUp, armOn: [Flow.entry] } },
        on: {
          GiveUp: exits.TimedOut,
          Help: {
            target: S.HELP,
            updateMemory: ({ memory }) => ({ helpOpened: memory.helpOpened + 1 }),
          },
        },
        states: {
          BANK: { on: { Shown: S.OPEN.WAITING } },
          WAITING: {},
        },
      },
      HELP: { on: { CloseHelp: S.OPEN.history } },
    },
    whenAbandoned: [callbacks.onLeftOpen.from(({ memory }) => ({ intentId: memory.intentId }))],
  }),
).rules(({ S, E, turn }) => ({
  invariants: {
    HelpOpenedPositive: {
      in: S.HELP,
      check: ({ memory }) => memory.helpOpened > 0,
    },
  },
  turns: {
    HelpIncrementsCount: turn({
      on: E.Help,
      check: ({ before, after }) => after.memory.helpOpened === before.memory.helpOpened + 1,
    }),
  },
}));
