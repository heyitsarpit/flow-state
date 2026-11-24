import { Option } from "effect";
import type { Values } from "../../core/compiled.ts";
import { LOCAL_PREFIX } from "../../core/identity.ts";
import { compiledOf } from "../../compiled-of.ts";
import type { AnyDefinition, Machine } from "../../definition.ts";
import type { EventOf, Parts } from "../../derive.ts";
import type { EmitEntryOf } from "../../emit-types.ts";
import { entry } from "../../entry.ts";
import type { PropsPatchOf } from "../actor-handle.ts";
import { app, configOf, runtimeSetup } from "../runtime.ts";
import type { Snapshot } from "../snapshot.ts";
import { type Cut, run, type StoryRun } from "./run.ts";
import { StepData, type Step, type WorldWord } from "./steps.ts";
import {
  type Fixture,
  type ListedEmit,
  type NewName,
  ranBy,
  type Steps,
  StoryId,
  SubjectId,
  type Scripted,
} from "./story.ts";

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
export type MachineStory<Names extends string, D extends AnyDefinition> = Omit<
  Scripted<Names, D, Cut<D> & Snapshot<D>>,
  "run"
> & {
  // Methods, so two Stories of one machine compare without expanding every word.
  send(event: EventOf<D>): MachineStory<Names, D>;
  props(values: PropsPatchOf<D>): MachineStory<Names, D>;
  emits(emits: ReadonlyArray<EmitEntryOf<D>>): MachineStory<Names, D>;
  world(...words: ReadonlyArray<WorldWord>): MachineStory<Names, D>;
  advance(duration: Parameters<typeof StepData.advance>[0]["duration"]): MachineStory<Names, D>;
  reload(): MachineStory<Names, D>;
  checkpoint<N extends string>(name: N & NewName<N, Names>): MachineStory<Names | N, D>;
  readonly run: {
    (): Promise<MachineStoryRun<Names, D>>;
    <N extends string>(options: { readonly steps: Steps<N> }): Promise<MachineStoryRun<N, D>>;
    <N extends string>(options: {
      readonly steps: Steps<N>;
      readonly seed: number;
    }): Promise<MachineStoryRun<N, D>>;
  };
};

type MachineOptions<D extends AnyDefinition> = {
  readonly id: string;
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
 */
export const machineStory = entry(
  "Story.machine",
  // RETURN_TYPE: the exported MachineStory contract with no checkpoints yet.
  <D extends AnyDefinition>(
    machine: Machine<D>,
    options: MachineOptions<D>,
  ): MachineStory<never, D> => {
    const compiled = compiledOf(machine);
    const entryMachine: Machine = machine;

    const setup = runtimeSetup({
      app: app({ id: options.id, machines: { subject: entryMachine } }),
    });

    const actor = { machine: compiled.id, name: `${LOCAL_PREFIX}1` };

    const subject = {
      config: configOf(setup),
      fixtures: options.fixtures ?? [],
      world: [],
      focus: Option.some({ actor, slot: Option.none() }),
    };

    const created = StepData.create({
      machine: compiled.id,
      input: options.input ?? {},
      props: Object.fromEntries(
        Object.entries(options.props ?? {}).filter(([, v]) => v !== undefined),
      ),
      remade: true,
    });

    // RETURN_TYPE: each word returns the MachineStory contract with its names so far.
    const chain = <Names extends string>(steps: ReadonlyArray<Step>): MachineStory<Names, D> => {
      const next = (step: Step) => chain<Names>([...steps, step]);

      return {
        [StoryId]: options.id,
        [SubjectId]: subject,
        id: options.id,
        steps,
        send: (event: EventOf<D>) => next(StepData.send({ actor, event })),
        props: (values: Values) => next(StepData.props({ actor, patch: values })),
        emits: (emits: ReadonlyArray<ListedEmit>) =>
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
        world: (...words) => next(StepData.world({ words })),
        advance: (duration) => next(StepData.advance({ duration })),
        reload: () => next(StepData.reload({ reattach: true, heldWrites: "abort" })),
        checkpoint: (name) => chain([...steps, StepData.checkpoint({ name })]),
        // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts, lint-bomb/no-optional-domain-properties -- run() runs the Story's own steps; an omitted seed keeps the Story's own world
        run: (given?: { readonly steps: ReadonlyArray<Step>; readonly seed?: number }) =>
          run<Names>(
            subject,
            options.id,
            given?.steps ?? steps,
            Option.fromUndefinedOr(given?.seed),
          ).then(ranBy<Names, D, Cut<D> & Snapshot<D>>),
      };
    };

    return chain([created]);
  },
);
