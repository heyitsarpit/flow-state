import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";

/**
 * The office door's lock: an unlock carries the passcode, kept out of exported evidence, and the
 * door it opens.
 */
export const DoorLock = definition({
  id: "Workspace/DoorLock",
  states: ["LOCKED", "OPEN"],
  events: { Unlock: { passcode: Flow.private(Schema.String), door: Schema.String } },
});

/**
 * Any passcode opens the door.
 */
export const DoorLockMachine = machine(DoorLock, ({ S }) => ({
  default: S.LOCKED,
  states: { LOCKED: { on: { Unlock: { target: S.OPEN } } }, OPEN: {} },
}));
