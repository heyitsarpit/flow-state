import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";

/**
 * Who is working in the tracker: nobody, or a member by name. It provides the member to every
 * board bound to it.
 */
export const Workspace = definition({
  id: "Kanban/Workspace",
  persist: true,
  states: ["SIGNED_OUT", "SIGNED_IN"],
  events: { SignIn: { member: Schema.String }, SignOut: {} },
  memory: { member: Flow.initial(Schema.String, "") },
});

/**
 * The workspace: signing in names the member; signing out clears it.
 */
export const WorkspaceMachine = machine(Workspace, ({ S }) => ({
  default: S.SIGNED_OUT,
  states: {
    SIGNED_OUT: {
      on: {
        SignIn: { target: S.SIGNED_IN, updateMemory: ({ event }) => ({ member: event.member }) },
      },
    },
    SIGNED_IN: { on: { SignOut: { target: S.SIGNED_OUT, updateMemory: () => ({ member: "" }) } } },
  },
}));
