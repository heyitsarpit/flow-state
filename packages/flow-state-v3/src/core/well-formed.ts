import { DERIVED } from "./data-view.ts";
import { Option, Predicate, Schedule, Schema } from "effect";
import type { Compiled, Values } from "./compiled.ts";
import { declarationOf } from "../declaration-of.ts";
import type { Machine } from "../definition.ts";
import { checkName } from "../construction.ts";
import { type Finding, invalid } from "../error.ts";

const APP_FIELDS = new Set(["id", "machines"]);

type Seen = {
  readonly byMachine: Map<Machine, string>;
  readonly byId: Map<string, string>;
  readonly contracts: Map<string, { readonly identity: symbol; readonly at: string }>;
};

// The findings of one entry against the entries before it: a lazy entry, by its machine id alone,
// is checked for its id only, since its machine is not loaded.
const entryFindings = (seen: Seen, key: string, entry: Machine | string) => {
  const at = ["machines", key];

  if (Predicate.isString(entry)) {
    const sameId = seen.byId.get(entry);

    if (sameId !== undefined)
      return [invalid(at, "DuplicateMachineId", { name: key, other: sameId })];

    seen.byId.set(entry, key);

    return [];
  }

  const twice = seen.byMachine.get(entry);

  if (twice !== undefined) return [invalid(at, "MachineTwice", { name: key, other: twice })];

  seen.byMachine.set(entry, key);
  const found: Array<Finding> = [];
  const sameId = seen.byId.get(entry.definition.id);

  if (sameId === undefined) seen.byId.set(entry.definition.id, key);
  else found.push(invalid(at, "DuplicateMachineId", { name: key, other: sameId }));

  for (const [name, bound] of Object.entries(declarationOf(entry.definition).operations)) {
    const first = seen.contracts.get(bound.contract);

    if (first === undefined)
      seen.contracts.set(bound.contract, { identity: bound.identity, at: `${key}.${name}` });
    else if (first.identity !== bound.identity)
      found.push(
        invalid([...at, "operations", name], "DuplicateContractId", {
          name: `${key}.${name}`,
          other: first.at,
        }),
      );
  }

  return found;
};

/**
 * The findings of an app's construction, in entry order: unknown fields, a bad id, one machine
 * under two keys, two machines with one id, and two contracts with one id. A lazy entry is given
 * by its machine id.
 */
export const appFindings = (config: {
  readonly id: string;
  readonly machines: Readonly<Record<string, Machine | string>>;
}) => {
  const unknown = Object.keys(config)
    .filter((key) => !APP_FIELDS.has(key))
    .map((key) => invalid([key], "UnknownField", { about: "appFields" }));

  const seen: Seen = { byMachine: new Map(), byId: new Map(), contracts: new Map() };

  return [
    ...unknown,
    ...checkName(config.id, ["id"]),
    ...Object.entries(config.machines).flatMap(([key, entry]) => entryFindings(seen, key, entry)),
  ];
};

// Whether a function at `key` of `value` is allowed: a Slot's run, or one Flow derived.
// FLOW_STATE_ALLOW_UNKNOWN: a Compiled handed to a Runtime is checked before it is trusted.
const allowed = (value: unknown, key: string) =>
  DERIVED.has(key) ||
  (key === "run" && Predicate.hasProperty(value, "slot") && Predicate.isString(value.slot));

// FLOW_STATE_ALLOW_UNKNOWN: a Compiled handed to a Runtime is checked before it is trusted.
// RETURN_TYPE: a type guard states the type it narrows to: an object, array or Map to walk.
const walkable = (value: unknown): value is Values =>
  !Schema.isSchema(value) &&
  !Schedule.isSchedule(value) &&
  (Predicate.isObject(value) || Array.isArray(value));

// A walkable node's children with their paths; a derived part (a Schema's walkers) is Flow's own,
// built from its Schema. A Schema and an Effect Schedule are values the Runtime reads by their own
// modules, never walked.
// FLOW_STATE_ALLOW_UNKNOWN: a Map's entries, walked as any other node's children.
const childrenAt = (value: Values, path: string) =>
  (value instanceof Map
    ? [...value].map(([k, v]: readonly [unknown, unknown]) => [String(k), v] as const)
    : Object.entries(value)
  )
    .filter(([key]) => !DERIVED.has(String(key)))
    .map(([key, child]) => ({ key, child, at: path === "" ? key : `${path}.${key}` }));

// Whether a child is a function that is neither a Slot's, a Schema's own nor derived.
// FLOW_STATE_ALLOW_UNKNOWN: a Compiled handed to a Runtime is checked before it is trusted.
const isBare = (parent: Values, key: string, child: unknown) =>
  Predicate.isFunction(child) && !Schema.isSchema(child) && !allowed(parent, key);

// The first function, in walk order, that is neither a Slot's, a Schema's own nor derived; walked
// depth first with its own stack, so a constant of any depth is checked.
const bareFunction = (root: Values) => {
  const stack = [{ value: root, children: childrenAt(root, ""), next: 0 }];
  const open = new Set<Values>([root]);

  const descend = (child: Values, at: string) => {
    open.add(child);
    stack.push({ value: child, children: childrenAt(child, at), next: 0 });
  };

  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const entry = frame.children[frame.next];

    if (entry === undefined) {
      stack.pop();
      open.delete(frame.value);
    } else {
      frame.next += 1;

      if (isBare(frame.value, entry.key, entry.child)) return Option.some(entry.at);

      if (walkable(entry.child) && !open.has(entry.child)) descend(entry.child, entry.at);
    }
  }

  return Option.none<string>();
};

/**
 * Why a Runtime refuses a Compiled, if it does: no events table, an operation's key field outside
 * its input, or a function that is not a Slot's, a Schema's own or one Flow derived from a
 * declared Schema.
 */
export const malformedOf = (compiled: Compiled) => {
  const at = ["machines", compiled.id];

  if (!Predicate.hasProperty(compiled, "events") || !(compiled.events instanceof Map))
    return Option.some(invalid(at, "MissingEvents", { name: compiled.id }));

  for (const operation of compiled.operations.values()) {
    const outside = operation.keyFields.filter((f) => !operation.inputFields.includes(f));

    if (outside.length > 0)
      return Option.some(
        invalid([...at, "operations", operation.name], "KeyOutsideInput", {
          name: operation.name,
          other: outside.join(", "),
        }),
      );
  }

  return Option.map(bareFunction(compiled), (path) =>
    invalid([...at, path], "BareFunction", { name: compiled.id }),
  );
};
