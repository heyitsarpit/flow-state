import { Option } from "effect";
import {
  type Alternative,
  type Compiled,
  InternalsId,
  type Mapping,
  Operation,
  Target,
} from "./compiled.ts";

/**
 * Where an operation's endings go, each outcome with the event it sends.
 */
export const endingsOf = (operation: Operation) => {
  const named = (outcome: string, mapping: Option.Option<Mapping>) =>
    Option.toArray(Option.map(mapping, (m) => ({ outcome, event: m.event })));

  const failures = (failure: ReadonlyMap<string, Option.Option<Mapping>>) =>
    [...failure].flatMap(([tag, mapping]) => named(`failure ${tag}`, mapping));

  return Operation.$match(operation, {
    Write: (op) => [
      ...named("success", op.success),
      ...failures(op.failure),
      ...named("notSent", op.notSent),
      ...[...op.unknown.tags].flatMap(([tag, mapping]) => named(`unknown ${tag}`, mapping)),
      ...named("unknown", op.unknown.otherwise),
    ],
    Read: (op) => [...named("success", op.success), ...failures(op.failure)],
    Stream: (op) => [
      ...named("value", op.value),
      ...named("pages", op.pages),
      ...failures(op.missed),
      ...failures(op.failure),
    ],
  });
};

/**
 * The states a target enters: the state, its ancestors and the default leaf below it; under a
 * history, every state below it, since the one it returns to is read at run time.
 */
export const entered = (compiled: Compiled, target: Target) => {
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

/**
 * The states a machine can enter from its default and every alternative it can take there, guards
 * counted as passable: the root's and its slots' fillings, and each reached state's level and
 * fillings.
 */
export const reachOf = (compiled: Compiled) => {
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

  return { reached, taken };
};

// A machine's own operation: its fragments' are listed by qualified names, and end in the fragment.
const isOwn = (operation: Operation) => !operation.name.includes(".");

/**
 * Every schedule a machine declares, with the state that declares it ("" for the root).
 */
export const schedulesOf = (compiled: Compiled) => [
  ...compiled.rootSchedules.map((schedule) => ({ state: "", schedule })),
  ...[...compiled.states.values()].flatMap((node) =>
    node.schedules.map((schedule) => ({ state: node.path, schedule })),
  ),
];

/**
 * One event something in a machine sends: the event and what sends it (`save success`,
 * `schedule cool`, `context count`, `props open`, `raise Licence`).
 */
export type Produced = { readonly event: string; readonly by: string };

/**
 * Every event a machine sends itself, read from its declarations: each operation ending, each
 * schedule's send and each context or props reaction; and each event its hosts raise into it, as
 * `raised` gives them.
 */
export const producedOf = (compiled: Compiled, raised: ReadonlyArray<string> = []) => [
  ...[...compiled.operations.values()].filter(isOwn).flatMap((operation) =>
    endingsOf(operation).map(({ outcome, event }) => ({
      event,
      by: `${operation.name} ${outcome}`,
    })),
  ),
  ...schedulesOf(compiled).map(({ schedule }) => ({
    event: schedule.send,
    by: `schedule ${schedule.name}`,
  })),
  ...compiled[InternalsId].reactions.map((r) => ({
    event: r.event.event,
    by: `context ${r.slot}`,
  })),
  ...compiled[InternalsId].propReactions.map((r) => ({
    event: r.event.event,
    by: `props ${r.slot}`,
  })),
  ...raised.map((event) => ({ event, by: `raise ${event}` })),
];

// Every event a machine hears: its handlers' keys and its schedules' armOn and disarmOn events.
const heardOf = (compiled: Compiled) =>
  new Set([
    ...compiled.handledTags,
    ...schedulesOf(compiled).flatMap(({ schedule }) => [...schedule.armOn, ...schedule.disarmOn]),
  ]);

// Each level's alternatives behind an unguarded one, by place.
const shadowedOf = (compiled: Compiled) =>
  new Set(
    [compiled.root, ...[...compiled.states.values()].map((node) => node.on)]
      .flatMap((level) => [...level.values()])
      .flatMap((alternatives) => {
        const open = alternatives.findIndex((a) => a.guards.length === 0);

        return open < 0 ? [] : alternatives.slice(open + 1).map((a) => a.at);
      }),
  );

/**
 * What one reachability and producer walk over a machine finds, read from its declarations alone:
 * the alternatives behind an unguarded one at the same event (`shadowed`), the states no path enters
 * (`unreached`), the events something sends that nothing hears (`unhandled`), and the internal events
 * handled but sent by nothing (`unsourced`). A fragment's `raised` are the events its hosts raise into
 * it.
 */
export const walkOf = (compiled: Compiled, raised: ReadonlyArray<string> = []) => {
  const { reached } = reachOf(compiled);
  const produced = producedOf(compiled, raised);
  const heard = heardOf(compiled);
  const sent = new Set(produced.map((p) => p.event));

  return {
    shadowed: shadowedOf(compiled),
    unreached: [...compiled.states.keys()].filter((path) => !reached.has(path)),
    // A raise no state takes is the host's FanOutNeverHandled, not this fragment's.
    unhandled: produced.filter(
      (p, i) =>
        !p.by.startsWith("raise ") &&
        !heard.has(p.event) &&
        produced.findIndex((q) => q.event === p.event) === i,
    ),
    unsourced: [...compiled.events]
      .filter(([name, entry]) => !entry.public && compiled.handledTags.has(name) && !sent.has(name))
      .map(([name]) => name),
  };
};

/**
 * Each fragment a machine places, at any depth, with the events its hosts raise into it.
 */
export const placedOf = (compiled: Compiled) => {
  const all: Array<{ readonly compiled: Compiled; readonly raised: Array<string> }> = [
    { compiled, raised: [] },
  ];

  for (const at of all)
    for (const slot of at.compiled.slots) {
      const raised = [
        ...at.compiled.root.values(),
        ...[...at.compiled.states.values()].map((n) => n.on),
      ]
        .flatMap((level) => [...level.values()].flat())
        .concat(
          at.compiled.slots.flatMap((s) => [...s.callbacks.values(), ...s.exits.values()].flat()),
        )
        .flatMap((a) => a.raises.filter((r) => r.slot === slot.name).map((r) => r.event));

      const known = all.find((p) => p.compiled === slot.fragment);

      if (known === undefined) all.push({ compiled: slot.fragment, raised });
      else known.raised.push(...raised);
    }

  return all;
};
