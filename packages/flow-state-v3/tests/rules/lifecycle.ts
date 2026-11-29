import { Data, Option } from "effect";
import { Evidence, runFrom, SubjectId, PartCause, StepShown } from "../../src/host/internals.ts";
import { TraceRecord } from "../../src/host/trace.ts";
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

const StepEnum = Data.taggedEnum<Step>();

const WorldWordEnum = Data.taggedEnum<WorldWord>();

// A rule over every fixture's samples has refs of none, so it writes ensure and forget steps as data.
// RETURN_TYPE: a step, as a Story holds it.
const ensureOf = (actor: Actor, context: Ensure["context"]): Step =>
  StepEnum.ensure({ actor, context });

// RETURN_TYPE: a step, as a Story holds it.
const forgetOf = (actor: Actor): Step => StepEnum.dispose({ actor, how: "forget" });

const refuse = Step.world({ words: [Fake.storage.refuse()] });

const settle = Step.advance({ duration: "2 minutes" });

type Wire = Extract<WorldWord, { readonly _tag: "wire" }>;

// A rule over every fixture's samples has handles of none, so it writes the wire words on the
// endpoint a call reached as data, as the endpoint's handle makes them.
// RETURN_TYPE: a world step, as a Story holds it.
const onWire = (call: Pick<Wire, "server" | "endpoint">, word: "hold" | "release"): Step =>
  Step.world({
    words: [WorldWordEnum.wire({ ...call, word, at: "request", times: 1 })],
  });

// Each piece of a run's evidence with the step that gave it.
const steppedOf = (run: StoryRun) => {
  let step = -1;

  return run.trace.events.flatMap(({ record }) => {
    if (TraceRecord.$is("Step")(record)) step = record.index;

    return TraceRecord.$is("Runtime")(record) ? [{ step, evidence: record.evidence }] : [];
  });
};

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
 * - `copy around a reload`, where the sends write from a copy: the copy's last call held with its
 *   send given again behind it, and answered only after the copy is removed and added again; then held while the copy is frozen across a reload
 *   and removed; then the copy added again with its write's acknowledgement refused. Each write's
 *   ending must reach its own copy or a later one, and none a released one's.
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
    (e) => Evidence.$is("Turn")(e) && e.steps.some((s) => StepShown.$is("Start")(s)),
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

  const stepped = steppedOf(plain);

  // The first step after the held call that freezes a copy, as the host closing does.
  const freezing = (from: number) =>
    stepped.find(
      ({ step, evidence }) =>
        step > from &&
        Evidence.$is("Turn")(evidence) &&
        evidence.steps.some((s) => StepShown.$is("Freeze")(s)),
    )?.step ?? -1;

  // The steps whose turns minted a copy's write: an operation at a path below the root.
  const copyWrites = new Set(
    stepped.flatMap(({ step, evidence }) =>
      Evidence.$is("Minted")(evidence) && evidence.operation.includes(".") ? [step] : [],
    ),
  );

  // The last call a copy's write makes, held from the step that makes it on.
  const copyCall = Option.flatMap(
    Option.fromUndefinedOr(plain.end.calls.findLast((c) => copyWrites.has(c.step))),
    (call) =>
      Option.map(
        Option.fromUndefinedOr(samples.servers.find(({ server }) => server.name === call.server)),
        ({ server }) => ({ server, endpoint: call.endpoint, step: call.step }),
      ),
  );

  // The three passes of the copy Story over the sends, `at` the index of the copy's held call
  // among them. Late: the copy's write is held, its send given again so a second write waits
  // behind it, the copy removed and added again, and only then the held call answered. Frozen: the
  // write is held, the first later send that freezes a copy runs, a reload restores the write
  // unsure for the frozen copy, and the rest of the sends remove it. Refused: the copy is added
  // again with its write's acknowledgement refused, so it is never sent.
  const passes = (call: { readonly step: number } & Pick<Wire, "server" | "endpoint">) => {
    const at = call.step - ensureAll.length;
    const frozen = freezing(call.step) - ensureAll.length;

    const held = [...sends.slice(0, at), onWire(call, "hold"), sends[at]].flatMap((s) =>
      s === undefined ? [] : [s],
    );

    const late = [
      ...held,
      ...sends.slice(at, at + 1),
      ...sends.slice(at + 1),
      ...sends,
      onWire(call, "release"),
      settle,
    ];

    const thawed =
      frozen < 0
        ? [...sends.slice(at + 1), Step.reload(), ...ensureAll]
        : [
            ...sends.slice(frozen, frozen + 1),
            Step.reload(),
            ...ensureAll,
            ...sends.slice(at + 1).filter((_, n) => n !== frozen - at - 1),
          ];

    const refused = [...sends.slice(0, at), refuse, ...sends.slice(at)];

    return [...late, ...held, ...thawed, ...refused];
  };

  const copyAroundReload = Option.filter(
    Option.map(copyCall, (call) => ({
      name: "copy around a reload",
      samples,
      steps: [...ensureAll, ...passes(call), settle, Step.reload(), ...ensureAll, settle],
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
      frames: false,
      digestKey: new Uint8Array(32),
    },
  ).run;
};

/**
 * The attempts a run sent that no Ended evidence closes: after the Runtime's disposal every row is
 * closed as evidence, none dropped (Actors I41), so a disposal's run names none.
 */
export const unended = (run: StoryRun) => {
  const ended = new Set(
    run.evidence.flatMap((e) => (Evidence.$is("Ended")(e) ? Option.toArray(e.attempt) : [])),
  );

  return run.evidence.flatMap((e) =>
    Evidence.$is("Sent")(e) && !ended.has(e.attempt)
      ? [`Actors I41: ${e.operation} ${e.attempt} never ended`]
      : [],
  );
};

// A copy: an actor's scope at an address text ("" for the root), and how many times a copy was
// started there before, so a copy added again is told from the one it replaces.
type Copy = { readonly address: string; readonly start: number };

// The path of an address text without its keys: `parts[s1]/picture` is `parts.picture`.
const pathOf = (address: string) => address.replaceAll(/\[[^\]]*\]/gu, "").replaceAll("/", ".");

const copyText = ({ address, start }: Copy) =>
  address === "" ? "the root" : `${address} (copy ${String(start)})`;

/**
 * Where each write's ending was heard against the copy that started it: an ending is heard by that
 * copy or, once it is gone, by a later copy of its subject, never by another scope (Changes R3,
 * R17), and a later copy hears no ending of an Attempt released before it (WriteLanes R16, I15). A
 * write's copy is the part of the turn that minted it at the operation's path (`parts.picture.put`
 * at `parts[s1]/picture`), where one part alone is; its hearer is the source of the turn its
 * delivery starts.
 */
export const copyHearings = (run: StoryRun) => {
  const seen = hearingsOf(run.evidence);

  return seen.heard.flatMap(([attempt, by]) =>
    Option.toArray(Option.fromUndefinedOr(seen.started.get(attempt))).flatMap((from) =>
      verdictOf(attempt, from, by, seen.released.has(attempt)),
    ),
  );
};

// What a run's evidence tells of its copies: how many times a copy started at each address, the
// copy each write was minted by, the Attempts released, and each delivery with the copy that heard
// it.
const hearingsOf = (evidence: ReadonlyArray<Evidence>) => {
  const seen = {
    starts: new Map<string, number>(),
    started: new Map<string, Copy>(),
    released: new Set<string>(),
    heard: new Array<readonly [attempt: string, by: Copy]>(),
    parts: new Array<string>(),
    delivered: new Array<string>(),
  };

  for (const e of evidence) noteHearing(seen, e);

  return seen;
};

type Seen = ReturnType<typeof hearingsOf>;

const copyAt = (seen: Seen, address: string) => ({
  address,
  start: seen.starts.get(address) ?? 0,
});

// The one part of the minting turn at the operation's path, if one alone is.
const minterOf = (seen: Seen, operation: string) => {
  const path = operation.split(".").slice(0, -1).join(".");
  const at = seen.parts.filter((address) => pathOf(address) === path);

  return at.length === 1
    ? Option.map(Option.fromUndefinedOr(at[0]), (address) => copyAt(seen, address))
    : Option.none<Copy>();
};

// A turn: the copies it starts are counted, and a delivery just before it is heard by its source.
const noteTurn = (seen: Seen, e: Extract<Evidence, { readonly _tag: "Turn" }>) => {
  for (const step of e.steps)
    if (StepShown.$is("Start")(step))
      seen.starts.set(step.address, (seen.starts.get(step.address) ?? 0) + 1);

  const source = copyAt(seen, e.parts.find((p) => PartCause.$is("Source")(p.cause))?.address ?? "");

  seen.parts.splice(0, seen.parts.length, ...e.parts.map((p) => p.address));
  seen.heard.push(...seen.delivered.map((attempt) => [attempt, source] as const));
  seen.delivered.splice(0);
};

const noteMinted = (seen: Seen, e: Extract<Evidence, { readonly _tag: "Minted" }>) =>
  Option.map(minterOf(seen, e.operation), (copy) => seen.started.set(e.attempt, copy));

const noteLane = (seen: Seen, e: Extract<Evidence, { readonly _tag: "Lane" }>) =>
  e.kind === "Released" && Option.map(e.attempt, (attempt) => seen.released.add(attempt));

const noteDelivered = (seen: Seen, e: Extract<Evidence, { readonly _tag: "Delivered" }>) =>
  seen.delivered.splice(0, seen.delivered.length, ...Option.toArray(e.attempt));

const noteHearing = (seen: Seen, e: Evidence) => {
  if (Evidence.$is("Turn")(e)) noteTurn(seen, e);
  else if (Evidence.$is("Minted")(e)) noteMinted(seen, e);
  else if (Evidence.$is("Lane")(e)) noteLane(seen, e);
  else if (Evidence.$is("Delivered")(e)) noteDelivered(seen, e);
};

// One delivery's verdict: heard by another scope, or by a later copy though released.
const verdictOf = (attempt: string, from: Copy, by: Copy, released: boolean) => {
  if (from.address !== by.address)
    return [`${attempt} started at ${copyText(from)} is heard at ${copyText(by)}`];

  return from.start !== by.start && released
    ? [`${attempt}, released, is heard by ${copyText(by)}, a later copy`]
    : [];
};
