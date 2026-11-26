import { Option } from "effect";
import { runFrom, SubjectId } from "../../src/host/internals.ts";
import { manifests } from "../../fixtures/index.ts";
import {
  Fake,
  type Samples,
  Step,
  type StoryRun,
  type WorldWord,
} from "../../src/host/testing/index.ts";

type Ensure = Extract<Step, { readonly _tag: "ensure" }>;

type Actor = Ensure["actor"];

// A rule over every fixture's samples has refs of none, so it writes ensure and forget steps as data.
// RETURN_TYPE: a step, as a Story holds it.
const ensureOf = (actor: Actor, context: Ensure["context"]): Step => ({
  _tag: "ensure",
  actor,
  context,
});

// RETURN_TYPE: a step, as a Story holds it.
const forgetOf = (actor: Actor): Step => ({ _tag: "dispose", actor, how: "forget" });

const refuse = Step.world({ words: [Fake.storage.refuse()] });

const settle = Step.advance({ duration: "2 minutes" });

type Wire = Extract<WorldWord, { readonly _tag: "wire" }>;

// A rule over every fixture's samples has handles of none, so it writes the wire words on the
// endpoint a call reached as data, as the endpoint's handle makes them.
// RETURN_TYPE: a world step, as a Story holds it.
const onWire = (call: Pick<Wire, "server" | "endpoint">, word: "hold" | "release"): Step =>
  Step.world({
    words: [{ _tag: "wire", ...call, word, at: "request", times: 1 }],
  });

/** A named lifecycle Story: one fixed sequence of a fixture's samples, and the rule it crosses. */
export type Lifecycle = {
  readonly name: string;
  readonly samples: Samples;
  readonly steps: ReadonlyArray<Step>;
};

/**
 * The lifecycle Stories of one samples set whose identities persist, each one fixed sequence over
 * its actors and sends, crossing a pair the stress sweeps found bugs in:
 *
 * - `refused forget of <actor>`, one per actor: a newer release writes the store, which refuses the
 *   next write, and a reload's boot keeps the newer records; the actor is forgotten and ensured
 *   again before its refused removal is captured, and a reload brings every actor back;
 * - `dispose in flight`: the last call the sends make is held, the store refuses the next write,
 *   the Runtime is disposed, and the held call is released;
 * - `copy around a reload`, where the sends start a copy: the last call is held and a reload right
 *   after it restores the call unsure, the rest of the sends remove the copy, and the sends add it
 *   again before another reload.
 *
 * The Story's own run of its sends names the step and endpoint of its last call, whether it starts
 * a copy, and whether it saves any record; a samples set that saves none has no lifecycle Story.
 */
export const lifecyclesOf = async (samples: Samples) => {
  const ensureAll = samples.actors.map(({ actor, context }) => ensureOf(actor, context));
  const sends = samples.steps;
  const opening = [...ensureAll, ...sends];
  const plain: StoryRun = await samples.story.run({ steps: opening });

  // The last call the sends make, which is held from the step that makes it on.
  const lastCall = Option.flatMap(Option.fromUndefinedOr(plain.end.calls.at(-1)), (call) =>
    Option.map(
      Option.fromUndefinedOr(samples.servers.find(({ server }) => server.name === call.server)),
      ({ server }) => ({ server, endpoint: call.endpoint, step: call.step }),
    ),
  );

  const heldFrom = (call: { readonly step: number } & Pick<Wire, "server" | "endpoint">) => [
    ...opening.slice(0, call.step),
    onWire(call, "hold"),
    ...opening.slice(call.step),
  ];

  const copies = plain.evidence.some(
    (e) => e._tag === "Turn" && e.steps.some((s) => s._tag === "Start"),
  );

  // A samples set whose sends save nothing gives a refusal no write to take.
  const saves = plain.end.records.batches.length > 0;

  // One actor forgotten and ensured again while its removal is still to be captured, per actor.
  const refusedForget = samples.actors.flatMap(({ name, actor, context }) =>
    saves
      ? [
          Option.some({
            name: `refused forget of ${name}`,
            samples,
            steps: [
              ...ensureAll,
              Step.world({ words: [Fake.storage.mutate("formatPlusOne")] }),
              refuse,
              Step.reload(),
              forgetOf(actor),
              ensureOf(actor, context),
              settle,
              settle,
              Step.reload(),
              ...ensureAll,
              settle,
            ],
          }),
        ]
      : [],
  );

  const disposeInFlight = Option.map(lastCall, (call) => ({
    name: "dispose in flight",
    samples,
    steps: [
      ...heldFrom(call),
      refuse,
      Step.disposeRuntime({ forget: false }),
      onWire(call, "release"),
      settle,
    ],
  }));

  const copyAroundReload = Option.filter(
    Option.map(lastCall, (call) => ({
      name: "copy around a reload",
      samples,
      steps: [
        ...opening.slice(0, call.step),
        onWire(call, "hold"),
        ...opening.slice(call.step, call.step + 1),
        Step.reload(),
        ...ensureAll,
        ...opening.slice(call.step + 1),
        ...sends,
        settle,
        Step.reload(),
        ...ensureAll,
        settle,
      ],
    })),
    () => copies,
  );

  return {
    saves,
    lifecycles: [...refusedForget, disposeInFlight, copyAroundReload].flatMap((l) =>
      Option.toArray(l),
    ),
  };
};

/**
 * Every pairs entry whose identities persist: the fixtures with saved records, each samples set
 * once.
 */
export const persistedSamples = manifests.flatMap((m) =>
  m.pairs.filter((p) => p.reach.persisted).map((p) => ({ fixture: m.name, samples: p.samples })),
);

/**
 * Runs a lifecycle Story as the sequence sweep runs its sequences: with the image of each committed
 * cut noted at every quiescent step, which the Records I20 rules judge, and with an armed word no
 * call or write took reported, not failed.
 */
export const imaged = ({ samples, name, steps }: Lifecycle) => {
  let next = 0;

  const source = () => {
    const step = steps[next];
    next += 1;

    return step ?? ("done" as const);
  };

  return runFrom(
    samples.story[SubjectId],
    `${samples.id}/lifecycle-${name.replaceAll(" ", "-")}`,
    source,
    {
      seed: Option.none(),
      lenient: true,
      images: true,
    },
  ).run;
};

/**
 * The attempts a run sent that no Ended evidence closes: after the Runtime's disposal every row is
 * closed as evidence, none dropped (Actors I41), so a disposal's run names none.
 */
export const unended = (run: StoryRun) => {
  const ended = new Set(
    run.evidence.flatMap((e) => (e._tag === "Ended" ? Option.toArray(e.attempt) : [])),
  );

  return run.evidence.flatMap((e) =>
    e._tag === "Sent" && !ended.has(e.attempt)
      ? [`Actors I41: ${e.operation} ${e.attempt} never ended`]
      : [],
  );
};
