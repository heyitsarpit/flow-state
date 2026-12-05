import { Cause, Context, Effect, Option, Result, Schema } from "effect";
import { admitHydrated } from "../core/admit.ts";
import { decodeCanonical } from "../core/codec.ts";
import { type Compiled, Operation } from "../core/compiled.ts";
import { RuntimeDefaults } from "../core/defaults.ts";
import { type HydrationReport, Hydrating as Step, Input } from "../core/input.ts";
import { Verdict } from "../core/life.ts";
import { parseEntryKey, parseKey, RecordKey } from "../core/record-key.ts";
import { replayable, Staged as StagedPiece } from "../core/hydrate-merge.ts";
import { positionKey } from "../core/persist.ts";
import type { ActorRecord } from "../core/world.ts";
import { compiledOf } from "../compiled-of.ts";
import { type Finding, flowError, raise } from "../error.ts";
import type { Machine } from "../definition.ts";
import { BootWord, type BootQueue } from "./boot-queue.ts";
import type { Driver } from "./driver.ts";
import { LazyLoads, type Platform } from "./host.ts";
import type { EntryTable } from "./entries.ts";
import { Ending, type Owner, type RuntimeReport } from "./owners/owners.ts";
import { appDigest, Envelope, payloadIdOf } from "./hydration-envelope.ts";
import { holdsSensitive, holdsSensitiveParts, sensitiveStream } from "./sensitive.ts";
import { type App, lazyEntriesOf, type RuntimeConfig } from "./setup.ts";

// A refusal's one report.
const refusal = (code: HydrationReport["code"], reason: string) =>
  Option.some<Step>(Step.Refuse({ report: { code, record: Option.none(), reason } }));

const thrown = (
  code: "HydrationScopeMismatch" | "HydrationCrossRequest",
  name: string,
  other: string,
) => raise(flowError([{ code, path: ["hydrate"], details: { name, other } } satisfies Finding]));

// The input whose admission says a payload is one step: the core's life decides, never its tag.
const STEP = Input.Hydrate({
  hydration: Step.Refuse({
    report: { code: "HydrationMalformed", record: Option.none(), reason: "a probe" },
  }),
  inactive: new Set(),
});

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

  if (holdsSensitiveParts(compiled)) return Option.some(`${id} holds sensitive values`);

  const [record] = admitHydrated(machines, new Map([[key, text]])).records;

  if (record === undefined) return Option.some(`${id}'s position does not decode`);

  return sensitiveRows(compiled, record)
    ? Option.some(`${id}'s stream rows hold sensitive values`)
    : Option.none<string>();
};

// Whether a record carries a stream row part its machine's Schemas mark sensitive: a row under a
// sensitive key, a latest value or a position.
const sensitiveRows = (compiled: Compiled, record: ActorRecord) =>
  [...record.bookmarks].some(([operation, leaves]) => {
    const op = compiled.operations.get(operation);

    if (op === undefined || !Operation.$is("Stream")(op)) return false;

    const marked = sensitiveStream(op);

    return (
      (marked.key && leaves.size > 0) ||
      [...leaves.values()].some(
        (leaf) =>
          (marked.last && Option.isSome(leaf.last)) || (marked.at && Option.isSome(leaf.at)),
      )
    );
  });

// The reads of a contract the client runs now.
const readsOf = (machines: ReadonlyMap<string, Compiled>, contract: string) =>
  [...machines.values()].flatMap((compiled) =>
    [...compiled.operations.values()].flatMap((op) =>
      Operation.$is("Read")(op) && op.contract === contract ? [op] : [],
    ),
  );

// Why one entry piece is malformed: not an entry key; a contract no read here declares while no
// lazy entry waits that could; a read whose key or data is sensitive; or data its output Schema
// refuses.
const entryFault = (
  machines: ReadonlyMap<string, Compiled>,
  waiting: boolean,
  key: string,
  text: string,
) =>
  Option.match(parseEntryKey(key), {
    onNone: () => Option.some(`${key} is not an entry key`),
    onSome: ({ contract }) => {
      const reads = readsOf(machines, contract);

      if (reads.length === 0)
        return waiting ? Option.none() : Option.some(`${contract} is no read of this app`);

      const sensitive = reads.some(
        (op) =>
          holdsSensitive(op.key.ast) ||
          Option.exists(op.outputJson, (output) => holdsSensitive(output.ast)),
      );

      if (sensitive) return Option.some(`${contract} holds sensitive values`);

      const refused = reads.some((op) =>
        Option.exists(op.outputJson, (output) =>
          Result.isFailure(
            Result.flatMap(decodeCanonical(text), (json) =>
              Schema.decodeUnknownResult(output)(json),
            ),
          ),
        ),
      );

      return refused ? Option.some(`${contract}'s data does not decode`) : Option.none();
    },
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

  // A load that fails after a holding call adopted its entry changes nothing.
  const failed = (id: string, key: string, reason: string) => {
    loading.delete(id);

    if (Option.isSome(options.bound(id))) return;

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
      ...Object.entries(envelope.pieces.entries).map(([key, { text }]) =>
        entryFault(driver.machines, entries.inactive().size > 0, key, text),
      ),
    ]);

  // A replay of an applied payload: a step only when an actor it recorded runs no incarnation now,
  // carrying those actors' pieces and nothing to report again.
  const replayOf = (envelope: Envelope, id: string) => {
    const again = new Set(replayable(driver.world(), id).map(positionKey));

    if (again.size === 0) return Option.none<Step>();

    return Option.some<Step>(
      Step.Apply({
        id,
        capturedAt: envelope.capturedAt,
        actors: new Map(Object.entries(envelope.pieces.actors).filter(([key]) => again.has(key))),
        entries: new Map(),
        reports: [],
      }),
    );
  };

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

    if (envelope.app !== app.id || envelope.digest !== appDigest(app))
      return refusal("HydrationIncompatible", `captured by build ${envelope.digest}`);

    const found = payloadIdOf(envelope);

    if (Result.isFailure(found)) return refusal("HydrationMalformed", "it has no canonical text");

    const id = found.success;

    if (driver.world().hydrated.has(id)) return replayOf(envelope, id);

    const bad = malformed(envelope);

    if (Option.isSome(bad)) return refusal("HydrationMalformed", bad.value);

    // A never-readied Runtime accepts the token of the first payload it applies.
    if (!ready) held.token = Option.some(envelope.token);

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
     * Gates one payload: staged before ready, one step after, whose lazy entries then load. It
     * answers whether the payload will never apply: the gate refused it or the Runtime dropped it.
     */
    // FLOW_STATE_ALLOW_UNKNOWN: a payload is checked by its Schema before it is trusted.
    hydrate: (payload: unknown) => {
      // Once open a payload is a step; before, while a ready() may still run, it is staged.
      const ready = Verdict.$is("Run")(driver.verdict(STEP));

      // A Runtime that failed or is disposing drops the payload: the boundary gives way at once.
      if (!ready && Verdict.$is("Reject")(driver.verdict(Input.Start()))) return true;

      const verdict = judge(payload, ready);

      if (Option.isNone(verdict)) return false;

      if (ready) {
        driver.offer(
          Input.Hydrate({ hydration: verdict.value, inactive: entries.inactive() }),
          "hydrate",
        );
        loadsOf(lazyOf(verdict.value));
      } else {
        held.staged.push(verdict.value);
        held.lazy.push(...lazyOf(verdict.value));
      }

      return Step.$is("Refuse")(verdict.value);
    },
    /**
     * A holding call's `Adopt` step, with the staged pieces it refuses now the closure's Schemas
     * are loaded, by record key, each with why. A piece whose read is still not loaded stays staged.
     */
    adopting: (adopted: ReadonlyArray<Compiled>) => {
      const machines = new Map([
        ...driver.machines,
        ...adopted.map((compiled) => [compiled.id, compiled] as const),
      ]);

      const refused = new Map(
        [...driver.world().staged].flatMap(([key, piece]) =>
          Option.toArray(
            Option.map(
              StagedPiece.$match(piece, {
                Position: ({ text }) => positionFault(machines, entries.isLazy, key, text),
                Entry: ({ text }) => entryFault(machines, true, key, text),
              }),
              (reason) => [key, reason] as const,
            ),
          ),
        ),
      );

      return Input.Adopt({ machines: adopted, inactive: entries.inactive(), refused });
    },
    /**
     * The payloads staged for the boot, taken once: the `Boot` step merges them.
     */
    take: () => held.staged.splice(0),
    /**
     * A mount's hold of the actors the payload `id` inserted, taken once the boot is over, in the
     * boot queue's order; the release it returns gives back the ones it still holds.
     */
    hold: (id: string) => {
      const owner = { hold: id };
      const take = () => driver.input(Input.Hold({ payload: id }));
      const give = () => driver.input(Input.Unhold({ payload: id }));

      options.bootQueue.offer(BootWord.Word({ owner, run: take }), take);

      return () => options.bootQueue.offer(BootWord.Word({ owner, run: give }), give);
    },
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
