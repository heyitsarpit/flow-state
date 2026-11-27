import {
  Data,
  Duration,
  type Effect,
  Option,
  Predicate,
  Result,
  type Schedule,
  Schema,
  SchemaAST,
  type Stream,
} from "effect";
import { toCanonicalJson } from "./core/codec.ts";
import type { SavedCodec, Values } from "./core/compiled.ts";
import type { FeedFailure } from "./core/rows.ts";
import type {
  Bound,
  BoundInternals,
  Ending,
  ErasedEnding,
  FailureOf,
  FailureTag,
  KeySpec,
  SchemaSpec,
  ServiceIds,
  Services,
  SpecType,
  StreamKeyRecord,
} from "./contract-types.ts";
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
import type { Ignore } from "./flow.ts";
import { made } from "./made.ts";

/**
 * Non-enumerable brand symbol marking {@link FeedSignal} objects so user domain items never
 * collide with stream control signals.
 */
export const FeedSignalId: unique symbol = Symbol.for("flow-state/FeedSignal");

type FeedSignalBody<Pos = never> = Data.TaggedEnum<{
  Live: { proof?: string; head?: Pos; restartAt?: Pos };
  Ping: Record<never, never>;
  Down: { reason?: string };
}>;

interface FeedSignalType extends Data.TaggedEnum.WithGenerics<1> {
  readonly taggedEnum: FeedSignalBody<this["A"]>;
}

const FeedSignalTag = Data.taggedEnum<FeedSignalType>();

/**
 * Control signal emitted by a stream `subscribe` feed: live proof/head/restart cursor notification,
 * keepalive ping, or clean server-initiated shutdown.
 */
export type FeedSignal<Pos = never> = FeedSignalBody<Pos> & {
  readonly [FeedSignalId]?: true;
};

/**
 * Non-enumerable brand symbol marking {@link CatchUpResult} page objects returned by `Feed.more`,
 * `Feed.done`, and `Feed.gone`.
 */
export const CatchUpResultId: unique symbol = Symbol.for("flow-state/CatchUpResult");

type CatchUpResultBody<A, Pos = never> = Data.TaggedEnum<{
  More: { items: ReadonlyArray<A>; next: string; through?: Pos };
  Done: { items: ReadonlyArray<A>; proof?: string; through?: Pos };
  Gone: { reason: string; items?: ReadonlyArray<A>; through?: Pos };
}>;

interface CatchUpResultType extends Data.TaggedEnum.WithGenerics<2> {
  readonly taggedEnum: CatchUpResultBody<this["A"], this["B"]>;
}

const CatchUpTag = Data.taggedEnum<CatchUpResultType>();

/**
 * Page result returned by a positioned `"every"` stream's `catchUp` effect.
 */
export type CatchUpResult<A, Pos = never> = CatchUpResultBody<A, Pos> & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- non-enumerable symbol marker present on Feed constructors
  readonly [CatchUpResultId]?: true;
};

// RETURN_TYPE: intersects CatchUpResultId symbol brand onto TaggedEnum body without cast.
const markCatchUp = <A, Pos>(value: CatchUpResultBody<A, Pos>): CatchUpResult<A, Pos> => {
  Object.defineProperty(value, CatchUpResultId, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return value;
};

/**
 * Options passed to `Feed.live(...)`.
 */
export type LiveOptions<Pos = never> = {
  readonly proof?: string;
  readonly head?: Pos;
  readonly restartAt?: Pos;
};

// RETURN_TYPE: intersects FeedSignalId symbol brand onto TaggedEnum body without cast.
const markSignal = <Pos>(value: FeedSignalBody<Pos>): FeedSignal<Pos> => {
  Object.defineProperty(value, FeedSignalId, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  return value;
};

// FLOW_STATE_ALLOW_UNKNOWN: signal position type argument stays erased until handled by consumer.
type UnknownFeedSignal = FeedSignal<unknown>;

/**
 * Type guard checking whether a value pulled from a stream is a {@link FeedSignal}.
 */
// RETURN_TYPE: explicit type guard narrows unknown stream items to FeedSignal.
export const isFeedSignal = (
  // FLOW_STATE_ALLOW_UNKNOWN: item pulled from user Stream.
  value: unknown,
): value is UnknownFeedSignal => Predicate.isObject(value) && Object.hasOwn(value, FeedSignalId);

const PING_SIGNAL: FeedSignal = markSignal(FeedSignalTag.Ping());

type LiveDraft<Pos> = { proof?: string; head?: Pos; restartAt?: Pos };

type DoneDraft<A, Pos> = { items: ReadonlyArray<A>; proof?: string; through?: Pos };

type GoneDraft<A, Pos> = { reason: string; items?: ReadonlyArray<A>; through?: Pos };

function feedDown(): FeedSignal;
function feedDown(reason: string): FeedSignal;
// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts lint-bomb/prefer-inferred-return-types -- implementation overload matches both public feedDown signatures
function feedDown(reason?: string): FeedSignal {
  return markSignal(reason === undefined ? FeedSignalTag.Down({}) : FeedSignalTag.Down({ reason }));
}

/**
 * Pure feed signal and catch-up page constructors.
 */
export const PureFeed = {
  /**
   * Emits a live connection signal (`proof`, `head`, or `restartAt`) from a `subscribe` stream.
   */
  live: <Pos = never>(options: LiveOptions<Pos> = {}) => {
    const body: LiveDraft<Pos> = {};

    if (options.proof !== undefined) body.proof = options.proof;

    if (options.head !== undefined) body.head = options.head;

    if (options.restartAt !== undefined) body.restartAt = options.restartAt;

    return markSignal(FeedSignalTag.Live<Pos>(body));
  },
  /**
   * Emits a heartbeat keepalive signal while in `Connecting` or `Live`/`Repairing`, resetting the
   * stream idle timer without proving cursor currency or altering `drop`.
   */
  ping: PING_SIGNAL,
  /**
   * Emits a clean server-initiated down signal inside a `subscribe` stream before ending.
   */
  down: feedDown,
  /**
   * Returns an intermediate `catchUp` page with another cursor token (`next`) and items.
   */
  more: <A = never, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly next: string;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional cursor watermark accepts undefined
    readonly through?: Pos | undefined;
  }) =>
    markCatchUp(
      result.through === undefined
        ? CatchUpTag.More<A, Pos>({ items: result.items, next: result.next })
        : CatchUpTag.More<A, Pos>({
            items: result.items,
            next: result.next,
            through: result.through,
          }),
    ),
  /**
   * Returns the final `catchUp` page with final items, optional `proof`, and `through` position.
   */
  done: <A = never, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional proof accepts undefined
    readonly proof?: string | undefined;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional cursor watermark accepts undefined
    readonly through?: Pos | undefined;
  }) => {
    const body: DoneDraft<A, Pos> = { items: result.items };

    if (result.proof !== undefined) body.proof = result.proof;

    if (result.through !== undefined) body.through = result.through;

    return markCatchUp(CatchUpTag.Done<A, Pos>(body));
  },
  /**
   * Signals that retained catch-up history before `through` is gone, emitting `missed.Lost` along
   * with any retained trailing `items`.
   */
  gone: <A = never, Pos = never>(result: {
    readonly reason: string;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional trailing items accept undefined
    readonly items?: ReadonlyArray<A> | undefined;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- public optional cursor watermark accepts undefined
    readonly through?: Pos | undefined;
  }) => {
    const body: GoneDraft<A, Pos> = { reason: result.reason };

    if (result.items !== undefined) body.items = result.items;

    if (result.through !== undefined) body.through = result.through;

    return markCatchUp(CatchUpTag.Gone<A, Pos>(body));
  },
} as const;

/**
 * Exponential backoff descriptor accepted by stream `reconnect.schedule`.
 */
export type ReconnectBackoff = {
  readonly base: Duration.Input;
  readonly factor?: number;
  readonly max?: Duration.Input;
  readonly attempts?: number;
};

/**
 * Schedule accepted by stream `reconnect.schedule`: exponential backoff parameters or an Effect
 * `Schedule`.
 */
export type ReconnectScheduleSpec =
  | ReconnectBackoff
  // oxlint-disable-next-line lint-bomb/no-explicit-any -- Schedule output and input channels are invariant in Effect v4 and ignored by reconnect stepping
  | Schedule.Schedule<any>;

/**
 * Stream reconnect policy paired with `idleTime`.
 */
export type ReconnectConfig<E> = {
  readonly while?: (error: E) => boolean;
  readonly schedule?: ReconnectScheduleSpec;
};

/**
 * Context passed to stream outcome mappers: resolved actor `input` and picked `key`.
 */
export type StreamContext<I, K> = {
  readonly input: I;
  readonly key: K;
};

type FailureEventType<E, T extends string> =
  T extends FailureTag<E> ? FailureOf<E, T> : Extract<FeedFailure, { readonly _tag: T }>;

/**
 * Stream contract returned by {@link stream}. Bind it inside a definition's `operations` via
 * `.outcomes(...)`.
 */
export type StreamContract<
  I,
  A,
  K,
  E,
  R,
  Del extends "every" | "latest",
  Pos extends string,
  HasCatchUp extends boolean,
> = {
  readonly kind: "stream";
  readonly id: string;
  readonly input: Schema.Codec<I, Values>;
  // FLOW_STATE_ALLOW_UNKNOWN: Schema encoded representation varies by contract output schema.
  readonly output: Schema.Codec<A, unknown>;
  readonly key: ReadonlyArray<string>;
  readonly services: Services;
  readonly delivers: Del;
  readonly position: Option.Option<Pos>;
  readonly outcomes: Del extends "every"
    ? <
        Id extends string = string,
        VF extends string = string,
        F extends NoInfer<VF> | false = false,
      >(
        endings: {
          readonly fills: F;
          readonly value: Ending<A, Id, StreamContext<I, K>, VF>;
          readonly missed: {
            readonly Unproven: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
            readonly Lost: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
            readonly Reset: Ending<Record<never, never>, Id, StreamContext<I, K>, VF>;
          };
          readonly failure: {
            readonly [T in FailureTag<E> | FeedFailure["_tag"]]: Ending<
              FailureEventType<E, T>,
              Id,
              StreamContext<I, K>,
              VF
            >;
          };
        } & (HasCatchUp extends true
          ? { readonly pages?: Ending<ReadonlyArray<A>, Id, StreamContext<I, K>, VF> }
          : { readonly pages?: never }),
      ) => Bound<"stream", R, I, K, Id, never, "reject", A, E, never, Del, Pos, F>
    : <Id extends string = string>(endings: {
        readonly value?: Ending<A, Id, StreamContext<I, K>>;
        readonly failure?: {
          readonly [T in FailureTag<E> | FeedFailure["_tag"]]?:
            | Ending<FailureEventType<E, T>, Id, StreamContext<I, K>>
            | Ignore;
        };
        readonly fills?: never;
        readonly missed?: never;
        readonly pages?: never;
      }) => Bound<"stream", R, I, K, Id, never, "reject", A, E, never, "latest", never, false>;
};

// Reconnect & idleTime must be provided together or omitted together while preserving single-path contextual inference on `while`.
type ReconnectPair<E> = {
  readonly reconnect?: ReconnectConfig<NoInfer<E>>;
  readonly idleTime?: Duration.Input;
} & (
  | {
      // FLOW_STATE_ALLOW_UNKNOWN: presence-only guard so ReconnectConfig<NoInfer<E>> stays the sole inference source for while.
      readonly reconnect: unknown;
      readonly idleTime: Duration.Input;
    }
  | {
      readonly reconnect?: undefined;
      readonly idleTime?: undefined;
    }
);

type StreamFlatConfig<
  In extends SchemaSpec,
  Out extends SchemaSpec,
  Key extends ReadonlyArray<string>,
  S extends Services,
  Del extends "every" | "latest",
  Pos extends string,
  SubE,
  Extra,
> = {
  readonly id: string;
  readonly input: In;
  readonly output: Out;
  readonly key: Key & KeySpec<NoInfer<In>>;
  readonly services: S;
  readonly delivers: Del;
  readonly subscribe: (
    input: SpecType<In>,
    cursor: {
      readonly from:
        | ([Pos] extends [never] ? never : SpecType<Out>[keyof SpecType<Out> & Pos])
        | undefined;
      readonly attempt: number;
    },
  ) => Stream.Stream<
    | SpecType<Out>
    | FeedSignal<[Pos] extends [never] ? never : SpecType<Out>[keyof SpecType<Out> & Pos]>,
    SubE,
    ServiceIds<S>
  >;
} & Extra;

type StreamOverloads = {
  <
    const In extends SchemaSpec,
    const Out extends SchemaSpec,
    const Key extends ReadonlyArray<string>,
    const S extends Services,
    const Pos extends string,
    SubE,
    CatchUpE,
  >(
    config: StreamFlatConfig<
      In,
      Out,
      Key,
      S,
      "every",
      Pos,
      SubE,
      {
        readonly position: Pos & (keyof SpecType<NoInfer<Out>> & string);
        readonly catchUp: (
          input: SpecType<In>,
          cursor: {
            readonly from: SpecType<Out>[keyof SpecType<Out> & Pos] | undefined;
            readonly next: string | undefined;
          },
        ) => Effect.Effect<
          CatchUpResult<SpecType<Out>, SpecType<Out>[keyof SpecType<Out> & Pos]>,
          CatchUpE,
          ServiceIds<S>
        >;
      } & ReconnectPair<SubE | CatchUpE>
    >,
  ): StreamContract<
    SpecType<In>,
    SpecType<Out>,
    StreamKeyRecord<SpecType<In>, Key>,
    SubE | CatchUpE,
    ServiceIds<S>,
    "every",
    Pos,
    true
  >;
  <
    const In extends SchemaSpec,
    const Out extends SchemaSpec,
    const Key extends ReadonlyArray<string>,
    const S extends Services,
    const Pos extends string = never,
    SubE = never,
  >(
    config: StreamFlatConfig<
      In,
      Out,
      Key,
      S,
      "every",
      Pos,
      SubE,
      {
        readonly position?: Pos & (keyof SpecType<NoInfer<Out>> & string);
        readonly catchUp?: undefined;
      } & ReconnectPair<SubE>
    >,
  ): StreamContract<
    SpecType<In>,
    SpecType<Out>,
    StreamKeyRecord<SpecType<In>, Key>,
    SubE,
    ServiceIds<S>,
    "every",
    Pos,
    false
  >;
  <
    const In extends SchemaSpec,
    const Out extends SchemaSpec,
    const Key extends ReadonlyArray<string>,
    const S extends Services,
    SubE = never,
  >(
    config: StreamFlatConfig<
      In,
      Out,
      Key,
      S,
      "latest",
      never,
      SubE,
      {
        readonly position?: undefined;
        readonly catchUp?: undefined;
      } & ReconnectPair<SubE>
    >,
  ): StreamContract<
    SpecType<In>,
    SpecType<Out>,
    StreamKeyRecord<SpecType<In>, Key>,
    SubE,
    ServiceIds<S>,
    "latest",
    never,
    false
  >;
};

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
 * Declares a reactive stream contract (`"every"` event log or `"latest"` coalesced value).
 *
 * **When to use**
 *
 * Bind inside a definition's `operations` using `.outcomes(...)` and place in active states via
 * `O.x.subscribe(...)` or `O.x.subscribe.each(...)`.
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
