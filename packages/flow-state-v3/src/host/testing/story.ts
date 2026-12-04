import { processKey } from "../redact.ts";
import { type Duration, Effect, type Layer, Option, Predicate, Result } from "effect";
import type { ReactElement } from "react";
import { readShallowFields } from "../../core/intake.ts";
import { defect } from "../../core/defect.ts";
import type { AnyDefinition, Machine } from "../../definition.ts";
import type { EventOf, Parts } from "../../derive.ts";
import type { EmitEntryOf } from "../../emit-types.ts";
import type { Values } from "../../core/compiled.ts";
import { flowError, flowErrorOf, foreignActorRef, invalid, raise } from "../../error.ts";
import { isMade } from "../../made.ts";
import { type RuleIdsOfMachine, ruleIdOfToken, type RuleToken } from "../../rules.ts";
import {
  actorIdOf,
  type ActorRef,
  type App,
  configOf,
  type DefsOf,
  eagerMachines,
  lazyEntriesOf,
  type MachineOf,
  type RuntimeSetup,
} from "../runtime.ts";
import type { FakeWorld } from "./fake.ts";
import type { Envelope } from "../hydration-envelope.ts";
import { nameLazy, storyMachinesOf } from "./named.ts";
import {
  attempt,
  attemptDraining,
  type Reload,
  type RuleSwitch,
  run,
  runForked,
  runDrainingOver,
  type RunFault,
  startRun,
  type Cut,
  type StoryRun,
  type Subject,
} from "./run.ts";
import {
  type DeadlineMatch,
  DEFAULT_TAB,
  HydrateFrom,
  type Inflight,
  isTab,
  type PageTransition,
  persistedOf,
  type RenderOptions,
  renderStepOf,
  scriptFault,
  type SettledOperation,
  sourceHydrateOf,
  Step,
  StepData,
  type StreamWord,
  type Tab,
  type WorldWord,
} from "./steps.ts";
import {
  type Broken,
  type Expect,
  judgeAndRecord,
  passedVerdict,
  type Rule,
  StoryFailed,
  type ToolingRule,
} from "./verdict.ts";
import { overridesBy } from "../wiring.ts";
import { door, entry } from "../../entry.ts";
import { compiledOf } from "../../compiled-of.ts";
import { fragmentStory } from "./fragment-story.ts";
import { machineStory } from "./machine-story.ts";

/**
 * A fixture: a Layer of the app's own services that may require only the run's fake servers.
 */
export type Fixture = Layer.Layer<never, unknown, FakeWorld>;

type Twice<Fx, Seen = never> = Fx extends readonly [infer H extends Fixture, ...infer Rest]
  ? [Extract<Layer.Success<H>, Seen>] extends [never]
    ? Twice<Rest, Seen | Layer.Success<H>>
    : Extract<Layer.Success<H>, Seen>
  : never;

/**
 * `unknown` when the fixtures provide every service `R` lists, each once; otherwise a type that
 * names what is missing or doubled, so `Story.app` is a type error.
 */
export type Covering<R, Fx extends ReadonlyArray<Fixture>> = [
  Exclude<R, Layer.Success<Fx[number]>>,
] extends [never]
  ? [Twice<Fx>] extends [never]
    ? unknown
    : { readonly "two fixtures of": Twice<Fx> }
  : { readonly "no fixture for": Exclude<R, Layer.Success<Fx[number]>> };

/**
 * A checkpoint name a Story does not hold yet.
 */
export type NewName<N extends string, Names extends string> = string extends N
  ? never
  : N extends Names
    ? never
    : unknown;

/**
 * The key of a Story's brand, which holds the id of the app it runs: how a config's files are
 * searched for Stories.
 */
export const StoryId = "~flow-state/Story";

/**
 * The key of what a Story runs: its setup's configuration, fixtures and first world words, which a
 * generated run reuses.
 */
export const SubjectId = "~flow-state/Subject";

/**
 * What every Story is, whatever its words: its id, its subject, its steps, and its run, over its
 * own steps or another array of them. The helpers that run, sweep and judge Stories take it.
 */
export type Scripted<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  C = Cut<Ds>,
> = {
  readonly [StoryId]: string;
  readonly [SubjectId]: Subject;
  readonly id: string;
  readonly steps: Steps<Names>;
  readonly run: {
    (): Promise<StoryRun<Names, Ds, C>>;
    <N extends string>(options: { readonly steps: Steps<N> }): Promise<StoryRun<N, Ds, C>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<StoryRun<N, Ds, C>>;
  };
};

/**
 * The words of one tab's actors, and the reads, which a scope and the root chain share: each
 * returns the same kind of chain with one more step.
 */
type ActorWords<Self, Ds extends AnyDefinition> = {
  readonly ensure: <D extends Ds>(ref: ActorRef<D>) => Self;
  readonly create: <D extends Ds>(
    machine: Machine<D>,
    options: { readonly input: Parts<D>["Input"] },
  ) => Self;
  readonly detach: <D extends Ds>(ref: ActorRef<D>) => Self;
  readonly send: <D extends Ds>(ref: ActorRef<D>, event: EventOf<D>) => Self;
  readonly dispose: <D extends Ds>(
    ref: ActorRef<D>,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted option takes its default
    options?: { readonly how?: "forget" },
  ) => Self;
  // A method, so two Stories of one app compare without expanding every emit entry.
  emits<D extends Ds>(ref: ActorRef<D>, emits: ReadonlyArray<EmitEntryOf<D>>): Self;
};

/**
 * The steps `openTab(tab, build)` and `inTab(tab, build)` run on one tab: its actors' words and
 * the reads `checkpoint` and `emits`. A scope has no page, world or clock word and opens or enters
 * no other tab.
 */
// oxlint-disable-next-line typescript/consistent-type-definitions -- an interface, so the scope's own words can return it
export interface TabScope<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
> extends ActorWords<TabScope<Names, Ds>, Ds> {
  readonly steps: ReadonlyArray<Step>;
  readonly checkpoint: <N extends string>(name: N) => TabScope<Names | N, Ds>;
  render(element: ReactElement): TabScope<Names, Ds>;
  render(element: ReactElement, options: RenderOptions): TabScope<Names, Ds>;
}

// A hide or show that changes visibility only.
const PLAIN: PageTransition = { persisted: false };

/**
 * What a tab's death takes: `inflight`, the fate of the open's held store batches (`abort` by
 * default); `hide: false` for a crash that hears no pagehide; `lostAcked`, how many of the open's
 * last landed batches the store loses after acknowledging them.
 */
export type Death = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
  readonly inflight?: Inflight;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
  readonly hide?: boolean;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a dishonest store loses nothing unless the Story says so
  readonly lostAcked?: number;
};

/**
 * A rule identifier accepted by Story `.rules(...)`: either a typed `RuleToken` or a switchable
 * tooling rule (`"UnusedWireRule" | "CleanupLeft" | "PromisePending" | "PublicationDrift"`).
 */
export type StoryRuleId<Ids extends string = string> =
  | RuleToken<Ids>
  | Exclude<ToolingRule, "RuleThrew" | "TerminalLeft">;

/**
 * Expected failure filter accepted in Story `.rules({ expectBroken })`: either a bare rule token or
 * a narrowed record matching step, actor, or predicate.
 */
export type StoryExpect<Ids extends string = string> =
  | StoryRuleId<Ids>
  | {
      readonly rule: StoryRuleId<Ids>;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted step matches breaks at any step
      readonly step?: number;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted actor matches breaks on any actor
      readonly actor?: ActorRef;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted where accepts all matching breaks
      readonly where?: (b: Broken) => boolean;
    };

/**
 * Options accepted by Story `.rules(...)` on `Story`, `MachineStory`, and `FragmentStory`.
 */
export type StoryRulesOptions<Ids extends string = string> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted expectBroken keeps expectations empty
  readonly expectBroken?: ReadonlyArray<StoryExpect<Ids>>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted off leaves all rules active
  readonly off?: "all" | ReadonlyArray<StoryRuleId<Ids>>;
};

/**
 * All rule identifier tokens declared across an `App`'s machines and placed fragments.
 */
export type RuleIdsOfApp<A extends App> = string extends keyof A["machines"]
  ? never
  : {
      readonly [K in keyof A["machines"]]: RuleIdsOfMachine<MachineOf<A["machines"][K]>>;
    }[keyof A["machines"]];

const storySwitches = new WeakMap<Pick<Scripted<string>, "id" | typeof SubjectId>, RuleSwitch>();

/**
 * Records the compiled verdict {@link RuleSwitch} for a constructed Story so `forkReloads` judges
 * the own Story run as authored while dropping `expectBroken` from reload forks.
 */
export const registerStorySwitch = (
  story: Pick<Scripted<string>, "id" | typeof SubjectId>,
  sw: RuleSwitch,
) => {
  storySwitches.set(story, sw);

  return story;
};

/**
 * Retrieves the verdict {@link RuleSwitch} recorded on a constructed Story, defaulting to its
 * subject's `off` settings with no expected breaks.
 */
export const switchOfStory = (story: Pick<Scripted<string>, "id" | typeof SubjectId>) =>
  storySwitches.get(story) ?? {
    expectBroken: [],
    off: story[SubjectId].off.ids,
    allOff: story[SubjectId].off.all,
  };

const TOOLING_SWITCHABLE: ReadonlySet<string> = new Set([
  "UnusedWireRule",
  "CleanupLeft",
  "PromisePending",
  "PublicationDrift",
]);

const EXPECT_KEYS: ReadonlySet<string> = new Set(["rule", "step", "actor", "where"]);

const unwrapStoryRuleId = (
  // FLOW_STATE_ALLOW_UNKNOWN: inspects runtime RuleToken or tooling rule name passed to Story.rules.
  ref: unknown,
  field: string,
) => {
  if (Predicate.isString(ref)) {
    if (TOOLING_SWITCHABLE.has(ref)) return ref;

    return scriptFault(
      `${field}: "${ref}" is not an allowed rule token or switchable tooling rule`,
    );
  }

  return Option.getOrElse(ruleIdOfToken(ref), () =>
    scriptFault(`${field}: expected a rule token or switchable tooling rule`),
  );
};

const validateExpectRecord = (record: Readonly<Record<string, unknown>>) => {
  for (const key of Object.keys(record)) {
    if (!EXPECT_KEYS.has(key)) {
      scriptFault(`rules.expectBroken: unknown field "${key}"`);
    }
  }
};

const validateExpectStep = (
  // FLOW_STATE_ALLOW_UNKNOWN: inspects untrusted step field on StoryExpect entry.
  step: unknown,
) => {
  if (step === undefined) return;

  if (!Predicate.isNumber(step) || !Number.isInteger(step) || step < 0) {
    scriptFault("rules.expectBroken.step must be a non-negative integer");
  }
};

const validateExpectActorAndWhere = (
  // FLOW_STATE_ALLOW_UNKNOWN: inspects untrusted actor field on StoryExpect entry.
  actor: unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: inspects untrusted where predicate on StoryExpect entry.
  where: unknown,
) => {
  if (actor !== undefined && !isMade("ref")(actor)) {
    scriptFault("rules.expectBroken.actor must be an ActorRef");
  }

  if (where !== undefined && !Predicate.isFunction(where)) {
    scriptFault("rules.expectBroken.where must be a function");
  }
};

const parseStoryExpectEntry = (
  // FLOW_STATE_ALLOW_UNKNOWN: inspects untrusted StoryExpect entry passed to Story.rules.
  entry: unknown,
) => {
  if (Predicate.isString(entry) || Option.isSome(ruleIdOfToken(entry))) {
    return { rule: unwrapStoryRuleId(entry, "expectBroken") };
  }

  if (!Predicate.isObject(entry) || Array.isArray(entry)) {
    return scriptFault("rules.expectBroken entry must be a rule token or { rule, ... } object");
  }

  const record: Partial<{
    readonly rule: unknown;
    readonly step: number;
    readonly actor: ActorRef;
    readonly where: (b: Broken) => boolean;
  }> &
    Readonly<Record<string, unknown>> = entry;

  validateExpectRecord(record);

  const rule = unwrapStoryRuleId(record.rule, "expectBroken.rule");

  validateExpectStep(record.step);
  validateExpectActorAndWhere(record.actor, record.where);

  const base: Expect = { rule };
  const withStep: Expect = record.step === undefined ? base : { ...base, step: record.step };

  const withActor: Expect =
    record.actor === undefined ? withStep : { ...withStep, actor: record.actor };

  return record.where === undefined ? withActor : { ...withActor, where: record.where };
};

const validateRuleOptions = (options: StoryRulesOptions) => {
  if (!Predicate.isObject(options) || Array.isArray(options)) {
    scriptFault("rules options must be an object");
  }

  for (const key of Object.keys(options)) {
    if (key !== "expectBroken" && key !== "off") {
      scriptFault(`rules: unknown field "${key}"`);
    }
  }

  if (options.expectBroken !== undefined && !Array.isArray(options.expectBroken)) {
    scriptFault("rules.expectBroken must be an array");
  }
};

const resolveOffSwitch = (
  currentOff: ReadonlyArray<string>,
  currentAllOff: boolean,
  offOption: StoryRulesOptions["off"],
) => {
  if (offOption === "all") {
    return { nextOff: [...currentOff], nextAllOff: true };
  }

  const nextOff = [...currentOff];

  if (offOption === undefined) {
    return { nextOff, nextAllOff: currentAllOff };
  }

  if (!Array.isArray(offOption)) {
    return scriptFault('rules.off must be "all" or an array');
  }

  for (const ref of offOption) nextOff.push(unwrapStoryRuleId(ref, "off"));

  return { nextOff, nextAllOff: currentAllOff };
};

const assertNoRuleSwitchOverlap = (
  expectBroken: ReadonlyArray<Expect>,
  offSet: ReadonlySet<string>,
  allOff: boolean,
) => {
  if (allOff && expectBroken.length > 0) {
    scriptFault('rules: cannot use off: "all" together with expectBroken');
  }

  for (const exp of expectBroken) {
    if (offSet.has(exp.rule)) {
      scriptFault(`rules: "${exp.rule}" cannot appear in both expectBroken and off`);
    }
  }
};

/**
 * Validates and merges a Story `.rules(options)` call with existing switch state, rejecting
 * unknown keys or overlapping rules between `expectBroken` and `off`.
 */
export const mergeStoryRules = (current: RuleSwitch, options: StoryRulesOptions) => {
  validateRuleOptions(options);

  const incomingExpect = (options.expectBroken ?? []).map(parseStoryExpectEntry);
  const { nextOff, nextAllOff } = resolveOffSwitch(current.off, current.allOff, options.off);
  const nextExpect = [...current.expectBroken, ...incomingExpect];
  const offSet = new Set(nextOff);

  assertNoRuleSwitchOverlap(nextExpect, offSet, nextAllOff);

  return {
    expectBroken: nextExpect,
    off: [...offSet],
    allOff: nextAllOff,
  };
};

/**
 * What `advance({ next })` matches: the earliest running deadline of an actor, a schedule or timer
 * by name, or a tab, each field narrowing the match.
 *
 * **Gotchas**
 *
 * - Not built yet: passing `key` (`advance({ next: { key } })`) throws a defect.
 */
export type DeadlineAddress<Ds extends AnyDefinition = AnyDefinition> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's address: each field narrows the match
  readonly actor?: ActorRef<Ds>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's address: each field narrows the match
  readonly schedule?: ScheduleNameOf<Ds>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's address: each field narrows the match
  readonly timer?: string;
  /**
   * Not built yet: passing `key` to `advance({ next })` throws a defect.
   */
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's address: each field narrows the match
  readonly key?: Values;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's address: each field narrows the match
  readonly tab?: Tab;
};

/**
 * The schedule names the definitions declare.
 */
export type ScheduleNameOf<Ds extends AnyDefinition> = Ds extends AnyDefinition
  ? keyof Parts<Ds>["Schedules"] & string
  : never;

/**
 * The write operation handles (`O.x`) the definitions declare, which a checkpoint at a settlement
 * names.
 */
export type SettledHandle<Ds extends AnyDefinition> = Ds extends { readonly O: infer O }
  ? Extract<O[keyof O], { readonly commit: unknown }>
  : never;

/**
 * What a checkpoint takes beside its name: `at: { settled: O.x }` names the frame of the
 * publication that applied that operation's settlement in the step before.
 */
export type CheckpointAt<Ds extends AnyDefinition> = {
  readonly at: { readonly settled: SettledHandle<Ds> };
};

/**
 * The inputs of one `together` step: sends, control words and time, which arrive in order while
 * admission is held, then run in that order.
 */
export type Together<Ds extends AnyDefinition = AnyDefinition> = {
  readonly steps: ReadonlyArray<Step>;
  readonly send: <D extends Ds>(ref: ActorRef<D>, event: EventOf<D>) => Together<Ds>;
  readonly world: (...words: ReadonlyArray<WorldWord>) => Together<Ds>;
  readonly advance: (duration: Duration.Input) => Together<Ds>;
};

/**
 * How a Story moves time: by a duration, to an instant, to the next running deadline an address
 * matches, or by a duration with the default tab's page in the background.
 *
 * **Gotchas**
 *
 * - Not built yet: `advance({ next: { key } })` throws a defect.
 */
export type Advance<Self, Ds extends AnyDefinition> = {
  (duration: Duration.Input): Self;
  (duration: Duration.Input, options: { readonly suspended: true }): Self;
  (target: { readonly to: number }): Self;
  (target: { readonly next: DeadlineAddress<Ds> }): Self;
};

/**
 * What a Story's `hydrate` takes: a payload of an app whose definitions the Story runs, or a source
 * Story whose `dehydrate` stores the payload under the label the step names.
 */
export type HydrationSource<Ds extends AnyDefinition = AnyDefinition> =
  | HydrationOf<Ds>
  | { readonly id: string; readonly steps: ReadonlyArray<Step>; readonly [SubjectId]: Subject };

// Where a hydrate word's payload comes from: a held label, a source Story, or a given payload.
// RETURN_TYPE: each source is one HydrateFrom.
const hydrateFrom = (source: HydrationSource | string, label: string): HydrateFrom => {
  if (Predicate.isString(source)) return HydrateFrom.Held({ label: source });

  if ("steps" in source) return sourceHydrateOf(source.id, source[SubjectId], source.steps, label);

  return HydrateFrom.Given({ payload: source });
};

/**
 * A payload of an app that runs these definitions: `Hydration`'s phantom, which a payload a run
 * stored carries too.
 */
export type HydrationOf<Ds extends AnyDefinition = AnyDefinition> = Envelope & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom type: it carries the definitions' type and holds no value
  readonly "~hydration"?: Ds;
};

/**
 * A scripted run of an app over fakes: inert data until `run()`. Each step word returns a new
 * Story with one more step; `Names` are its checkpoints' names.
 */
// oxlint-disable-next-line typescript/consistent-type-definitions -- an interface, so the Story's own words can return it
export interface Story<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
  RuleIds extends string = never,
> extends ActorWords<Story<Names, Ds, RuleIds>, Ds> {
  readonly [StoryId]: string;
  readonly [SubjectId]: Subject;
  readonly id: string;
  readonly steps: Steps<Names>;
  readonly rules: (options: StoryRulesOptions<RuleIds>) => Story<Names, Ds, RuleIds>;
  readonly disposeRuntime: (
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Runtime's public option: an omitted option keeps saved data
    options?: { readonly forget?: true },
  ) => Story<Names, Ds, RuleIds>;
  readonly world: (...words: ReadonlyArray<WorldWord | StreamWord>) => Story<Names, Ds, RuleIds>;
  // Methods, so a Story of one app is still a Story of any app where these are not called.
  advance(duration: Duration.Input): Story<Names, Ds, RuleIds>;
  advance(
    duration: Duration.Input,
    options: { readonly suspended: true },
  ): Story<Names, Ds, RuleIds>;
  advance(target: { readonly to: number }): Story<Names, Ds, RuleIds>;
  advance(target: { readonly next: DeadlineAddress<Ds> }): Story<Names, Ds, RuleIds>;
  together(build: (inputs: Together<Ds>) => Together<Ds>): Story<Names, Ds, RuleIds>;
  // The default tab's reload with options, or a tab's.
  readonly reload: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (options?: ReloadOptions): Story<Names, Ds, RuleIds>;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (tab?: Tab, options?: ReloadOptions): Story<Names, Ds, RuleIds>;
  };
  // The default tab's death with options, or a tab's.
  readonly closeTab: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (options?: Death): Story<Names, Ds, RuleIds>;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (tab?: Tab, options?: Death): Story<Names, Ds, RuleIds>;
  };
  readonly hide: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain hide
    (transition?: PageTransition): Story<Names, Ds, RuleIds>;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain hide
    (tab?: Tab, transition?: PageTransition): Story<Names, Ds, RuleIds>;
  };
  readonly show: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain show
    (transition?: PageTransition): Story<Names, Ds, RuleIds>;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab and a plain show
    (tab?: Tab, transition?: PageTransition): Story<Names, Ds, RuleIds>;
  };
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab
  readonly freeze: (tab?: Tab) => Story<Names, Ds, RuleIds>;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab
  readonly resume: (tab?: Tab) => Story<Names, Ds, RuleIds>;
  readonly openTab: <N extends string = never>(
    tab: Tab,
    build: (scope: TabScope<never, Ds>) => TabScope<N, Ds>,
  ) => Story<Names | N, Ds, RuleIds>;
  readonly inTab: <N extends string = never>(
    tab: Tab,
    build: (scope: TabScope<never, Ds>) => TabScope<N, Ds>,
  ) => Story<Names | N, Ds, RuleIds>;
  render(element: ReactElement): Story<Names, Ds, RuleIds>;
  render(element: ReactElement, options: RenderOptions): Story<Names, Ds, RuleIds>;
  checkpoint<N extends string>(
    name: N & NewName<N, Names>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a checkpoint names its step's cut unless it names a settlement
    options?: CheckpointAt<Ds>,
  ): Story<Names | N, Ds, RuleIds>;
  // Captures the default tab's Runtime through server settling and stores the payload under the label.
  dehydrate(label: string, options: { readonly within: Duration.Input }): Story<Names, Ds, RuleIds>;
  // Applies a payload, or a source Story's payload by its label: before the open's boot when leading.
  hydrate(
    source: HydrationSource<Ds>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a payload source names no label
    label?: string,
  ): Story<Names, Ds, RuleIds>;
  // Applies a payload this run already holds under the label, captured by a source run earlier.
  hydrate(label: string): Story<Names, Ds, RuleIds>;
  readonly run: {
    (): Promise<StoryRun<Names, Ds>>;
    <N extends string>(options: { readonly steps: Steps<N> }): Promise<StoryRun<N, Ds>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<StoryRun<N, Ds>>;
  };
}

/**
 * A Story's steps as data, with the names of the checkpoints among them: `run({ steps })` keeps
 * those names. An array built by hand has none it can promise, so its run's names are text.
 */
export type Steps<Names extends string = string> = ReadonlyArray<Step> & {
  // A phantom method: the checkpoint names, which a spread or a hand-built array drops.
  "~names"?(names: Names): void;
};

const actorOf = <D extends AnyDefinition>(ref: ActorRef<D>) => actorIdOf(ref);

/**
 * An emits step's entry as the runner reads it, its literal types erased.
 */
export type ListedEmit = {
  readonly name: string;
  readonly payload: Values;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a root emit lists no address
  readonly address?: string;
};

/**
 * What a reload takes: a death's options and whether the next open ensures again the actors the
 * Story uses there.
 */
export type ReloadOptions = Death & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
  readonly reattach?: boolean;
};

// Whether an advance names an instant or an address, not a duration.
// RETURN_TYPE: a type guard narrows the advance's argument.
const isTarget = (
  given: Duration.Input | { readonly to: number } | { readonly next: DeadlineAddress },
): given is { readonly to: number } | { readonly next: DeadlineAddress } =>
  Predicate.hasProperty(given, "to") || Predicate.hasProperty(given, "next");

// A death's step fields from its options: `lostAcked` only when the Story names it.
const deathOf = (options: Death) => {
  const death = { inflight: options.inflight ?? ("abort" as const), hide: options.hide ?? true };

  return options.lostAcked === undefined ? death : { ...death, lostAcked: options.lostAcked };
};

export const readRunOptions = (
  // FLOW_STATE_ALLOW_UNKNOWN: an untyped caller's run() options argument.
  given: unknown,
) => {
  if (given === undefined)
    return Option.none<{
      readonly steps: ReadonlyArray<Step>;
      readonly seed: Option.Option<number>;
    }>();

  const read = readShallowFields(given, ["run"]);

  if (Result.isFailure(read))
    return raise(flowErrorOf([read.failure.finding], read.failure.thrown));

  const fields = read.success;

  const unknown = [...fields.keys()]
    .filter((key) => key !== "steps" && key !== "seed")
    .map((key) => invalid(["run", key], "UnknownField", { name: key, about: "configuration" }));

  const firstUnknown = unknown[0];

  if (firstUnknown !== undefined) return raise(flowError([firstUnknown, ...unknown.slice(1)]));

  const steps = fields.get("steps");

  if (!Array.isArray(steps))
    return raise(flowError([invalid(["run", "steps"], "WrongKind", { about: "configuration" })]));

  const seed = fields.get("seed");

  if (seed !== undefined && (!Predicate.isNumber(seed) || !Number.isFinite(seed)))
    return raise(flowError([invalid(["run", "seed"], "WrongKind", { about: "configuration" })]));

  return Option.some({
    steps,
    seed: Option.fromUndefinedOr(seed),
  });
};

/**
 * A Story of a subject, from its own first steps (none, unless a machine Story's samples start
 * with its subject's making): `Story.app` makes one from a setup, and a generated run of several
 * fixtures from their merged subject.
 */
// RETURN_TYPE: the Story contract its chained steps return.
export const storyOf = <Ds extends AnyDefinition = AnyDefinition, RuleIds extends string = never>(
  subject: Subject,
  id: string,
  first: ReadonlyArray<Step> = [],
  ruleSwitch: RuleSwitch = {
    expectBroken: [],
    off: subject.off.ids,
    allOff: subject.off.all,
  },
): Story<never, Ds, RuleIds> => {
  // A Story's ref names an identity only of a machine its app runs.
  const own = (ref: ActorRef) => {
    const { app } = subject.config;

    if (eagerMachines(app).includes(ref.machine)) return actorOf(ref);

    if (lazyEntriesOf(app).some(({ entry }) => entry.id === compiledOf(ref.machine).id)) {
      nameLazy(app, ref.machine);

      return actorOf(ref);
    }

    return foreignActorRef([id, compiledOf(ref.machine).id], compiledOf(ref.machine).id, "Story");
  };

  // RETURN_TYPE: each input of a together returns the Together contract with its inputs so far.
  const togetherOf = <T extends AnyDefinition>(inputs: ReadonlyArray<Step>): Together<T> => ({
    steps: inputs,
    send: entry("Story.together.send", <D extends T>(ref: ActorRef<D>, event: EventOf<D>) =>
      togetherOf<T>([...inputs, StepData.send({ actor: own(ref), event })]),
    ),
    world: entry("Story.together.world", (...words: ReadonlyArray<WorldWord>) =>
      togetherOf<T>([...inputs, StepData.world({ words })]),
    ),
    advance: entry("Story.together.advance", (duration: Duration.Input) =>
      togetherOf<T>([...inputs, StepData.advance({ duration })]),
    ),
  });

  // An advance({ next }) address as data, its actor named as the Story's own.
  // RETURN_TYPE: the DeadlineMatch step data the run reads.
  const matchOf = (address: DeadlineAddress): DeadlineMatch => {
    if (address.key !== undefined) defect("advance({ next: { key } }) is not built");

    return {
      actor: Option.map(Option.fromUndefinedOr(address.actor), own),
      schedule: Option.fromUndefinedOr(address.schedule),
      timer: Option.fromUndefinedOr(address.timer),
      tab: Option.fromUndefinedOr(address.tab),
    };
  };

  // The operation an O.x handle names: its machine and name among the app's definitions.
  // FLOW_STATE_ALLOW_UNKNOWN: an operation handle, found by identity among the definitions' own.
  // RETURN_TYPE: the SettledOperation step data the run reads.
  const settledOf = (handle: unknown): SettledOperation =>
    Option.getOrElse(
      Option.fromUndefinedOr(
        storyMachinesOf(subject.config.app)
          .flatMap((m) => {
            const id = compiledOf(m).id;

            return Object.entries(m.definition.O).flatMap(([name, h]) => {
              if (h === handle) return [{ machine: id, operation: name }];

              // A domain's entries sit one level down, each named `domain.entry`.
              return Predicate.isObject(h)
                ? Object.entries(h).flatMap(([inner, nested]) =>
                    nested === handle ? [{ machine: id, operation: `${name}.${inner}` }] : [],
                  )
                : [];
            });
          })
          .at(0),
      ),
      () => defect("checkpoint at a settlement of an operation the app does not declare"),
    );

  // The actor words and reads, over any chain's `next`.
  const words = <Self>(next: (step: Step) => Self) => ({
    ensure: entry("Story.ensure", <D extends Ds>(ref: ActorRef<D>) =>
      next(
        StepData.ensure({
          actor: own(ref),
          context: overridesBy(ref, (_slot, p) => own(p)),
        }),
      ),
    ),
    create: entry(
      "Story.create",
      <D extends Ds>(machine: Machine<D>, { input }: { readonly input: Parts<D>["Input"] }) => {
        if (
          lazyEntriesOf(subject.config.app).some(({ entry }) => entry.id === compiledOf(machine).id)
        )
          nameLazy(subject.config.app, machine);

        return next(
          StepData.create({ machine: compiledOf(machine).id, input, props: {}, remade: false }),
        );
      },
    ),
    detach: entry("Story.detach", <D extends Ds>(ref: ActorRef<D>) =>
      next(StepData.detach({ actor: own(ref) })),
    ),
    send: entry("Story.send", <D extends Ds>(ref: ActorRef<D>, event: EventOf<D>) =>
      next(StepData.send({ actor: own(ref), event })),
    ),
    dispose: entry(
      "Story.dispose",
      <D extends Ds>(
        ref: ActorRef<D>,
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Plan's public word: an omitted option takes its default
        how?: { readonly how?: "forget" },
      ) => next(StepData.dispose({ actor: own(ref), how: how?.how ?? "dispose" })),
    ),
    emits: entry("Story.emits", (ref: ActorRef, emits: ReadonlyArray<ListedEmit>) =>
      next(
        StepData.emits({
          actor: own(ref),
          emits: emits.map((e) => ({
            name: e.name,
            payload: e.payload,
            address: e.address ?? "",
          })),
        }),
      ),
    ),
  });

  // RETURN_TYPE: each word of a scope returns the TabScope contract with its names so far.
  const scope = <Names extends string>(steps: ReadonlyArray<Step>): TabScope<Names, Ds> => ({
    ...words((step) => scope<Names>([...steps, step])),
    steps,
    checkpoint: entry("Story.checkpoint", (name) =>
      scope([...steps, StepData.checkpoint({ name })]),
    ),
    render: entry(
      "Story.render",
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted option defaults to synchronous commit
      (element: ReactElement, options?: RenderOptions) =>
        scope([...steps, renderStepOf(element, options)]),
    ),
  });

  // The steps a scope's build gives.
  const built = (build: (scope: TabScope<never, Ds>) => TabScope<string, Ds>) =>
    build(scope<never>([])).steps;

  // RETURN_TYPE: each step returns the Story contract with its names so far.
  const chain = <Names extends string>(
    steps: ReadonlyArray<Step>,
    activeSubject: Subject,
    activeSwitch: RuleSwitch,
  ): Story<Names, Ds, RuleIds> => {
    const next = (step: Step) => chain<Names>([...steps, step], activeSubject, activeSwitch);

    // A page word's tab and options: `(options)` names the default tab.
    const page = <O>(given: Tab | O, more: O) =>
      isTab(given) ? { tab: given, options: more } : { tab: DEFAULT_TAB, options: given };

    const builtStory: Story<Names, Ds, RuleIds> = {
      [StoryId]: activeSubject.config.app.id,
      [SubjectId]: activeSubject,
      id,
      steps,
      rules: entry("Story.rules", (options) => {
        const merged = mergeStoryRules(activeSwitch, options);

        return chain<Names>(
          steps,
          { ...activeSubject, off: { ids: merged.off, all: merged.allOff } },
          merged,
        );
      }),
      ...words(next),
      disposeRuntime: entry("Story.disposeRuntime", (options) =>
        next(StepData.disposeRuntime({ forget: options?.forget === true })),
      ),
      world: entry("Story.world", (...words) => next(StepData.world({ words }))),
      dehydrate: entry(
        "Story.dehydrate",
        (label: string, options: { readonly within: Duration.Input }) =>
          next(StepData.dehydrate({ label, within: options.within })),
      ),
      hydrate: entry(
        "Story.hydrate",
        // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's public word: a payload source names no label
        (source: HydrationSource<Ds> | string, label?: string) =>
          next(StepData.hydrate({ from: hydrateFrom(source, label ?? "") })),
      ),
      advance: entry(
        "Story.advance",
        (
          given: Duration.Input | { readonly to: number } | { readonly next: DeadlineAddress },
          ...more: ReadonlyArray<{ readonly suspended: true }>
        ) => {
          if (isTarget(given))
            return next(
              "to" in given
                ? StepData.advanceTo({ to: given.to })
                : StepData.advanceNext({ next: matchOf(given.next) }),
            );

          return next(
            more[0]?.suspended === true
              ? StepData.advance({ duration: given, suspended: true })
              : StepData.advance({ duration: given }),
          );
        },
      ),
      together: entry("Story.together", (build: (inputs: Together<Ds>) => Together<Ds>) =>
        next(StepData.together({ steps: build(togetherOf<Ds>([])).steps })),
      ),
      reload: entry("Story.reload", (given: Tab | ReloadOptions = {}, more: ReloadOptions = {}) => {
        const { tab, options } = page(given, more);

        return next(
          StepData.reload({
            tab,
            reattach: options.reattach ?? true,
            ...deathOf(options),
          }),
        );
      }),
      closeTab: entry("Story.closeTab", (given: Tab | Death = {}, more: Death = {}) => {
        const { tab, options } = page(given, more);

        return next(StepData.closeTab({ tab, ...deathOf(options) }));
      }),
      hide: entry(
        "Story.hide",
        (given: Tab | PageTransition = PLAIN, more: PageTransition = PLAIN) => {
          const { tab, options } = page(given, more);

          return next(StepData.hide({ tab, persisted: persistedOf(options) }));
        },
      ),
      show: entry(
        "Story.show",
        (given: Tab | PageTransition = PLAIN, more: PageTransition = PLAIN) => {
          const { tab, options } = page(given, more);

          return next(StepData.show({ tab, persisted: persistedOf(options) }));
        },
      ),
      freeze: entry("Story.freeze", (tab = DEFAULT_TAB) => next(StepData.freeze({ tab }))),
      resume: entry("Story.resume", (tab = DEFAULT_TAB) => next(StepData.resume({ tab }))),
      openTab: entry("Story.openTab", (tab, build) =>
        chain(
          [...steps, StepData.openTab({ tab, steps: built(build) })],
          activeSubject,
          activeSwitch,
        ),
      ),
      inTab: entry("Story.inTab", (tab, build) =>
        chain(
          [...steps, StepData.inTab({ tab, steps: built(build) })],
          activeSubject,
          activeSwitch,
        ),
      ),
      render: entry(
        "Story.render",
        // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted option defaults to synchronous commit
        (element: ReactElement, options?: RenderOptions) => next(renderStepOf(element, options)),
      ),
      checkpoint: entry("Story.checkpoint", (name, options) =>
        chain(
          [
            ...steps,
            options === undefined
              ? StepData.checkpoint({ name })
              : StepData.checkpoint({ name, settled: settledOf(options.at.settled) }),
          ],
          activeSubject,
          activeSwitch,
        ),
      ),
      run: door<Story<Names, Ds, RuleIds>["run"]>("Story.run", (given: unknown) => {
        const chosen = readRunOptions(given);

        return Option.match(chosen, {
          onNone: () => run<Names>(activeSubject, id, steps, Option.none(), activeSwitch),
          onSome: ({ steps: custom, seed }) =>
            run<Names>(activeSubject, id, custom, seed, activeSwitch),
        }).then(ranBy<Names, Ds>);
      }),
    };

    registerStorySwitch(builtStory, activeSwitch);

    return builtStory;
  };

  return chain(first, subject, ruleSwitch);
};

/**
 * Scripts runs of an app as data.
 *
 * **When to use**
 *
 * Write what a user, the network and storage do as chained steps over the app's own setup, then
 * read what the run recorded through its checkpoints and evidence.
 *
 * **Details**
 *
 * `Story.app(setup, { id, fixtures, world, runRules })` takes the app's `runtimeSetup`; the fixtures replace
 * its services, and must provide every service its contracts list, each once. `world` words apply
 * before the tab first opens. `run()` drives the real Runtime in one tab, `main`: Effect's
 * scheduler over a task list drained after every step, and Effect's `TestClock`, so time moves only
 * on `advance`. `reload` abandons the tab's open and boots its next one over the same store and fake
 * servers, at the same time, and ensures again every actor the Story still uses; `reload({ reattach: false })`
 * ensures none, so only what the boot itself wakes is live. A store write still held at a reload
 * aborts with its tab; `reload({ inflight: "land" })` lands every held write as the old tab dies,
 * unheard, as a transaction that commits just before its tab is killed. `hide` hides the tab's
 * page, as a visibilitychange to hidden or a pagehide does, and `show` shows it again; a reload
 * opens the page shown. `steps` is the Story as
 * data, and `run({ steps })` runs the same subject over another step array.
 *
 * **Gotchas**
 *
 * - A failed rule verdict rejects `run()` with `StoryFailed` carrying both `{ verdict, run }`; a
 *   fault of the script (a release with nothing held, a hold/drop/refuse never used, a repeated
 *   checkpoint name, a handler or control that throws, a tab that does not boot or stays busy, a
 *   Runtime step after `disposeRuntime`) rejects with `StoryScriptFault`.
 * - A fixture must not resume a fiber from a host Promise: a run never yields to the host.
 * - Not built yet: `advance({ next: { key } })`, `Story.machine`'s `context` option and
 *   `setContext` throw defects when used.
 */
export const Story = {
  fragment: fragmentStory,
  machine: machineStory,
  app: entry(
    "Story.app",
    // RETURN_TYPE: the exported Story contract with no checkpoints yet.
    <R, A extends App, const Fx extends ReadonlyArray<Fixture>>(
      setup: RuntimeSetup<R, A>,
      options: {
        readonly id: string;
        readonly fixtures: Fx & Covering<R, Fx>;
        readonly runRules: ReadonlyArray<Rule>;
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
        readonly world?: ReadonlyArray<WorldWord | StreamWord>;
      },
    ): Story<never, DefsOf<A>, RuleIdsOfApp<A>> => {
      const subject: Subject = {
        config: configOf(setup),
        fixtures: options.fixtures,
        world: options.world ?? [],
        runRules: options.runRules,
        off: { ids: [], all: false },
        focus: Option.none(),
      };

      return storyOf<DefsOf<A>, RuleIdsOfApp<A>>(subject, options.id);
    },
  ),
};

/**
 * A run of the erased runner as its Story's own definitions read it.
 */
export const ranBy = <Names extends string, Ds extends AnyDefinition, C = Cut<Ds>>(
  ran: StoryRun<Names>,
) =>
  // SAFETY: a Story runs only its app's definitions, so each schedule record it holds names one of their declared schedules and reasons; a machine Story's checkpoints hold its subject's snapshot.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the runner is erased; a Story's run is typed by its app
  ran as StoryRun<Names, Ds, C>;

/**
 * Runs a reload at every position of a Story, each forked from the world saved there instead of
 * replayed from boot.
 *
 * **When to use**
 *
 * A sweep that inserts a reload at each position of a Story: replaying the steps before each one
 * makes the sweep's cost grow with the square of the Story's length, and forking skips them.
 *
 * **Details**
 *
 * Runs the Story's own steps once. Before each step and after the last, `visit` gets the position
 * `at` and `fork(reload, rest)`, the run `story.run({ steps })` gives for the Story's first `at`
 * steps, then `reload`, then `rest`. The saved world is all a reload keeps: the fake servers'
 * truth, calls, waiting words and held calls, the store's records, batches and armed words, the
 * actors the Story holds, what the run recorded so far, the tab's open count and the time. The
 * tab itself is not saved, since a reload abandons it, so a fork starts with its reload. Returns
 * the Story's own run.
 *
 * **Gotchas**
 *
 * - A fault of the Story's own run fails the whole call, at the step that faulted.
 * - A fork is a run of its own: it never changes the Story's own run or another fork.
 */
export const forkReloads = entry(
  "forkReloads",
  Effect.fn("forkReloads")(function* <Names extends string, Ds extends AnyDefinition, E>(
    story: Scripted<Names, Ds>,
    visit: (
      at: number,
      fork: (
        reload: Reload,
        rest: ReadonlyArray<Step>,
      ) => Effect.Effect<StoryRun<never, Ds>, RunFault>,
    ) => Effect.Effect<void, E>,
  ) {
    const subject = story[SubjectId];

    const own = yield* attempt(() =>
      startRun<Names>(
        subject,
        story.id,
        { seed: Option.none(), lenient: false, images: false, frames: true, digestKey: processKey },
        Option.none(),
      ),
    );

    // A crash reload forks from the world saved there; a reload that hears its pagehide needs the
    // live open, and a run of several tabs keeps no world, so each replays its prefix instead.
    const forkAt = (at: number) => {
      const saved = Result.try(() => own.save());

      return visit(at, (reload, rest) =>
        Effect.map(
          attemptDraining(() =>
            Result.isSuccess(saved) && !reload.hide
              ? runForked(subject, story.id, saved.success, reload, rest)
              : runDrainingOver<never>(
                  subject,
                  story.id,
                  [...story.steps.slice(0, at), reload, ...rest],
                  Option.none(),
                  { expectBroken: [], off: subject.off.ids, allOff: subject.off.all },
                  processKey,
                ),
          ),
          (ran) => ranBy<never, Ds>(ran),
        ),
      );
    };

    const ownRun = yield* Effect.ensuring(
      Effect.gen(function* () {
        for (const [at, step] of story.steps.entries()) {
          yield* forkAt(at);
          yield* attemptDraining(() => own.stepDraining(step));
        }

        yield* forkAt(story.steps.length);
        yield* attemptDraining(() => own.drainedAtEnd());
        yield* attemptDraining(() => own.unmount());

        return yield* attempt(() => ranBy<Names, Ds>(own.finish().run));
      }),
      // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: awaits happy-dom window teardown asynchronously in finally cleanup
      Effect.tryPromise({
        try: () => own.teardown(),
        catch: (cause) =>
          flowErrorOf(
            [
              {
                code: "Defect",
                path: ["forkReloads"],
                details: { reason: "CallFailed", name: "teardown" },
              },
            ],
            cause,
          ),
      }).pipe(Effect.orDie),
    );

    const ownSwitch = storySwitches.get(story) ?? {
      expectBroken: [],
      off: subject.off.ids,
      allOff: subject.off.all,
    };

    yield* attempt(() => {
      const verdict = judgeAndRecord(
        ownRun,
        subject.runRules,
        { expectBroken: ownSwitch.expectBroken, off: ownSwitch.off },
        ownSwitch.allOff || subject.off.all,
      );

      if (!passedVerdict(verdict)) {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- forkReloads fails synchronously when own run verdict fails
        throw new StoryFailed({ verdict, run: ownRun });
      }
    });

    return ownRun;
  }),
);
