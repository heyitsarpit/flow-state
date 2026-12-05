import { Option } from "effect";
import type { ReactElement } from "react";
import type { Values } from "../../core/compiled.ts";
import { LOCAL_PREFIX } from "../../core/identity.ts";
import type { AnyDefinition, ContextOf, Machine } from "../../definition.ts";
import { defect } from "../../core/defect.ts";
import type { EventOf, Parts } from "../../derive.ts";
import type { EmitEntryOf } from "../../emit-types.ts";
import { door, entry } from "../../entry.ts";
import type { RuleIdsOfMachine } from "../../rules.ts";
import type { PropsPatchOf } from "../actor-handle.ts";
import { app, configOf, runtimeSetup } from "../runtime.ts";
import type { Snapshot } from "../snapshot.ts";
import { type Cut, type RuleSwitch, run, type StoryRun, type Subject } from "./run.ts";
import {
  type RenderOptions,
  renderStepOf,
  Step,
  StepData,
  type StreamWord,
  type WorldWord,
} from "./steps.ts";
import {
  type Fixture,
  type ListedEmit,
  mergeStoryRules,
  type NewName,
  ranBy,
  readRunOptions,
  registerStorySwitch,
  type Scripted,
  type Steps,
  type StoryRulesOptions,
  StoryId,
  SubjectId,
} from "./story.ts";
import type { Rule } from "./verdict.ts";

/**
 * A finished machine Story's run: each checkpoint is a cut that also shows its subject's
 * snapshot, its state, memory and props among it.
 */
export type MachineStoryRun<Names extends string, D extends AnyDefinition> = StoryRun<
  Names,
  D,
  Cut<D> & Snapshot<D>
>;

/**
 * A scripted run of one local actor of a machine: its subject, made from its input and props as
 * the Story's first step; `send(event)`, `props(values)` and `emits([...])` act on it alone.
 */
export type MachineStory<
  Names extends string,
  D extends AnyDefinition,
  RuleIds extends string = never,
> = Omit<Scripted<Names, D, Cut<D> & Snapshot<D>>, "run"> & {
  // Methods, so two Stories of one machine compare without expanding every word.
  rules(options: StoryRulesOptions<RuleIds>): MachineStory<Names, D, RuleIds>;
  send(event: EventOf<D>): MachineStory<Names, D, RuleIds>;
  props(values: PropsPatchOf<D>): MachineStory<Names, D, RuleIds>;
  /**
   * Not built yet: calling `setContext` throws a defect.
   */
  setContext(context: ContextWordOf<D>): MachineStory<Names, D, RuleIds>;
  emits(emits: ReadonlyArray<EmitEntryOf<D>>): MachineStory<Names, D, RuleIds>;
  world(...words: ReadonlyArray<WorldWord | StreamWord>): MachineStory<Names, D, RuleIds>;
  advance(
    duration: Parameters<typeof StepData.advance>[0]["duration"],
  ): MachineStory<Names, D, RuleIds>;
  reload(): MachineStory<Names, D, RuleIds>;
  render(element: ReactElement): MachineStory<Names, D, RuleIds>;
  render(element: ReactElement, options: RenderOptions): MachineStory<Names, D, RuleIds>;
  checkpoint<N extends string>(name: N & NewName<N, Names>): MachineStory<Names | N, D, RuleIds>;
  readonly run: {
    (): Promise<MachineStoryRun<Names, D>>;
    <N extends string>(options: { readonly steps: Steps<N> }): Promise<MachineStoryRun<N, D>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<MachineStoryRun<N, D>>;
  };
};

/**
 * The context a machine Story's subject reads, by its declared slots: what `context` and
 * `setContext` will take once built, each slot as the value its provider would publish.
 *
 * **Gotchas**
 *
 * - Not built yet: passing `context` to `Story.machine` or calling `setContext` throws a defect.
 */
export type SubjectContextOf<D extends AnyDefinition> = ContextOf<Parts<D>["Slots"]>;

// What setContext takes: the subject's whole context, or nothing a definition with no context accepts.
type ContextWordOf<D extends AnyDefinition> = [keyof Parts<D>["Slots"]] extends [never]
  ? never
  : SubjectContextOf<D>;

// The context option: required exactly when the definition declares context.
type ContextOption<D extends AnyDefinition> = [keyof Parts<D>["Slots"]] extends [never]
  ? Record<never, never>
  : { readonly context: SubjectContextOf<D> };

type MachineOptions<D extends AnyDefinition> = ContextOption<D> & {
  readonly id: string;
  readonly runRules: ReadonlyArray<Rule>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: an omitted prop takes its default
  readonly props?: PropsPatchOf<D>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a machine Story needs no fixture unless its machine's contracts name services
  readonly fixtures?: ReadonlyArray<Fixture>;
} & ([keyof Parts<D>["Input"]] extends [never]
    ? // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a machine with no input fields is made from none
      { readonly input?: Parts<D>["Input"] }
    : { readonly input: Parts<D>["Input"] });

/**
 * Scripts runs of one local actor of a machine, alone in an app of its own.
 *
 * **Details**
 *
 * The subject is made from `input` and `props` by the Story's first step, a local actor no ref
 * names. A reload makes it again from its props as the Story last set them, since props are never
 * saved. Each checkpoint shows the subject's snapshot beside the run's cut.
 *
 * **Gotchas**
 *
 * - Not built yet: passing the `context` option to `Story.machine` or calling `setContext` throws a
 *   defect.
 */
export const machineStory = entry(
  "Story.machine",
  // RETURN_TYPE: the exported MachineStory contract with no checkpoints yet.
  <
    D extends AnyDefinition,
    const N extends string = never,
    M extends Machine<D, N> | Machine<D, never, true> = Machine<D, N> | Machine<D, never, true>,
  >(
    machine: (Machine<D, N> | Machine<D, never, true>) & M,
    options: MachineOptions<NoInfer<D>>,
  ): MachineStory<never, D, RuleIdsOfMachine<M>> => {
    if (Object.hasOwn(options, "context")) defect("Story.machine's context option is not built");

    const machineId = machine.definition.id;
    const entryMachine: Machine = machine;

    const setup = runtimeSetup({
      app: app({ id: options.id, machines: { subject: entryMachine } }),
    });

    const actor = { machine: machineId, name: `${LOCAL_PREFIX}1` };

    const subject: Subject = {
      config: configOf(setup),
      fixtures: options.fixtures ?? [],
      world: [],
      runRules: options.runRules,
      off: { ids: [], all: false },
      focus: Option.some({ actor, slot: Option.none() }),
    };

    const created = StepData.create({
      machine: machineId,
      input: options.input ?? {},
      props: Object.fromEntries(
        Object.entries(options.props ?? {}).filter(([, v]) => v !== undefined),
      ),
      remade: true,
    });

    const initialSwitch: RuleSwitch = { expectBroken: [], off: [], allOff: false };

    // RETURN_TYPE: each word returns the MachineStory contract with its names so far.
    const chain = <Names extends string>(
      steps: ReadonlyArray<Step>,
      activeSubject: Subject,
      activeSwitch: RuleSwitch,
    ): MachineStory<Names, D, RuleIdsOfMachine<M>> => {
      const next = (step: Step) => chain<Names>([...steps, step], activeSubject, activeSwitch);

      const builtStory: MachineStory<Names, D, RuleIdsOfMachine<M>> = {
        [StoryId]: options.id,
        [SubjectId]: activeSubject,
        id: options.id,
        steps,
        rules: entry("Story.machine.rules", (ruleOptions) => {
          const merged = mergeStoryRules(activeSwitch, ruleOptions);

          return chain<Names>(
            steps,
            { ...activeSubject, off: { ids: merged.off, all: merged.allOff } },
            merged,
          );
        }),
        send: entry("Story.machine.send", (event: EventOf<D>) =>
          next(StepData.send({ actor, event })),
        ),
        props: entry("Story.machine.props", (values: Values) =>
          next(StepData.props({ actor, patch: values })),
        ),
        setContext: entry("Story.machine.setContext", () =>
          defect("Story.machine's setContext is not built"),
        ),
        emits: entry("Story.machine.emits", (emits: ReadonlyArray<ListedEmit>) =>
          next(
            StepData.emits({
              actor,
              emits: emits.map((e) => ({
                name: e.name,
                payload: e.payload,
                address: e.address ?? "",
              })),
            }),
          ),
        ),
        world: entry("Story.machine.world", (...words) => next(StepData.world({ words }))),
        advance: entry("Story.machine.advance", (duration) => next(StepData.advance({ duration }))),
        reload: entry("Story.machine.reload", () =>
          next(Step.reload({ reattach: true, inflight: "abort" })),
        ),
        render: entry(
          "Story.machine.render",
          // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted option defaults to synchronous commit
          (element: ReactElement, options?: RenderOptions) => next(renderStepOf(element, options)),
        ),
        checkpoint: entry("Story.machine.checkpoint", (name) =>
          chain([...steps, StepData.checkpoint({ name })], activeSubject, activeSwitch),
        ),
        run: door<MachineStory<Names, D, RuleIdsOfMachine<M>>["run"]>(
          "Story.machine.run",
          (given: unknown) => {
            const chosen = readRunOptions(given);

            return Option.match(chosen, {
              onNone: () =>
                run<Names>(activeSubject, options.id, steps, Option.none(), activeSwitch),
              onSome: ({ steps: custom, seed }) =>
                run<Names>(activeSubject, options.id, custom, seed, activeSwitch),
            }).then(ranBy<Names, D, Cut<D> & Snapshot<D>>);
          },
        ),
      };

      registerStorySwitch(builtStory, activeSwitch);

      return builtStory;
    };

    return chain([created], subject, initialSwitch);
  },
);
