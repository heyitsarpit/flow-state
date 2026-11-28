import { Array as Arr, Option, Predicate, Result, Schema } from "effect";
import { compiledOf } from "../compiled-of.ts";
import { intakeWithCause } from "../core/intake.ts";
import { appFindings } from "../core/well-formed.ts";
import { door } from "../entry.ts";
import { type Finding, refuse, refuseWithCause } from "../error.ts";
import { isMade, made } from "../made.ts";
import type { ActorRef, Machine } from "../definition.ts";
import type { CheckedEntries } from "./context-refs.ts";
import { closureFindings, closureOf } from "./entries.ts";
import { type App, type AppEntry, eagerMachines, isLazy, machineOf } from "./setup.ts";

const MachineEntry = Schema.declare(
  // FLOW_STATE_ALLOW_UNKNOWN: a machine argument, recognised as made before it is trusted.
  // RETURN_TYPE: a type guard states the made value it narrows to.
  (x: unknown): x is Machine => isMade("machine")(x),
).annotate({ whole: true, about: "machine" });

const RefEntry = Schema.declare(
  // FLOW_STATE_ALLOW_UNKNOWN: an actor ref argument, recognised as made before it is trusted.
  // RETURN_TYPE: a type guard states the made value it narrows to.
  (x: unknown): x is ActorRef => isMade("ref")(x),
).annotate({ whole: true, about: "ref" });

const Loader = Schema.declare(
  // FLOW_STATE_ALLOW_UNKNOWN: a lazy entry's loader, recognised as a function before it is trusted.
  // RETURN_TYPE: a type guard states the loader it narrows to.
  (x: unknown): x is () => Promise<Machine> => Predicate.isFunction(x),
).annotate({ whole: true, about: "machine" });

const LazyEntrySchema = Schema.Struct({
  id: Schema.String,
  load: Loader,
  context: Schema.optionalKey(Schema.Record(Schema.String, RefEntry)),
});

// FLOW_STATE_ALLOW_UNKNOWN: an entry is read as a lazy one when it has a loader.
const hasLoader = (raw: unknown) => Predicate.hasProperty(raw, "load");

// The raw entry a finding at `machines.<key>` points to, in the lifted copy of the configuration.
// FLOW_STATE_ALLOW_UNKNOWN: the lifted copy, read only where a finding points.
const entryAt = (config: unknown, key: string | number) =>
  Predicate.hasProperty(config, "machines") &&
  Predicate.isObject(config.machines) &&
  Predicate.isString(key)
    ? Option.fromUndefinedOr(Object.getOwnPropertyDescriptor(config.machines, key)?.value)
    : Option.none();

const AppEntrySchema = Schema.Union([
  MachineEntry,
  Schema.Struct({
    machine: MachineEntry,
    context: Schema.optionalKey(Schema.Record(Schema.String, RefEntry)),
  }),
  LazyEntrySchema,
]).annotate({ whole: true, about: "machine" });

// The findings of a lazy entry the union refused whole, read again as a lazy entry, so a field
// of its own is named; any other finding as it is.
const lazyFindings =
  // FLOW_STATE_ALLOW_UNKNOWN: the lifted copy of the configuration, read only where a finding points.
  (lifted: Option.Option<unknown>) =>
    // RETURN_TYPE: non-empty, so the refusal keeps at least the finding it was given.
    (finding: Finding): Arr.NonEmptyReadonlyArray<Finding> => {
      const [field, key = "", ...rest] = finding.path;

      const raw =
        field === "machines" && rest.length === 0
          ? Option.flatMap(lifted, (config) => entryAt(config, key))
          : Option.none();

      if (finding.details.reason !== "WrongKind" || !Option.exists(raw, hasLoader))
        return [finding];

      return Result.match(
        intakeWithCause(LazyEntrySchema, Option.getOrUndefined(raw), finding.path, "machine"),
        { onSuccess: () => [finding], onFailure: ({ findings }) => findings },
      );
    };

// Each entry as construction checks it: an eager entry's machine, a lazy entry's machine id.
const checkedOf = (machines: Readonly<Record<string, AppEntry>>) =>
  Object.fromEntries(
    Object.entries(machines).map(([key, item]) => [key, isLazy(item) ? item.id : machineOf(item)]),
  );

// The findings of the lazy machines eager wiring holds, checked with the eager machines as an
// adoption checks its closure.
const heldFindings = (id: string, machines: Readonly<Record<string, AppEntry>>) => {
  const declared = { id, machines };
  const eager = eagerMachines(declared);
  const { closure, mismatches } = closureOf(declared, { machines: eager, refs: [] }, Option.none);

  if (closure.size === 0) return mismatches;

  const running = new Map(eager.map((m) => [compiledOf(m).id, m]));

  return [...mismatches, ...closureFindings(declared, running, closure)];
};

const AppConfigSchema = Schema.Struct({
  id: Schema.String,
  machines: Schema.Record(Schema.String, AppEntrySchema),
}).annotate({ about: "appFields" });

const isUnknownField = (finding: Finding) =>
  finding.code === "InvalidConfiguration" && finding.details.reason === "UnknownField";

/**
 * Validates and constructs an {@link App} from an untrusted configuration object.
 */
// FLOW_STATE_ALLOW_UNKNOWN: validated via intakeWithCause before reading fields.
export const admitApp = (config: unknown) => {
  const parsed = Result.mapError(
    intakeWithCause(AppConfigSchema, config, [], "appFields"),
    (failure) => ({
      ...failure,
      findings: Arr.flatMap(failure.findings, lazyFindings(failure.lifted)),
    }),
  );

  if (Result.isFailure(parsed)) {
    if (Option.isSome(parsed.failure.thrown) || !parsed.failure.findings.every(isUnknownField))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    const safe = Option.match(parsed.failure.lifted, {
      onNone: () => Result.fail<void>(undefined),
      onSome: (lifted) =>
        Result.mapBoth(
          intakeWithCause(AppConfigSchema, lifted, [], "appFields", {
            onExcessProperty: "ignore",
            errors: "all",
          }),
          { onSuccess: ({ value }) => value, onFailure: () => undefined },
        ),
    });

    if (Result.isSuccess(safe))
      refuse([
        ...parsed.failure.findings,
        ...appFindings({ id: safe.success.id, machines: checkedOf(safe.success.machines) }),
      ]);

    return refuseWithCause(parsed.failure.findings, Option.none());
  }

  const decoded = parsed.success.value;

  refuse(appFindings({ id: decoded.id, machines: checkedOf(decoded.machines) }));
  refuse(heldFindings(decoded.id, decoded.machines));

  return made("app", APPS, { id: decoded.id, machines: decoded.machines }, {});
};

/**
 * Declares an app: the closed list of machines a Runtime may run.
 *
 * **When to use**
 *
 * Once per application, in `app.ts`; `runtimeSetup` takes it.
 *
 * **Gotchas**
 *
 * - Unknown fields, two machines with one id, one machine under two keys, or two contracts with
 *   one id throw one {@link FlowError} naming every entry.
 * - A lazy entry `{ id, load, context? }` is not loaded: its id is checked against every other
 *   entry's, and a lazy machine an eager entry's wiring names is checked with the eager ones.
 */
export const app = door<
  // RETURN_TYPE: the App contract runtimeSetup takes, keeping its machines' types.
  <const M extends Readonly<Record<string, AppEntry>>>(
    config: App<M> & { readonly machines: CheckedEntries<NoInfer<M>> },
  ) => App<M>
>("app", admitApp);

// The owner of every app: an app is compared by identity, never by owner.
const APPS = Symbol("flow-state/app");
