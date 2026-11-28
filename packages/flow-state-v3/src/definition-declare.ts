import { Option, Predicate, Result, Schema } from "effect";
import type { Values } from "./core/compiled.ts";
import type { Bound, BoundInternals } from "./contract.ts";
import { tokensOf } from "./events.ts";
import { readHandle, writeHandle } from "./handles.ts";
import { streamHandle } from "./stream-handles.ts";
import { admitConfig, inDeclarationOrder, operationsOfConfig } from "./config.ts";
import type { CheckReason } from "./core/checks.ts";
import { refuseWithCause } from "./error.ts";
import type { Declaration, DefinitionInternals } from "./declaration-of.ts";
import { freezeData, frozen, internalsOf, made } from "./made.ts";
import {
  definitionFindings,
  inputSchemaOf,
  isInput,
  isPrivate,
  propsFindings,
  resolveEvents,
  schemaOfField,
  treeOf,
  unwrapPrivate,
} from "./construction.ts";
import { slotReadsOf } from "./flow.ts";
import { type TokenInternals, memoryTokensOf, tokenTree } from "./state-tokens.ts";
import { declaredSlotsOf, eachFindings, raiseTokensOf, slotNameFindings } from "./placement.ts";

const pick = (tokens: Values, names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map((name) => [name, tokens[name]]));

// The definition findings that leave every token in place: a machine of the definition is
// Blocked, and the findings are reported with every other machine's.
const KEPT: ReadonlySet<string> = new Set<CheckReason>([
  "PropWithoutDefault",
  "PersistWithoutOutput",
  "KeyOutsideInput",
]);

/**
 * A definition's construction, for `definition` and for a fragment's own declaration: a fragment's
 * states list may be empty, since a trait has one level.
 */
// FLOW_STATE_ALLOW_UNKNOWN: external input validated once inside admitConfig.
export const declare = (raw: unknown, fragment: boolean) => {
  const config = admitConfig(raw);
  const keys = Object.keys(config);

  const owner = Symbol(config.id);
  const origin = { owner, provider: config.id };
  const internal = config.internalEvents ?? {};
  const context = config.context ?? {};
  const memory = config.memory ?? {};
  const schedules = config.schedules ?? {};
  const emits = config.emits ?? {};
  const props = config.props ?? {};

  // FLOW_STATE_ALLOW_UNKNOWN: thrown defect causes captured across tree, traits, events and context reads.
  const causes: Array<unknown> = [];
  const publicEvents = resolveEvents(config.events, "events", causes);
  const internalEvents = resolveEvents(internal, "internalEvents", causes);

  const events = tokensOf(config.id, owner, { ...publicEvents.safe, ...internalEvents.safe });

  const { operations, malformed, nested } = operationsOfConfig(
    config.operations,
    pick(events, Object.keys(internalEvents.safe)),
  );

  const tree = treeOf(config.states, fragment);
  causes.push(...tree.causes);

  const declaredSlots = declaredSlotsOf(config.traits ?? {}, tree.nodes);
  causes.push(...declaredSlots.causes);
  const slots = declaredSlots.slots;

  const E = {
    ...events,
    ...Object.fromEntries(
      slots.map(({ name, placement }) => [name, raiseTokensOf(owner, name, placement.events)]),
    ),
  };

  const slotChecks = Object.entries(context).flatMap(([name, slot]) =>
    Result.match(slotReadsOf(name, slot), {
      onFailure: ({ findings, thrown }) => {
        if (Option.isSome(thrown)) causes.push(thrown.value);

        return findings;
      },
      onSuccess: () => [],
    }),
  );

  const found = inDeclarationOrder(keys, [
    ...malformed,
    ...definitionFindings(
      {
        id: config.id,
        events: publicEvents.resolved,
        internalEvents: internalEvents.resolved,
        memory,
        context,
        schedules,
      },
      tree.findings,
      operations,
      keys,
      causes,
      Option.some([...publicEvents.findings, ...internalEvents.findings]),
    ).filter((f) => !fragment || f.code !== "IdentityFieldOptional"),
    ...declaredSlots.findings,
    ...slotChecks,
    ...slotNameFindings(slots, new Set(Object.keys(memory))),
    ...propsFindings(
      props,
      new Set([
        ...Object.keys(memory),
        ...tree.nodes.map((n) => n.name),
        ...slots.map((s) => s.name),
        ...Object.keys(operations),
        ...Object.keys(emits),
      ]),
    ),
    ...eachFindings(slots, (field) =>
      Object.hasOwn(memory, field)
        ? Option.map(Option.fromUndefinedOr(memory[field]), (f) => schemaOfField(f).ast)
        : Option.none(),
    ),
  ]);

  // A finding that leaves every token in place is kept for the definition's machines; any other
  // raises here, since the definition cannot hand out its tokens.
  const kept = found.every(
    (f) =>
      f.code === "InvalidConfiguration" &&
      (KEPT.has(f.details.reason ?? "") || (f.path[0] === "operations" && f.path[2] === "fills")),
  );

  const [firstFinding, ...moreFindings] = found;

  if (!kept && firstFinding !== undefined)
    refuseWithCause([firstFinding, ...moreFindings], Option.fromUndefinedOr(causes[0]));

  const handleOf = (name: string, bound: Bound) => {
    const { textOfKey } = internalsOf<BoundInternals>("bound", bound);

    if (bound.kind === "write") return writeHandle(name, textOfKey, owner);

    if (bound.kind === "stream")
      return streamHandle(name, textOfKey, owner, Option.isSome(bound.position));

    return readHandle(name, textOfKey, owner);
  };

  const handles: Record<string, Values> = {};

  for (const [name, bound] of Object.entries(operations))
    Option.match(Option.fromUndefinedOr(nested.get(name)), {
      onNone: () => {
        handles[name] = handleOf(name, bound);
      },
      onSome: ([domain, entry]) => {
        handles[domain] = { ...handles[domain], [entry]: handleOf(name, bound) };
      },
    });

  const leaves = tree.nodes.filter((n) => n.children.length === 0).map((n) => n.path);

  const envelopes = Object.entries(publicEvents.safe).map(([tag, fields]) =>
    Schema.Struct({ ...fields, _tag: Schema.Literal(tag) }),
  );

  const inputs = Object.fromEntries(
    Object.entries(memory).flatMap(([name, raw]) => {
      const field = unwrapPrivate(raw);

      return isInput(field) ? [[name, inputSchemaOf(field)]] : [];
    }),
  );

  const declaration = frozen({
    states: config.states,
    events: publicEvents.resolved,
    internalEvents: internalEvents.resolved,
    memory,
    context,
    operations,
    schedules,
    emits,
    props,
  } satisfies Declaration);

  if (Predicate.isObject(raw)) freezeData(raw);

  const { S, tokens, histories } = tokenTree(tree.nodes, tree.top, origin);

  const face = {
    id: config.id,
    persist: config.persist ?? false,
    M: memoryTokensOf(memory, origin),
    state: made("stateName", owner, { schema: Schema.Literals(leaves) }, {
      path: "",
      reader: { ...origin, schema: Schema.Literals(leaves), read: { kind: "stateName" } },
    } satisfies TokenInternals),
    S,
    E,
    O: handles,
    Event: Schema.Union(envelopes),
    State: Schema.Literals(leaves),
    Input: Schema.Struct(inputs),
    Memory: Schema.Struct(
      Object.fromEntries(Object.entries(memory).map(([k, f]) => [k, schemaOfField(f)])),
    ),
    Snapshot: Schema.Struct({
      state: Schema.Literals(leaves),
      memory: Schema.Struct(
        Object.fromEntries(
          Object.entries(memory).flatMap(([k, f]) => (isPrivate(f) ? [] : [[k, schemaOfField(f)]])),
        ),
      ),
    }),
    Emits: Object.fromEntries(
      Object.entries(emits).map(([name, fields]) => [name, Schema.Struct(fields)]),
    ),
    Props: Schema.Struct(props),
  };

  return made("definition", owner, face, {
    declaration,
    tree: { nodes: tree.nodes, top: tree.top },
    tokens,
    histories,
    slots,
    findings: found.map((f) => ({ ...f, path: [config.id, ...f.path] })),
  } satisfies DefinitionInternals);
};
