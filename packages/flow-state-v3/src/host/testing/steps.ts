import { Data, Option, Predicate, Result, Schema, type Duration } from "effect";
import type { ReactElement } from "react";
import { intakeWithCause, readShallowFields } from "../../core/intake.ts";
import type { StorageReason } from "../../core/catalog.ts";
import { type Finding, invalid, refuseWithCause } from "../../error.ts";
import type { MutationKind } from "./mutations.ts";
import type { Values } from "../../core/compiled.ts";
import type { ActorId, Wiring } from "../../core/world.ts";
import type { AnyDefinition, Envelope } from "../../definition.ts";
import type { EventOf, Parts } from "../../derive.ts";
import type { AnyServer } from "./fake.ts";
import { builder, entry } from "../../entry.ts";
import type { Trace } from "../trace-record.ts";
import type { Subject } from "./run.ts";

/**
 * Where a wire word acts on a call: before the server's handler runs, or after it, on its answer.
 */
export type At = "request" | "response";

/**
 * Where a call, write, load or trace event came from: its tab's name and which open of that tab it
 * is, counted from 1. A reload is the same tab's next open.
 */
export type TabOpen = { readonly name: string; readonly open: number };

// A tab's identity: two values of one name are two tabs, which a run refuses.
class TabValue {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  toString() {
    return this.name;
  }
}

/**
 * A page of a Story, declared by its name: `const second = Tab("second")`. The root chain runs in
 * the default tab, `main`, which no declaration names.
 */
export type Tab = TabValue;

/**
 * Declares a tab of a Story by its name.
 *
 * **When to use**
 *
 * Once per extra page a Story opens, as a constant beside the Story: `openTab(second, build)`
 * opens it, `inTab(second, build)` acts on it again, and the page words take it.
 *
 * **Gotchas**
 *
 * - Two Tab values of one name in one Story, or a declared `Tab("main")`, are the script fault
 *   `DuplicateTab`: a tab is its value, and the root chain already is `main`.
 */
export const Tab = builder("Tab", (name: string) => new TabValue(name));

/**
 * Whether a value is a tab, made by `Tab(name)`.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a page word's first argument is a tab or its options.
// RETURN_TYPE: a type guard narrows the argument to a tab.
export const isTab = (value: unknown): value is Tab => value instanceof TabValue;

/**
 * The default tab every Story's root chain runs in.
 */
export const DEFAULT_TAB: Tab = new TabValue("main");

/**
 * What a dying open's held store batches become: `abort` leaves the records as before them, as
 * Safari does; `land` applies them in issue order, as Chrome does. The dead page hears neither.
 */
export type Inflight = "abort" | "land";

/**
 * A storage word: what the run's store does to its next batch (`hold`, `refuse`), to its oldest
 * held batch (`release`, `refuseHeld`), to the next load (`refuseLoad`), or to every live
 * connection (`close`, and `wipe`, which also removes every record).
 */
export type StorageWord =
  | "hold"
  | "refuse"
  | "release"
  | "refuseHeld"
  | "refuseLoad"
  | "close"
  | "wipe";

/**
 * How a fake call's cleanup ends when the call is interrupted: it dies with a defect, or fails
 * with a typed error.
 */
export type Cleanup = "dies" | "fails";

/**
 * One word a `world` step applies, as data: a fake control, a wire word on an endpoint, how an
 * endpoint's next held call cleans up, or a storage word. Made by a server's controls and
 * endpoints and by `Fake.storage`, never by hand.
 */
export type WorldWord = Data.TaggedEnum<{
  control: { server: AnyServer; control: string; input: Values };
  wire: {
    server: AnyServer;
    endpoint: string;
    word: "hold" | "release" | "lose" | "drop" | "never" | "duplicate" | "refuse" | "close";
    at: At;
    times: number;
  };
  late: { server: AnyServer; endpoint: string; after: Duration.Input };
  cleanup: { server: AnyServer; endpoint: string; outcome: Cleanup };
  // `reason` is what a refusal answers with: `refuse`'s own, or the store's for refuseHeld and
  // refuseLoad; the other words read none.
  storage: { word: StorageWord; reason: StorageReason };
  stored: { key: string; text: string };
  mutated: { kind: MutationKind };
  network: { word: "offline" | "online" };
  lockLost: { tab: Tab };
  locksAbsent: {};
}>;

/**
 * A server's control word: what a fake server's control returns, and what a sample's failures and
 * controls take.
 */
export type ControlWord = Data.TaggedEnum.Value<WorldWord, "control">;

/**
 * One deterministic fake stream control or delivery word created by `Fake.stream(...)`.
 */
export type StreamWord = Data.TaggedEnum<{
  streamEmit: { streamId: string; keyText: string; summary: string };
  streamLive: { streamId: string; keyText: string; summary: string };
  streamPing: { streamId: string; keyText: string };
  streamDown: { streamId: string; keyText: string; summary: string };
  streamFail: { streamId: string; keyText: string; summary: string };
  streamClose: { streamId: string; keyText: string };
  streamCatchUpPage: { streamId: string; keyText: string; summary: string };
  streamIgnoreAbort: { streamId: string; keyText: string };
}>;

/**
 * Constructors and matchers for {@link StreamWord}.
 */
export const StreamWord = Data.taggedEnum<StreamWord>();

const STREAM_WORD_TAGS = {
  streamEmit: true,
  streamLive: true,
  streamPing: true,
  streamDown: true,
  streamFail: true,
  streamClose: true,
  streamCatchUpPage: true,
  streamIgnoreAbort: true,
} satisfies Record<StreamWord["_tag"], true>;

/**
 * Whether a world word is a deterministic stream word created by `Fake.stream`.
 */
// RETURN_TYPE: type guard narrows WorldWord | StreamWord cleanly.
export const isStreamWord = (word: WorldWord | StreamWord): word is StreamWord =>
  word._tag in STREAM_WORD_TAGS;

/**
 * Constructors and matchers for {@link WorldWord}.
 */
export const WorldWord = Data.taggedEnum<WorldWord>();

/**
 * One step of a Story, as data, tagged with its step word's name. A chained Story's `steps` is an
 * array of these, and a run takes one back.
 */
export type Step = Data.TaggedEnum<{
  ensure: { actor: ActorId; context: Wiring };
  // A new local actor of the app's machine with this id, from its input and props; no ref names
  // it. A remade one, a machine Story's subject, is made again from its props at each reload.
  create: { machine: string; input: Values; props: Values; remade: boolean };
  // A local actor's props patch, as its handle's setProps sends it.
  props: { actor: ActorId; patch: Values };
  detach: { actor: ActorId };
  send: { actor: ActorId; event: Envelope };
  dispose: { actor: ActorId; how: "dispose" | "forget" };
  disposeRuntime: { forget: boolean };
  world: { words: ReadonlyArray<WorldWord | StreamWord> };
  // `suspended`: the default tab is a page in the background for the duration; absent for a plain
  // advance.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a background window: absent unless the Story writes it
  advance: { duration: Duration.Input; suspended?: true };
  // To an epoch millisecond at or after now.
  advanceTo: { to: number };
  // To the earliest running deadline the address matches.
  advanceNext: { next: DeadlineMatch };
  // Inputs that arrive in order while admission is held, then run in that order: sends, world
  // words and advances only.
  together: { steps: ReadonlyArray<Step> };
  // A machine Story's subject context, replaced as a provider update would.
  setContext: { actor: ActorId; context: Values };
  // A tab's death, then its next open; `lostAcked` is written only when the Story names it.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a dishonest death word: absent unless the Story writes it
  reload: { tab: Tab; reattach: boolean; inflight: Inflight; hide: boolean; lostAcked?: number };
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a dishonest death word: absent unless the Story writes it
  closeTab: { tab: Tab; inflight: Inflight; hide: boolean; lostAcked?: number };
  openTab: { tab: Tab; steps: ReadonlyArray<Step> };
  inTab: { tab: Tab; steps: ReadonlyArray<Step> };
  // A hide or show as a bfcache navigation fires it, with pagehide or pageshow, when persisted.
  hide: { tab: Tab; persisted: boolean };
  show: { tab: Tab; persisted: boolean };
  freeze: { tab: Tab };
  resume: { tab: Tab };
  // `settled`: the operation whose settlement in the step before names the frame; absent for the
  // step's own cut.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a checkpoint at a settlement: absent for a plain checkpoint
  checkpoint: { name: string; settled?: SettledOperation };
  // Captures the tab's Runtime once it is settled or `within` passed on the run's clock, keeping
  // the payload under the label; the Runtime runs on.
  dehydrate: { label: string; within: Duration.Input };
  // Applies a payload: given, held by the run under a label, or a source Story's under its label.
  hydrate: { from: HydrateFrom };
  // The exact emits of an actor since its previous emits step, in order; `""` the root's address.
  emits: {
    actor: ActorId;
    emits: ReadonlyArray<{
      readonly name: string;
      readonly payload: Values;
      readonly address: string;
    }>;
  };
  // Mounts or updates a React element tree in happy-dom over the tab's live Surface.
  render: { component: string; transition: boolean };
}>;

/**
 * Where a hydrate step's payload comes from: given as a value, one the run already holds under a
 * label, or the label a source Story dehydrates, the source run once in this run's world and clock.
 */
export type HydrateFrom = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: a given payload is checked by the Runtime's gate before it is trusted.
  Given: { payload: unknown };
  Held: { label: string };
  Source: { id: string; subject: Subject; steps: ReadonlyArray<Step>; label: string };
}>;

/**
 * Constructors and matchers for {@link HydrateFrom}.
 */
export const HydrateFrom = Data.taggedEnum<HydrateFrom>();

/**
 * What `advance({ next })` matches, as data: each field narrows the match, none matches every
 * running deadline of the default tab.
 */
export type DeadlineMatch = {
  readonly actor: Option.Option<ActorId>;
  readonly schedule: Option.Option<string>;
  readonly timer: Option.Option<string>;
  readonly tab: Option.Option<Tab>;
};

/**
 * A write operation a checkpoint names by its settlement: its machine and its name.
 */
export type SettledOperation = { readonly machine: string; readonly operation: string };

type PropsPatch<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Props"]]?: Parts<D>["Props"][K];
};

type StepEmitOf<D extends AnyDefinition> = {
  readonly [K in keyof Parts<D>["Emits"] & string]: {
    readonly name: K;
    readonly payload: Schema.Struct<Parts<D>["Emits"][K]>["Type"];
    readonly address: string;
  };
}[keyof Parts<D>["Emits"] & string];

type FlatEvent<Ev> = Ev extends unknown ? { readonly [K in keyof Ev]: Ev[K] } : never;

type StepOfDef<D extends AnyDefinition> =
  | {
      readonly _tag: "ensure";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly context: Wiring;
    }
  | {
      readonly _tag: "create";
      readonly machine: D["id"];
      readonly input: Parts<D>["Input"];
      readonly props: PropsPatch<D>;
      readonly remade: boolean;
    }
  | {
      readonly _tag: "props";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly patch: PropsPatch<D>;
    }
  | {
      readonly _tag: "detach";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
    }
  | {
      readonly _tag: "send";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly event: FlatEvent<EventOf<D>>;
    }
  | {
      readonly _tag: "dispose";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly how: "dispose" | "forget";
    }
  | {
      readonly _tag: "emits";
      readonly actor: { readonly machine: D["id"]; readonly name: string };
      readonly emits: ReadonlyArray<StepEmitOf<D>>;
    }
  | Extract<
      Step,
      {
        readonly _tag:
          | "disposeRuntime"
          | "world"
          | "advance"
          | "advanceTo"
          | "advanceNext"
          | "together"
          | "setContext"
          | "reload"
          | "closeTab"
          | "openTab"
          | "inTab"
          | "hide"
          | "show"
          | "freeze"
          | "resume"
          | "checkpoint"
          | "render";
      }
    >;

/**
 * A step of one app's run: actor steps narrow `actor.machine`, `create`, `props`, `send`, and
 * `emits` to the app's definitions `Ds`; over an erased app it stays {@link Step}.
 */
export type StepOf<Ds extends AnyDefinition> = Parts<Ds>["Tree"] extends
  | readonly []
  | readonly [unknown, ...ReadonlyArray<unknown>]
  ? Ds extends AnyDefinition
    ? StepOfDef<Ds>
    : never
  : Step;

/**
 * Constructors and matchers for every {@link Step}, actor steps included: Flow's own tooling builds
 * steps from refs its app already checked.
 */
export const StepData = Data.taggedEnum<Step>();

const ReloadStepSchema = Schema.Struct({
  reattach: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  inflight: Schema.optionalKey(Schema.UndefinedOr(Schema.Literals(["abort", "land"]))),
  hide: Schema.optionalKey(Schema.UndefinedOr(Schema.Boolean)),
  lostAcked: Schema.optionalKey(Schema.UndefinedOr(Schema.Number)),
});

const reloadStepOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: own options read once before narrowing without cloning Tab instances.
  given: unknown,
) => {
  const read = readShallowFields(given, ["reload"]);

  if (Result.isFailure(read)) return refuseWithCause([read.failure.finding], read.failure.thrown);

  const entries = read.success;
  const rawTab = entries.get("tab");
  const validTab = rawTab === undefined || isTab(rawTab);

  const rest = Object.fromEntries(Array.from(entries.entries()).filter(([key]) => key !== "tab"));

  const parsed = intakeWithCause(ReloadStepSchema, rest, ["reload"], "configuration");

  const tabFindings: ReadonlyArray<Finding> = validTab
    ? []
    : [invalid(["reload", "tab"], "WrongKind", { about: "configuration" })];

  if (Result.isFailure(parsed)) {
    const [first, ...more] = [...tabFindings, ...parsed.failure.findings];

    return refuseWithCause(
      first !== undefined ? [first, ...more] : parsed.failure.findings,
      parsed.failure.thrown,
    );
  }

  const firstTab = tabFindings[0];

  if (firstTab !== undefined)
    return refuseWithCause([firstTab, ...tabFindings.slice(1)], Option.none());

  const safe = parsed.success.value;

  const base = {
    tab: validTab && rawTab !== undefined ? rawTab : DEFAULT_TAB,
    reattach: safe.reattach ?? true,
    inflight: safe.inflight ?? "abort",
    hide: safe.hide ?? true,
  };

  return safe.lostAcked === undefined
    ? StepData.reload(base)
    : StepData.reload({ ...base, lostAcked: safe.lostAcked });
};

/**
 * Options for {@link Story.render} steps: pass `{ transition: true }` to schedule the render
 * inside React `startTransition` rather than committing synchronously.
 */
export type RenderOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted transition defaults to synchronous commit
  readonly transition?: true;
};

const RenderStepSchema = Schema.Struct({
  transition: Schema.optionalKey(Schema.Literal(true)),
});

const renderElements = new WeakMap<Step, ReactElement>();

// FLOW_STATE_ALLOW_UNKNOWN: extracts a human component label from React element.type without relying on private symbols.
const namedProperty = (target: unknown, key: string) =>
  Predicate.isObject(target) &&
  Predicate.hasProperty(target, key) &&
  Predicate.isString(target[key]) &&
  target[key] !== ""
    ? Option.some(target[key])
    : Option.none<string>();

// FLOW_STATE_ALLOW_UNKNOWN: inspects React element.type across function, symbol, memo/forwardRef objects, and tag strings.
const elementComponentName = (element: ReactElement) => {
  const type: unknown = element.type;

  if (Predicate.isString(type)) return type;

  if (Predicate.isSymbol(type)) return type.description ?? "Symbol";

  if (Predicate.isFunction(type)) {
    return Option.getOrElse(
      Option.orElse(namedProperty(type, "displayName"), () => namedProperty(type, "name")),
      () => "Component",
    );
  }

  if (Predicate.isObject(type)) {
    const display = namedProperty(type, "displayName");

    if (Option.isSome(display)) return display.value;

    if (Predicate.hasProperty(type, "render") && Predicate.isFunction(type.render))
      return Option.getOrElse(namedProperty(type.render, "name"), () => "Component");
  }

  return "Element";
};

const REACT_ELEMENT_TYPE = Symbol.for("react.element");
const REACT_TRANSITIONAL_ELEMENT_TYPE = Symbol.for("react.transitional.element");

// FLOW_STATE_ALLOW_UNKNOWN: validates React element $$typeof symbols without importing react at runtime.
// RETURN_TYPE: type guard narrows validated React elements at the render step boundary.
const isReactElement = (value: unknown): value is ReactElement =>
  !Array.isArray(value) &&
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, "$$typeof") &&
  (value.$$typeof === REACT_ELEMENT_TYPE || value.$$typeof === REACT_TRANSITIONAL_ELEMENT_TYPE);

/**
 * Builds a pure {@link Step} descriptor for a Story `render` step and retains the live
 * `ReactElement` out-of-band in memory for runner execution.
 */
export const renderStepOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: validates React element at boundary before storing live element.
  element: unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: validates optional transition flag through Schema intake.
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted option defaults to synchronous commit
  options?: unknown,
) => {
  if (!isReactElement(element))
    return refuseWithCause(
      [invalid(["render"], "WrongKind", { about: "configuration" })],
      Option.none(),
    );

  let transition = false;

  if (options !== undefined) {
    const read = readShallowFields(options, ["render"]);

    if (Result.isFailure(read)) return refuseWithCause([read.failure.finding], read.failure.thrown);

    const parsed = intakeWithCause(
      RenderStepSchema,
      Object.fromEntries(read.success.entries()),
      ["render"],
      "configuration",
    );

    if (Result.isFailure(parsed))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    transition = parsed.success.value.transition === true;
  }

  const built = StepData.render({ component: elementComponentName(element), transition });

  renderElements.set(built, element);

  return built;
};

/**
 * Returns the live `ReactElement` registered for a `render` step created in this process.
 */
export const renderElementOf = (step: Step) =>
  renderElements.get(step) ?? scriptFault("render step has no ReactElement to mount");

/**
 * The step words a script writes by hand, with the matchers for {@link Step}.
 *
 * **Details**
 *
 * An actor's steps (ensure, detach, send, dispose) are written with the Story's own words, which
 * take only its app's refs and each ref's own events; a hand-written actor step would name any
 * machine and any envelope.
 */
export const Step = {
  disposeRuntime: entry("Step.disposeRuntime", StepData.disposeRuntime),
  world: entry("Step.world", StepData.world),
  advance: entry("Step.advance", StepData.advance),
  reload: entry(
    "Step.reload",
    (
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Story's reload word: an omitted option takes its default
      options: Partial<Omit<Extract<Step, { readonly _tag: "reload" }>, "_tag">> = {},
    ) => reloadStepOf(options),
  ),
  hide: entry(
    "Step.hide",
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain hide
    (tab: Tab = DEFAULT_TAB, transition: PageTransition = { persisted: false }) =>
      StepData.hide({ tab, persisted: persistedOf(transition) }),
  ),
  show: entry(
    "Step.show",
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain show
    (tab: Tab = DEFAULT_TAB, transition: PageTransition = { persisted: false }) =>
      StepData.show({ tab, persisted: persistedOf(transition) }),
  ),
  checkpoint: entry("Step.checkpoint", StepData.checkpoint),
  $is: entry("Step.$is", StepData.$is),
  $match: entry("Step.$match", StepData.$match),
};

/**
 * How a Story's `hide` or `show` reaches the page: `persisted`, named after
 * `PageTransitionEvent.persisted`, says the page enters or leaves the back-forward cache.
 *
 * **When to use**
 *
 * To drive what a bfcache navigation does: `hide({ persisted: true })` fires the hidden listeners
 * and then pagehide, which interrupts the calls on the wire; `show({ persisted: true })` fires
 * pageshow, which resumes what pagehide parked.
 *
 * **Details**
 *
 * A plain `hide()` or `show()` changes visibility only: no pagehide or pageshow is heard.
 *
 * @example
 * ```ts
 * story.hide({ persisted: true }).show({ persisted: true })
 * ```
 */
export type PageTransition = { readonly persisted: boolean };

/**
 * Whether a page transition a Story word was handed is persisted: only `persisted: true` is.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a transition as a caller handed it, read before it is trusted.
export const persistedOf = (transition: unknown) =>
  Predicate.hasProperty(transition, "persisted") && transition.persisted === true;

/**
 * A run's fault of its script, not of the app: it rejects `run()` before any verdict.
 */
export class StoryScriptFault extends Data.TaggedError("StoryScriptFault")<{
  readonly problem: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly trace: Option.Option<Trace>;
}> {
  override get message() {
    return this.problem;
  }
}

/**
 * Why a Story word cannot act now: R25's reasons, the tab table's among them.
 */
export type InvalidCommandReason =
  | "ActorAbsent"
  | "AlreadyEntered"
  | "NotEntered"
  | "NothingHeld"
  | "NoDeadline"
  | "NoConnection"
  | "RuntimeDisposed"
  | "TabOpen"
  | "TabClosed"
  | "TabNotOpen"
  | "AlreadyHidden"
  | "AlreadyShown"
  | "NotHidden"
  | "AlreadyFrozen"
  | "NotFrozen"
  | "TabFrozen"
  | "DuplicateTab"
  | "NotHolder";

/**
 * Why a fake broke: no route, an input its fields reject, a throw, a stream no placement opened, or
 * a handler answering with a connection error.
 */
export type FakeErrorReason =
  | "NoRoute"
  | "InvalidInput"
  | "Crashed"
  | "UnplacedStream"
  | "InvalidRefusal";

/**
 * Where a run stood when a named Story error rejected it: the step, the world's time and the trace
 * so far, each absent before the run reached it.
 */
type Where = {
  readonly problem: string;
  readonly step: Option.Option<number>;
  readonly now: Option.Option<number>;
  readonly trace: Option.Option<Trace>;
};

/**
 * A Story word that cannot act now, such as a release with nothing held or a detach with no use.
 */
export class StoryInvalidCommand extends Data.TaggedError("StoryInvalidCommand")<
  Where & { readonly reason: InvalidCommandReason }
> {
  override get message() {
    return this.problem;
  }
}

/**
 * A step names something the run does not have: a machine the app does not run, a server, endpoint
 * or control outside its world, or a settlement its step never reached.
 */
export class SubjectAbsent extends Data.TaggedError("SubjectAbsent")<Where> {
  override get message() {
    return this.problem;
  }
}

/**
 * A read that could name two things, such as a checkpoint at a settlement its step reached twice.
 */
export class AmbiguousRead extends Data.TaggedError("AmbiguousRead")<Where> {
  override get message() {
    return this.problem;
  }
}

/**
 * An advance by a negative, infinite or unparsable duration, or to an instant before now.
 */
export class InvalidDuration extends Data.TaggedError("InvalidDuration")<Where> {
  override get message() {
    return this.problem;
  }
}

/**
 * A broken fake: a route, input, handler, stream or answer the fake cannot serve.
 */
export class StoryFakeError extends Data.TaggedError("StoryFakeError")<
  Where & { readonly reason: FakeErrorReason }
> {
  override get message() {
    return this.problem;
  }
}

/**
 * Two fixtures provide one service, found before either is built.
 */
export class DuplicateFixture extends Data.TaggedError("DuplicateFixture")<
  Where & { readonly service: string }
> {
  override get message() {
    return this.problem;
  }
}

/**
 * Every error a run's script or fakes reject it with: the script fault and the named Story errors.
 */
export type StoryFault =
  | StoryScriptFault
  | StoryInvalidCommand
  | SubjectAbsent
  | AmbiguousRead
  | InvalidDuration
  | StoryFakeError
  | DuplicateFixture;

/**
 * Whether a thrown value is a fault of a run's script or fakes, never of its app.
 */
// FLOW_STATE_ALLOW_UNKNOWN: whatever a run threw.
// RETURN_TYPE: a type guard narrows the thrown value.
export const isStoryFault = (thrown: unknown): thrown is StoryFault =>
  thrown instanceof StoryScriptFault ||
  thrown instanceof StoryInvalidCommand ||
  thrown instanceof SubjectAbsent ||
  thrown instanceof AmbiguousRead ||
  thrown instanceof InvalidDuration ||
  thrown instanceof StoryFakeError ||
  thrown instanceof DuplicateFixture;

const nowhere = { step: Option.none(), now: Option.none(), trace: Option.none() };

/**
 * A fault placed where the run stood: its step, the world's time and the trace so far; one
 * already placed keeps its place.
 */
// RETURN_TYPE: the same fault family, placed.
export const placed = (
  fault: StoryFault,
  where: { readonly step: number; readonly now: number; readonly trace: () => Trace },
): StoryFault => {
  if (Option.isSome(fault.trace)) return fault;

  const at = {
    problem: fault.problem,
    step: Option.some(where.step),
    now: Option.some(where.now),
    trace: Option.some(where.trace()),
  };

  if (fault instanceof StoryInvalidCommand)
    return new StoryInvalidCommand({ ...at, reason: fault.reason });

  if (fault instanceof StoryFakeError) return new StoryFakeError({ ...at, reason: fault.reason });

  if (fault instanceof DuplicateFixture)
    return new DuplicateFixture({ ...at, service: fault.service });

  if (fault instanceof SubjectAbsent) return new SubjectAbsent(at);

  if (fault instanceof AmbiguousRead) return new AmbiguousRead(at);

  if (fault instanceof InvalidDuration) return new InvalidDuration(at);

  return new StoryScriptFault(at);
};

/**
 * Stops a run on a Story word that cannot act now, with StoryInvalidCommand.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const invalidCommand = (reason: InvalidCommandReason, problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new StoryInvalidCommand({ problem, reason, ...nowhere });
};

/**
 * Stops a run on a broken fake, with StoryFakeError.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const fakeFault = (reason: FakeErrorReason, problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new StoryFakeError({ problem, reason, ...nowhere });
};

/**
 * Stops a run on a step that names something the run does not have.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const subjectAbsent = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new SubjectAbsent({ problem, ...nowhere });
};

/**
 * Stops a run on a read that names two things.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const ambiguousRead = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new AmbiguousRead({ problem, ...nowhere });
};

/**
 * Stops a run on an invalid time.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const invalidDuration = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new InvalidDuration({ problem, ...nowhere });
};

/**
 * Stops a run whose fixtures provide one service twice, before either is built.
 */
// RETURN_TYPE: never, so callers can invoke it inside any expression branch.
export const duplicateFixture = (service: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a named Story error ends the run at once and rejects run()
  throw new DuplicateFixture({ problem: `two fixtures provide ${service}`, service, ...nowhere });
};

/**
 * Stops a run on a fault of its script.
 */
// RETURN_TYPE: never, so callers can invoke `scriptFault` directly inside any expression branch.
export const scriptFault = (problem: string): never => {
  // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a script fault ends the run at once and rejects run(); it is never an app outcome
  throw new StoryScriptFault({
    problem,
    step: Option.none(),
    now: Option.none(),
    trace: Option.none(),
  });
};
