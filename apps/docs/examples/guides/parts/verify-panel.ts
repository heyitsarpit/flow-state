import { definition, machine } from "flow-state";

export const VerifyPanel = definition({
  id: "Guide/VerifyPanel",
  states: ["READY"],
  events: {},
  memory: {},
});

export const VerifyPanelMachine = machine(VerifyPanel, ({ S }) => ({
  default: S.READY,
  states: { READY: {} },
}));
