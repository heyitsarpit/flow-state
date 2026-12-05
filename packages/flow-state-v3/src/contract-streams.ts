import { Option, Result, Schema, SchemaAST } from "effect";
import { toCanonicalJson } from "./core/codec.ts";
import type { SavedCodec } from "./core/compiled.ts";
import type { BoundInternals, ErasedEnding } from "./contract-types.ts";
import {
  checkEveryOutcomes,
  EveryOutcomesSchema,
  extractPositionSchema,
  hasAnyField,
  hasEffectfulTransform,
  hasPositionField,
  LatestOutcomesSchema,
  parseDurationMs,
  specToCodecs,
  StreamConfigSchema,
  validateBackoffOrSchedule,
} from "./contract-stream-schemas.ts";
import { door, entry } from "./entry.ts";
import { flowError, invalid, raise, refuseWithCause } from "./error.ts";
import { intakeWithCause } from "./core/intake.ts";
import { made } from "./made.ts";
import type { StreamOverloads } from "./contract-stream-types.ts";

const validateStreamContractRules = (safe: Schema.Schema.Type<typeof StreamConfigSchema>) => {
  if (safe.delivers === "latest" && safe.position !== undefined)
    return raise(
      flowError([invalid([safe.id, "position"], "UnknownField", { about: "contract" })]),
    );

  if (safe.catchUp !== undefined && safe.delivers === "latest")
    return raise(flowError([invalid([safe.id, "catchUp"], "UnknownField", { about: "contract" })]));

  if (safe.catchUp !== undefined && safe.position === undefined)
    return raise(flowError([invalid([safe.id, "catchUp"], "MissingField", { about: "contract" })]));

  if ((safe.reconnect === undefined) !== (safe.idleTime === undefined))
    return raise(
      flowError([
        invalid(
          [safe.id, safe.reconnect === undefined ? "reconnect" : "idleTime"],
          "MissingField",
          {
            about: "configuration",
          },
        ),
      ]),
    );
};

const checkInputKeys = (
  safe: Schema.Schema.Type<typeof StreamConfigSchema>,
  ast: SchemaAST.AST,
) => {
  const propSigs = SchemaAST.isObjects(ast) ? ast.propertySignatures : [];
  const propNames = propSigs.map((p) => String(p.name));

  for (const k of safe.key) {
    if (!propNames.includes(k))
      return raise(
        flowError([invalid([safe.id, "key", k], "KeyOutsideInput", { name: safe.id, other: k })]),
      );

    const sig = propSigs.find((p) => String(p.name) === k);

    if (sig !== undefined && SchemaAST.isOptional(sig.type))
      return raise(
        flowError([
          {
            code: "KeyFieldOptional",
            path: [safe.id, "key", k],
            details: { name: safe.id, other: k },
          },
        ]),
      );
  }
};

const buildStreamInternals = (
  safe: Schema.Schema.Type<typeof StreamConfigSchema>,
  idleTimeMs: Option.Option<number>,
  // FLOW_STATE_ALLOW_UNKNOWN: internal normalized schedule compiled later in compiled-parts.ts.
  reconnectSchedule: Option.Option<unknown>,
  outputCodecs: ReturnType<typeof specToCodecs>,
  inputCodecs: ReturnType<typeof specToCodecs>,
) => {
  const outputCodec: SavedCodec = {
    encode: (data) =>
      Result.flatMap(Schema.encodeUnknownResult(outputCodecs.json)(data), toCanonicalJson),
    decode: (value) => Schema.decodeUnknownResult(outputCodecs.json)(value),
  };

  const positionCodec: Option.Option<SavedCodec> = Option.map(
    Option.flatMap(Option.fromUndefinedOr(safe.position), (field) =>
      extractPositionSchema(outputCodecs.schema.ast, field),
    ),
    (schema) => {
      const json = Schema.toCodecJson(schema);

      return {
        encode: (data) => Result.flatMap(Schema.encodeUnknownResult(json)(data), toCanonicalJson),
        decode: (value) => Schema.decodeUnknownResult(json)(value),
      };
    },
  );

  return {
    kind: "stream" as const,
    subscribe: safe.subscribe,
    catchUp: Option.fromUndefinedOr(safe.catchUp),
    reconnectWhile: Option.fromUndefinedOr(safe.reconnect?.while),
    reconnectSchedule,
    idleTimeMs,
    outputJson: outputCodecs.json,
    outputCodec,
    positionCodec,
    requiresVersion: hasAnyField(outputCodecs.schema.ast, "version"),
    delivers: safe.delivers,
    position: Option.fromUndefinedOr(safe.position),
    textOfKey: inputCodecs.textOfKey,
    services: safe.services,
    domain: Option.none(),
  };
};

const bindStreamOutcomes = (
  safe: Schema.Schema.Type<typeof StreamConfigSchema>,
  identity: symbol,
  inputCodecs: ReturnType<typeof specToCodecs>,
  internals: BoundInternals,
  hasCatchUp: boolean,
  // FLOW_STATE_ALLOW_UNKNOWN: endings passed once, validated via intakeWithCause.
  rawEndings: unknown,
) => {
  if (safe.delivers === "every") {
    const parsedEndings = intakeWithCause(EveryOutcomesSchema, rawEndings, ["outcomes"], "ending");

    if (Result.isFailure(parsedEndings))
      return refuseWithCause(parsedEndings.failure.findings, parsedEndings.failure.thrown);

    const e = parsedEndings.success.value;
    checkEveryOutcomes(e, hasCatchUp);

    return made(
      "bound",
      identity,
      {
        kind: "stream",
        contract: safe.id,
        identity,
        ...inputCodecs.face,
        key: safe.key,
        concurrency: "reject" as const,
        value: Option.some(e.value),
        failure: e.failure,
        delivers: "every" as const,
        position: Option.fromUndefinedOr(safe.position),
        fills: e.fills === false ? Option.none<string>() : Option.some(e.fills),
        pages: Option.fromUndefinedOr(e.pages),
        missed: e.missed,
        hasCatchUp,
        hasReconnect: safe.reconnect !== undefined,
      },
      internals,
    );
  }

  const parsedEndings = intakeWithCause(LatestOutcomesSchema, rawEndings, ["outcomes"], "ending");

  if (Result.isFailure(parsedEndings))
    return refuseWithCause(parsedEndings.failure.findings, parsedEndings.failure.thrown);

  const e = parsedEndings.success.value;

  return made(
    "bound",
    identity,
    {
      kind: "stream",
      contract: safe.id,
      identity,
      ...inputCodecs.face,
      key: safe.key,
      concurrency: "reject" as const,
      value: Option.fromUndefinedOr(e.value),
      failure: e.failure ?? {},
      delivers: "latest" as const,
      position: Option.none<string>(),
      fills: Option.none<string>(),
      pages: Option.none<ErasedEnding>(),
      missed: {},
      hasCatchUp: false,
      hasReconnect: safe.reconnect !== undefined,
    },
    internals,
  );
};

/**
 * Declares a stream: a live server feed, such as a socket or server-sent events, named by its
 * input and key. Flow opens it while a machine is in a state that subscribes, decodes each value
 * with `output`, and closes it when the state is left.
 *
 * **When to use**
 *
 * For data the server pushes, such as a live balance, chat messages or trade fills. Use
 * `resource` to fetch on demand, and `transaction` to change something on the server. Pick
 * `delivers: "latest"` when only the current value matters, `"every"` when each event counts.
 *
 * **Details**
 *
 * A stream is inert until a machine subscribes in a state, through the operation its definition
 * binds with `.outcomes(...)`. Without `reconnect`, a drop is final and the failure ending says
 * why. With `reconnect` and `idleTime`, Flow reopens it on the schedule; an `"every"` stream with
 * `position` and `catchUp` first fetches what was missed, then resumes live values.
 *
 * **Gotchas**
 *
 * - `reconnect` and `idleTime` come together, or the config does not type-check.
 * - `catchUp` needs `position`, and both need `delivers: "every"`.
 * - A feed quiet for longer than `idleTime` counts as dropped (`Silent`); a server keeps it alive
 *   with `Feed.ping`.
 *
 * @example A balance that updates live
 * ```ts
 * import { Schema, Stream } from "effect";
 * import { stream } from "flow-state";
 * import { BankApi } from "./bank-api";
 *
 * export const balanceFeed = stream({
 *   id: "Bank/balanceFeed",
 *   input: { account: Schema.String },
 *   output: Schema.Struct({ cents: Schema.Number }),
 *   key: ["account"],
 *   delivers: "latest",
 *   services: [BankApi],
 *   subscribe: ({ account }) =>
 *     Stream.service(BankApi).pipe(Stream.flatMap((bank) => bank.feed(account))),
 * });
 * ```
 */
export const stream: StreamOverloads = door<StreamOverloads>(
  "stream",
  // FLOW_STATE_ALLOW_UNKNOWN: raw stream config admitted safely once via intakeWithCause.
  (rawConfig: unknown) => {
    const parsed = intakeWithCause(StreamConfigSchema, rawConfig, [], "contract");

    if (Result.isFailure(parsed))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    const safe = parsed.success.value;
    validateStreamContractRules(safe);

    const idleTimeMs =
      safe.idleTime === undefined
        ? Option.none<number>()
        : Option.match(parseDurationMs(safe.idleTime, true), {
            onNone: () => raise(flowError([invalid([safe.id, "idleTime"], "DelayOutOfRange")])),
            onSome: Option.some,
          });

    const reconnectSchedule =
      safe.reconnect === undefined
        ? Option.none<unknown>()
        : validateBackoffOrSchedule(safe.id, safe.reconnect.schedule);

    const inputCodecs = specToCodecs(safe.input, safe.key);
    const outputCodecs = specToCodecs(safe.output, []);

    if (hasEffectfulTransform(inputCodecs.schema.ast))
      return raise(flowError([invalid([safe.id, "input"], "WrongKind", { about: "input" })]));

    if (hasEffectfulTransform(outputCodecs.schema.ast))
      return raise(flowError([invalid([safe.id, "output"], "WrongKind", { about: "persist" })]));

    checkInputKeys(safe, inputCodecs.ast);

    if (safe.position !== undefined && !hasPositionField(outputCodecs.schema.ast, safe.position))
      return raise(
        flowError([invalid([safe.id, "position"], "UnknownField", { about: "contract" })]),
      );

    const identity = Symbol(safe.id);
    const hasCatchUp = safe.catchUp !== undefined;

    const internals = buildStreamInternals(
      safe,
      idleTimeMs,
      reconnectSchedule,
      outputCodecs,
      inputCodecs,
    );

    return made(
      "contract",
      identity,
      {
        kind: "stream" as const,
        id: safe.id,
        input: inputCodecs.schema,
        output: outputCodecs.schema,
        key: safe.key,
        services: safe.services,
        delivers: safe.delivers,
        position: Option.fromUndefinedOr(safe.position),
        outcomes: entry(
          `${safe.id}.outcomes`,
          // FLOW_STATE_ALLOW_UNKNOWN: endings validated via intakeWithCause inside bindStreamOutcomes.
          (rawEndings: unknown) =>
            bindStreamOutcomes(safe, identity, inputCodecs, internals, hasCatchUp, rawEndings),
        ),
      },
      {
        id: safe.id,
        input: inputCodecs.schema,
        inputJson: inputCodecs.face.inputJson,
        key: safe.key,
        keyText: inputCodecs.face.keyText,
        internals,
      },
    );
  },
);
