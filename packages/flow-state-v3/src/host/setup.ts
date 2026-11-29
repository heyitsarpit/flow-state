import { Array as Arr, Context, Effect, Layer, Option, Predicate, Result, Schema } from "effect";
import type { Compiled } from "../core/compiled.ts";
import { intakeWithCause } from "../core/intake.ts";
import * as Construction from "../compiled-of.ts";
import { compiledOf } from "../compiled-of.ts";
import { malformedOf } from "../core/well-formed.ts";
import { FlowError, type Finding, flowError, flowErrorOf, invalid, raise } from "../error.ts";
import type { Machine } from "../definition.ts";
import type { RequirementsOfDefinition } from "../fragment-types.ts";
import type { ActorRef } from "./refs.ts";
import type { RuntimeSetup } from "./runtime.ts";
import type { Store, StoreScope } from "./store.ts";
import { madeOf } from "../made.ts";

/**
 * A machine an app declares but does not load until a call holding it adopts it: its definition
 * id, the loader that imports its module, and the default wiring of its context slots.
 *
 * **When to use**
 *
 * For a feature whose code should stay out of the first bundle: `load` is a build-local
 * `import()`, optionally selecting an export.
 *
 * **Gotchas**
 *
 * - The Runtime never calls `load`: a ref or a machine already carries the code, and the first
 *   call that holds it adopts the entry.
 */
export type LazyEntry = {
  readonly id: string;
  readonly load: () => Promise<Machine>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an entry with no context wires no slot by default
  readonly context?: Readonly<Record<string, ActorRef>>;
};

/**
 * One machine an app runs: the machine, the machine with the default wiring of its context
 * slots, each to the ref of the actor that provides it, or a lazy entry.
 */
export type AppEntry =
  | Machine
  | {
      readonly machine: Machine;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an entry with no context wires no slot by default
      readonly context?: Readonly<Record<string, ActorRef>>;
    }
  | LazyEntry;

/**
 * The machine of an app entry: a lazy entry's is the machine its loader resolves to.
 */
export type MachineOf<E> = E extends { readonly machine: infer M extends Machine }
  ? M
  : E extends { readonly load: () => Promise<infer M extends Machine> }
    ? M
    : E;

/**
 * Whether an app entry is a lazy entry.
 */
// RETURN_TYPE: a type guard states the entry it narrows to.
export const isLazy = (entry: AppEntry): entry is LazyEntry => Predicate.hasProperty(entry, "load");

/**
 * The machine of an eager app entry. A lazy entry has none until it is adopted: its branch raises.
 */
// RETURN_TYPE: every caller compiles the result as a machine; a lazy entry's branch raises.
export const machineOf = (entry: AppEntry): Machine => {
  if (Predicate.hasProperty(entry, "machine")) return entry.machine;

  if (isLazy(entry))
    return raise(flowError([invalid(["machines", entry.id], "WrongKind", { about: "machine" })]));

  return entry;
};

/**
 * The default wiring of an app entry's context slots: each slot's provider ref.
 */
// RETURN_TYPE: a ref record, so a machine entry's absent context widens to the same type.
export const contextOf = (entry: AppEntry): Readonly<Record<string, ActorRef>> =>
  (Predicate.isFunction(entry) || !("context" in entry) ? undefined : entry.context) ?? {};

/**
 * The machine id of an app entry: a lazy entry's declared id, an eager entry's machine's.
 */
export const entryIdOf = (entry: AppEntry) =>
  isLazy(entry) ? entry.id : machineOf(entry).definition.id;

/**
 * The eager machines of an app, in entry order.
 */
export const eagerMachines = (app: App) =>
  Object.values(app.machines)
    .filter((entry) => !isLazy(entry))
    .map(machineOf);

/**
 * The lazy entries of an app, each with its key, in entry order.
 */
export const lazyEntriesOf = (app: App) =>
  Object.entries(app.machines).flatMap(([key, entry]) => (isLazy(entry) ? [{ key, entry }] : []));

/**
 * An app: every machine a Runtime may run, by key.
 */
export type App<M extends Readonly<Record<string, AppEntry>> = Readonly<Record<string, AppEntry>>> =
  {
    readonly id: string;
    readonly machines: M;
  };

/**
 * The services an app's contracts require: what its setup's services Layer, or a Story's fixtures,
 * must provide.
 */
export type ServicesOf<A extends App> = {
  readonly [K in keyof A["machines"]]: RequirementsOfDefinition<
    MachineOf<A["machines"][K]>["definition"]
  >;
}[keyof A["machines"]];

/**
 * The definitions an app runs: its machines' definitions, as a union.
 */
export type DefsOf<A extends App> = MachineOf<A["machines"][keyof A["machines"]]>["definition"];

/**
 * The Runtime's construction options.
 */
export type RuntimeConfig = {
  readonly app: App;
  // FLOW_STATE_ALLOW_UNKNOWN: a services Layer may fail with its own error; the boot reports it as a Defect.
  readonly services?: Layer.Layer<never, unknown, StoreScope>;
  readonly scope?: string;
  readonly persistence?: { readonly captureMs?: number };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the setup's own option: RuntimeDefaults.repairSlots unless given
  readonly repairSlots?: number;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the setup's own option: off unless given
  readonly checkReplays?: boolean;
};

/**
 * A setup's services Layer: it provides `R`, and may read the `StoreScope` the Runtime gives while
 * it builds them.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a services Layer may fail with its own error; the boot reports it as a Defect.
export type ServicesLayer<R> = Layer.Layer<R, unknown, StoreScope>;

// The services a setup that saves nothing must provide: every service the app's contracts list,
// and no Layer at all when they list none.
type ServicesFor<R> = [R] extends [never]
  ? { readonly services?: ServicesLayer<never> }
  : { readonly services: ServicesLayer<R> };

/**
 * A setup's options for development and tests: how many entity repairs run at once, and whether
 * each recorded prediction is called twice and compared.
 */
export type TestOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: RuntimeDefaults.repairSlots unless given
  readonly repairSlots?: number;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: off unless given, on in Stories
  readonly checkReplays?: boolean;
};

/**
 * What `runtimeSetup` takes for a Runtime that saves nothing: the services Layer must provide
 * every service the app's contracts list, unless they list none. A scope alone partitions nothing
 * but stamps and checks hydration payloads, as a server render's setup does.
 */
export type PlainSetupConfig<A extends App> = { readonly app: A } & TestOptions & {
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: no scope unless given
    readonly scope?: string;
    readonly persistence?: never;
  } & ServicesFor<ServicesOf<A>>;

/**
 * What `runtimeSetup` takes for a Runtime that saves: a scope and persistence together, since
 * persistence alone saves nothing, and services that provide the `Store` too.
 */
export type PersistedSetupConfig<A extends App> = { readonly app: A } & TestOptions & {
    readonly scope: string;
    readonly persistence: { readonly captureMs?: number };
    readonly services: ServicesLayer<ServicesOf<A> | Store>;
  };

/**
 * What `runtimeSetup` takes: a setup that saves nothing, or one that saves.
 */
export type SetupConfig<A extends App> = PlainSetupConfig<A> | PersistedSetupConfig<A>;

/**
 * `runtimeSetup`'s signature: a setup that saves types as saving, one that saves nothing as not, so
 * `dehydrate` can refuse the first.
 */
export type RuntimeSetupCall = {
  <A extends App>(config: PersistedSetupConfig<A>): RuntimeSetup<ServicesOf<A>, A, true>;
  <A extends App>(config: PlainSetupConfig<A>): RuntimeSetup<ServicesOf<A>, A, false>;
};

/**
 * The boot's error for a services Layer that failed to build, keeping its cause.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a services Layer may fail with its own error; the boot reports it as a Defect.
export const servicesFailed = (cause: unknown) =>
  flowErrorOf(
    [
      {
        code: "Defect",
        path: ["services"],
        details: { reason: "ServicesFailed" },
      },
    ],
    cause,
  );

/**
 * The boot's error when an operation's contract lists a service the Runtime's services lack, one
 * finding per contract and service: an app built where the setup's type was widened.
 */
export const missingServices = (
  machines: ReadonlyArray<Machine>,
  services: Context.Context<never>,
) =>
  Option.map(
    Arr.match(findingsOf(machines.map(compiledOf), services), {
      onEmpty: () => Option.none(),
      onNonEmpty: Option.some,
    }),
    flowError,
  );

const findingsOf = (machines: ReadonlyArray<Compiled>, services: Context.Context<never>) =>
  machines.flatMap((compiled) =>
    [...compiled.operations.values()].flatMap((operation) =>
      operation.services
        .run()
        .filter((key) => Option.isNone(Context.getOption(services, key)))
        .map(
          (key) =>
            ({
              code: "InvalidConfiguration",
              path: [compiled.id, "operations", operation.name],
              details: { reason: "MissingService", name: key.key, other: operation.contract },
            }) satisfies Finding,
        ),
    ),
  );

/**
 * The boot's error for a persisted setup whose services provide no Store.
 */
export const noStore = flowError([
  {
    code: "StorageFailure",
    path: ["services"],
    details: { reason: "failed" },
  },
]);

// Each Compiled's verdict, judged once: a Compiled never changes, and every boot of a Runtime over
// it would walk it again.
const verdicts = new WeakMap<Compiled, ReturnType<typeof malformedOf>>();

const verdictOf = (compiled: Compiled) => {
  const known = verdicts.get(compiled);

  if (known !== undefined) return known;

  const verdict = malformedOf(compiled);
  verdicts.set(compiled, verdict);

  return verdict;
};

/**
 * Every finding of an app's construction, in entry order: each machine's that is not built, and
 * each built machine's Compiled that is not well formed. A Runtime's boot fails with all of them.
 */
export const constructionFindings = (machines: ReadonlyArray<Machine>) =>
  machines.flatMap((machine) =>
    Option.match(Construction.compiledOption(machine), {
      onNone: () => Construction.findingsOf(machine),
      onSome: (compiled) => Option.toArray(verdictOf(compiled)),
    }),
  );

/**
 * Wraps an unexpected driver or boundary throw into a `FlowError` at `name`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: thrown defect cause kept whole as FlowError cause.
export const callFailure = (name: string, cause: unknown) =>
  cause instanceof FlowError
    ? cause
    : flowErrorOf(
        [{ code: "Defect", path: [name], details: { reason: "CallFailed", name } }],
        cause,
      );

const ServicesLayerSchema = Schema.declare(
  (x: unknown): x is NonNullable<RuntimeConfig["services"]> => Layer.isLayer(x),
);

/**
 * Assembles a validated {@link RuntimeConfig} from an admitted setup value and validated app.
 */
export const runtimeConfigOf = (
  validatedApp: App,
  safe: {
    // FLOW_STATE_ALLOW_UNKNOWN: layer verified cleanly via ServicesLayerSchema.
    readonly services?: Layer.Layer<unknown, unknown, unknown> | undefined;
    readonly scope?: string | undefined;
    readonly persistence?: { readonly captureMs?: number | undefined } | undefined;
    readonly repairSlots?: number | undefined;
    readonly checkReplays?: boolean | undefined;
  },
) => {
  const safeConfig: { -readonly [K in keyof RuntimeConfig]: RuntimeConfig[K] } = {
    app: validatedApp,
  };

  if (safe.services !== undefined) {
    const checkedServices = Schema.decodeUnknownOption(ServicesLayerSchema)(safe.services);

    if (Option.isSome(checkedServices)) safeConfig.services = checkedServices.value;
  }

  if (safe.scope !== undefined) safeConfig.scope = safe.scope;

  if (safe.repairSlots !== undefined) safeConfig.repairSlots = safe.repairSlots;

  if (safe.checkReplays !== undefined) safeConfig.checkReplays = safe.checkReplays;

  if (safe.persistence !== undefined)
    safeConfig.persistence =
      safe.persistence.captureMs === undefined ? {} : { captureMs: safe.persistence.captureMs };

  return safeConfig;
};

const DisposeOptionsSchema = Schema.Struct({
  forget: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
});

/**
 * Admits `runtime.dispose(options)` once safely, returning whether saved data should be forgotten.
 */
export const admitDisposeForget = (
  // FLOW_STATE_ALLOW_UNKNOWN: external runtime.dispose(options) argument validated once before close.
  options: unknown,
) => {
  if (options === undefined) return Effect.succeed(false);

  const parsed = intakeWithCause(DisposeOptionsSchema, options, ["dispose"], "configuration");

  if (Result.isFailure(parsed))
    return Effect.fail(flowErrorOf(parsed.failure.findings, parsed.failure.thrown));

  const liftedValue = parsed.success.lifted;

  if (liftedValue instanceof Map || liftedValue instanceof Set || Array.isArray(liftedValue))
    return Effect.fail(flowError([invalid(["dispose"], "WrongKind", { about: "configuration" })]));

  return Effect.succeed(parsed.success.value.forget === true);
};

/**
 * What `app()` keeps beside an app's value.
 */
export type AppInternals = { readonly findings: ReadonlyArray<Finding> };

/**
 * The findings of an app's own construction (machines twice, ids twice, wiring), which `app()`
 * keeps on its value: a Runtime start raises them with its machines', and `flow check` lists them.
 */
export const ownFindingsOf = (value: App) =>
  Result.match(madeOf<AppInternals>("app")(value, []), {
    onSuccess: (card) => card.internals.findings,
    onFailure: () => [],
  });
