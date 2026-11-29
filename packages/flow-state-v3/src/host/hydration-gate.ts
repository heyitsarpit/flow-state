import { Cause, Context, Effect, Hash, Option, Result, Schema } from "effect";
import { admitHydrated } from "../core/admit.ts";
import { encodeCanonical } from "../core/codec.ts";
import { type Compiled, Operation } from "../core/compiled.ts";
import { RuntimeDefaults } from "../core/defaults.ts";
import { type HydrationReport, Hydrating as Step, Input } from "../core/input.ts";
import type { Life } from "../core/life.ts";
import { parseEntryKey, parseKey, RecordKey } from "../core/record-key.ts";
import { compiledOf } from "../compiled-of.ts";
import { type Finding, flowError, raise } from "../error.ts";
import type { Machine } from "../definition.ts";
import type { BootQueue } from "./boot-queue.ts";
import type { Driver } from "./driver.ts";
import { LazyLoads, type Platform } from "./host.ts";
import type { EntryTable } from "./entries.ts";
import { Ending, type Owner, type RuntimeReport } from "./owners/owners.ts";
import { appDigest, Envelope } from "./hydration-envelope.ts";
import { holdsSensitive } from "./sensitive.ts";
import { type App, lazyEntriesOf, type RuntimeConfig } from "./setup.ts";

// A refusal's one report.
const refusal = (code: HydrationReport["code"], reason: string) =>
  Option.some<Step>(Step.Refuse({ report: { code, record: Option.none(), reason } }));

const thrown = (
  code: "HydrationScopeMismatch" | "HydrationCrossRequest",
  name: string,
  other: string,
) => raise(flowError([{ code, path: ["hydrate"], details: { name, other } } satisfies Finding]));

// Whether a machine's transferred parts would hold a sensitive value, as capture tests them.
const sensitiveMachine = (compiled: Compiled) =>
  holdsSensitive(compiled.memory.ast) ||
  [...compiled.schedules.values()].some((s) =>
    Option.exists(s.key, (key) => holdsSensitive(key.ast)),
  );

// What a gate does with a payload in each life: before the boot it stages, once open it steps;
// any other life applies nothing.
const PHASE = {
  Inert: "stage",
  Booting: "stage",
  Open: "step",
  Failed: "none",
  Disposing: "none",
  Disposed: "none",
  Stopped: "none",
} as const satisfies Record<Life["_tag"], "stage" | "step" | "none">;

// Why one position piece is malformed: not a position key, a machine the app does not declare, a
// machine whose parts are sensitive, or a record that does not decode.
const positionFault = (
  machines: ReadonlyMap<string, Compiled>,
  isLazy: (id: string) => boolean,
  key: string,
  text: string,
) => {
  const owner = Option.flatMap(parseKey(key), (parsed) =>
    RecordKey.$is("Actor")(parsed) ? Option.some(parsed.owner) : Option.none(),
  );

  if (Option.isNone(owner)) return Option.some(`${key} is not a position key`);

  const id = owner.value.machine;
  const compiled = machines.get(id);

  if (compiled === undefined)
    return isLazy(id) ? Option.none<string>() : Option.some(`${id} is not a machine of this app`);

  if (sensitiveMachine(compiled)) return Option.some(`${id} holds sensitive values`);

  return admitHydrated(machines, new Map([[key, text]])).records.length === 0
    ? Option.some(`${id}'s position does not decode`)
    : Option.none<string>();
};

// Whether a read of a contract holds a sensitive key or data.
const sensitiveRead = (machines: ReadonlyMap<string, Compiled>, contract: string) =>
  [...machines.values()].some((compiled) =>
    [...compiled.operations.values()].some(
      (op) =>
        Operation.$is("Read")(op) &&
        op.contract === contract &&
        (holdsSensitive(op.key.ast) ||
          Option.exists(op.outputJson, (output) => holdsSensitive(output.ast))),
    ),
  );

// Why one entry piece is malformed: not an entry key, or a read whose key or data is sensitive.
const entryFault = (machines: ReadonlyMap<string, Compiled>, key: string) =>
  Option.match(parseEntryKey(key), {
    onNone: () => Option.some(`${key} is not an entry key`),
    onSome: ({ contract }) =>
      sensitiveRead(machines, contract)
        ? Option.some(`${contract} holds sensitive values`)
        : Option.none<string>(),
  });

// The reports a payload owes the client: each commit in flight at capture, and what settling
// left missing.
const owedOf = (envelope: Envelope) => {
  const { inFlight, unsettled, dropped } = envelope.pieces;

  const reports: Array<HydrationReport> = inFlight.map(({ record, reason }) => ({
    code: "DehydrateCommitInFlight",
    record: Option.some(record),
    reason,
  }));

  if (unsettled.length > 0 || dropped > 0)
    reports.push({
      code: "DehydrateUnsettled",
      record: Option.none(),
      reason: `missing reads: ${unsettled.join(", ") || "none"}; queued events dropped: ${String(dropped)}`,
    });

  return reports;
};

// The loads of hydrated lazy entries, each entry's attempt owned here: started after ready and
// after a later payload, in parallel, each bounded by `RuntimeDefaults.lazyLoadTimeout`. A load
// adopts nothing: it warms the code and checks it.
const makeLoads = (options: {
  readonly app: App;
  readonly work: Owner;
  readonly bound: (id: string) => Option.Option<Compiled>;
  // FLOW_STATE_ALLOW_UNKNOWN: host reports wrap any failure Cause.
  readonly report: (cause: Cause.Cause<unknown>) => void;
}) => {
  const loading = new Set<string>();

  const entries = new Map(
    lazyEntriesOf(options.app).map(({ key, entry }) => [entry.id, { key, entry }]),
  );

  const reported = (finding: Finding) => options.report(Cause.fail(flowError([finding])));

  const failed = (id: string, key: string, reason: string) => {
    loading.delete(id);
    reported({
      code: "EntryLoadFailed",
      path: ["machines", key],
      details: { name: id, other: reason },
    });
  };

  const settled = (id: string, key: string, machine: Machine) => {
    loading.delete(id);
    options.work.cancel(`bound ${id}`);

    if (Option.exists(options.bound(id), (bound) => bound !== compiledOf(machine)))
      reported({
        code: "EntryMismatch",
        path: ["machines", key],
        details: { name: id, other: "another machine" },
      });
  };

  return (ids: ReadonlyArray<string>) => {
    for (const id of new Set(ids)) {
      const row = entries.get(id);

      if (row === undefined || loading.has(id)) continue;

      loading.add(id);
      const { key, entry } = row;
      // The import starts now, in the caller's stack: a load is the code's own Promise.
      const started = Result.try({ try: () => entry.load(), catch: (cause) => cause });

      if (Result.isFailure(started)) {
        failed(id, key, String(started.failure));
        continue;
      }

      options.work.fork(
        `load ${id}`,
        // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: a lazy entry's load is the app's own import Promise.
        Effect.tryPromise({ try: () => started.success, catch: (cause) => String(cause) }),
        (ending) =>
          Ending.$match(ending, {
            Done: ({ value }) => settled(id, key, value),
            Failed: ({ error }) => failed(id, key, String(error)),
            Died: () => failed(id, key, "its load died"),
            Interrupted: () => undefined,
          }),
      );
      options.work.fork(`bound ${id}`, Effect.sleep(RuntimeDefaults.lazyLoadTimeout), (ending) => {
        if (Ending.$is("Done")(ending) && loading.has(id)) {
          failed(id, key, "no answer within the lazy load bound");
          options.work.cancel(`load ${id}`);
        }
      });
    }
  };
};

/**
 * A Runtime's server data, the owner of the request gate's token, the payloads staged for its boot
 * and the loads of the lazy entries they name.
 *
 * **Details**
 *
 * `hydrate` checks a payload in order, each failure applying nothing: it decodes (else a reported
 * `HydrationMalformed`), its scope is the Runtime's (else it throws `HydrationScopeMismatch`), a
 * never-readied Runtime took no other request's token (else it throws `HydrationCrossRequest`), its
 * app and digest are the client's (else a reported `HydrationIncompatible`), it was not applied
 * before (else no step), and each piece decodes by the client's Schemas, names a machine the app
 * declares and holds no value at a sensitive position (else a reported `HydrationMalformed`). Before
 * ready the result is staged for the `Boot` step, which `take` hands it to; after, it is one
 * `Hydrate` step. `ready` and a later payload start the loads of the lazy entries named; a Story's
 * Runtime loads none, since its commands adopt them.
 */
export const makeHydration = (options: {
  readonly config: RuntimeConfig;
  readonly driver: Driver;
  readonly entries: EntryTable;
  readonly work: Owner;
  readonly bootQueue: BootQueue;
  readonly report: RuntimeReport;
  readonly platform: Platform;
}) => {
  const { driver, entries, config } = options;
  const app = config.app;
  const scope = config.scope ?? "";
  const loads = Context.get(options.platform, LazyLoads);

  const start = makeLoads({
    app,
    work: options.work,
    bound: entries.bound,
    report: options.report.deliver,
  });

  const held = {
    token: Option.none<string>(),
    staged: new Array<Step>(),
    lazy: new Array<string>(),
  };

  // Each lazy machine a payload names that the Runtime has not adopted: its loads' targets.
  const lazyOf = (step: Step) =>
    Step.$is("Apply")(step)
      ? [...step.actors.keys()].flatMap((key) =>
          Option.toArray(
            Option.flatMap(parseKey(key), (parsed) =>
              Option.liftPredicate(parsed.owner.machine, (id) => entries.inactive().has(id)),
            ),
          ),
        )
      : [];

  const malformed = (envelope: Envelope) =>
    Option.firstSomeOf([
      ...Object.entries(envelope.pieces.actors).map(([key, text]) =>
        positionFault(driver.machines, entries.isLazy, key, text),
      ),
      ...Object.keys(envelope.pieces.entries).map((key) => entryFault(driver.machines, key)),
    ]);

  // The gate's verdict on a payload: none when it is no step.
  // FLOW_STATE_ALLOW_UNKNOWN: a payload is checked by its Schema before it is trusted.
  const judge = (payload: unknown, ready: boolean) => {
    const decoded = Schema.decodeUnknownResult(Envelope)(payload);

    if (Result.isFailure(decoded))
      return refusal("HydrationMalformed", "the envelope does not decode");

    const envelope = decoded.success;

    if (envelope.scope !== scope)
      thrown("HydrationScopeMismatch", app.id, envelope.scope || "none");

    if (!ready && Option.exists(held.token, (token) => token !== envelope.token))
      thrown("HydrationCrossRequest", app.id, "another request");

    if (!ready) held.token = Option.some(envelope.token);

    if (envelope.app !== app.id || envelope.digest !== appDigest(app))
      return refusal("HydrationIncompatible", `captured by build ${envelope.digest}`);

    const id = Result.match(encodeCanonical(envelope), {
      onFailure: () => "",
      onSuccess: (text) => (Hash.string(text) >>> 0).toString(36),
    });

    if (driver.world().hydrated.has(id)) return Option.none<Step>();

    const bad = malformed(envelope);

    if (Option.isSome(bad)) return refusal("HydrationMalformed", bad.value);

    return Option.some<Step>(
      Step.Apply({
        id,
        capturedAt: envelope.capturedAt,
        actors: new Map(Object.entries(envelope.pieces.actors)),
        entries: new Map(Object.entries(envelope.pieces.entries)),
        reports: owedOf(envelope),
      }),
    );
  };

  const loadsOf = (ids: ReadonlyArray<string>) => {
    if (loads) start(ids);
  };

  return {
    /**
     * Gates one payload: staged before ready, one step after, whose lazy entries then load.
     */
    // FLOW_STATE_ALLOW_UNKNOWN: a payload is checked by its Schema before it is trusted.
    hydrate: (payload: unknown) => {
      const phase = PHASE[driver.world().life._tag];

      if (phase === "none") return;

      const verdict = judge(payload, phase === "step");

      if (Option.isNone(verdict)) return;

      if (phase === "stage") {
        held.staged.push(verdict.value);
        held.lazy.push(...lazyOf(verdict.value));

        return;
      }

      driver.offer(
        Input.Hydrate({ hydration: verdict.value, inactive: entries.inactive() }),
        "hydrate",
      );
      loadsOf(lazyOf(verdict.value));
    },
    /**
     * The payloads staged for the boot, taken once: the `Boot` step merges them.
     */
    take: () => held.staged.splice(0),
    /**
     * Starts the loads of the lazy entries the staged payloads named, once the Runtime is ready.
     */
    ready: () => loadsOf(held.lazy.splice(0)),
    /**
     * Drops the staged payloads and the accepted token with the boot queue: a failed or cancelled
     * boot applies none of them.
     */
    drop: () => {
      options.bootQueue.drop();
      held.staged.length = 0;
      held.lazy.length = 0;
      held.token = Option.none();
    },
  };
};

/**
 * A Runtime's server data.
 */
export type Hydrating = ReturnType<typeof makeHydration>;
