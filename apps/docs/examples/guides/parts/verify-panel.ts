import { definition, machine } from "flow-state";

export const VerifyPanel = definition({
  id: "Guide/VerifyPanel",
  states: ["READY", "VERIFIED"],
  events: { Verify: {}, Reset: {} },
  memory: {},
});

export const VerifyPanelMachine = machine(VerifyPanel, ({ S }) => ({
  default: S.READY,
  states: {
    READY: { on: { Verify: { target: S.VERIFIED } } },
    VERIFIED: { on: { Reset: { target: S.READY } } },
  },
}));
