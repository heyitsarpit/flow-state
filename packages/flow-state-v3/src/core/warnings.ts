import { Option } from "effect";
import { invalid } from "../error.ts";
import { Abandon, Action, type Compiled, type Level, Operation } from "./compiled.ts";
import { fanOutNeverHandled } from "./fan-out.ts";
import { proveCompiledRules } from "./rules-check.ts";
import { placedOf, reachOf, walkOf } from "./reach.ts";

// An alternative's place as path segments: `on.Go[1]` reads `on`, `Go`, 1.
const segmentsOf = (at: string) =>
  at
    .split(/[.[\]]/u)
    .filter((part) => part !== "")
    .map((part) => (/^\d+$/u.test(part) ? Number(part) : part));

// A subroutine's exits that no alternative it can take takes.
const unreachableExits = (compiled: Compiled) =>
  Option.match(compiled.fragment, {
    onNone: () => [],
    onSome: (facts) => {
      if (facts.kind !== "subroutine") return [];

      const taken = new Set(
        reachOf(compiled).taken.flatMap((a) => Option.toArray(a.exit).map((e) => e.exit)),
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
    Operation.$is("Read")(operation) && operation.persisted && operation.gcTime <= 0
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
      !Operation.$is("Read")(operation) ||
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
  const mapped = Operation.$match(operation, {
    Write: (write) => [
      write.success,
      ...write.failure.values(),
      write.notSent,
      ...write.unknown.tags.values(),
      write.unknown.otherwise,
    ],
    Read: (read) => [read.success, ...read.failure.values()],
    Stream: () => [],
  });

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

// Every alternative a machine can take: its root's and states' handlers, and its fillings of the
// callbacks and exits of the slots it places.
const alternativesOf = (compiled: Compiled) =>
  [
    ...compiled.root.values(),
    ...[...compiled.states.values()].flatMap((node) => [...node.on.values()]),
    ...compiled.slots.flatMap((slot) => [...slot.callbacks.values(), ...slot.exits.values()]),
  ].flat();

// The operation an action names, if it names one.
const operationOf = Action.$match({
  Commit: (a) => Option.some(a.operation),
  Retry: (a) => Option.some(a.operation),
  Cancel: (a) => Option.some(a.operation),
  Lookup: (a) => Option.some(a.operation),
  Refetch: (a) => Option.some(a.operation),
  Bookmark: (a) => Option.some(a.operation),
  Invalidate: (a) => Option.some(a.operation),
  Clear: (a) => Option.some(a.operation),
  Send: () => Option.none<string>(),
});

// The write a retry or a cancel lets go of, if the action is one.
const releasedBy = Action.$match({
  Commit: () => Option.none<string>(),
  Retry: (a) => Option.some(a.operation),
  Cancel: (a) => Option.some(a.operation),
  Lookup: () => Option.none<string>(),
  Refetch: () => Option.none<string>(),
  Bookmark: () => Option.none<string>(),
  Invalidate: () => Option.none<string>(),
  Clear: () => Option.none<string>(),
  Send: () => Option.none<string>(),
});

// The operations a machine's own declarations name: in an action, a placement or a listed cancel.
const namedOperations = (compiled: Compiled) =>
  new Set([
    ...alternativesOf(compiled).flatMap((a) =>
      a.actions.flatMap((x) => Option.toArray(operationOf(x))),
    ),
    ...[
      ...compiled.rootPlacements,
      ...[...compiled.states.values()].flatMap((node) => node.placements),
    ].map((p) => p.operation),
    ...Option.match(compiled.fragment, {
      onNone: () => [],
      onSome: (facts) =>
        facts.abandoned.flatMap((a) => (Abandon.$is("Cancel")(a) ? [a.operation] : [])),
    }),
  ]);

// A machine's own operation, not a domain's: its fragments' are listed by qualified names.
const ownUndomained = (compiled: Compiled) =>
  [...compiled.operations.values()].filter(
    (operation) => !operation.name.includes(".") && Option.isNone(operation.domain),
  );

// An operation no action, placement or listed cancel names: it never runs.
const unusedOperations = (compiled: Compiled) => {
  const named = namedOperations(compiled);

  return ownUndomained(compiled)
    .filter((operation) => !named.has(operation.name))
    .map((operation) =>
      invalid([compiled.id, "operations", operation.name], "UnusedOperation", {
        name: operation.name,
      }),
    );
};

// A write whose unknown ending holds its lane (every concurrency but cancel) that no action
// retries or cancels and no listed cancel releases: a held lane is never let go.
const unresolvedHolds = (compiled: Compiled) => {
  const alternatives = alternativesOf(compiled);

  const releases = (name: string) =>
    alternatives.some((a) => a.actions.some((x) => Option.contains(releasedBy(x), name))) ||
    Option.exists(compiled.fragment, (facts) =>
      facts.abandoned.some((a) => Abandon.$is("Cancel")(a) && a.operation === name),
    );

  const commits = (name: string) =>
    alternatives.some((a) =>
      a.actions.some((x) => Action.$is("Commit")(x) && x.operation === name),
    );

  return ownUndomained(compiled).flatMap((operation) =>
    Operation.$is("Write")(operation) &&
    operation.concurrency !== "cancel" &&
    commits(operation.name) &&
    !releases(operation.name)
      ? [
          invalid([compiled.id, "operations", operation.name], "UnresolvedHold", {
            name: operation.name,
          }),
        ]
      : [],
  );
};

// An emit a machine declares that no transition of it or of a fragment it places emits.
const unusedEmits = (compiled: Compiled) => {
  const emitted = new Set(
    placedIn(compiled).flatMap((at) =>
      alternativesOf(at).flatMap((a) => a.emits.map((e) => e.name)),
    ),
  );

  return [...compiled.emits.keys()]
    .filter((name) => !emitted.has(name))
    .map((name) => invalid([compiled.id, "emits", name], "UnusedEmit", { name }));
};

/**
 * Every warning a built machine's Compiled gives, read from its declarations alone: a fan-out
 * raise no copy handles, a subroutine exit no reachable state takes, a saved actor's listed cancel
 * of its own write, and a saved read kept no time. A fragment placed twice warns once, at its own
 * id. A handler of an operation's ending whose every alternative asks it again, one unguarded,
 * warns that it asks forever.
 */
// The warnings of the one reachability and producer walk over a machine and each fragment it
// places: an event sent that nothing hears, a state no path enters, an internal event handled that
// nothing sends.
const walkWarnings = (compiled: Compiled) =>
  placedOf(compiled).flatMap(({ compiled: at, raised }) => {
    const walk = walkOf(at, raised);

    return [
      ...walk.unhandled.map(({ event, by }) =>
        invalid([at.id, "events", event], "UnhandledEvent", { name: event, other: by }),
      ),
      ...walk.unreached.map((path) =>
        invalid([at.id, "states", path], "StateUnreachable", { name: path }),
      ),
      ...walk.unsourced.map((event) =>
        invalid([at.id, "events", event], "EventNeverProduced", { name: event }),
      ),
    ];
  });

export const machineWarnings = (compiled: Compiled) => {
  const ruleProof = proveCompiledRules(compiled);

  return [
    // A machine's operations hold its fragments' too, by their qualified names.
    ...savedNeverKept(compiled),
    ...keyOmitsInput(compiled),
    ...unusedEmits(compiled),
    ...placedIn(compiled).flatMap((at) => [
      ...unusedOperations(at),
      ...unresolvedHolds(at),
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
    ...walkWarnings(compiled),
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
      if (Operation.$is("Write")(operation)) {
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
