import { type Duration, Option, Predicate, Schema } from "effect";
import { is } from "../../config.ts";
import { compiledOption } from "../../compiled-of.ts";
import { type Denial, InternalsId, Source, type Values } from "../../core/compiled.ts";
import { defect } from "../../core/defect.ts";
import { type AnyDefinition, erasedDefinition } from "../../definition.ts";
import { door, entry } from "../../entry.ts";
import { Flow } from "../../flow.ts";
import type { FragmentInternals } from "../../fragment.ts";
import type { FragmentDecl } from "../../fragment-types.ts";
import { erasedMachine } from "../../machine.ts";
import { type Branded, type Container, internalsOf, isMade } from "../../made.ts";
import { type PlacementInternals, placementsOf } from "../../placement.ts";
import type { RuleIdsOfFragment } from "../../rules.ts";
import { actorIdOf, actorRef, app, configOf, runtimeSetup } from "../runtime.ts";
import { markSyntheticFragmentHost } from "./coverage.ts";
import type { Cut, StoryRun } from "./run.ts";
import { type InvalidCommandReason, type Step, StepData, StoryInvalidCommand } from "./steps.ts";
import { type NewName, type Story, storyOf, type StoryRulesOptions } from "./story.ts";
import type { Rule } from "./verdict.ts";

// RETURN_TYPE: a type guard states the made value it narrows to.
const isFragment = (value: Container): value is Branded<"fragment"> => isMade("fragment")(value);

// The host's state the fragment sits in, and the slot a trait sits in there.
const INSIDE = "INSIDE";

const OUTSIDE = "OUTSIDE";

const SLOT = "fragment";

// The stand-in host's memory field holding a trait's reset value, and the value a trait entered
// with no subject is placed under.
const SUBJECT = "storySubject";

const PLACED = "placed";

// A trait placed so its reset value is the stand-in host's subject, as a host's `resetOn` is.
const resettable = (placement: PlacementInternals) =>
  Option.liftPredicate(placementsOf(placement).resetOn(Schema.Unknown), isPlacement);

// RETURN_TYPE: a type guard states the made value it narrows to.
const isPlacement = (value: Container): value is Branded<"placement"> => isMade("placement")(value);

// A state token of the stand-in host, by name.
const stateIn = (S: Values, name: string) =>
  Option.getOrElse(Option.filter(Option.fromUndefinedOr(S[name]), is.state), () =>
    defect(`the stand-in host has no state ${name}`),
  );

// FLOW_STATE_ALLOW_UNKNOWN: a raise token's `from`, recognised before it is called.
// RETURN_TYPE: a type guard states the mapper builder it narrows to.
const isFrom = (x: unknown): x is (map: (input: { readonly event: Values }) => Values) => unknown =>
  Predicate.isFunction(x);

// A host event's raise into the fragment, its payload passed through as heard.
const raiseIn = (E: Values, slot: string, tag: string) => {
  const family = E[slot];
  const token = Predicate.hasProperty(family, tag) ? family[tag] : undefined;

  return Predicate.hasProperty(token, "from") && isFrom(token.from)
    ? Option.getOrElse(
        Option.filter(
          Option.fromUndefinedOr<unknown>(
            token.from(({ event }: { readonly event: Values }) => event),
          ),
          Predicate.isObject,
        ),
        () => defect(`the stand-in host cannot raise ${tag}`),
      )
    : defect(`the stand-in host cannot raise ${tag}`);
};

// The stand-in host's answers to its fragment's guards, by port: true, or a denial.
const Answers = Schema.Record(
  Schema.String,
  Schema.Union([
    Schema.Literal(true),
    Schema.Struct({ _tag: Schema.Literal("Flow/Denial"), code: Schema.String }),
  ]),
);

const ANSWERS = "answers";

// FLOW_STATE_ALLOW_UNKNOWN: a stand-in memory field, of the Answers Schema it was declared with.
const recordOf = (value: unknown) => (Schema.is(Answers)(value) ? value : {});

// A port's answer as the Story last set it; a port it never answered allows.
// FLOW_STATE_ALLOW_UNKNOWN: as above.
const answerOf = (answers: unknown, port: string) => recordOf(answers)[port] ?? true;

// The stand-in host of a fragment: OUTSIDE, then INSIDE, where a subroutine is the state and a
// trait sits on it. Enter goes in with the fragment's input, Leave comes out (an abandonment), each
// host event is raised in, each exit comes out and each callback is heard as is.
const hostOf = (fragment: Container) => {
  const { kind, compiled, placement } = internalsOf<FragmentInternals>("fragment", fragment);
  const inputs = compiled[InternalsId].fields.filter((f) => Source.$is("Input")(f.source));
  const facts = Option.toArray(compiled.fragment);
  const exits = facts.flatMap((f) => [...f.exits.keys()]);
  const callbacks = facts.flatMap((f) => [...f.callbacks.keys()]);
  const guards = facts.flatMap((f) => [...f.guards.keys()]);
  const subroutine = kind === "subroutine";
  const slot = subroutine ? INSIDE : SLOT;

  if (!isFragment(fragment)) return defect("a Story's subject must be a fragment");

  const placed = subroutine ? Option.none() : resettable(placement);

  const Host = erasedDefinition({
    id: `Story/${compiled.id}`,
    states: [
      OUTSIDE,
      {
        [INSIDE]: subroutine
          ? fragment
          : Flow.state({}, { traits: { [SLOT]: Option.getOrElse(placed, () => fragment) } }),
      },
    ],
    events: {
      Enter: {
        ...Object.fromEntries(inputs.map((f) => [f.name, f.schema])),
        [SUBJECT]: Schema.optionalKey(Schema.Unknown),
      },
      Leave: {},
      Reset: { [SUBJECT]: Schema.Unknown },
      Answer: { answers: Answers },
      ...placement.events,
    },
    memory: {
      ...Object.fromEntries(inputs.map((f) => [f.name, Schema.optionalKey(f.schema)])),
      [ANSWERS]: Flow.initial(Answers, {}),
      [SUBJECT]: Flow.initial(Schema.Unknown, PLACED),
    },
  });

  const machine = erasedMachine(Host, ({ S, E }) => {
    const plainFilling = {
      input: ({ memory }: { readonly memory: Values }) =>
        Object.fromEntries(inputs.map((f) => [f.name, memory[f.name]])),
      callbacks: Object.fromEntries(callbacks.map((name) => [name, {}])),
      // Each guard the fragment asks is answered as the Story last said, else allowed.
      guards: Object.fromEntries(
        guards.map((name) => [
          name,
          ({ memory }: { readonly memory: Values }) => answerOf(memory[ANSWERS], name),
        ]),
      ),
    };

    // A resettable trait's reset value is the stand-in host's subject, as a host's resetOn is.
    const filling = Option.match(placed, {
      onNone: () => plainFilling,
      onSome: () => ({
        ...plainFilling,
        resetOn: ({ memory }: { readonly memory: Values }) => memory[SUBJECT],
      }),
    });

    const exitsOut = Object.fromEntries(exits.map((name) => [name, stateIn(S, OUTSIDE)]));

    const raised = Object.fromEntries(
      Object.keys(placement.events).map((tag) => [tag, { raise: [raiseIn(E, slot, tag)] }]),
    );

    const inside = {
      on: {
        Leave: stateIn(S, OUTSIDE),
        Reset: {
          updateMemory: ({ event }: { readonly event: Values }) => ({ [SUBJECT]: event[SUBJECT] }),
        },
        ...raised,
      },
    };

    return {
      default: stateIn(S, OUTSIDE),
      on: {
        Answer: {
          updateMemory: ({
            event,
            memory,
          }: {
            readonly event: Values;
            readonly memory: Values;
          }) => ({
            [ANSWERS]: { ...recordOf(memory[ANSWERS]), ...recordOf(event["answers"]) },
          }),
        },
      },
      states: {
        [OUTSIDE]: {
          on: {
            Enter: {
              target: stateIn(S, INSIDE),
              updateMemory: ({ event }: { readonly event: Values }) => ({
                ...event,
                [SUBJECT]: Object.hasOwn(event, SUBJECT) ? event[SUBJECT] : PLACED,
              }),
            },
          },
        },
        [INSIDE]: subroutine
          ? { ...inside, ...filling, exits: exitsOut }
          : { ...inside, traits: { [SLOT]: filling } },
      },
    };
  });

  return { machine, ref: actorRef(machine, "alone"), slot };
};

/**
 * A fragment's Story: the fragment alone in a stand-in host, entered with its input, sent its
 * host events, and left; its exits and callbacks are the run's `Exited` and `Called` records.
 */
export type FragmentStory<F extends Storied = Storied, Names extends string = never> = {
  readonly rules: (options: StoryRulesOptions<RuleIdsOfFragment<F>>) => FragmentStory<F, Names>;
  // A trait's first reset value with `{ subject }`; the one-argument form last, so it reads as the
  // fragment's input alone.
  readonly enter: {
    (input: F["Input"]["Type"], options: { readonly subject: ResetValue }): FragmentStory<F, Names>;
    (input: F["Input"]["Type"]): FragmentStory<F, Names>;
  };
  readonly send: (event: F["Event"]["Type"]) => FragmentStory<F, Names>;
  readonly leave: () => FragmentStory<F, Names>;
  readonly reset: KindOf<F> extends "trait"
    ? (subject: ResetValue) => FragmentStory<F, Names>
    : never;
  // A method, so two Stories of one fragment compare without expanding every answer.
  guards(answers: GuardAnswersOf<F>): FragmentStory<F, Names>;
  readonly advance: (duration: Duration.Input) => FragmentStory<F, Names>;
  readonly checkpoint: <const N extends string>(
    name: N & NewName<N, Names>,
  ) => FragmentStory<F, Names | N>;
  readonly run: () => Promise<FragmentStoryRun<F, Names>>;
};

/**
 * A trait's reset value, as its host's `resetOn` filling returns it: compared by `Equal.equals`;
 * null or undefined leaves the trait unplaced.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a resetOn filling may return any value, compared by Equal.equals.
export type ResetValue = unknown;

// Whether a fragment is a trait or a subroutine, from its declaration.
type KindOf<F> = F extends { readonly "~fragment"?: infer X }
  ? Exclude<X, undefined> extends { readonly kind: infer K }
    ? K
    : never
  : never;

type FragmentDefOf<F> = F extends { readonly "~fragment"?: infer X }
  ? Exclude<X, undefined> extends { readonly definition: infer D extends AnyDefinition }
    ? D
    : AnyDefinition
  : AnyDefinition;

/**
 * A finished fragment Story's run: each checkpoint is a cut that also shows the fragment's
 * memory, as its instance had it there (undefined while it is not placed).
 */
export type FragmentStoryRun<F extends Storied, Names extends string> = StoryRun<
  Names,
  FragmentDefOf<F>,
  Cut<FragmentDefOf<F>> & {
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a snapshot shows an unplaced slot as absent, as the host's memory does
    readonly memory: F["Memory"]["Type"] | undefined;
  }
>;

// Any of a fragment's guards answered by name; one the Story leaves unanswered allows.
type Answering<G> = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: a guard the Story leaves unanswered allows
  readonly [N in keyof G]?: true | Denial;
};

/**
 * What a fragment Story's `guards` takes: any of the guards its fragment asks, by name, each
 * answered true or with a denial, never false.
 */
export type GuardAnswersOf<F> = F extends { readonly guards: infer G }
  ? Answering<G>
  : Record<never, never>;

/**
 * What `Story.fragment` takes: a trait or a subroutine, by its `Input` and `Event` Schemas.
 */
export type Storied = Branded<"fragment"> & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a phantom key matching Fragment<X>
  readonly "~fragment"?: FragmentDecl;
  readonly Input: { readonly Type: Values };
  readonly Memory: { readonly Type: Values };
  readonly Event: { readonly Type: { readonly _tag: string } };
};

// The fragment Story as the stand-in host runs it, its names erased.
type Erased = {
  readonly rules: (options: StoryRulesOptions) => Erased;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the erased form of enter's options
  readonly enter: (input: Values, options?: { readonly subject: ResetValue }) => Erased;
  readonly send: (event: { readonly _tag: string }) => Erased;
  readonly leave: () => Erased;
  readonly reset: (subject: ResetValue) => Erased;
  readonly guards: (answers: Readonly<Record<string, true | Denial>>) => Erased;
  readonly advance: (duration: Duration.Input) => Erased;
  readonly checkpoint: (name: string) => Erased;
  readonly run: () => Promise<StoryRun<string>>;
};

// An event token on the stand-in host, recognised before it is called.
// FLOW_STATE_ALLOW_UNKNOWN: the stand-in host's `E` is erased `Values`.
// RETURN_TYPE: a type guard states the event constructor it narrows to.
const isEventToken = (x: unknown): x is (payload: Values) => { readonly _tag: string } & Values =>
  Predicate.isFunction(x);

const eventOf = (E: Values, tag: string, payload: Values) => {
  const token = E[tag];

  return isEventToken(token) ? token(payload) : defect(`the stand-in host has no event ${tag}`);
};

// Where a fragment Story stands: before its enter, entered, or left; a word that cannot act there
// refuses the run at its own step.
type Phase = "Unentered" | "Entered" | "Left";

// The words that move a fragment Story's phase.
type PhaseWord = "enter" | "reset" | "leave";

// Each phase word's row by the phase it finds: the phase it moves to, or why it cannot act.
const PHASES: Record<
  PhaseWord,
  Record<Phase, { readonly to: Phase } | { readonly refuse: InvalidCommandReason }>
> = {
  enter: {
    Unentered: { to: "Entered" },
    Entered: { refuse: "AlreadyEntered" },
    Left: { to: "Entered" },
  },
  reset: {
    Unentered: { refuse: "NotEntered" },
    Entered: { to: "Entered" },
    Left: { refuse: "NotEntered" },
  },
  leave: {
    Unentered: { refuse: "NotEntered" },
    Entered: { to: "Left" },
    Left: { refuse: "NotEntered" },
  },
};

type Refusal = {
  readonly at: number;
  readonly word: PhaseWord;
  readonly reason: InvalidCommandReason;
};

type Chain = {
  readonly empty: Story<never, AnyDefinition, string>;
  readonly steps: ReadonlyArray<Step>;
  readonly phase: Phase;
  readonly refused: Option.Option<Refusal>;
};

// RETURN_TYPE: each word returns the erased fragment Story.
const fragmentStoryOf = (chain: Chain, ref: ReturnType<typeof hostOf>["ref"]): Erased => {
  const { empty, steps, phase, refused } = chain;

  type Word = (story: Story<never, AnyDefinition, string>) => Story<never, AnyDefinition, string>;

  const stepsOf = (words: ReadonlyArray<Word>) => [
    ...steps,
    ...words.flatMap((word) => word(empty).steps),
  ];

  const next = (...words: ReadonlyArray<Word>) =>
    fragmentStoryOf({ ...chain, steps: stepsOf(words) }, ref);

  // A phase word by its row; the first refusal is the run's, and the words after it add nothing.
  // RETURN_TYPE: each word returns the erased fragment Story.
  const inPhase = (word: PhaseWord, words: ReadonlyArray<Word>): Erased => {
    if (Option.isSome(refused)) return fragmentStoryOf(chain, ref);

    const row = PHASES[word][phase];

    return fragmentStoryOf(
      "to" in row
        ? { ...chain, steps: stepsOf(words), phase: row.to }
        : { ...chain, refused: Option.some({ at: steps.length, word, reason: row.refuse }) },
      ref,
    );
  };

  const E = ref.machine.definition.E;

  return {
    rules: entry("Story.fragment.rules", (options) =>
      fragmentStoryOf({ ...chain, empty: empty.rules(options) }, ref),
    ),
    enter: entry("Story.fragment.enter", (input, options) =>
      inPhase("enter", [
        (s) => s.ensure(ref),
        (s) =>
          s.send(
            ref,
            eventOf(
              E,
              "Enter",
              options === undefined ? input : { ...input, [SUBJECT]: options.subject },
            ),
          ),
      ]),
    ),
    reset: entry("Story.fragment.reset", (subject) =>
      inPhase("reset", [(s) => s.send(ref, eventOf(E, "Reset", { [SUBJECT]: subject }))]),
    ),
    send: entry("Story.fragment.send", (event) => next((s) => s.send(ref, event))),
    leave: entry("Story.fragment.leave", () =>
      inPhase("leave", [(s) => s.send(ref, eventOf(E, "Leave", {}))]),
    ),
    guards: entry("Story.fragment.guards", (answers) =>
      next(
        (s) => s.ensure(ref),
        (s) => s.send(ref, eventOf(E, "Answer", { answers })),
      ),
    ),
    advance: entry("Story.fragment.advance", (duration) => next((s) => s.advance(duration))),
    checkpoint: entry("Story.fragment.checkpoint", (name) =>
      fragmentStoryOf({ ...chain, steps: [...steps, StepData.checkpoint({ name })] }, ref),
    ),
    run: entry("Story.fragment.run", () =>
      Option.match(refused, {
        onNone: () => empty.run({ steps }),
        // The steps before the refused word run; the word then rejects at the time they reached.
        onSome: ({ at, word, reason }) =>
          empty.run({ steps: steps.slice(0, at) }).then((ran) =>
            Promise.reject(
              new StoryInvalidCommand({
                problem: `${reason}: ${word} on the fragment`,
                reason,
                step: Option.some(at),
                now: Option.some(ran.end.now),
                trace: Option.some(ran.trace),
              }),
            ),
          ),
      }),
    ),
  };
};

/**
 * A Story of one fragment alone (`Story.fragment(F, { id, runRules })`).
 *
 * **When to use**
 *
 * To test a trait or a subroutine by itself: `.enter(input)` places it with its input, `.send`
 * sends one of its host events, `.leave()` leaves it, as its host's own transition would.
 *
 * **Details**
 *
 * The fragment sits in a stand-in host that fills each callback with nothing and takes each exit
 * out. Every exit taken is an `Exited` record and every callback notified (`whenAbandoned`'s
 * included) a `Called` record of the run.
 */
export const fragmentStory = door<
  // RETURN_TYPE: the exported fragment Story with no checkpoints yet.
  <F extends Storied>(
    fragment: F,
    options: { readonly id: string; readonly runRules: ReadonlyArray<Rule> },
  ) => FragmentStory<F>
>(
  "Story.fragment",
  (
    fragment: Container,
    options: { readonly id: string; readonly runRules: ReadonlyArray<Rule> },
  ) => {
    const { machine, ref, slot } = hostOf(fragment);

    Option.map(compiledOption(machine), markSyntheticFragmentHost);

    const setup = runtimeSetup({
      app: app({ id: `story-${options.id}`, machines: { alone: machine } }),
    });

    return fragmentStoryOf(
      {
        empty: storyOf<AnyDefinition, string>(
          {
            config: configOf(setup),
            fixtures: [],
            world: [],
            runRules: options.runRules,
            off: { ids: [], all: false },
            focus: Option.some({ actor: actorIdOf(ref), slot: Option.some(slot) }),
          },
          options.id,
        ),
        steps: [],
        phase: "Unentered",
        refused: Option.none(),
      },
      ref,
    );
  },
);
