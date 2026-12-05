// Context guide
import { Effect, Option } from "effect";
import { ProofFailed } from "./parts/proof.ts";

// [!region full]
import { Schema } from "effect";
import { actorRef, app, definition, deny, Flow, machine, runtimeSetup, send } from "flow-state";
import { Theme, ThemeMachine } from "../bank/parts/theme.ts";

// [!region context-def]
export const Statement = definition({
  id: "Guide/Statement",
  states: ["SHOWING", "COLLAPSED"],
  events: { Collapse: {}, Expand: {}, UseLight: {} },
  internalEvents: { Repaint: {} },
  memory: {
    paper: Flow.initial(Schema.Literals(["light", "dark"]), "light"),
    repaints: Flow.initial(Schema.Number, 0),
  },
  context: {
    mode: Flow.context(Theme.state), // [!code hl]
    isDark: Flow.context(Schema.Boolean, {
      reads: { state: Theme.state, system: Theme.M.system },
      select: ({ state, system }) => state === "DARK" || (state === "AUTO" && system === "dark"),
    }),
  },
});
// [!endregion context-def]

// [!region actors-and-wiring]
export const mainTheme = actorRef(ThemeMachine, "main");
export const vipTheme = actorRef(ThemeMachine, "vip");
// [!endregion actors-and-wiring]

// [!region statement-machine]
export const StatementMachine = machine(Statement, ({ S, E, C }) => ({
  default: S.SHOWING,
  onContext: [C.isDark.change({ when: () => true, event: E.Repaint })], // fires only on change // [!code hl]
  on: {
    Repaint: {
      updateMemory: ({ memory, context }) => ({
        paper: context.isDark === true ? "dark" : "light",
        repaints: memory.repaints + 1,
      }),
    },
  },
  states: {
    SHOWING: {
      on: {
        Collapse: S.COLLAPSED,
        UseLight: {
          guard: [({ context }) => context.mode !== "LIGHT" || deny("AlreadyLight")],
          actions: [send(() => mainTheme, Theme.E.Choose({ mode: "light" }))], // [!code hl]
        },
      },
    },
    COLLAPSED: { on: { Expand: S.SHOWING } },
  },
}));
// [!endregion statement-machine]

// [!region app-wiring]
export const statementApp = app({
  id: "guide/context",
  machines: {
    theme: ThemeMachine,
    statement: { machine: StatementMachine, context: { mode: mainTheme, isDark: mainTheme } }, // [!code hl]
  },
});

export const vipStatement = actorRef(StatementMachine, "vip", {
  context: { mode: vipTheme, isDark: vipTheme },
});

export const statementSetup = runtimeSetup({ app: statementApp });
// [!endregion app-wiring]

export const statementActor = actorRef(StatementMachine, "main");
// [!endregion full]

export const program = Effect.gen(function* () {
  const runtime = statementSetup.construct();
  yield* runtime.ready();
  const theme = runtime.ensureActor(mainTheme);
  const statement = runtime.ensureActor(statementActor);
  const paper = () => Option.getOrThrow(statement.getSnapshot()).memory;
  theme.send(Theme.E.Choose({ mode: "dark" }));

  if (paper().paper !== "dark" || paper().repaints !== 1)
    return yield* new ProofFailed({ message: "the statement did not repaint dark" });

  statement.send(Statement.E.UseLight());

  if (paper().paper !== "light" || paper().repaints !== 2)
    return yield* new ProofFailed({ message: "UseLight did not repaint light" });

  yield* runtime.dispose();
});
