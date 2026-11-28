import { Option } from "effect";
import { invalid } from "../error.ts";
import {
  Abandon,
  Action,
  type Alternative,
  type Compiled,
  type Level,
  type Operation,
  Target,
} from "./compiled.ts";
import { fanOutNeverHandled } from "./fan-out.ts";
import { proveCompiledRules } from "./rules-check.ts";

// An alternative's place as path segments: `on.Go[1]` reads `on`, `Go`, 1.
const segmentsOf = (at: string) =>
  at
    .split(/[.[\]]/u)
    .filter((part) => part !== "")
    .map((part) => (/^\d+$/u.test(part) ? Number(part) : part));

// The states a target enters: the state, its ancestors and the default leaf below it; under a
// history, every state below it, since the one it returns to is read at run time.
const entered = (compiled: Compiled, target: Target) => {
  const node = compiled.states.get(target.path);

  if (node === undefined) return [];

  const below = Target.$match(target, {
    State: () => compiled.states.get(node.leaf)?.chain ?? [],
    History: () => [...compiled.states.keys()].filter((path) => path.startsWith(`${node.path}.`)),
  });

  return [...node.chain, ...below];
};

// The host's fillings of the callbacks and exits of the slots placed at a node ("" for the root).
const fillingsAt = (compiled: Compiled, at: string) =>
  compiled.slots
    .filter((slot) => slot.at === at)
    .flatMap((slot) => [...slot.callbacks.values(), ...slot.exits.values()]);

// Every alternative a subroutine can take: the root's and its slots' fillings, and each level and
// filling of a state reachable from its default by the targets of alternatives it can take, guards
// counted as passable.
const reachableAlternatives = (compiled: Compiled) => {
  const reached = new Set<string>();
  const pending = [...entered(compiled, Target.State({ path: compiled.initial }))];
  const taken: Array<Alternative> = [];

  const take = (alternatives: Iterable<ReadonlyArray<Alternative>>) => {
    for (const alternative of [...alternatives].flat()) {
      taken.push(alternative);

      if (Option.isSome(alternative.target))
        pending.push(...entered(compiled, alternative.target.value));
    }
  };

  take([...compiled.root.values(), ...fillingsAt(compiled, "")]);

  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    const node = compiled.states.get(path);

    if (node !== undefined && !reached.has(path)) {
      reached.add(path);
      take([...node.on.values(), ...fillingsAt(compiled, path)]);
    }
  }

  return taken;
};

// A subroutine's exits that no alternative it can take takes.
const unreachableExits = (compiled: Compiled) =>
  Option.match(compiled.fragment, {
    onNone: () => [],
    onSome: (facts) => {
      if (facts.kind !== "subroutine") return [];

      const taken = new Set(
        reachableAlternatives(compiled).flatMap((a) => Option.toArray(a.exit).map((e) => e.exit)),
      );

      return [...facts.exits.keys()]
        .filter((exit) => !taken.has(exit))
        .map((exit) => invalid([compiled.id, "exits", exit], "ExitUnreachable", { name: exit }));
    },
  });

// A fragment's listed cancels of its own writes, which its actor's disposal applies, when the
// actor is saved: the saved work is dropped with the actor that owns its lane.
const ownedCancels = (compiled: Compiled, persist: boolean) =>
  Option.match(compiled.fragment, {
    onNone: () => [],
    onSome: (facts) =>
      persist
        ? facts.abandoned.flatMap((abandon, i) =>
            Abandon.$is("Cancel")(abandon) &&
            abandon.onDispose &&
            compiled.operations.get(abandon.operation)?._tag === "Write"
              ? [
                  invalid([compiled.id, "whenAbandoned", i], "CancelOnOwnedLane", {
                    name: abandon.operation,
                  }),
                ]
              : [],
          )
        : [],
  });

// A read saved on the device that keeps no time once unheld: its saved entry never installs.
const savedNeverKept = (compiled: Compiled) =>
  [...compiled.operations.values()].flatMap((operation) =>
    operation._tag === "Read" && operation.persisted && operation.gcTime <= 0
      ? [
          invalid([compiled.id, "operations", operation.name, "gcTime"], "SavedNeverKept", {
            name: operation.contract,
          }),
        ]
      : [],
  );

// A resource whose key leaves out an input field: inputs that differ there share one entry. A
// contract a fragment placed twice brings is warned once.
const keyOmitsInput = (compiled: Compiled) => {
  const seen = new Set<string>();

  return [...compiled.operations.values()].flatMap((operation) => {
    if (
      operation._tag !== "Read" ||
      Option.isSome(operation.domain) ||
      seen.has(operation.contract)
    )
      return [];

    seen.add(operation.contract);
    const omitted = operation.inputFields.filter((field) => !operation.keyFields.includes(field));

    return omitted.length === 0
      ? []
      : [
          invalid([compiled.id, "operations", operation.name, "key"], "KeyOmitsInput", {
            name: operation.contract,
            other: omitted.join(", "),
          }),
        ];
  });
};

// The events an operation's endings map: a write's every channel, a read's success and failures.
const endingEvents = (operation: Operation) => {
  const mapped = (() => {
    switch (operation._tag) {
      case "Write":
        return [
          operation.success,
          ...operation.failure.values(),
          operation.notSent,
          ...operation.unknown.tags.values(),
          operation.unknown.otherwise,
        ];
      case "Read":
        return [operation.success, ...operation.failure.values()];
      case "Stream":
        return [];
    }
  })();

  return new Set(mapped.flatMap((mapping) => Option.toArray(mapping).map((m) => m.event)));
};

// An action that asks the operation again: a commit, a retry, a lookup or a refetch of it.
const asks = (operation: string) =>
  Action.$match({
    Commit: (a) => a.operation === operation,
    Retry: (a) => a.operation === operation,
    Lookup: (a) => a.operation === operation,
    Refetch: (a) => a.operation === operation,
    Cancel: () => false,
    Bookmark: () => false,
    Invalidate: () => false,
    Clear: () => false,
    Send: () => false,
  });

// Handlers of an operation's ending whose every alternative asks it again, one of them unguarded:
// one warning per handler, at its place, naming the first operation it asks forever.
const asksForever = (compiled: Compiled) => {
  const levels: ReadonlyArray<Level> = [
    compiled.root,
    ...[...compiled.states.values()].map((node) => node.on),
  ];

  const operations = [...compiled.operations.values()].map((operation) => ({
    name: operation.name,
    events: endingEvents(operation),
  }));

  return levels.flatMap((level) =>
    [...level].flatMap(([event, alternatives]) => {
      const forever = operations.find(
        (o) =>
          o.events.has(event) &&
          alternatives.length > 0 &&
          alternatives.every((a) => a.actions.some(asks(o.name))) &&
          alternatives.some((a) => a.guards.length === 0),
      );

      return forever === undefined
        ? []
        : [
            invalid(
              [compiled.id, ...segmentsOf(alternatives[0]?.at ?? "").slice(0, -1)],
              "AsksForever",
              { name: event, other: forever.name },
            ),
          ];
    }),
  );
};

// A machine and every fragment it places, below it at any depth, each once.
const placedIn = (compiled: Compiled) => {
  const all = [compiled];

  for (const at of all)
    for (const slot of at.slots) if (!all.includes(slot.fragment)) all.push(slot.fragment);

  return all;
};

/**
 * Every warning a built machine's Compiled gives, read from its declarations alone: a fan-out
 * raise no copy handles, a subroutine exit no reachable state takes, a saved actor's listed cancel
 * of its own write, and a saved read kept no time. A fragment placed twice warns once, at its own
 * id. A handler of an operation's ending whose every alternative asks it again, one unguarded,
 * warns that it asks forever.
 */
export const machineWarnings = (compiled: Compiled) => {
  const ruleProof = proveCompiledRules(compiled);

  return [
    // A machine's operations hold its fragments' too, by their qualified names.
    ...savedNeverKept(compiled),
    ...keyOmitsInput(compiled),
    ...placedIn(compiled).flatMap((at) => [
      ...fanOutNeverHandled(at).map(({ machine, at: where, slot, event }) =>
        invalid([machine, ...segmentsOf(where)], "FanOutNeverHandled", {
          name: event,
          other: slot,
        }),
      ),
      ...unreachableExits(at),
      ...ownedCancels(at, compiled.persist),
      ...asksForever(at),
    ]),
    ...ruleProof.errors,
    ...ruleProof.warnings,
  ];
};

/**
 * Every warning an app's machines give together: a transaction two machines commit, each on its
 * own lanes, so `serialize` orders neither's commits against the other's. One per transaction, in
 * the order its first machine is listed.
 */
export const appWarnings = (machines: ReadonlyArray<Compiled>) => {
  const committers = new Map<string, Array<string>>();

  for (const compiled of machines)
    for (const operation of compiled.operations.values())
      if (operation._tag === "Write") {
        const ids = committers.get(operation.contract) ?? [];

        if (!ids.includes(compiled.id)) ids.push(compiled.id);

        committers.set(operation.contract, ids);
      }

  return [...committers].flatMap(([contract, [first, ...rest]]) =>
    first !== undefined && rest.length > 0
      ? [invalid([contract], "SharedTransaction", { name: first, other: rest.join(", ") })]
      : [],
  );
};
