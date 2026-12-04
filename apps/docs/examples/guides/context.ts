// Context guide
// [!region full]
import assert from "node:assert/strict";
import { Effect, Option, Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, runtimeSetup, send } from "flow-state";
import { Theme, ThemeMachine } from "../bank/parts/theme.ts";

// [!region context-def]
export const Deposit = definition({
  id: "Guide/ContextDeposit",
  states: ["READY", "LOCKED"],
  events: { Submit: {} },
  memory: { submitted: Flow.initial(Schema.Number, 0) },
  context: {
    mode: Flow.context(Theme.state), // [!code hl]
    isDark: Flow.context(Schema.Boolean, {
      reads: { state: Theme.state, system: Theme.M.system },
      select: ({ state, system }) => state === "DARK" || (state === "AUTO" && system === "dark"),
    }),
  },
});
// [!endregion context-def]

// [!region on-context-machine]
export const DepositMachine = machine(Deposit, ({ S, E, C }) => ({
  default: S.READY,
  onContext: [C.isDark.change({ when: (dark) => dark, event: E.Submit })], // fires only on change // [!code hl]
  states: {
    READY: {
      on: {
        Submit: {
          guard: [({ context }) => context.mode !== "DARK" || deny("BlockedInDarkMode")],
          updateMemory: ({ memory }) => ({ submitted: memory.submitted + 1 }),
        },
      },
    },
    LOCKED: {},
  },
}));
// [!endregion on-context-machine]

// [!region actors-and-wiring]
export const mainTheme = actorRef(ThemeMachine, "main");
export const vipTheme = actorRef(ThemeMachine, "vip");

export const bankApp = app({
  id: "guide/context",
  machines: {
    theme: ThemeMachine,
    deposit: { machine: DepositMachine, context: { mode: mainTheme, isDark: mainTheme } }, // [!code hl]
  },
});

export const vipDeposit = actorRef(DepositMachine, "vip", {
  context: { mode: vipTheme, isDark: vipTheme },
});
// [!endregion actors-and-wiring]

// [!region coordinator-machine]
export const DepositCoordinator = machine(Deposit, ({ S }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        Submit: { actions: [send(() => mainTheme, Theme.E.Choose({ mode: "dark" }))] }, // [!code hl]
      },
    },
    LOCKED: {},
  },
}));
// [!endregion coordinator-machine]

export const depositActor = actorRef(DepositMachine, "main");
export const bankSetup = runtimeSetup({ app: bankApp });

export const coordinatorSetup = runtimeSetup({
  app: app({
    id: "guide/context-coordinator",
    machines: {
      theme: ThemeMachine,
      coordinator: { machine: DepositCoordinator, context: { mode: mainTheme, isDark: mainTheme } },
    },
  }),
});

export const program = Effect.gen(function* () {
  const runtime = bankSetup.construct();
  yield* runtime.ready();
  const theme = runtime.ensureActor(mainTheme);
  const deposit = runtime.ensureActor(depositActor);
  theme.send(Theme.E.Choose({ mode: "light" }));
  deposit.send(Deposit.E.Submit());
  assert.equal(Option.getOrThrow(deposit.getSnapshot()).memory.submitted, 1);
  yield* runtime.dispose();
});
// [!endregion full]
