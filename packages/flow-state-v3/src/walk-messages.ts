import type { Message, Path, Wording } from "./check-messages.ts";

// A message from its summary and its help.
const told = (summary: string, help: string) => ({ summary, help }) satisfies Message;

const placeOf = (path: Path) => (path.length === 0 ? "the configuration" : path.join("."));

/**
 * How the reachability and producer walk's reasons read, and a reaction no state handles.
 */
export const WALK_WORDINGS = {
  ReactionUnhandled: (_, { name }) =>
    told(
      `no state handles ${name ?? ""}, the reaction's event`,
      "Handle the event in an on block of the root or of a state.",
    ),
  UnhandledEvent: (path, { name, other }) =>
    told(
      `${String(path[0] ?? "the machine")} sends ${name ?? "an event"} (${other ?? "a send"}), and no state handles it`,
      "Handle the event at the root or in a state, or stop sending it; silence UnhandledEvent for the machine to keep it.",
    ),
  StateUnreachable: (path, { name }) =>
    told(
      `no path from ${String(path[0] ?? "the machine")}'s default enters ${name ?? "the state"}`,
      "Target the state from a handler, make it a default, or remove it.",
    ),
  EventNeverProduced: (path, { name }) =>
    told(
      `${String(path[0] ?? "the machine")} handles the internal event ${name ?? ""}, which no ending, schedule, reaction or raise sends`,
      "Send the event from an ending, a schedule or a reaction, or drop its handler.",
    ),
} as const satisfies Record<string, Wording<"InvalidConfiguration">>;

/**
 * How a declaration nothing uses reads: a fills field two streams share, a held lane nothing
 * releases, an operation nothing asks and an emit nothing emits.
 */
export const UNUSED_WORDINGS = {
  SharedFills: (path, { name, other }) =>
    told(
      `${name ?? placeOf(path)} fills ${other ?? "a memory field"}, which another stream operation of this machine fills too, so neither knows whose items the field holds`,
      "Give each stream operation its own fills field, or set fills: false on all but one.",
    ),
  UnresolvedHold: (path, { name }) =>
    told(
      `${name ?? placeOf(path)} can end unknown and hold its lane, but no action retries or cancels it, so a held lane is never released`,
      "Retry or cancel the write in a handler of its unknown ending, or list a cancel in whenAbandoned.",
    ),
  UnusedOperation: (path, { name }) =>
    told(
      `${name ?? placeOf(path)} is declared but no action asks it and no state places it, so it never runs`,
      "Commit, look up or place the operation, or remove it.",
    ),
  UnusedEmit: (path, { name }) =>
    told(
      `${name ?? placeOf(path)} is a declared emit no transition emits, so its listeners never hear it`,
      "Emit it from a transition, or remove it from emits.",
    ),
} as const satisfies Record<string, Wording<"InvalidConfiguration">>;

/**
 * How the stand-alone codes a definition raises read as rows of the check table.
 */
export const CODE_ROW_WORDINGS = {
  TwoDefaults: (path, { name }) =>
    told(
      `${name ?? placeOf(path)} has a Schema default beside Flow.initial`,
      "Keep one default: drop the Schema's default or Flow.initial.",
    ),
  ImpureDefault: (path, { name }) =>
    told(
      `${name ?? placeOf(path)}'s default is not a succeeded value`,
      "Give the field a constant default; a time or an id comes from an event or the Runtime.",
    ),
  IdentityFieldOptional: (path, { name }) =>
    told(
      `the input field ${name ?? placeOf(path)} is optional, defaulted or not string-encoded`,
      "Make every input field required, default-free and string-encoded: input names the actor.",
    ),
  ReservedStateName: (path, { name }) =>
    told(
      `the state name ${name ?? placeOf(path)} is reserved`,
      "Rename the state: is, child, history, self, __proto__ and a top-level root are Flow's.",
    ),
  UnknownNotUncertain: (_, { name, other }) =>
    told(
      `${name ?? "an operation"}'s unknown ending maps to ${other ?? "an event"}, not a Flow.uncertain event`,
      "Map unknown: to an internal event declared with Flow.uncertain.",
    ),
  SharedContract: (_, { name, other }) =>
    told(
      `${name ?? "an operation"} and ${other ?? "another"} both write one contract`,
      "Declare one write operation per write contract.",
    ),
  KeyFieldOptional: (_, { name, other }) =>
    told(
      `${name ?? "an operation"}'s key field ${other ?? ""} is optional`,
      "Make every key field of the contract's input required.",
    ),
} as const satisfies Record<string, Wording<"InvalidConfiguration">>;
