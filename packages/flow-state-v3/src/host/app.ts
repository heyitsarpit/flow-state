import { Option, Predicate, Result, Schema } from "effect";
import { defect } from "../core/defect.ts";
import { intakeWithCause } from "../core/intake.ts";
import { appFindings } from "../core/well-formed.ts";
import { entry } from "../entry.ts";
import { type Finding, refuse, refuseWithCause } from "../error.ts";
import { isMade, made } from "../made.ts";
import type { ActorRef, Machine } from "../definition.ts";
import type { CheckedEntries } from "./context-refs.ts";
import { type App, type AppEntry, machineOf } from "./setup.ts";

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

const AppEntrySchema = Schema.Union([
  MachineEntry,
  Schema.Struct({
    machine: MachineEntry,
    context: Schema.optionalKey(Schema.Record(Schema.String, RefEntry)),
  }),
]).annotate({ whole: true, about: "machine" });

const AppConfigSchema = Schema.Struct({
  id: Schema.String,
  machines: Schema.Record(Schema.String, AppEntrySchema),
}).annotate({ about: "appFields" });

const isUnknownField = (finding: Finding) =>
  finding.code === "InvalidConfiguration" && finding.details.reason === "UnknownField";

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
 */
export const app = entry(
  "app",
  // RETURN_TYPE: the App contract runtimeSetup takes, keeping its machines' types.
  <const M extends Readonly<Record<string, AppEntry>>>(
    config: App<M> & { readonly machines: CheckedEntries<NoInfer<M>> },
  ): App<M> => {
    const parsed = intakeWithCause(AppConfigSchema, config, [], "appFields");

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
          ...appFindings({
            id: safe.success.id,
            machines: Object.fromEntries(
              Object.entries(safe.success.machines).map(([key, item]) => [key, machineOf(item)]),
            ),
          }),
        ]);

      return refuseWithCause(parsed.failure.findings, Option.none());
    }

    const decoded = parsed.success.value;

    refuse(
      appFindings({
        id: decoded.id,
        machines: Object.fromEntries(
          Object.entries(decoded.machines).map(([key, item]) => [key, machineOf(item)]),
        ),
      }),
    );

    const machinesForType = <R extends M>(_expected: M) =>
      Schema.declare((x: unknown): x is R => Predicate.isObject(x));

    const typedMachines = Option.getOrElse(
      Schema.decodeUnknownOption(machinesForType<M>(config.machines))(decoded.machines),
      () => defect("validated app machines"),
    );

    return made("app", APPS, { id: decoded.id, machines: typedMachines }, {});
  },
);

// The owner of every app: an app is compared by identity, never by owner.
const APPS = Symbol("flow-state/app");
