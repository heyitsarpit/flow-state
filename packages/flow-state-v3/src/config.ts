import { domainEntriesOf } from "./domain.ts";
import {
  Data,
  Duration,
  Layer,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
  SchemaIssue,
} from "effect";
import type { Subject } from "./core/checks.ts";
import {
  DurationObject,
  FieldSchema,
  intakeWithCause,
  isPlainCallback,
  safeIsSchema,
} from "./core/intake.ts";
import type { AnyBody, AnyFilling, AnyHandlers, AnyState } from "./compile-body.ts";
import type { ExitToken as ExitTokenOf } from "./compile-ports.ts";
import type { Bound as BoundOf, Ending as EndingOf, Fields } from "./contract.ts";
import type {
  ActionToken as ActionTokenOf,
  ContextSlot as ContextSlotOf,
  ErasedConfig,
  EventFieldMap,
  EventFields,
  GuardToken as GuardTokenOf,
  HistoryToken as HistoryTokenOf,
  StateToken as StateTokenOf,
  StateTree,
} from "./definition.ts";
import type { Change as ChangeOf, ErasedPlacement } from "./tokens.ts";
import type { ActivityToken } from "./handle-types.ts";
import type { Denial, Values } from "./core/compiled.ts";
import { type Finding, flowErrorOf, raise, refuseWithCause } from "./error.ts";
import type { Entry, Field, Initial, Input, OptionalField, Private, Uncertain } from "./flow.ts";
import type { Placed } from "./fragment-types.ts";
import { type Branded, type Container, isMade, type Kind, madeOf } from "./made.ts";
import type { SendToken as SendTokenOf } from "./send.ts";

// FLOW_STATE_ALLOW_UNKNOWN: an untrusted config value checked at runtime before narrowing.
type Value = unknown;

const WHOLE = { whole: true };

// RETURN_TYPE: a typed Schema recognizing a Flow-branded value of one kind.
const madeSchema = <T>(guard: (value: Value) => value is T, about: Subject) =>
  Schema.declare(guard).annotate({ ...WHOLE, about });

const isState = (value: Value): value is StateTokenOf => isMade("state")(value);
const isHistory = (value: Value): value is HistoryTokenOf => isMade("history")(value);
const isGuard = (value: Value): value is GuardTokenOf<never> => isMade("guard")(value);
const isAction = (value: Value): value is ActionTokenOf<never> => isMade("action")(value);
const isSend = (value: Value): value is SendTokenOf => isMade("send")(value);
const isEntry = (value: Value): value is Entry => isMade("entry")(value);
const isEvent = (value: Value): value is EndingOf => isMade("event")(value);
const isMapping = (value: Value): value is EndingOf => isMade("mapping")(value);
const isExitTo = (value: Value): value is ExitTokenOf => isMade("exitTo")(value);
const isBound = (value: Value): value is BoundOf => isMade("bound")(value);
const isContextSlot = (value: Value): value is ContextSlotOf => isMade("context")(value);
const isActivity = (value: Value): value is ActivityToken => isMade("activity")(value);
const isChange = (value: Value): value is ChangeOf => isMade("change")(value);
const isFragment = (value: Value): value is Placed => isMade("fragment")(value);
const isPlacement = (value: Value): value is Placed => isMade("placement")(value);
const isUncertainValue = (value: Value): value is Uncertain => isMade("uncertain")(value);
const isOptionalField = (value: Value): value is OptionalField => safeIsSchema(value);

const StateToken = madeSchema(isState, "state");
const HistoryToken = madeSchema(isHistory, "history");
const GuardToken = madeSchema(isGuard, "guard");
const ActionToken = madeSchema(isAction, "action");
const SendToken = madeSchema(isSend, "send");
const EntryToken = madeSchema(isEntry, "entry");
const EventToken = madeSchema(isEvent, "event");
const ExitToken = madeSchema(isExitTo, "exitTo");
const Bound = madeSchema(isBound, "bound");
const ContextSlot = madeSchema(isContextSlot, "context");
const Activity = madeSchema(isActivity, "activity");
const Change = madeSchema(isChange, "change");
const PropChange = madeSchema(isChange, "propChange");
const UncertainEvent = madeSchema(isUncertainValue, "uncertain");

const Ending = Schema.Union([EventToken, madeSchema(isMapping, "mapping")]).annotate({
  ...WHOLE,
  about: "ending",
});

// RETURN_TYPE: a type guard narrowing to an event field; a private one's field is checked later.
const isEventField = (x: Value): x is EventFieldMap[string] => isOptionalField(x) || isPrivateOf(x);

const Payload: Schema.Codec<Fields> = Schema.Record(Schema.String, Schema.declare(isOptionalField));

const Events: Schema.Codec<Readonly<Record<string, EventFields>>> = Schema.Record(
  Schema.String,
  Schema.Union([UncertainEvent, Schema.Record(Schema.String, Schema.declare(isEventField))]),
).annotate({ about: "events" });

const isPlacedBrand = (value: Value): value is Branded<"placed"> => isMade("placed")(value);
const isFragmentBrand = (value: Value): value is Branded<"fragment"> => isMade("fragment")(value);

const Placement = Schema.Union([
  madeSchema(isFragment, "fragment"),
  madeSchema(isPlacement, "placement"),
]);

const States: Schema.Codec<StateTree> = Schema.Array(
  Schema.Union([
    Schema.String,
    Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.suspend(() => States),
        madeSchema(isPlacedBrand, "placed"),
        madeSchema(isFragmentBrand, "subroutineState"),
      ]),
    ).check(Schema.makeFilter((compound) => Object.keys(compound).length === 1)),
  ]),
).annotate({ about: "states" });

// RETURN_TYPE: a type guard narrowing to Initial.
const isInitialOf = (x: Value): x is Initial => {
  const card = madeOf<{ readonly schema: Value }>("initial")(x, []);

  return Result.isSuccess(card) && safeIsSchema(card.success.internals.schema);
};

// RETURN_TYPE: a type guard narrowing to Input.
const isInputOf = (x: Value): x is Input => {
  const card = madeOf<{ readonly schema: Value }>("input")(x, []);

  return Result.isSuccess(card) && safeIsSchema(card.success.internals.schema);
};

// RETURN_TYPE: a type guard narrowing to Private.
const isPrivateOf = (x: Value): x is Private => {
  const card = madeOf<{ readonly field: Value }>("private")(x, []);

  return (
    Result.isSuccess(card) &&
    (isInitialOf(card.success.internals.field) || safeIsSchema(card.success.internals.field))
  );
};

const MemoryField: Schema.Codec<Field> = Schema.Union([
  Schema.declare(isInitialOf).annotate({ ...WHOLE, about: "initial" }),
  Schema.declare(isInputOf).annotate({ ...WHOLE, about: "input" }),
  Schema.declare(isPrivateOf),
  Schema.declare(isOptionalField),
]).annotate({ about: "memoryField" });

const OperationsCallback = Schema.declare(
  (x: Value): x is NonNullable<ErasedConfig["operations"]> => isPlainCallback(x),
).annotate({ about: "operationsCallback" });

const ScheduleDecl = Schema.Struct({
  key: Schema.optionalKey(Payload),
  pausedBy: Schema.optionalKey(Schema.Array(Schema.String)),
  restartOn: Schema.optionalKey(FieldSchema),
}).annotate({ about: "scheduleDecl" });

const DefinitionConfig: Schema.Codec<ErasedConfig> = Schema.Struct({
  id: Schema.String.annotate({ about: "definitionId" }),
  persist: Schema.optionalKey(Schema.Boolean.annotate({ about: "persist" })),
  states: States,
  events: Events,
  internalEvents: Schema.optionalKey(Events),
  memory: Schema.optionalKey(Schema.Record(Schema.String, MemoryField)),
  context: Schema.optionalKey(Schema.Record(Schema.String, ContextSlot)),
  operations: Schema.optionalKey(OperationsCallback),
  schedules: Schema.optionalKey(Schema.Record(Schema.String, ScheduleDecl)),
  traits: Schema.optionalKey(Schema.Record(Schema.String, Placement)),
  emits: Schema.optionalKey(Schema.Record(Schema.String, Payload).annotate({ about: "emits" })),
  props: Schema.optionalKey(Schema.Record(Schema.String, FieldSchema).annotate({ about: "props" })),
}).annotate({ about: "definitionFields" });

const GuardCallback = Schema.declare((x: Value): x is (input: never) => true | Denial =>
  isPlainCallback(x),
);

const ValuesCallback = Schema.declare((x: Value): x is (input: never) => Values =>
  isPlainCallback(x),
);

const UnknownCallback = Schema.declare((x: Value): x is (input: never) => Value =>
  isPlainCallback(x),
);

const GuardElement = Schema.Union([StateToken, GuardToken, GuardCallback]);

const RaiseToken = madeSchema((x: Value): x is Container => isMade("raise")(x), "raise");

const NotifyToken = madeSchema((x: Value): x is Container => isMade("notify")(x), "notify");

const EmitToken = madeSchema((x: Value): x is Container => isMade("emit")(x), "emit");

const Alternative = Schema.Struct({
  target: Schema.optionalKey(
    Schema.Union([StateToken, HistoryToken, ExitToken, Schema.Literal("self")]),
  ),
  guard: Schema.optionalKey(Schema.Union([GuardElement, Schema.Array(GuardElement)])),
  updateMemory: Schema.optionalKey(ValuesCallback),
  actions: Schema.optionalKey(Schema.Array(Schema.Union([ActionToken, SendToken]))),
  raise: Schema.optionalKey(Schema.Array(RaiseToken)),
  notify: Schema.optionalKey(Schema.Array(NotifyToken)),
  emit: Schema.optionalKey(Schema.Array(EmitToken)),
});

const Handler = Schema.Union([StateToken, HistoryToken, ExitToken, Alternative]);

const On: Schema.Codec<AnyHandlers> = Schema.Record(
  Schema.String,
  Schema.UndefinedOr(Schema.Union([Handler, Schema.Array(Handler)])),
).annotate({ about: "handlers" });

const DelayString = Schema.declare((x: Value): x is Extract<Duration.Input, string> =>
  Predicate.isString(x),
);

const DelaySchedule = Schema.declare((x: Value): x is Schedule.Schedule<Value> =>
  Schedule.isSchedule(x),
);

const DelayTuple = Schema.declare(
  (x: Value): x is readonly [number, number] =>
    Array.isArray(x) && x.length === 2 && Predicate.isNumber(x[0]) && Predicate.isNumber(x[1]),
);

const Delay: Schema.Codec<ErasedPlacement["schedule"]> = Schema.Union([
  UnknownCallback,
  Schema.Number,
  Schema.BigInt,
  DelayString,
  DelayTuple,
  Schema.declare(Duration.isDuration),
  DelaySchedule,
  DurationObject,
]).annotate({ about: "delay" });

const ScheduleEntry: Schema.Codec<ErasedPlacement> = Schema.Struct({
  schedule: Delay,
  send: Ending,
  armOn: Schema.optionalKey(Schema.Array(Schema.Union([EventToken, EntryToken]))),
  disarmOn: Schema.optionalKey(Schema.Array(EventToken)),
  keys: Schema.optionalKey(
    Schema.declare((x: Value): x is (input: never) => ReadonlyArray<Values> => isPlainCallback(x)),
  ),
  restartOn: Schema.optionalKey(UnknownCallback),
  paused: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.declare((x: Value): x is (input: never) => boolean => isPlainCallback(x)),
    ),
  ),
}).annotate({ about: "schedulePlacement" });

const Filling: Schema.Codec<AnyFilling> = Schema.Struct({
  input: Schema.optionalKey(Schema.UndefinedOr(ValuesCallback)),
  resetOn: Schema.optionalKey(Schema.UndefinedOr(UnknownCallback)),
  callbacks: Schema.optionalKey(Schema.UndefinedOr(On)),
  guards: Schema.optionalKey(Schema.UndefinedOr(Schema.Record(Schema.String, UnknownCallback))),
}).annotate({ about: "filling" });

const Fillings = Schema.Record(Schema.String, Schema.UndefinedOr(Filling));

// RETURN_TYPE: recursive: a state body holds its children's bodies.
const StateBody: Schema.Codec<AnyState> = Schema.Struct({
  default: Schema.optionalKey(StateToken),
  on: Schema.optionalKey(Schema.UndefinedOr(On)),
  schedules: Schema.optionalKey(Schema.UndefinedOr(Schema.Record(Schema.String, ScheduleEntry))),
  activities: Schema.optionalKey(Schema.UndefinedOr(Schema.Array(Activity))),
  traits: Schema.optionalKey(Schema.UndefinedOr(Fillings)),
  input: Schema.optionalKey(Schema.UndefinedOr(ValuesCallback)),
  callbacks: Schema.optionalKey(Schema.UndefinedOr(On)),
  guards: Schema.optionalKey(Schema.UndefinedOr(Schema.Record(Schema.String, UnknownCallback))),
  exits: Schema.optionalKey(Schema.UndefinedOr(On)),
  states: Schema.optionalKey(
    Schema.UndefinedOr(
      Schema.Record(Schema.String, Schema.UndefinedOr(Schema.suspend(() => StateBody))),
    ),
  ),
}).annotate({ about: "stateBody" });

const Abandoned = Schema.Union([NotifyToken, ActionToken]);

const MachineBody: Schema.Codec<AnyBody> = Schema.Struct({
  default: Schema.optionalKey(StateToken),
  on: Schema.optionalKey(Schema.UndefinedOr(On)),
  onContext: Schema.optionalKey(Schema.Array(Change)),
  onProps: Schema.optionalKey(Schema.Array(PropChange)),
  schedules: Schema.optionalKey(Schema.UndefinedOr(Schema.Record(Schema.String, ScheduleEntry))),
  activities: Schema.optionalKey(Schema.UndefinedOr(Schema.Array(Activity))),
  traits: Schema.optionalKey(Schema.UndefinedOr(Fillings)),
  whenAbandoned: Schema.optionalKey(Schema.Array(Abandoned)),
  states: Schema.optionalKey(
    Schema.UndefinedOr(Schema.Record(Schema.String, Schema.UndefinedOr(StateBody))),
  ),
}).annotate({ about: "machineBody" });

const intakeAgainst =
  <S extends Schema.Constraint>(schema: S, at: ReadonlyArray<string | number> = []) =>
  (input: Value) =>
    intakeWithCause(schema, input, at, "configuration", {
      onExcessProperty: "error",
      errors: "all",
    });

const findingsAgainst =
  <S extends Schema.Constraint>(schema: S, at: ReadonlyArray<string | number> = []) =>
  (input: Value) =>
    Result.match(intakeAgainst(schema, at)(input), {
      onSuccess: () => [],
      onFailure: ({ findings }) => findings,
    });

const Operations = Schema.Record(Schema.String, Bound).annotate({ about: "operations" });

/**
 * Lifts and decodes a definition's configuration cleanly once.
 */
export const configIntake = intakeAgainst(DefinitionConfig);

/**
 * Lifts and decodes what an operations callback returned.
 */
export const operationsIntake = intakeAgainst(Operations, ["operations"]);

/**
 * Lifts and decodes a machine body cleanly once.
 */
export const bodyIntake = intakeAgainst(MachineBody);

/**
 * Decodes an already-lifted machine body allowing unknown keys so body compilation runs beside UnknownField findings.
 */
export const bodyIgnoreIntake = (lifted: Value) =>
  intakeWithCause(MachineBody, lifted, [], "configuration", {
    onExcessProperty: "ignore",
    errors: "all",
  });

/**
 * The findings of a definition's kinds: a missing, unknown or wrong-kind field, at its path.
 */
export const configFindings = findingsAgainst(DefinitionConfig);

/**
 * The findings of what an operations callback returned: a record of bound contracts.
 */
export const operationsFindings = findingsAgainst(Operations, ["operations"]);

/**
 * The findings of a machine body's kinds: a missing, unknown or wrong-kind field, at its path.
 */
export const bodyFindings = findingsAgainst(MachineBody);

const SetupConfig = Schema.Struct({
  app: Schema.Struct({
    id: Schema.String,
    // FLOW_STATE_ALLOW_UNKNOWN: each machine entry is checked by app's own findings, next.
    machines: Schema.Record(Schema.String, Schema.Unknown),
  }).annotate({ about: "setupApp" }),
  services: Schema.optionalKey(Schema.declare(Layer.isLayer).annotate({ about: "servicesLayer" })),
  scope: Schema.optionalKey(Schema.String.check(Schema.isNonEmpty()).annotate({ about: "scope" })),
  repairSlots: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({ about: "repairSlots" }),
  ),
  checkReplays: Schema.optionalKey(Schema.Boolean.annotate({ about: "checkReplays" })),
  persistence: Schema.optionalKey(
    Schema.Struct({
      captureMs: Schema.optionalKey(
        Schema.Number.check(Schema.isFinite().abort(), Schema.isGreaterThanOrEqualTo(0)).annotate({
          about: "captureMs",
        }),
      ),
    }),
  ),
})
  .annotate({ about: "setupFields" })
  .check(
    Schema.makeFilter(
      (setup) =>
        setup.persistence === undefined || setup.scope !== undefined
          ? undefined
          : { path: ["scope"], issue: new SchemaIssue.MissingKey(undefined) },
      { about: "scopeWithPersistence" },
    ),
  );

/**
 * Lifts and decodes a Runtime setup cleanly once.
 */
export const setupIntake = intakeAgainst(SetupConfig);

/**
 * The findings of a Runtime setup's kinds: a missing, unknown or wrong-kind field, at its path.
 */
export const setupFindings = findingsAgainst(SetupConfig);

/**
 * Findings in declaration order: by the place of their first path segment among `keys`, an absent
 * key first; rule order within one key.
 */
export const inDeclarationOrder = (keys: ReadonlyArray<string>, findings: ReadonlyArray<Finding>) =>
  findings.toSorted((a, b) => keys.indexOf(String(a.path[0])) - keys.indexOf(String(b.path[0])));

// RETURN_TYPE: a type guard over event fields.
export const isUncertain = (x: EventFields): x is Uncertain => isMade("uncertain")(x);

const kindIs = <T>(kind: Kind) => {
  const test = isMade(kind);

  // RETURN_TYPE: a type guard states the token kind it narrows to.
  const guard = <I>(x: I): x is I & T => test(x);

  return guard;
};

/**
 * Lifts, decodes, and orders findings for a definition configuration cleanly once.
 */
export const admitConfig = (raw: Value) => {
  const parsed = configIntake(raw);

  if (Result.isFailure(parsed)) {
    const keys = Option.match(parsed.failure.lifted, {
      onNone: () => [],
      onSome: (v) => (Predicate.isObject(v) ? Object.keys(v) : []),
    });

    const [first, ...rest] = inDeclarationOrder(keys, parsed.failure.findings);

    return first !== undefined
      ? refuseWithCause([first, ...rest], parsed.failure.thrown)
      : refuseWithCause(parsed.failure.findings, parsed.failure.thrown);
  }

  return parsed.success.value;
};

/**
 * Evaluates a definition's operations callback and decodes its returned bindings cleanly once.
 */
// FLOW_STATE_ALLOW_UNKNOWN: what an operations callback returned, before it is decoded.
const isUnknownObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  Predicate.isObject(value) && !Array.isArray(value);

export const operationsOfConfig = (
  operations: ErasedConfig["operations"],
  // FLOW_STATE_ALLOW_UNKNOWN: internal event tokens passed to the definition's operations callback.
  events: Readonly<Record<string, unknown>>,
) => {
  const none: Readonly<Record<string, BoundOf>> = {};
  const noMalformed: ReadonlyArray<Finding> = [];
  const noNesting: ReadonlyMap<string, readonly [string, string]> = new Map();

  if (operations === undefined)
    return { operations: none, malformed: noMalformed, nested: noNesting };

  const called = Result.try({
    try: () => operations({ E: events }),
    // FLOW_STATE_ALLOW_UNKNOWN: what an author's callback threw, kept whole.
    catch: (thrown: Value) => thrown,
  });

  if (Result.isFailure(called))
    return raise(
      flowErrorOf(
        [{ code: "Defect", path: ["operations"], details: { reason: "OperationsThrew" } }],
        called.failure,
      ),
    );

  // A domain bound by `Domain.outcomes` is flattened: each of its entries is an operation named
  // `<name>:<entry>`, and its handle sits at `O.<name>.<entry>`. A dot would name a fragment's.
  const nested = new Map<string, readonly [string, string]>();

  // FLOW_STATE_ALLOW_UNKNOWN: what the callback returned, each value decoded next.
  const flat: Record<string, unknown> = Object.fromEntries(
    // FLOW_STATE_ALLOW_UNKNOWN: an operation as the callback returned it, decoded next.
    Object.entries(isUnknownObject(called.success) ? called.success : {}).flatMap<
      readonly [string, unknown]
    >(([name, value]) =>
      Option.match(domainEntriesOf(value), {
        onNone: () => [[name, value] as const],
        onSome: (entries) =>
          Object.entries(entries).map(([entry, bound]) => {
            nested.set(`${name}:${entry}`, [name, entry]);

            return [`${name}:${entry}`, bound] as const;
          }),
      }),
    ),
  );

  const opsParsed = operationsIntake(isUnknownObject(called.success) ? flat : called.success);

  if (Result.isFailure(opsParsed) && Option.isSome(opsParsed.failure.thrown))
    return refuseWithCause(opsParsed.failure.findings, opsParsed.failure.thrown);

  return Result.match(opsParsed, {
    onFailure: ({ findings }) => ({ operations: none, malformed: findings, nested: noNesting }),
    onSuccess: ({ value }) => ({ operations: value, malformed: noMalformed, nested }),
  });
};

const isUnknown = (finding: Finding) =>
  finding.code === "InvalidConfiguration" && finding.details.reason === "UnknownField";

/**
 * The three outcomes of admitting a machine body once via {@link bodyIntake}.
 */
export type AdmittedBody = Data.TaggedEnum<{
  Defective: { findings: readonly [Finding, ...Array<Finding>]; thrown: Option.Option<Value> };
  Partial: { findings: readonly [Finding, ...Array<Finding>]; copy: Value };
  Ready: { config: AnyBody; bodyErrors: ReadonlyArray<Finding> };
}>;

/**
 * Constructors and matcher for {@link AdmittedBody}.
 */
export const AdmittedBody = Data.taggedEnum<AdmittedBody>();

/**
 * Lifts and decodes a machine body cleanly once, keeping safe lifted state when fields fail.
 */
export const admitBody = (raw: Value) => {
  const noErrors: ReadonlyArray<Finding> = [];
  const parsedBody = bodyIntake(raw);

  if (Result.isSuccess(parsedBody))
    return AdmittedBody.Ready({ config: parsedBody.success.value, bodyErrors: noErrors });

  const { findings, thrown, lifted } = parsedBody.failure;

  if (Option.isSome(thrown)) return AdmittedBody.Defective({ findings, thrown });

  if (Option.isNone(lifted)) return AdmittedBody.Defective({ findings, thrown: Option.none() });

  const copy = lifted.value;

  if (findings.every(isUnknown)) {
    const ignored = bodyIgnoreIntake(copy);

    if (Result.isSuccess(ignored))
      return AdmittedBody.Ready({ config: ignored.success.value, bodyErrors: findings });
  }

  return AdmittedBody.Partial({ findings, copy });
};

/**
 * A decoded body element's token kind: a state, history, guard, action, send or entry token.
 */
export const is = {
  state: kindIs<StateTokenOf>("state"),
  history: kindIs<HistoryTokenOf>("history"),
  guard: kindIs<GuardTokenOf<never>>("guard"),
  send: kindIs<SendTokenOf>("send"),
  entry: kindIs<Entry>("entry"),
};
