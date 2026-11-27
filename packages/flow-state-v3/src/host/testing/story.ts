import { type Duration, Effect, type Layer, Option, Predicate, Result } from "effect";
import { readShallowFields } from "../../core/intake.ts";
import type { AnyDefinition, Machine } from "../../definition.ts";
import type { EventOf, Parts } from "../../derive.ts";
import type { EmitEntryOf } from "../../emit-types.ts";
import type { Values } from "../../core/compiled.ts";
import { flowError, flowErrorOf, foreignActorRef, invalid, raise } from "../../error.ts";
import {
  actorIdOf,
  type ActorRef,
  type App,
  configOf,
  type DefsOf,
  machineOf,
  type RuntimeSetup,
} from "../runtime.ts";
import type { FakeWorld } from "./fake.ts";
import {
  attempt,
  type Reload,
  run,
  runForked,
  runOver,
  type RunFault,
  startRun,
  type Cut,
  type StoryRun,
  type Subject,
} from "./run.ts";
import {
  DEFAULT_TAB,
  type Inflight,
  isTab,
  Step,
  StepData,
  type Tab,
  type WorldWord,
} from "./steps.ts";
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
}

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
 * A scripted run of an app over fakes: inert data until `run()`. Each step word returns a new
 * Story with one more step; `Names` are its checkpoints' names.
 */
// oxlint-disable-next-line typescript/consistent-type-definitions -- an interface, so the Story's own words can return it
export interface Story<
  Names extends string = never,
  Ds extends AnyDefinition = AnyDefinition,
> extends ActorWords<Story<Names, Ds>, Ds> {
  readonly [StoryId]: string;
  readonly [SubjectId]: Subject;
  readonly id: string;
  readonly steps: Steps<Names>;
  readonly disposeRuntime: (
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- the Runtime's public option: an omitted option keeps saved data
    options?: { readonly forget?: true },
  ) => Story<Names, Ds>;
  readonly world: (...words: ReadonlyArray<WorldWord>) => Story<Names, Ds>;
  readonly advance: (duration: Duration.Input) => Story<Names, Ds>;
  // The default tab's reload with options, or a tab's.
  readonly reload: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (options?: ReloadOptions): Story<Names, Ds>;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (tab?: Tab, options?: ReloadOptions): Story<Names, Ds>;
  };
  // The default tab's death with options, or a tab's.
  readonly closeTab: {
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (options?: Death): Story<Names, Ds>;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- the page word's default tab and options
    (tab?: Tab, options?: Death): Story<Names, Ds>;
  };
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab
  readonly hide: (tab?: Tab) => Story<Names, Ds>;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab
  readonly show: (tab?: Tab) => Story<Names, Ds>;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab
  readonly freeze: (tab?: Tab) => Story<Names, Ds>;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the page word's default tab
  readonly resume: (tab?: Tab) => Story<Names, Ds>;
  readonly openTab: <N extends string = never>(
    tab: Tab,
    build: (scope: TabScope<never, Ds>) => TabScope<N, Ds>,
  ) => Story<Names | N, Ds>;
  readonly inTab: <N extends string = never>(
    tab: Tab,
    build: (scope: TabScope<never, Ds>) => TabScope<N, Ds>,
  ) => Story<Names | N, Ds>;
  readonly checkpoint: <N extends string>(name: N & NewName<N, Names>) => Story<Names | N, Ds>;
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
export const storyOf = <Ds extends AnyDefinition = AnyDefinition>(
  subject: Subject,
  id: string,
  first: ReadonlyArray<Step> = [],
): Story<never, Ds> => {
  // A Story's ref names an identity only of a machine its app runs.
  const own = (ref: ActorRef) => {
    if (Object.values(subject.config.app.machines).some((e) => machineOf(e) === ref.machine))
      return actorOf(ref);

    return foreignActorRef([id, compiledOf(ref.machine).id], compiledOf(ref.machine).id, "Story");
  };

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
      <D extends Ds>(machine: Machine<D>, { input }: { readonly input: Parts<D>["Input"] }) =>
        next(StepData.create({ machine: compiledOf(machine).id, input, props: {}, remade: false })),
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
  });

  // The steps a scope's build gives.
  const built = (build: (scope: TabScope<never, Ds>) => TabScope<string, Ds>) =>
    build(scope<never>([])).steps;

  // RETURN_TYPE: each step returns the Story contract with its names so far.
  const chain = <Names extends string>(steps: ReadonlyArray<Step>): Story<Names, Ds> => {
    const next = (step: Step) => chain<Names>([...steps, step]);

    // A page word's tab and options: `(options)` names the default tab.
    const page = <O>(given: Tab | O, more: O) =>
      isTab(given) ? { tab: given, options: more } : { tab: DEFAULT_TAB, options: given };

    return {
      [StoryId]: subject.config.app.id,
      [SubjectId]: subject,
      id,
      steps,
      ...words(next),
      disposeRuntime: entry("Story.disposeRuntime", (options) =>
        next(StepData.disposeRuntime({ forget: options?.forget === true })),
      ),
      world: entry("Story.world", (...words) => next(StepData.world({ words }))),
      advance: entry("Story.advance", (duration) => next(StepData.advance({ duration }))),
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
      hide: entry("Story.hide", (tab = DEFAULT_TAB) => next(StepData.hide({ tab }))),
      show: entry("Story.show", (tab = DEFAULT_TAB) => next(StepData.show({ tab }))),
      freeze: entry("Story.freeze", (tab = DEFAULT_TAB) => next(StepData.freeze({ tab }))),
      resume: entry("Story.resume", (tab = DEFAULT_TAB) => next(StepData.resume({ tab }))),
      openTab: entry("Story.openTab", (tab, build) =>
        chain([...steps, StepData.openTab({ tab, steps: built(build) })]),
      ),
      inTab: entry("Story.inTab", (tab, build) =>
        chain([...steps, StepData.inTab({ tab, steps: built(build) })]),
      ),
      checkpoint: entry("Story.checkpoint", (name) =>
        chain([...steps, StepData.checkpoint({ name })]),
      ),
      run: door<Story<Names, Ds>["run"]>("Story.run", (given: unknown) => {
        const chosen = readRunOptions(given);

        return Option.match(chosen, {
          onNone: () => run<Names>(subject, id, steps, Option.none()),
          onSome: ({ steps: custom, seed }) => run<Names>(subject, id, custom, seed),
        }).then(ranBy<Names, Ds>);
      }),
    };
  };

  return chain(first);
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
 * `Story.app(setup, { id, fixtures, world })` takes the app's `runtimeSetup`; the fixtures replace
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
 * - A fault of the script rejects `run()` with `StoryFailed`: a release with nothing held, a hold,
 *   drop or refuse never used, a repeated checkpoint name, a handler or control that throws, a tab
 *   that does not boot or stays busy, and a Runtime step after `disposeRuntime`.
 * - A fixture must not resume a fiber from a host Promise: a run never yields to the host.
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
        // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted option takes its default
        readonly world?: ReadonlyArray<WorldWord>;
      },
    ): Story<never, DefsOf<A>> => {
      const subject = {
        config: configOf(setup),
        fixtures: options.fixtures,
        world: options.world ?? [],
        focus: Option.none(),
      };

      return storyOf<DefsOf<A>>(subject, options.id);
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
        { seed: Option.none(), lenient: false, images: false },
        Option.none(),
      ),
    );

    // A crash reload forks from the world saved there; a reload that hears its pagehide needs the
    // live open, and a run of several tabs keeps no world, so each replays its prefix instead.
    const forkAt = (at: number) => {
      const saved = Result.try(() => own.save());

      return visit(at, (reload, rest) =>
        attempt(() =>
          ranBy<never, Ds>(
            Result.isSuccess(saved) && !reload.hide
              ? runForked(subject, story.id, saved.success, reload, rest)
              : runOver(subject, story.id, [...story.steps.slice(0, at), reload, ...rest]),
          ),
        ),
      );
    };

    for (const [at, step] of story.steps.entries()) {
      yield* forkAt(at);
      yield* attempt(() => own.step(step));
    }

    yield* forkAt(story.steps.length);

    const run = yield* attempt(() => ranBy<Names, Ds>(own.finish().run));

    return run;
  }),
);
