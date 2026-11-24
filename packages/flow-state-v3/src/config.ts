import {
  Duration,
  Layer,
  Match,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
  SchemaAST,
  SchemaIssue,
} from "effect";
import type {
  EventFields,
  GuardToken as GuardTokenOf,
  HistoryToken as HistoryTokenOf,
  StateToken as StateTokenOf,
  StateTree,
} from "./definition.ts";
import { Subject } from "./core/checks.ts";
import { type Finding, invalid } from "./error.ts";
import type { Entry, Uncertain } from "./flow.ts";
import { type Branded, type Container, isMade, type Kind } from "./made.ts";
import type { SendToken as SendTokenOf } from "./send.ts";

const Fn = Schema.declare(Predicate.isFunction);

const FieldSchema = Schema.declare(Schema.isSchema);

// A value Flow made, of one kind: a copy, another kind or a forged value is a wrong kind as a whole.
const madeKind = (kind: Kind, about: Subject = kind) =>
  Schema.declare(
    // FLOW_STATE_ALLOW_UNKNOWN: an authored value, recognised as made before it is trusted.
    // RETURN_TYPE: a type guard states the made value it narrows to.
    (x: unknown): x is Container => isMade(kind)(x),
  ).annotate({ ...WHOLE, about });

// A made value of one kind, typed by its kind's brand.
const madeBrand = <K extends Kind>(kind: K, about: Subject = kind) =>
  Schema.declare(
    // FLOW_STATE_ALLOW_UNKNOWN: an authored value, recognised as made before it is trusted.
    // RETURN_TYPE: a type guard states the made value it narrows to.
    (x: unknown): x is Branded<K> => isMade(kind)(x),
  ).annotate({ ...WHOLE, about });

// A value whose parts are judged as one: when it fails, it is one wrong kind at its own path.
const WHOLE = { whole: true };

const StateToken = madeKind("state");

const HistoryToken = madeKind("history");

const GuardToken = madeKind("guard");

const ActionToken = madeKind("action");

const SendToken = madeKind("send");

const EntryToken = madeKind("entry");

const EventToken = madeKind("event");

// An event token or a mapping of one: E.X or E.X.from(f).
const Ending = Schema.Union([EventToken, madeKind("mapping")]).annotate({
  ...WHOLE,
  about: "ending",
});

const Payload = Schema.Record(Schema.String, FieldSchema);

const UncertainEvent = madeKind("uncertain");

const Events = Schema.Record(Schema.String, Schema.Union([UncertainEvent, Payload])).annotate({
  about: "events",
});

// A placement a slot names: a fragment, or its `.each`, `.resumable()` or `.resetOn` placement.
const Placement = Schema.Union([madeKind("fragment"), madeKind("placement")]);

const States: Schema.Codec<StateTree> = Schema.Array(
  Schema.Union([
    Schema.String,
    Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.suspend(() => States),
        madeBrand("placed"),
        madeBrand("fragment", "subroutineState"),
      ]),
    ).check(Schema.makeFilter((compound) => Object.keys(compound).length === 1)),
  ]),
).annotate({
  about: "states",
});

const InitialField = madeKind("initial");

// FLOW_STATE_ALLOW_UNKNOWN: a private marker's field, judged with it.
// RETURN_TYPE: a type guard states the marker it narrows to.
const isPrivateOf = (x: unknown): x is Container =>
  isMade("private")(x) &&
  Predicate.hasProperty(x, "field") &&
  (isMade("initial")(x.field) || Schema.isSchema(x.field));

const MemoryField = Schema.Union([
  InitialField,
  madeKind("input"),
  Schema.declare(isPrivateOf),
  FieldSchema,
]).annotate({
  about: "memoryField",
});

// A slot's reads and select are judged by their tokens when the definition reads them.
const ContextSlot = madeKind("context");

// One declared schedule: its key's fields, its pause reasons and its restartOn selection's Schema.
const ScheduleDecl = Schema.Struct({
  key: Schema.optionalKey(Payload),
  pausedBy: Schema.optionalKey(Schema.Array(Schema.String)),
  restartOn: Schema.optionalKey(FieldSchema),
}).annotate({
  about: "scheduleDecl",
});

const DefinitionConfig = Schema.Struct({
  id: Schema.String.annotate({ about: "definitionId" }),
  persist: Schema.optionalKey(Schema.Boolean.annotate({ about: "persist" })),
  states: States,
  events: Events,
  internalEvents: Schema.optionalKey(Events),
  memory: Schema.optionalKey(Schema.Record(Schema.String, MemoryField)),
  context: Schema.optionalKey(Schema.Record(Schema.String, ContextSlot)),
  operations: Schema.optionalKey(Fn.annotate({ about: "operationsCallback" })),
  schedules: Schema.optionalKey(Schema.Record(Schema.String, ScheduleDecl)),
  traits: Schema.optionalKey(Schema.Record(Schema.String, Placement)),
  emits: Schema.optionalKey(
    Schema.Record(Schema.String, Payload).annotate({
      about: "emits",
    }),
  ),
  props: Schema.optionalKey(
    Schema.Record(Schema.String, FieldSchema).annotate({
      about: "props",
    }),
  ),
}).annotate({
  about: "definitionFields",
});

const GuardElement = Schema.Union([StateToken, GuardToken, Fn]);

const ExitToken = madeKind("exitTo");

const Alternative = Schema.Struct({
  target: Schema.optionalKey(
    Schema.Union([StateToken, HistoryToken, ExitToken, Schema.Literal("self")]),
  ),
  guard: Schema.optionalKey(Schema.Union([GuardElement, Schema.Array(GuardElement)])),
  updateMemory: Schema.optionalKey(Fn),
  actions: Schema.optionalKey(Schema.Array(Schema.Union([ActionToken, SendToken]))),
  raise: Schema.optionalKey(Schema.Array(madeKind("raise"))),
  notify: Schema.optionalKey(Schema.Array(madeKind("notify"))),
  emit: Schema.optionalKey(Schema.Array(madeKind("emit"))),
});

const Handler = Schema.Union([StateToken, HistoryToken, ExitToken, Alternative]);

const On = Schema.Record(
  Schema.String,
  Schema.UndefinedOr(Schema.Union([Handler, Schema.Array(Handler)])),
).annotate({
  about: "handlers",
});

const DurationObject = Schema.Struct(
  Object.fromEntries(
    [
      "weeks",
      "days",
      "hours",
      "minutes",
      "seconds",
      "milliseconds",
      "microseconds",
      "nanoseconds",
    ].map((unit) => [unit, Schema.optionalKey(Schema.UndefinedOr(Schema.Number))]),
  ),
);

// A fixed delay is any Duration input, or a function of memory; its range is a rule, checked by
// the compile.
const Delay = Schema.Union([
  Fn,
  Schema.Number,
  Schema.BigInt,
  Schema.String,
  Schema.Tuple([Schema.Number, Schema.Number]),
  Schema.declare(Duration.isDuration),
  Schema.declare(Schedule.isSchedule),
  DurationObject,
]).annotate({ about: "delay" });

// A schedule placed in a state: what its declaration names it with is checked against the
// declaration when the machine is built.
const ScheduleEntry = Schema.Struct({
  schedule: Delay,
  send: Ending,
  armOn: Schema.optionalKey(Schema.Array(Schema.Union([EventToken, EntryToken]))),
  disarmOn: Schema.optionalKey(Schema.Array(EventToken)),
  keys: Schema.optionalKey(Fn),
  restartOn: Schema.optionalKey(Fn),
  paused: Schema.optionalKey(Schema.Record(Schema.String, Fn)),
}).annotate({
  about: "schedulePlacement",
});

// A read a state places, as `O.x.subscribe` makes it.
const Activity = madeKind("activity");

// A slot's change reaction, as `C.slot.change` makes it: when a change counts, and its event.
const Change = madeKind("change");

// A slot's filling: its input filler, its reset value and its callbacks' handlers.
const Filling = Schema.Struct({
  input: Schema.optionalKey(Fn),
  resetOn: Schema.optionalKey(Fn),
  callbacks: Schema.optionalKey(On),
  guards: Schema.optionalKey(Schema.Record(Schema.String, Fn)),
}).annotate({ about: "filling" });

const Fillings = Schema.Record(Schema.String, Schema.UndefinedOr(Filling));

// RETURN_TYPE: recursive: a state body holds its children's bodies; only its decoding is read.
// FLOW_STATE_ALLOW_UNKNOWN: an authored body, decoded here before it is trusted.
const StateBody: Schema.Decoder<unknown> = Schema.Struct({
  default: Schema.optionalKey(StateToken),
  on: Schema.optionalKey(On),
  schedules: Schema.optionalKey(Schema.Record(Schema.String, ScheduleEntry)),
  activities: Schema.optionalKey(Schema.Array(Activity)),
  traits: Schema.optionalKey(Fillings),
  input: Schema.optionalKey(Fn),
  callbacks: Schema.optionalKey(On),
  guards: Schema.optionalKey(Schema.Record(Schema.String, Fn)),
  exits: Schema.optionalKey(On),
  states: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.UndefinedOr(Schema.suspend(() => StateBody))),
  ),
}).annotate({
  about: "stateBody",
});

// What an abandoned fragment instance does: a callback, or an operation's cancel.
const Abandoned = Schema.Union([madeKind("notify"), ActionToken]);

const MachineBody = Schema.Struct({
  default: Schema.optionalKey(StateToken),
  on: Schema.optionalKey(On),
  onContext: Schema.optionalKey(Schema.Array(Change)),
  onProps: Schema.optionalKey(Schema.Array(madeKind("change", "propChange"))),
  schedules: Schema.optionalKey(Schema.Record(Schema.String, ScheduleEntry)),
  activities: Schema.optionalKey(Schema.Array(Activity)),
  traits: Schema.optionalKey(Fillings),
  whenAbandoned: Schema.optionalKey(Schema.Array(Abandoned)),
  states: Schema.optionalKey(Schema.Record(Schema.String, Schema.UndefinedOr(StateBody))),
}).annotate({
  about: "machineBody",
});

// What an annotation says its value is about, or what the value it sits in is about.
// FLOW_STATE_ALLOW_UNKNOWN: an annotation's value is whatever its Schema was annotated with.
const aboutIn = (
  annotations: Option.Option<{ readonly [key: string]: unknown }>,
  inherited: Subject,
) =>
  Option.getOrElse(
    Option.filter(
      Option.map(annotations, (a) => a["about"]),
      Schema.is(Subject),
    ),
    () => inherited,
  );

const aboutOf = (ast: SchemaAST.AST, inherited: Subject) =>
  aboutIn(Option.fromUndefinedOr(SchemaAST.resolve(ast)), inherited);

const wrongKind = (path: ReadonlyArray<string | number>, about: Subject) => [
  invalid(path, "WrongKind", { about }),
];

const segment = (key: PropertyKey) => (Predicate.isNumber(key) ? key : String(key));

// RETURN_TYPE: recursive: the findings of one issue tree, in the decoder's walk order.
const findingsOf = (
  issue: SchemaIssue.Issue,
  path: ReadonlyArray<string | number>,
  about: Subject,
): ReadonlyArray<Finding> =>
  Match.valueTags(issue, {
    Pointer: (pointer) => findingsOf(pointer.issue, [...path, ...pointer.path.map(segment)], about),
    Composite: (all) =>
      isWhole(all.ast)
        ? wrongKind(path, aboutOf(all.ast, about))
        : all.issues.flatMap((inner) => findingsOf(inner, path, aboutOf(all.ast, about))),
    AnyOf: (any) =>
      isWhole(any.ast)
        ? wrongKind(path, aboutOf(any.ast, about))
        : oneOf(any, path, aboutOf(any.ast, about)),
    Encoding: (encoding) => findingsOf(encoding.issue, path, aboutOf(encoding.ast, about)),
    MissingKey: () => [invalid(path, "MissingField", { about })],
    UnexpectedKey: () => [invalid(path, "UnknownField", { about })],
    InvalidType: (wrong) => wrongKind(path, aboutOf(wrong.ast, about)),
    Filter: (filter) =>
      findingsOf(
        filter.issue,
        path,
        aboutIn(Option.fromUndefinedOr(filter.filter.annotations), about),
      ),
    InvalidValue: () => wrongKind(path, about),
    Forbidden: () => wrongKind(path, about),
    OneOf: () => wrongKind(path, about),
  });

// A value whose Schema is judged whole is a wrong kind as a whole, never a finding per key.
const isWhole = (ast: SchemaAST.AST) => SchemaAST.resolve(ast)?.["whole"] === true;

// A union no member matched is a wrong kind; when only one member was of the right kind, its
// issue is reported where it is.
// RETURN_TYPE: recursive through findingsOf.
const oneOf = (
  issue: SchemaIssue.AnyOf,
  path: ReadonlyArray<string | number>,
  about: Subject,
): ReadonlyArray<Finding> => {
  const [only, ...more] = issue.issues.filter((inner) => inner._tag !== "InvalidType");

  return only === undefined || more.length > 0
    ? wrongKind(path, about)
    : findingsOf(only, path, about);
};

const findingsAgainst =
  <S extends Schema.Decoder<unknown>>(schema: S, at: ReadonlyArray<string | number> = []) =>
  // FLOW_STATE_ALLOW_UNKNOWN: an authored value, decoded here before it is trusted.
  (input: unknown) =>
    Result.match(
      Schema.decodeUnknownResult(schema)(input, { onExcessProperty: "error", errors: "all" }),
      {
        onSuccess: () => [],
        onFailure: (error) => findingsOf(error.issue, at, "configuration"),
      },
    );

const Bound = madeKind("bound");

const Operations = Schema.Record(Schema.String, Bound).annotate({
  about: "operations",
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
  services: Schema.optionalKey(
    Schema.declare(Layer.isLayer).annotate({
      about: "servicesLayer",
    }),
  ),
  scope: Schema.optionalKey(Schema.String.annotate({ about: "scope" })),
  persistence: Schema.optionalKey(
    Schema.Struct({
      captureMs: Schema.optionalKey(
        Schema.Number.check(Schema.isFinite().abort(), Schema.isGreaterThanOrEqualTo(0)).annotate({
          about: "captureMs",
        }),
      ),
    }),
  ),
}).check(
  Schema.makeFilter(
    (setup) => {
      if ((setup.scope === undefined) === (setup.persistence === undefined)) return undefined;

      const missing = setup.scope === undefined ? "scope" : "persistence";

      return { path: [missing], issue: new SchemaIssue.MissingKey(undefined) };
    },
    { about: "scopeWithPersistence" },
  ),
);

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
 * A decoded body element's token kind: a state, history, guard, action, send or entry token.
 */
export const is = {
  state: kindIs<StateTokenOf>("state"),
  history: kindIs<HistoryTokenOf>("history"),
  guard: kindIs<GuardTokenOf<never>>("guard"),
  send: kindIs<SendTokenOf>("send"),
  entry: kindIs<Entry>("entry"),
};
