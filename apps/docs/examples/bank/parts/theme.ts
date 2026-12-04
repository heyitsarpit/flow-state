import { Schema } from "effect";
import { definition, deny, Flow, machine } from "flow-state";

export const Theme = definition({
  id: "Bank/Theme",
  states: ["AUTO", "LIGHT", "DARK"],
  events: {
    Choose: { mode: Schema.Literals(["auto", "light", "dark"]) },
    SystemChanged: { system: Schema.Literals(["light", "dark"]) },
  },
  memory: { system: Flow.initial(Schema.Literals(["light", "dark"]), "light") },
});

export const ThemeMachine = machine(Theme, ({ S }) => ({
  default: S.AUTO,
  on: {
    Choose: [
      { guard: [({ event }) => event.mode === "light" || deny("NotLight")], target: S.LIGHT },
      { guard: [({ event }) => event.mode === "dark" || deny("NotDark")], target: S.DARK },
      { target: S.AUTO },
    ],
    SystemChanged: { updateMemory: ({ event }) => ({ system: event.system }) },
  },
  states: { AUTO: {}, LIGHT: {}, DARK: {} },
}));
