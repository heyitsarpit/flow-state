import { Option, Predicate, Result, Schema } from "effect";
import { compiledOf } from "../compiled-of.ts";
import {
  type Alternative,
  type Compiled,
  Action,
  Guard,
  InternalsId,
  Target,
} from "../core/compiled.ts";
import { encodeCanonical } from "../core/codec.ts";
import {
  endingsOf,
  placedOf,
  schedulesOf as declaredSchedules,
  walkOf,
} from "../core/reach.ts";
import type { ActorId } from "../core/world.ts";
import type { ActorRef, Machine } from "../definition.ts";
import { type Finding, flowError, raise } from "../error.ts";
import { sha256 } from "./platform/hmac.ts";
import { redactedFindings, schemasOfApp } from "./redact-positions.ts";
import { Hex } from "effect/encoding";
import type { Model } from "./inspect-model.ts";
import {
  alternativesOf,
  byText,
  domainsOf,
  type FactsMode,
  operationsOf,
  sendsOf,
  warningsOf,
} from "./inspect-app.ts";

export type { FactsMode, TypeFacts } from "./inspect-app.ts";

import { actorIdOf } from "./refs.ts";
import { fieldsOf, holdsSensitive, propertiesOf } from "./sensitive.ts";
import { type App, type AppEntry, isLazy, machineOf } from "./setup.ts";

type MachineModel = Model["machines"][number];

// An entry as a Model reads it: its machine, none for a lazy entry a fingerprint does not load.
type Entry = {
  readonly name: string;
  readonly id: string;
  readonly machine: Option.Option<Machine>;
  readonly lazy: boolean;
  readonly context: ContextWiring;
};

type ContextWiring = Readonly<Record<string, ActorRef>>;

// FLOW_STATE_ALLOW_UNKNOWN: what a loader's import rejected with, read only for its message.
const loadFailed = (app: App, id: string, cause: unknown) => {
  const finding: Finding = {
    code: "EntryLoadFailed",
    path: ["machines", id],
    details: { name: id, other: cause instanceof Error ? cause.message : "its import rejected" },
  };

  const [shown = finding] = redactedFindings(schemasOfApp(app), [finding]);

  return flowError([shown]);
};

// Each entry's machine: an eager one's own, a lazy one's loaded once and checked against its id.
const listedOf = (app: App) => Object.entries(app.machines).toSorted(byText(([name]) => name));

const entriesOf = async (app: App) => {
  const listed = listedOf(app);
  const entries: Array<Entry> = [];

  for (const [name, entry] of listed) {
    const machine = isLazy(entry) ? await loaded(app, entry.id, entry.load) : machineOf(entry);

    entries.push({
      name,
      id: compiledOf(machine).id,
      machine: Option.some(machine),
      lazy: isLazy(entry),
      context: contextOf(entry),
    });
  }

  return entries;
};

const loaded = async (app: App, id: string, load: () => Promise<Machine>) => {
  // FLOW_STATE_ALLOW_UNKNOWN: what a loader's import rejected with, read only for its message.
  const machine = await load().catch((cause: unknown) => raise(loadFailed(app, id, cause)));

  if (compiledOf(machine).id !== id)
    raise(
      flowError([
        {
          code: "EntryMismatch",
          path: ["machines", id],
          details: { name: id, other: compiledOf(machine).id },
        },
      ]),
    );

  return machine;
};

const NO_WIRING: ContextWiring = {};

const contextOf = (entry: AppEntry) =>
  ("context" in entry ? entry.context : undefined) ?? NO_WIRING;

// A guard's place: its check's slot, or its place in its alternative's guard list.
const guardPlace = (guard: Guard, alternative: Alternative, index: number) =>
  Guard.$is("Check")(guard) ? guard.check.slot : `${alternative.at}.guard[${String(index)}]`;

type Denials = {
  readonly codes: (machine: string, place: string) => ReadonlyArray<string>;
  readonly missing: Array<string>;
};

// RETURN_TYPE: the Denials protocol the guards read and the read checks after.
const denialsOf = (mode: FactsMode): Denials => {
  const missing: Array<string> = [];

  return {
    missing,
    codes: (machine, place) => {
      const known = Option.flatMap(mode.facts, (facts) =>
        Option.fromUndefinedOr(facts.denyCodes[machine]?.[place]),
      );

      if (Option.isNone(known) && !mode.lenient) missing.push(`${machine} ${place}`);

      return Option.getOrElse(known, () => []);
    },
  };
};

const guardsOf = (machine: string, alternative: Alternative, denials: Denials) =>
  alternative.guards.map((guard, index) => {
    const place = guardPlace(guard, alternative, index);

    return {
      kind: Guard.$match(guard, {
        InState: () => "State" as const,
        Check: () => "Check" as const,
        Idle: () => "Idle" as const,
        Retryable: () => "Retryable" as const,
        Port: () => "Port" as const,
      }),
      place,
      subject: Guard.$match(guard, {
        InState: (g) => g.state,
        Check: () => null,
        Idle: (g) => g.operation,
        Retryable: (g) => g.operation,
        Port: (g) => g.port,
      }),
      denyCodes: Guard.$is("Check")(guard) ? denials.codes(machine, place) : [],
    };
  });

// Whether a fragment in a state takes an event: at the state, an ancestor or its root.
const takes = (fragment: Compiled, path: string, event: string) =>
  fragment.root.has(event) ||
  (fragment.states.get(path)?.chain ?? []).some((p) => fragment.states.get(p)?.on.has(event));

// Each raise's copy states: every state of the slot's fragment, or its root when it has none, as
// handling the event or skipping it.
const copiesOf = (compiled: Compiled, alternative: Alternative) =>
  alternative.raises.flatMap((raise) => {
    const slot = compiled.slots.find((s) => s.name === raise.slot);

    if (slot === undefined) return [];

    const paths = [...slot.fragment.states.keys()];

    return (paths.length === 0 ? [""] : paths).map((state) => ({
      raise: `${raise.slot}.${raise.event}`,
      state,
      outcome: takes(slot.fragment, state, raise.event) ? ("handled" as const) : ("skipped" as const),
    }));
  });

// The walk's markers on an alternative: behind an unguarded one, on a state no path enters, or
// handling an internal event nothing sends.
const markersOf = (
  walk: ReturnType<typeof walkOf>,
  from: string,
  event: string,
  alternative: Alternative,
) => [
  ...(walk.shadowed.has(alternative.at) ? ["shadowed"] : []),
  ...(walk.unreached.includes(from) ? ["unreached"] : []),
  ...(walk.unsourced.includes(event) ? ["unsourced"] : []),
];

const transitionsOf = (compiled: Compiled, denials: Denials) => {
  const walk = walkOf(compiled);

  return alternativesOf(compiled).map(({ from, event, alternative }) => ({
    from,
    event,
    place: alternative.at,
    target: Option.match(alternative.target, {
      onNone: () => null,
      onSome: (target) => target.path,
    }),
    history: Option.exists(alternative.target, Target.$is("History")),
    guards: guardsOf(compiled.id, alternative, denials),
    actions: alternative.actions.map((action) => ({
      kind: action._tag,
      operation: "operation" in action ? action.operation : null,
    })),
    updatesMemory: Option.isSome(alternative.update),
    raises: alternative.raises.map((raise) => `${raise.slot}.${raise.event}`),
    sends: alternative.actions.filter((action) => Action.$is("Send")(action)).length,
    emits: alternative.emits.map((emit) => emit.name),
    copies: copiesOf(compiled, alternative),
    markers: markersOf(walk, from, event, alternative),
  }));
};

// Each event with its fields; an emit is always told to the actor's listeners, so public.
const eventsOf = (entries: Compiled["events"], told: boolean) =>
  [...entries].map(([name, entry]) => ({
    name,
    fields: fieldsOf(entry.payload, entry.names),
    public: told || entry.public,
  }));

const schedulesOf = (compiled: Compiled) =>
  declaredSchedules(compiled).map(({ state, schedule }) => {
      const codecs = compiled.schedules.get(schedule.name);

      return {
        name: schedule.name,
        state,
        send: schedule.send,
        onEntry: schedule.onEntry,
        armOn: [...schedule.armOn],
        disarmOn: [...schedule.disarmOn],
        key: Option.match(
          Option.flatMap(Option.fromUndefinedOr(codecs), (c) => c.key),
          {
            onNone: () => null,
            onSome: (key) =>
              [...propertiesOf(key.ast)].map(([name, ast]) => ({
                name,
                sensitive: holdsSensitive(ast),
              })),
          },
        ),
        restartOn: Option.isSome(schedule.restartOn),
        pauseReasons: Option.match(Option.fromUndefinedOr(codecs), {
          onNone: () => schedule.paused.map((pause) => pause.reason),
          onSome: (c) => [...c.reasons],
        }),
      };
    });

const readText = (read: Compiled["context"] extends ReadonlyMap<string, infer S> ? S : never) =>
  read.reads.map((r) => {
    switch (r.kind) {
      case "memory":
        return r.field;
      case "state":
        return `state ${r.path}`;
      case "stateName":
        return "state";
    }
  });

// FLOW_STATE_ALLOW_UNKNOWN: an actor name's fields are printed as they are, whatever their type.
const NameFields = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

/**
 * An actor as a person reads it: `Shop/Shopper[main]`, `Shop/Cart[owner=main]`.
 */
export const actorLabel = (actor: ActorId) =>
  `${actor.machine}[${Result.match(Schema.decodeUnknownResult(NameFields)(actor.name), {
    onFailure: () => actor.name,
    onSuccess: (fields) =>
      Object.entries(fields)
        .map(([field, value]) => `${field}=${Predicate.isString(value) ? value : String(value)}`)
        .join(", "),
  })}]`;

const instanceOf = (compiled: Compiled, slot: string, wiring: ContextWiring) => {
  const ref = wiring[slot];

  if (ref !== undefined) return actorLabel(actorIdOf(ref));

  return Option.match(Option.fromUndefinedOr(compiled.wiring.get(slot)), {
    onNone: () => null,
    onSome: actorLabel,
  });
};

const fragmentsOf = (compiled: Compiled) =>
  compiled.slots.map((slot) => ({
    name: slot.name,
    id: slot.fragment.id,
    at: slot.at,
    kind: Option.match(slot.fragment.fragment, {
      onNone: () => (slot.subroutine ? ("subroutine" as const) : ("trait" as const)),
      onSome: (facts) => facts.kind,
    }),
    each: Option.match(slot.each, {
      onNone: () => null,
      onSome: (each) => ({ of: each.of, max: each.max }),
    }),
    exits: Option.match(slot.fragment.fragment, {
      onNone: () => [],
      onSome: (facts) => [...facts.exits.keys()],
    }),
    callbacks: [...slot.callbacks.keys()],
    guards: [...slot.guards.keys()],
    emits: [...slot.fragment.emits.keys()],
    operations: [...slot.fragment.operations.keys()],
  }));

const rulesOf = (compiled: Compiled) =>
  Option.match(compiled.rules, {
    onNone: () => ({ invariants: [], turns: [], terminals: [] }),
    onSome: (rules) => ({
      invariants: rules.invariants.map((rule) => ({
        name: rule.name,
        state: Option.getOrNull(rule.state),
      })),
      turns: rules.turns.map((rule) => ({ name: rule.name, on: Option.getOrNull(rule.on) })),
      terminals: [...rules.terminals],
    }),
  });

// RETURN_TYPE: one row of the exported Model contract.
const machineModelOf = (
  compiled: Compiled,
  wiring: ContextWiring,
  denials: Denials,
): MachineModel => {
  const terminals = new Set(
    Option.match(compiled.rules, { onNone: () => [], onSome: (r) => r.terminals }),
  );

  const unreached = new Set(walkOf(compiled).unreached);

  return {
    id: compiled.id,
    persisted: compiled.persist,
    memory: compiled[InternalsId].fields.map((field) => ({
      name: field.name,
      sensitive: holdsSensitive(field.schema.ast),
    })),
    props: [...compiled.props.checks.keys()].map((name) => ({ name, sensitive: false })),
    initial: compiled.initial,
    events: eventsOf(compiled.events, false),
    emits: eventsOf(compiled.emits, true),
    states: [...compiled.states.values()].map((node) => ({
      path: node.path,
      parent: Option.getOrNull(node.parent),
      default: Option.getOrNull(node.default),
      terminal: terminals.has(node.path),
      markers: unreached.has(node.path) ? ["unreached"] : [],
    })),
    transitions: transitionsOf(compiled, denials),
    schedules: schedulesOf(compiled),
    placements: [
      ...compiled.rootPlacements.map((placement) => ({ state: "", placement })),
      ...[...compiled.states.values()].flatMap((node) =>
        node.placements.map((placement) => ({ state: node.path, placement })),
      ),
    ].map(({ state, placement }) => ({
      state,
      operation: placement.operation,
      each: placement.each,
    })),
    outcomes: [...compiled.operations.values()].flatMap((operation) =>
      endingsOf(operation).map((m) => ({ operation: operation.name, ...m })),
    ),
    contextReads: [...compiled.context].map(([slot, read]) => ({
      slot,
      machine: read.provider,
      instance: instanceOf(compiled, slot, wiring),
      fields: readText(read),
      onChange: Option.match(
        Option.fromUndefinedOr(compiled[InternalsId].reactions.find((r) => r.slot === slot)),
        { onNone: () => null, onSome: (reaction) => reaction.event.event },
      ),
    })),
    propReactions: compiled[InternalsId].propReactions.map((r) => ({
      prop: r.slot,
      event: r.event.event,
    })),
    fragments: fragmentsOf(compiled),
    rules: rulesOf(compiled),
  };
};

/**
 * A Model's canonical text: its keys sorted, no whitespace.
 */
export const modelText = (model: Model | Omit<Model, "appFingerprint">) =>
  Result.getOrElse(encodeCanonical(model), () => "");

const fingerprintOf = (body: Omit<Model, "appFingerprint">) =>
  `sha256:${Hex.encode(sha256(new TextEncoder().encode(modelText(body))))}`;

// The Model of entries already read: each loaded machine compiled, none run.
const modelFrom = (app: App, entries: ReadonlyArray<Entry>, mode: FactsMode) => {
  const denials = denialsOf(mode);

  const compiled = entries
    .flatMap((entry) => Option.toArray(Option.map(entry.machine, (m) => ({ entry, m }))))
    .map(({ entry, m }) => ({ entry, compiled: compiledOf(m) }))
    .toSorted(byText(({ compiled: c }) => c.id));

  const machines = compiled.map(({ compiled: c }) => c);

  const placed = [
    ...new Map(
      machines.flatMap((c) => placedOf(c).slice(1)).map(({ compiled: f }) => [f.id, f] as const),
    ).values(),
  ].toSorted(byText((f) => f.id));

  // A fragment's guards have no type facts of their own: its deny codes are listed as known.
  const fragmentDenials = denialsOf({ facts: mode.facts, lenient: true });

  const body = {
    kind: "flow-state/model" as const,
    version: 1 as const,
    appId: app.id,
    entries: entries.map((entry) => ({
      name: entry.name,
      id: entry.id,
      loading: entry.lazy ? ("lazy" as const) : ("eager" as const),
    })),
    machines: compiled.map(({ entry, compiled: c }) => machineModelOf(c, entry.context, denials)),
    fragments: placed.map((f) => machineModelOf(f, NO_WIRING, fragmentDenials)),
    operations: machines.flatMap(operationsOf),
    domains: domainsOf(machines),
    sends: machines.flatMap((c) => sendsOf(c, mode)),
    warnings: warningsOf(machines),
  };

  if (denials.missing.length > 0)
    raise(
      flowError([
        { code: "TypeFactsUnavailable", path: [], details: { name: denials.missing.join(", ") } },
      ]),
    );

  return { ...body, appFingerprint: fingerprintOf(body) };
};

/**
 * Reads an app's Model: loads every lazy entry, compiles each machine and runs no machine code.
 * A guard that can deny lists the codes the facts give, or the read refuses it.
 */
// RETURN_TYPE: the exported Model contract inspect(app) answers.
export const modelOf = async (app: App, mode: FactsMode): Promise<Model> =>
  modelFrom(app, await entriesOf(app), mode);

const fingerprints = new WeakMap<App, string>();

/**
 * The fingerprint a Story run's Trace carries, read without loading anything: the Model of the
 * eager machines, each lazy entry by its id alone, and each guard's deny codes left out. It equals
 * `inspect(app)`'s for an app with no lazy entry and no guard that can deny.
 */
export const traceFingerprintOf = (app: App) => {
  const known = fingerprints.get(app);

  if (known !== undefined) return known;

  const entries = listedOf(app).map(([name, entry]) => ({
    name,
    id: isLazy(entry) ? entry.id : compiledOf(machineOf(entry)).id,
    machine: isLazy(entry) ? Option.none<Machine>() : Option.some(machineOf(entry)),
    lazy: isLazy(entry),
    context: contextOf(entry),
  }));

  const fingerprint = modelFrom(app, entries, {
    facts: Option.none(),
    lenient: true,
  }).appFingerprint;

  fingerprints.set(app, fingerprint);

  return fingerprint;
};
