import { Schema } from "effect";

const Names = Schema.Array(Schema.String);

const FieldModel = Schema.Struct({ name: Schema.String, sensitive: Schema.Boolean });

const EventModel = Schema.Struct({
  name: Schema.String,
  fields: Schema.Array(FieldModel),
  public: Schema.Boolean,
});

const GuardModel = Schema.Struct({
  kind: Schema.Literals(["State", "Check", "Idle", "Retryable", "Port"]),
  place: Schema.String,
  subject: Schema.NullOr(Schema.String),
  denyCodes: Names,
});

const CopyModel = Schema.Struct({
  raise: Schema.String,
  state: Schema.String,
  outcome: Schema.Literals(["handled", "skipped"]),
});

const ActionModel = Schema.Struct({ kind: Schema.String, operation: Schema.NullOr(Schema.String) });

const TransitionModel = Schema.Struct({
  from: Schema.String,
  event: Schema.String,
  place: Schema.String,
  target: Schema.NullOr(Schema.String),
  history: Schema.Boolean,
  guards: Schema.Array(GuardModel),
  actions: Schema.Array(ActionModel),
  updatesMemory: Schema.Boolean,
  raises: Names,
  sends: Schema.Number,
  emits: Names,
  copies: Schema.Array(CopyModel),
  markers: Names,
});

const StateModel = Schema.Struct({
  path: Schema.String,
  parent: Schema.NullOr(Schema.String),
  default: Schema.NullOr(Schema.String),
  terminal: Schema.Boolean,
  markers: Names,
});

const ScheduleModel = Schema.Struct({
  name: Schema.String,
  state: Schema.String,
  send: Schema.String,
  onEntry: Schema.Boolean,
  armOn: Names,
  disarmOn: Names,
  key: Schema.NullOr(Schema.Array(FieldModel)),
  restartOn: Schema.Boolean,
  pauseReasons: Names,
});

const PlacementModel = Schema.Struct({
  state: Schema.String,
  operation: Schema.String,
  each: Schema.Boolean,
});

const OutcomeModel = Schema.Struct({
  operation: Schema.String,
  outcome: Schema.String,
  event: Schema.String,
});

const ContextReadModel = Schema.Struct({
  slot: Schema.String,
  machine: Schema.String,
  instance: Schema.NullOr(Schema.String),
  fields: Names,
  onChange: Schema.NullOr(Schema.String),
});

const FragmentModel = Schema.Struct({
  name: Schema.String,
  id: Schema.String,
  at: Schema.String,
  kind: Schema.Literals(["trait", "subroutine"]),
  each: Schema.NullOr(Schema.Struct({ of: Schema.String, max: Schema.NullOr(Schema.Number) })),
  exits: Names,
  callbacks: Names,
  guards: Names,
  emits: Names,
  operations: Names,
});

const RulesModel = Schema.Struct({
  invariants: Schema.Array(
    Schema.Struct({ name: Schema.String, state: Schema.NullOr(Schema.String) }),
  ),
  turns: Schema.Array(Schema.Struct({ name: Schema.String, on: Schema.NullOr(Schema.String) })),
  terminals: Names,
});

const WarningModel = Schema.Struct({ code: Schema.String, subjects: Names });

const MachineModel = Schema.Struct({
  id: Schema.String,
  persisted: Schema.Boolean,
  memory: Schema.Array(FieldModel),
  props: Schema.Array(FieldModel),
  initial: Schema.String,
  events: Schema.Array(EventModel),
  emits: Schema.Array(EventModel),
  states: Schema.Array(StateModel),
  transitions: Schema.Array(TransitionModel),
  schedules: Schema.Array(ScheduleModel),
  placements: Schema.Array(PlacementModel),
  outcomes: Schema.Array(OutcomeModel),
  contextReads: Schema.Array(ContextReadModel),
  propReactions: Schema.Array(Schema.Struct({ prop: Schema.String, event: Schema.String })),
  fragments: Schema.Array(FragmentModel),
  rules: RulesModel,
});

const OperationModel = Schema.Struct({
  machine: Schema.String,
  name: Schema.String,
  contract: Schema.String,
  verb: Schema.String,
  concurrency: Schema.String,
  keyFields: Names,
  inputFields: Names,
  idempotency: Schema.Union([Schema.Literal("attempt"), Names]),
  services: Names,
});

const DomainModel = Schema.Struct({ id: Schema.String, entity: Schema.String, fields: Names });

const SendModel = Schema.Struct({
  from: Schema.String,
  place: Schema.String,
  event: Schema.String,
  count: Schema.Number,
  note: Schema.NullOr(Schema.String),
});

const EntryModel = Schema.Struct({
  name: Schema.String,
  id: Schema.String,
  loading: Schema.Literals(["eager", "lazy"]),
});

/**
 * An app's structure as plain readonly data: what `inspect(app)` returns.
 *
 * **When to use**
 *
 * In tools that read how an app is built (graphs, explanations, coverage) without running it.
 *
 * **Details**
 *
 * Ids are `string`: the Model is a tool's view across apps. It lists the app's entries, each
 * machine's Schemas by field name, states, transitions with guards (and what each reads: a state
 * token, an operation's lane, a port) and actions, each raise's copy states handled or skipped,
 * schedules with their send, arm and disarm events, placements, outcome edges, context reads,
 * props reactions, fragments and rules; each fragment definition the machines place, by id, read
 * as a machine is; the markers one reachability and producer walk derives
 * (`shadowed`, `unreached`, `unsourced`); every operation with its input and
 * idempotency; each entity domain; the static send graph; the check's warnings; and `appFingerprint`, SHA-256 of the canonical Model without it. It holds no
 * closure, Effect, Layer, service or live state.
 */
export const Model = Schema.Struct({
  kind: Schema.Literal("flow-state/model"),
  version: Schema.Literal(1),
  appId: Schema.String,
  entries: Schema.Array(EntryModel),
  machines: Schema.Array(MachineModel),
  fragments: Schema.Array(MachineModel),
  operations: Schema.Array(OperationModel),
  domains: Schema.Array(DomainModel),
  sends: Schema.Array(SendModel),
  warnings: Schema.Array(WarningModel),
  appFingerprint: Schema.String,
});

/**
 * The decoded {@link Model}.
 */
export type Model = typeof Model.Type;
