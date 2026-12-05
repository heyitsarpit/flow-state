import { Exit, Option, Predicate, Result, Schema, SchemaAST } from "effect";
import { inDeclarationOrder } from "./config.ts";
import { lift } from "./core/intake.ts";
import { invalid } from "./error.ts";
import { type Container, internalsOf, isMade, madeOf } from "./made.ts";
import type { Bound, Fields } from "./contract.ts";
import { eventFindings, publicAndInternal } from "./construction-events.ts";
import { operationFindings } from "./operation-checks.ts";

export { resolveEvents } from "./construction-events.ts";

import type { ContextConfig, EventFields, MemoryConfig, StateTree } from "./definition.ts";
import type { Finding } from "./error.ts";
import type { Field, Initial, Input, OptionalField, Private } from "./flow.ts";
import type { Plain } from "./flow.ts";
import type { ScheduleDecls } from "./tokens.ts";

// FLOW_STATE_ALLOW_UNKNOWN: thrown runtime defect cause kept whole beside its finding.
type CauseValue = unknown;

/**
 * One node of a declared tree, by path, in declaration order.
 */
export type TreeNode = {
  readonly path: string;
  readonly name: string;
  readonly parent: Option.Option<string>;
  readonly children: ReadonlyArray<string>;
  // The slots placed on the state, by name: its traits, and a subroutine slice under the state's
  // own name.
  readonly placed: ReadonlyArray<readonly [string, Container]>;
};

/**
 * Names Flow reserves: as any state name, and `root` at the top level.
 */
const RESERVED = new Set(["is", "child", "history", "self", "__proto__"]);

// A lone surrogate, a C0 control or DEL makes a name invalid.
const UNSAFE =
  // oxlint-disable-next-line no-control-regex -- the rule is about control characters
  /[\u0000-\u001F\u007F]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

// Why an authored name is invalid, if it is: empty, or holding a control character or a lone
// surrogate. A name has no length limit.
// RETURN_TYPE: the reason a name is refused, if it is.
const nameProblem = (name: string): Option.Option<string> => {
  if (name.length === 0) return Option.some("empty");

  return UNSAFE.test(name) ? Option.some("a control character or a lone surrogate") : Option.none();
};

/**
 * Findings for one authored name at `path`.
 */
// RETURN_TYPE: the findings this construction reports, in walk order.
export const checkName = (name: string, path: ReadonlyArray<string | number>): Array<Finding> =>
  Option.match(nameProblem(name), {
    onNone: () => [],
    onSome: (why) => [invalid(path, "InvalidName", { name, other: why })],
  });

// The findings of one state's name at its place in the tree.
const nameFindings = (name: string, top: boolean, here: ReadonlyArray<string | number>) => {
  const found = [...checkName(name, here)];

  if (RESERVED.has(name) || (top && name === "root"))
    found.push({ code: "ReservedStateName", path: here, details: { name } });
  else if (name.includes("."))
    found.push(invalid(here, "InvalidName", { about: "stateName", name }));

  return found;
};

const emptyCompound = (at: ReadonlyArray<string | number>) => invalid(at, "EmptyCompound");

const NOTHING_PLACED: ReadonlyArray<readonly [string, Container]> = [];

const isPlainRecord = (x: CauseValue): x is Readonly<Record<string, CauseValue>> =>
  Predicate.isObject(x) &&
  !Array.isArray(x) &&
  !Predicate.isFunction(x) &&
  !(x instanceof Map || x instanceof Set || Predicate.isDate(x) || Predicate.isRegExp(x));

// The slots a `Flow.state` marker places: its traits by name, each a made value.
// FLOW_STATE_ALLOW_UNKNOWN: raw placed options lifted once at compile time.
const traitsOf = (
  rawOptions: unknown,
  at: ReadonlyArray<string | number>,
  findings: Array<Finding>,
  causes: Array<unknown>,
) => {
  if (rawOptions === undefined) return NOTHING_PLACED;

  const lifted = lift(rawOptions, [...at, "traits"]);

  if (Result.isFailure(lifted)) {
    findings.push(lifted.failure.finding);
    causes.push(lifted.failure.thrown);

    return NOTHING_PLACED;
  }

  if (lifted.success.cycles.length > 0 || !isPlainRecord(lifted.success.value)) {
    findings.push(invalid([...at, "traits"], "WrongKind", { about: "states" }));

    return NOTHING_PLACED;
  }

  const options = lifted.success.value;

  for (const extraKey of Object.keys(options))
    if (extraKey !== "traits")
      findings.push(
        invalid([...at, extraKey], "UnknownField", { name: extraKey, about: "states" }),
      );

  if (!Predicate.hasProperty(options, "traits") || !isPlainRecord(options.traits)) {
    findings.push(invalid([...at, "traits"], "WrongKind", { about: "states" }));

    return NOTHING_PLACED;
  }

  return Object.entries(options.traits).flatMap(([slot, p]) => {
    if (Predicate.isObject(p)) return [[slot, p] as const];

    findings.push(invalid([...at, "traits", slot], "WrongKind", { about: "placement" }));

    return [];
  });
};

// A compound's value as its child list and what sits on the state: a list, a `Flow.state` marker
// FLOW_STATE_ALLOW_UNKNOWN: authored children arrays hold mixed state names, compounds, and markers.
const ChildrenArray = Schema.Array(Schema.Unknown);

const emptyChildren: ReadonlyArray<CauseValue> = [];

const liftPlacedChildren = (
  // FLOW_STATE_ALLOW_UNKNOWN: raw children captured unread by Flow.state.
  rawChildren: unknown,
  at: ReadonlyArray<string | number>,
  findings: Array<Finding>,
  causes: Array<CauseValue>,
) => {
  const liftedKids = lift(rawChildren, at);

  if (Result.isFailure(liftedKids)) {
    findings.push(liftedKids.failure.finding);
    causes.push(liftedKids.failure.thrown);

    return emptyChildren;
  }

  if (liftedKids.success.cycles.length > 0) {
    findings.push(invalid(at, "WrongKind", { about: "states" }));

    return emptyChildren;
  }

  if (isPlainRecord(liftedKids.success.value) && Object.keys(liftedKids.success.value).length === 0)
    return emptyChildren;

  const decoded = Schema.decodeUnknownOption(ChildrenArray)(liftedKids.success.value);

  if (Option.isNone(decoded)) {
    findings.push(invalid(at, "WrongKind", { about: "states" }));

    return emptyChildren;
  }

  return decoded.value;
};

// A state list's element as its children (none for a leaf) and its traits, or a subroutine.
// FLOW_STATE_ALLOW_UNKNOWN: an authored compound value, told apart by its kind.
const valueOf = (
  name: string,
  value: unknown,
  at: ReadonlyArray<string | number>,
  findings: Array<Finding>,
  causes: Array<CauseValue>,
) => {
  if (isMade("fragment")(value) && Predicate.isObject(value))
    return { kids: Option.none<ReadonlyArray<CauseValue>>(), placed: [[name, value] as const] };

  // FLOW_STATE_ALLOW_UNKNOWN: children and options are captured unread until definition walks the tree.
  const placedCard = madeOf<{ readonly children: unknown; readonly options: unknown }>("placed")(
    value,
    at,
  );

  if (Result.isSuccess(placedCard)) {
    const children = liftPlacedChildren(
      placedCard.success.internals.children,
      at,
      findings,
      causes,
    );

    return {
      kids:
        children.length === 0 ? Option.none<ReadonlyArray<CauseValue>>() : Option.some(children),
      placed: traitsOf(placedCard.success.internals.options, at, findings, causes),
    };
  }

  const arrayKids = Schema.decodeUnknownOption(ChildrenArray)(value);

  if (Option.isNone(arrayKids)) {
    findings.push(invalid(at, "WrongKind", { about: "states" }));

    return {
      kids: Option.none<ReadonlyArray<CauseValue>>(),
      placed: NOTHING_PLACED,
    };
  }

  return {
    kids: Option.some<ReadonlyArray<CauseValue>>(arrayKids.value),
    placed: NOTHING_PLACED,
  };
};

// A state list's element as its name, child list and slots: a leaf, or a compound's one key.
const entriesOf = (
  element: CauseValue,
  at: ReadonlyArray<string | number>,
  findings: Array<Finding>,
  causes: Array<CauseValue>,
) => {
  if (Predicate.isString(element))
    return [
      { name: element, kids: Option.none<ReadonlyArray<CauseValue>>(), placed: NOTHING_PLACED },
    ];

  if (isPlainRecord(element))
    return Object.entries(element).map(([name, value]) => ({
      name,
      ...valueOf(name, value, [...at, name], findings, causes),
    }));

  findings.push(invalid(at, "WrongKind", { about: "states" }));

  return [];
};

/**
 * A decoded tree's nodes in declaration order, and the findings of its rules: names, reserved
 * names, duplicate siblings and empty compounds.
 */
export const treeOf = (states: StateTree, fragment = false) => {
  const nodes: Array<TreeNode> = [];
  const findings: Array<Finding> = [];
  const causes: Array<CauseValue> = [];
  const seen = new Set<WeakKey>();

  // RETURN_TYPE: recursive: the paths of a list's children, in declaration order.
  const walk = (
    list: ReadonlyArray<CauseValue>,
    parent: Option.Option<string>,
    at: ReadonlyArray<string | number>,
  ): ReadonlyArray<string> => {
    if (seen.has(list)) {
      findings.push(invalid(at, "WrongKind", { about: "states" }));

      return [];
    }

    if (list.length === 0 && !(fragment && Option.isNone(parent))) findings.push(emptyCompound(at));

    seen.add(list);
    const names = new Set<string>();

    const out = list
      .flatMap((element) => entriesOf(element, at, findings, causes))
      .map(({ name, kids, placed }) => {
        const path = Option.match(parent, { onNone: () => name, onSome: (p) => `${p}.${name}` });
        const here = [...at, name];

        findings.push(...nameFindings(name, Option.isNone(parent), here));

        if (names.has(name))
          findings.push(invalid(here, "DuplicateName", { about: "stateName", name }));
        names.add(name);

        const slot = nodes.length;
        nodes.push({ path, name, parent, children: [], placed });

        if (Option.isSome(kids))
          nodes[slot] = {
            path,
            name,
            parent,
            children: walk(kids.value, Option.some(path), here),
            placed,
          };

        return path;
      });

    seen.delete(list);

    return out;
  };

  const top = walk(states, Option.none(), ["states"]);

  return { nodes, top, findings, causes };
};

/**
 * Whether a memory field starts at a constant (`Flow.initial`).
 */
// RETURN_TYPE: a type guard states the type it narrows to.
export const isInitial = (x: Field): x is Initial => isMade("initial")(x);

/**
 * Whether a memory field is supplied by the creator (`Flow.input`).
 */
// RETURN_TYPE: a type guard states the type it narrows to.
export const isInput = (x: Field): x is Input => isMade("input")(x);

/**
 * Whether a memory field is `Flow.private`.
 */
// RETURN_TYPE: a type guard states the type it narrows to.
export const isPrivate = (raw: Field): raw is Private => isMade("private")(raw);

// RETURN_TYPE: a type guard states the type it narrows to.
const isMarker = (x: Field): x is Initial | Input | Private =>
  isInitial(x) || isInput(x) || isPrivate(x);

/**
 * The internals of an initial field marker (`schema`, `value`).
 */
export const initialInternals = (field: Initial) =>
  // FLOW_STATE_ALLOW_UNKNOWN: Flow.initial holds the constant default until constantFinding checks it against the Schema.
  internalsOf<{ readonly schema: Plain; readonly value: unknown }>("initial", field);

/**
 * The Schema inside an input field marker (`Flow.input`).
 */
export const inputSchemaOf = (field: Input) =>
  internalsOf<{ readonly schema: Plain }>("input", field).schema;

/**
 * A memory field without its `Flow.private` wrapper.
 */
export const unwrapPrivate = (raw: Field) =>
  isPrivate(raw)
    ? internalsOf<{ readonly field: Initial | OptionalField }>("private", raw).field
    : raw;

/**
 * A memory field's own Schema, through its `Flow.private` and source markers.
 */
export const schemaOfField = (raw: Field) => {
  const field = unwrapPrivate(raw);

  if (isInitial(field)) return initialInternals(field).schema;

  if (isInput(field)) return inputSchemaOf(field);

  return field;
};

const hasConstructorDefault = (ast: SchemaAST.AST) => ast.context?.constructorDefault !== undefined;

const hasDecodingDefault = (ast: SchemaAST.AST) =>
  !SchemaAST.isOptional(ast) && SchemaAST.isOptional(SchemaAST.toEncoded(ast));

/**
 * The Schema's constructor default, when it is a succeeded value: read, never run.
 */
export const pureDefault = (ast: SchemaAST.AST) => {
  const value = ast.context?.constructorDefault;

  if (value === undefined) return Option.some(Option.none());

  return Exit.isExit(value) && Exit.isSuccess(value)
    ? Option.some(Option.some(value.value))
    : Option.none();
};

// RETURN_TYPE: the Compiled shape this part builds.
const isStringEncoded = (ast: SchemaAST.AST): boolean => {
  const encoded = SchemaAST.toEncoded(ast);

  if (SchemaAST.isString(encoded) || SchemaAST.isTemplateLiteral(encoded)) return true;

  if (SchemaAST.isLiteral(encoded)) return Predicate.isString(encoded.literal);

  return SchemaAST.isUnion(encoded) && encoded.types.every(isStringEncoded);
};

const isIdentity = (ast: SchemaAST.AST) =>
  !SchemaAST.isOptional(ast) &&
  !hasConstructorDefault(ast) &&
  !hasDecodingDefault(ast) &&
  isStringEncoded(ast);

// The finding of one field's source, if its source breaks a rule.
// RETURN_TYPE: one Finding type for every rule's literal.
const sourceFinding = (name: string, raw: Field): Option.Option<Finding> => {
  const at = ["memory", name];
  const field = unwrapPrivate(raw);

  if (isInitial(field)) {
    const { schema } = initialInternals(field);

    return Option.liftPredicate(
      { code: "TwoDefaults", path: at, details: { name } } satisfies Finding,
      () => hasConstructorDefault(schema.ast) || hasDecodingDefault(schema.ast),
    );
  }

  if (isMarker(field)) {
    const schema = schemaOfField(field);

    return Option.liftPredicate(
      { code: "IdentityFieldOptional", path: at, details: { name } } satisfies Finding,
      () => !isIdentity(schema.ast),
    );
  }

  if (!isMarker(field) && SchemaAST.isOptional(field.ast))
    return Option.liftPredicate(
      { code: "ImpureDefault", path: at, details: { name } } satisfies Finding,
      () => Option.isNone(pureDefault(field.ast)),
    );

  return Option.some(invalid(at, "NoSource", { name }));
};

const RESERVED_FIELD = "_tag";

/**
 * Marks a field using Flow's reserved `_tag` property name.
 */
export const reservedField = (at: ReadonlyArray<string | number>, owner: string) =>
  invalid(at, "ReservedField", { name: owner });

type InitialDefect = {
  readonly finding: Finding;
  readonly thrown: Option.Option<CauseValue>;
};

// A start given as a function, never run, or a constant its field's Schema refuses, checked by
// the Schema's type side.
// RETURN_TYPE: one Finding type for every rule's literal.
const constantFinding = (name: string, raw: Field): Option.Option<InitialDefect> => {
  const field = unwrapPrivate(raw);

  if (!isInitial(field)) return Option.none();

  const { schema, value } = initialInternals(field);

  if (Predicate.isFunction(value))
    return Option.some({
      finding: invalid(["memory", name], "ComputedStart", { name }),
      thrown: Option.none(),
    });

  const lifted = lift(value, ["memory", name]);

  if (Result.isFailure(lifted))
    return Option.some({
      finding: lifted.failure.finding,
      thrown: Option.some(lifted.failure.thrown),
    });

  if (lifted.success.cycles.length > 0)
    return Option.some({
      finding: invalid(["memory", name], "WrongKind", { about: "initial", name }),
      thrown: Option.none(),
    });

  return Option.liftPredicate(
    {
      finding: invalid(["memory", name], "WrongKind", { about: "initial", name }),
      thrown: Option.none(),
    },
    () => !Schema.is(schema)(lifted.success.value),
  );
};

const memoryFindings = (memory: MemoryConfig, causes: Array<CauseValue>) =>
  Object.entries(memory).flatMap(([name, raw]) => {
    const constant = constantFinding(name, raw);

    if (Option.isSome(constant) && Option.isSome(constant.value.thrown))
      causes.push(constant.value.thrown.value);

    return [
      ...checkName(name, ["memory", name]),
      ...[name]
        .filter((n) => n === RESERVED_FIELD)
        .map((n) => reservedField(["memory", n], "memory")),
      ...Option.toArray(sourceFinding(name, raw)),
      ...Option.toArray(Option.map(constant, (entry) => entry.finding)),
    ];
  });

// The findings of the declared schedules' names: each schedule's and each pause reason's name, and
// a reason named twice in one schedule.
const scheduleDeclFindings = (schedules: ScheduleDecls) =>
  Object.entries(schedules).flatMap(([name, declared]) => {
    const seen = new Set<string>();

    return [
      ...checkName(name, ["schedules", name]),
      ...(declared.pausedBy ?? []).flatMap((reason, i) => {
        const at = ["schedules", name, "pausedBy", i];
        const twice = seen.has(reason);

        seen.add(reason);

        return twice
          ? [invalid(at, "DuplicateName", { about: "pauseReason", name, other: reason })]
          : checkName(reason, at);
      }),
    ];
  });

/**
 * The findings of a decoded definition's rules, in declaration then rule order; the tree's come
 * from its walk, the operations' from the record they returned.
 */
export const definitionFindings = (
  config: {
    readonly id: string;
    readonly events: Readonly<Record<string, EventFields>>;
    readonly internalEvents: Readonly<Record<string, EventFields>>;
    readonly memory: MemoryConfig;
    readonly context: ContextConfig;
    readonly schedules: ScheduleDecls;
  },
  tree: ReadonlyArray<Finding>,
  operations: Readonly<Record<string, Bound>>,
  keys: ReadonlyArray<string>,
  causes: Array<CauseValue> = [],
  precomputedEventFindings: Option.Option<ReadonlyArray<Finding>> = Option.none(),
) =>
  inDeclarationOrder(keys, [
    ...checkName(config.id, ["id"]),
    ...tree,
    ...Option.getOrElse(precomputedEventFindings, () => [
      ...eventFindings(config.events, "events", causes),
      ...eventFindings(config.internalEvents, "internalEvents", causes),
    ]),
    ...publicAndInternal(config.events, config.internalEvents),
    ...memoryFindings(config.memory, causes),
    ...Object.keys(config.context).flatMap((slot) => checkName(slot, ["context", slot])),
    ...operationFindings(operations, config.internalEvents, causes, config.memory),
    ...scheduleDeclFindings(config.schedules),
  ]);

/**
 * A definition's props refused: one named like another of its names (a memory field, a state, a
 * slot, an operation or an emit), since a snapshot and the body tokens share one namespace, and
 * one whose Schema decodes no default, since a local actor shows every prop before any use.
 */
export const propsFindings = (props: Fields, taken: ReadonlySet<string>) =>
  Object.entries(props).flatMap(([name, schema]) => {
    if (taken.has(name)) return [invalid(["props", name], "NameCollision", { name })];

    return Result.isSuccess(Schema.decodeUnknownResult(Schema.Struct({ [name]: schema }))({}))
      ? []
      : [invalid(["props", name], "PropWithoutDefault", { name })];
  });
