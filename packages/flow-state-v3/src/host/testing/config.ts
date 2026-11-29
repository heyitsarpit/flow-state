import { Option, Redacted, Result, Schema } from "effect";
import { SilenceableReason, type SilenceableWarningReason } from "../../core/checks.ts";
import { intakeWithCause } from "../../core/intake.ts";
import { entry } from "../../entry.ts";
import { refuseWithCause } from "../../error.ts";
import { isMade } from "../../made.ts";
import type { App } from "../runtime.ts";
import { Hex } from "effect/encoding";

/**
 * The key of a config's brand: how the CLI tells a `defineConfig` result from a lookalike.
 */
export const ConfigId = "~flow-state/Config";

/**
 * The warnings a project config may silence: for each warning's reason, the ids it is silenced
 * for, each the id its finding's path starts with (a transaction's for `SharedTransaction`, else
 * the machine's or fragment's).
 */
export type Silence = {
  readonly [R in SilenceableWarningReason]?: ReadonlyArray<string>;
};

/**
 * A project's Flow config: its apps, each with the files its Stories are in, the files of Stories
 * with no app, and the warnings `flow check` silences. Each file entry is a glob relative to the
 * project root.
 */
export type Config = {
  readonly [ConfigId]: typeof ConfigId;
  readonly apps: ReadonlyArray<{ readonly app: App; readonly stories: ReadonlyArray<string> }>;
  readonly stories: ReadonlyArray<string>;
  readonly silence: Silence;
  readonly digestKey: Option.Option<Redacted.Redacted<Uint8Array>>;
};

// A digest key: at least 32 bytes as lowercase hex.
const DigestKey = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{2}){32,}$/u));

const ConfigAppSchema = Schema.declare(
  // FLOW_STATE_ALLOW_UNKNOWN: an app argument, recognised as made before it is trusted.
  // RETURN_TYPE: a type guard states the made value it narrows to.
  (x: unknown): x is App => isMade("app")(x),
).annotate({ whole: true, about: "app" });

const SilenceSchema = Schema.Record(
  SilenceableReason,
  Schema.optionalKey(Schema.Array(Schema.String)),
);

const DefineConfigSchema = Schema.Struct({
  apps: Schema.Array(
    Schema.Struct({
      app: ConfigAppSchema,
      stories: Schema.Array(Schema.String),
    }),
  ),
  stories: Schema.optionalKey(Schema.Array(Schema.String)),
  silence: Schema.optionalKey(SilenceSchema),
  digestKey: Schema.optionalKey(DigestKey),
});

/**
 * Declares a project's Flow config, the default export of its `flow.config.ts`.
 *
 * **When to use**
 *
 * Once per project, so `flow check` finds its apps and `flow story list`, `flow story run` and
 * `flow trace` find its Stories.
 *
 * **Details**
 *
 * `apps` lists each app with globs, relative to the project root, of the files its Stories are
 * exported from; `stories` lists the files of Stories with no app. Every Story a matched file
 * exports at its top level is found, by its own id. `silence` names, per warning reason, the ids
 * `flow check` does not warn for: `{ SharedTransaction: ["Shop/charge"] }` silences that
 * transaction only. `digestKey`, at least 32 bytes as lowercase hex read from the environment and
 * never committed, keys the digests sensitive values leave Story runs as, so they repeat across
 * runs; with none, each process draws its own key and the CLI warns `NoDigestKey` once.
 *
 * **Gotchas**
 *
 * - A Story found under an app must run that app.
 * - Two Stories with one id, or a glob that matches no file, fail the command before any Story runs.
 *
 * @example
 * ```ts
 * import { defineConfig } from "flow-state/testing"
 * import { CheckoutApp } from "./app/app.ts"
 *
 * export default defineConfig({
 *   apps: [{ app: CheckoutApp, stories: ["features/**\/*.story.ts"] }],
 * })
 * ```
 */
export const defineConfig = entry(
  "defineConfig",
  // RETURN_TYPE: the exported Config contract, its brand included.
  (config: {
    readonly apps: Config["apps"];
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
    readonly stories?: ReadonlyArray<string>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted option silences nothing
    readonly silence?: Silence;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an omitted key digests Stories under a per-process key
    readonly digestKey?: string;
  }): Config => {
    const parsed = intakeWithCause(DefineConfigSchema, config, [], "configuration");

    if (Result.isFailure(parsed))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    const safe = parsed.success.value;

    return {
      [ConfigId]: ConfigId,
      apps: safe.apps,
      stories: safe.stories ?? [],
      silence: safe.silence ?? {},
      digestKey: Option.map(
        Option.flatMap(Option.fromUndefinedOr(safe.digestKey), (text) =>
          Result.getSuccess(Hex.decode(text)),
        ),
        (key) => Redacted.make(key),
      ),
    };
  },
);
