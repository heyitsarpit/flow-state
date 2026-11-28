import type { AnyDefinition } from "../../definition.ts";
import { Data, Formatter, Option, Predicate, Result } from "effect";
import { Evidence } from "../../core/evidence.ts";
import { RuntimeDefaults } from "../../core/defaults.ts";
import type { Phase } from "../../core/world.ts";
import { type ActorId, actorKey, sameActor } from "../../core/world.ts";
import { closing, generateSource, pendingOf, quieting, runSource } from "./generate.ts";
import type { Source, StoryRun, View } from "./run.ts";
import { print, type Samples } from "./samples.ts";
import { endpointOf } from "./fake.ts";
import { Step, StepData, StoryScriptFault, WorldWord } from "./steps.ts";
import { SubjectId } from "./story.ts";
import {
  attachRunToolingMeta,
  Horizon,
  judgeAndRecord,
  type Rule,
  runToolingMetaOf,
} from "./verdict.ts";
import { entry } from "../../entry.ts";

const horizonOfSweep = (pending: ReadonlyArray<string>, evidenceCount: number) => {
  if (pending.length > 0) return Option.some(Horizon.Pending({ pending }));

  if (evidenceCount === 0) return Option.some(Horizon.NoEvidence());

  return Option.none<Horizon>();
};

const judgeSweepRun = (
  samples: Samples,
  run: StoryRun,
  properties: ReadonlyArray<Rule>,
  pending: ReadonlyArray<string>,
) => {
  const subject = samples.story[SubjectId];
  const horizon = horizonOfSweep(pending, run.evidence.length);

  const maybeMeta = runToolingMetaOf(run);

  if (Option.isSome(maybeMeta)) {
    attachRunToolingMeta(run, {
      ...maybeMeta.value,
      unused: [],
      horizon,
    });
  }

  const combinedRules = [...subject.runRules];
  const seen = new Set<Rule>(combinedRules);

  for (const p of properties) {
    if (!seen.has(p)) {
      seen.add(p);
      combinedRules.push(p);
    }
  }

  const verdict = judgeAndRecord(
    run,
    combinedRules,
    { expectBroken: [], off: subject.off.ids },
    subject.off.all,
  );

  const breaches = verdict.broken.map((b) =>
    b.summary.startsWith(b.rule) ? b.summary : `${b.rule}: ${b.summary}`,
  );

  if (Option.isSome(verdict.unfinished)) {
    breaches.push(`unfinished: ${verdict.unfinished.value}`);
  }

  if (Option.isSome(verdict.inconclusive)) {
    Horizon.$match(verdict.inconclusive.value, {
      Pending: ({ pending: left }) => {
        for (const p of left) breaches.push(`inconclusive: ${p} at the horizon`);
      },
      NoEvidence: () => {
        breaches.push("inconclusive: the run recorded no evidence");
      },
      Unshared: () => {
        breaches.push("inconclusive: no step touched two fixtures");
      },
      Arbitrary: ({ reason }) => {
        breaches.push(`inconclusive: ${reason}`);
      },
    });
  }

  return breaches;
};

/**
 * The phases a write's head can stand in, as the pair sweep crosses them.
 */
export const PHASES: ReadonlyArray<Phase["_tag"]> = [
  "Acknowledging",
  "Unsent",
  "WaitRecord",
  "Withdrawing",
  "Recapturing",
  "Resending",
  "OnWire",
  "Cancelling",
  "Held",
];

/**
 * The faults the pair sweep gives a write in each phase: a reload, a lost answer, a refused storage
 * write, the actor's disposal, forget and release, and the Runtime's disposal with its bound.
 */
export const FAULTS = [
  "reload",
  "lost answer",
  "storage refusal",
  "actor disposal",
  "forget",
  "release",
  "disposal bound",
] as const;

/**
 * One of the pair sweep's faults.
 */
export type Fault = (typeof FAULTS)[number];

type CellOutcome = Data.TaggedEnum<{
  Reached: { breaches: ReadonlyArray<string>; story: string };
  Unreached: {
    why: "the fault did not fire" | "the drive did not replay to the phase";
    story: string;
  };
}>;

/**
 * Constructors and matchers for a pair-sweep cell's outcome.
 */
export const CellOutcome = Data.taggedEnum<CellOutcome>();

type UnreachedPhaseOutcome = Data.TaggedEnum<{
  Unreached: { why: "no write in the phase" };
}>;

const UnreachedPhaseOutcome = Data.taggedEnum<UnreachedPhaseOutcome>();

/**
 * One cell of the pair sweep: a phase and a fault. Reached, it holds the rules' breaches and the
 * run printed as a Story; unreached, why: no drive put a write in the phase, the drive replayed did
 * not put it there again, or the fault could not fire while a write stood there.
 */
export type Cell = {
  readonly phase: Phase["_tag"];
  readonly fault: Fault;
  readonly outcome: CellOutcome | UnreachedPhaseOutcome;
};

type Reach = { readonly prefix: ReadonlyArray<Step>; readonly actor: ActorId };

const standing = (view: View, phase: Phase["_tag"], actor: ActorId) =>
  view.lanes().some((lane) => lane.phase === phase && lane.actor === actorKey(actor));

// Drives one seed and notes, for each phase, the steps before a write first stood in it.
const reachOf = (samples: Samples, seed: number, found: Map<string, Reach>) => {
  const inner = generateSource(samples, "drive", seed);
  const given: Array<Step> = [];

  const source: Source = (view) => {
    for (const lane of view.lanes()) {
      const actor = samples.actors.find((a) => actorKey(a.actor) === lane.actor);

      if (!found.has(lane.phase) && actor !== undefined)
        found.set(lane.phase, { prefix: [...given], actor: actor.actor });
    }

    const step = inner(view);

    if (Predicate.isObject(step)) given.push(step);

    return step;
  };

  runSource(samples, `${samples.id}/drive-${seed}`, source);
};

// Only a head on the wire has a call whose answer can be lost.
const ON_WIRE: ReadonlySet<Phase["_tag"]> = new Set<Phase["_tag"]>(["OnWire", "Cancelling"]);

// Whether a call's input carries a value the server keys a write by (its Attempt's id, or a
// declared idempotency field's value), as any of its values.
// FLOW_STATE_ALLOW_UNKNOWN: a call's input and a key's value have the contract's own types.
// RETURN_TYPE: the function recurses, so its result type cannot be inferred.
const carries = (input: unknown, key: unknown): boolean =>
  input === key || (Predicate.isObject(input) && Object.values(input).some((v) => carries(v, key)));

// The held call of a write standing in the phase: the one carrying what the server keys its
// Attempt by, and only when it is its endpoint's oldest held call, the one a wire word acts on.
// The actor's writes in the phase are tried in lane order; a write whose call carries no key (a
// request with no idempotency) has none.
const callOf = (view: View, phase: Phase["_tag"], actor: ActorId) =>
  Option.fromUndefinedOr(
    view
      .lanes()
      .filter((lane) => lane.phase === phase && lane.actor === actorKey(actor))
      .flatMap((lane) =>
        view.held.filter(
          (call) =>
            lane.keyedBy.every((key) => carries(call.input, key)) &&
            view.held.find((h) => h.server === call.server && h.endpoint === call.endpoint) ===
              call,
        ),
      )[0],
  );

// Whether the oldest held store write, the one `refuseHeld` refuses, acknowledges the write
// standing in the phase.
const waitsOnHeld = (view: View, phase: Phase["_tag"], actor: ActorId) =>
  view
    .lanes()
    .some(
      (lane) =>
        lane.phase === phase &&
        lane.actor === actorKey(actor) &&
        (view.inflight[0] ?? []).includes(lane.attempt),
    );

// The steps of a fault given while a write stands in its phase, or none when it cannot fire there.
// A storage refusal refuses the held write the write waits on; with none, it refuses the next
// write, which fires later, when that write is issued, and is judged then.
const faultOf = (fault: Fault, phase: Phase["_tag"], actor: ActorId, view: View) => {
  const steps: Record<Fault, () => ReadonlyArray<Step>> = {
    reload: () => [Step.reload({ reattach: true, inflight: "abort" })],
    "lost answer": () =>
      Option.match(ON_WIRE.has(phase) ? callOf(view, phase, actor) : Option.none(), {
        onNone: () => [],
        onSome: ({ server, endpoint }) => [
          StepData.world({ words: [endpointOf(server, endpoint).lose()] }),
        ],
      }),
    "storage refusal": () => [
      StepData.world({
        words: [
          WorldWord.storage({
            word: waitsOnHeld(view, phase, actor) ? "refuseHeld" : "refuse",
            reason: waitsOnHeld(view, phase, actor) ? "aborted" : "failed",
          }),
        ],
      }),
    ],
    // An app closes a provider's consumers before it: the Runtime refuses it while they are bound.
    "actor disposal": () =>
      closing(view, actor).map((closed) => StepData.dispose({ actor: closed, how: "dispose" })),
    forget: () => [StepData.dispose({ actor, how: "forget" })],
    release: () => Array.from({ length: view.uses(actor) }, () => StepData.detach({ actor })),
    "disposal bound": () => [
      StepData.disposeRuntime({ forget: false }),
      StepData.advance({ duration: RuntimeDefaults.disposalBound }),
    ],
  };

  return steps[fault]();
};

// Where one run of a cell stands: driving the prefix to the phase; given a fault where the write
// did not stand in the phase again; given one that could not fire there; a refusal waiting for its
// write (the writes issued before it); or fired. A refusal is given even where the replay missed
// the phase, and fires if its write stands later; `replayed` says whether the replay reached it.
type CellRun = Data.TaggedEnum<{
  Driving: {};
  Missed: {};
  Unfired: {};
  Waiting: { issuedBefore: number; replayed: boolean };
  Fired: { replayed: boolean };
}>;

const CellRun = Data.taggedEnum<CellRun>();

// One run of a cell: the drive's steps to the phase, the fault, at most one nudge (a sample step
// of the write's actor, which gives it a turn to write while a refusal waits), then quiet.
const tryCell = (
  samples: Samples,
  id: string,
  phase: Phase["_tag"],
  fault: Fault,
  reach: Reach,
  nudge: Option.Option<Step>,
) => {
  const queue = [...reach.prefix];
  const quiet = quieting();
  let run: CellRun = CellRun.Driving();
  // The steps that began with the write in its phase: a refusal fires when the batch it refuses
  // was issued in one of them, whenever its answer comes, since answers come in issue order.
  const stoodAt = new Set<number>();
  let at = 0;
  let pending: ReadonlyArray<string> = [];

  const waits = [
    ...Option.toArray(nudge),
    StepData.world({ words: [WorldWord.storage({ word: "release", reason: "failed" })] }),
  ];

  const quietly: Source = (view) => {
    const step = quiet(view);

    if (step === "done") pending = pendingOf(view);

    return step;
  };

  // The drive's steps replayed must leave the write in its phase; a fault given elsewhere would
  // judge some other cell.
  const give = (view: View) => {
    const stood = standing(view, phase, reach.actor);
    const steps = stood ? faultOf(fault, phase, reach.actor, view) : [];

    const refusal = fault === "storage refusal";

    if (refusal && !(stood && waitsOnHeld(view, phase, reach.actor)))
      run = CellRun.Waiting({ issuedBefore: view.writes.length, replayed: stood });
    else if (!stood) run = CellRun.Missed();
    else run = steps.length === 0 ? CellRun.Unfired() : CellRun.Fired({ replayed: true });
    queue.push(...steps);

    return "skip" as const;
  };

  // While a refusal waits for its write, the nudge, then a held write's release, give it one; once
  // the write's own batch is the oldest held, that batch is refused.
  const wait = (view: View, issuedBefore: number, replayed: boolean) => {
    const refused = view.writes.slice(issuedBefore).find((w) => w.status === "refused");
    const stood = standing(view, phase, reach.actor);

    if (refused !== undefined && stoodAt.has(refused.step)) {
      run = CellRun.Fired({ replayed });

      return quietly(view);
    }

    if (stood && waitsOnHeld(view, phase, reach.actor)) {
      run = CellRun.Fired({ replayed });

      return StepData.world({
        words: [WorldWord.storage({ word: "refuseHeld", reason: "aborted" })],
      });
    }

    const step = stood ? waits.shift() : undefined;
    const pointless = step?._tag === "world" && view.inflight.length === 0;

    return step === undefined || pointless ? quietly(view) : step;
  };

  const next: Source = (view) => {
    const prefixed = queue.shift();

    if (prefixed !== undefined) return prefixed;

    return CellRun.$match(run, {
      Driving: () => give(view),
      Waiting: ({ issuedBefore, replayed }) => wait(view, issuedBefore, replayed),
      Missed: () => quietly(view),
      Unfired: () => quietly(view),
      Fired: () => quietly(view),
    });
  };

  const source: Source = (view) => {
    const step = next(view);

    if (Predicate.isObject(step)) {
      if (standing(view, phase, reach.actor)) stoodAt.add(at);
      at += 1;
    }

    return step;
  };

  try {
    const generated = runSource(samples, id, source);
    const fired = CellRun.$is("Fired")(run);

    const replayed = CellRun.$match(run, {
      Driving: () => false,
      Missed: () => false,
      Unfired: () => true,
      Waiting: (w) => w.replayed,
      Fired: (f) => f.replayed,
    });

    return { steps: generated.steps, run: Option.some(generated.run), fired, replayed, pending };
  } catch (fault) {
    // A drive that does not replay can fail its own script (a release with nothing held) before
    // the fault is given: that cell is unreached, not a fault of the sweep.
    if (fault instanceof StoryScriptFault && CellRun.$is("Driving")(run))
      return { steps: reach.prefix, run: Option.none(), fired: false, replayed: false, pending };

    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a script fault after the fault is given is a defect of the sweep, never a finding about the app
    throw fault;
  }
};

// RETURN_TYPE: the exported Cell contract, which the two outcomes' literals would widen.
const cellOf = (
  samples: Samples,
  phase: Phase["_tag"],
  fault: Fault,
  reach: Reach,
  properties: ReadonlyArray<Rule>,
): Cell => {
  const id = `${samples.id}/${phase}-${fault.replaceAll(" ", "-")}`;

  const nudges = samples.steps
    .filter((s) => StepData.$is("send")(s) && sameActor(s.actor, reach.actor))
    .map(Option.some);

  const tries =
    fault === "storage refusal" ? [Option.none<Step>(), ...nudges] : [Option.none<Step>()];

  const first = tryCell(samples, id, phase, fault, reach, Option.none());

  const { steps, run, fired, replayed, pending } = first.fired
    ? first
    : (tries
        .slice(1)
        .map((nudge) => tryCell(samples, id, phase, fault, reach, nudge))
        .find((t) => t.fired) ?? first);

  return Option.match(
    Option.filter(run, () => fired),
    {
      onSome: (reached) => ({
        phase,
        fault,
        outcome: CellOutcome.Reached({
          breaches: judgeSweepRun(samples, reached, properties, pending),
          story: print(samples, id, steps),
        }),
      }),
      onNone: () => ({
        phase,
        fault,
        outcome: CellOutcome.Unreached({
          why: replayed ? "the fault did not fire" : "the drive did not replay to the phase",
          story: print(samples, id, steps),
        }),
      }),
    },
  );
};

/**
 * The lifecycle verbs the pair sweep's sequences cross, beside the host words of one tab.
 */
const VERB = {
  ensure: "ensure",
  send: "send",
  capture: "capture",
  dispose: "dispose",
  forget: "forget",
  reload: "reload",
  newer: "newer release's write",
  host: "host",
} as const;

type Verb = (typeof VERB)[keyof typeof VERB];

// One word of a sequence: its verb, the host-event words it expresses, and its steps where it is
// enabled (none where it is not).
type Word = {
  readonly verb: Verb;
  readonly label: string;
  readonly host: ReadonlyArray<string>;
  readonly steps: (view: View) => ReadonlyArray<Step>;
};

const storageWord = (word: "hold" | "refuse" | "release" | "close" | "refuseLoad") =>
  StepData.world({ words: [WorldWord.storage({ word, reason: "failed" })] });

// The words of one tab over a samples set: each actor's ensure, dispose and forget, each distinct
// send of the samples, a capture (a hide and a show), a reload heard and a crash unheard, a newer
// release's write, and the store's and clock's honest words.
// RETURN_TYPE: every word of the alphabet is a Word, whose literals alone would narrow it.
const lifecycleWords = (samples: Samples): ReadonlyArray<Word> => {
  const live = (view: View, actor: ActorId) => !view.disposed && view.uses(actor) > 0;

  const actors = samples.actors.flatMap(({ actor, context }) => [
    {
      verb: VERB.ensure,
      label: `ensure ${actor.name}`,
      host: [],
      steps: (view: View) =>
        !view.disposed && view.uses(actor) === 0 ? [StepData.ensure({ actor, context })] : [],
    },
    {
      verb: VERB.dispose,
      label: `dispose ${actor.name}`,
      host: [],
      steps: (view: View) =>
        live(view, actor)
          ? closing(view, actor).map((closed) =>
              StepData.dispose({ actor: closed, how: "dispose" }),
            )
          : [],
    },
    {
      verb: VERB.forget,
      label: `forget ${actor.name}`,
      host: [],
      steps: (view: View) =>
        live(view, actor) ? [StepData.dispose({ actor, how: "forget" })] : [],
    },
  ]);

  const sends = [
    ...new Map(
      samples.steps.flatMap((step) =>
        StepData.$is("send")(step)
          ? [[`${actorKey(step.actor)} ${String(step.event._tag)}`, step] as const]
          : [],
      ),
    ),
  ].map(([label, step]) => ({
    verb: VERB.send,
    label: `send ${label}`,
    host: [],
    steps: (view: View) => (live(view, step.actor) ? [step] : []),
  }));

  const page = (view: View) => !view.disposed && view.page === "Shown";

  const host: ReadonlyArray<Word> = [
    {
      verb: VERB.capture,
      label: "capture",
      host: ["hide", "show"],
      steps: (view) => (page(view) ? [Step.hide(), Step.show()] : []),
    },
    {
      verb: VERB.reload,
      label: "reload",
      host: ["pagehide", "fateAbort"],
      steps: () => [Step.reload({ inflight: "abort" })],
    },
    {
      verb: VERB.reload,
      label: "crash",
      host: ["crash", "fateLand"],
      steps: () => [Step.reload({ inflight: "land", hide: false })],
    },
    {
      verb: VERB.forget,
      label: "forget the Runtime",
      host: [],
      steps: (view) => (view.disposed ? [] : [StepData.disposeRuntime({ forget: true })]),
    },
    {
      verb: VERB.newer,
      label: "newer release's write",
      host: [],
      steps: (view) =>
        view.writes.some((w) => w.status === "landed")
          ? [StepData.world({ words: [WorldWord.mutated({ kind: "formatPlusOne" })] })]
          : [],
    },
    { verb: VERB.host, label: "hold", host: ["hold"], steps: () => [storageWord("hold")] },
    { verb: VERB.host, label: "refuse", host: ["refuse"], steps: () => [storageWord("refuse")] },
    {
      verb: VERB.host,
      label: "refuseHeld",
      host: ["refuse"],
      steps: (view) =>
        view.inflight.length > 0
          ? [
              StepData.world({
                words: [WorldWord.storage({ word: "refuseHeld", reason: "aborted" })],
              }),
            ]
          : [],
    },
    {
      verb: VERB.host,
      label: "release",
      host: ["release", "land"],
      steps: (view) => (view.inflight.length > 0 ? [storageWord("release")] : []),
    },
    { verb: VERB.host, label: "close", host: ["close"], steps: () => [storageWord("close")] },
    {
      verb: VERB.host,
      label: "refuseLoad",
      host: ["refuseLoad"],
      steps: () => [storageWord("refuseLoad")],
    },
    {
      verb: VERB.host,
      label: "advance",
      host: ["advance"],
      steps: () => [StepData.advance({ duration: "5 seconds" })],
    },
  ];

  // The wire's words: the next call of every endpoint held, and the oldest held call answered or
  // lost, so a call can be out across a capture, a forget or a death.
  const oldest = (view: View, act: (handle: ReturnType<typeof endpointOf>) => WorldWord) =>
    Option.match(Option.fromUndefinedOr(view.held[0]), {
      onNone: () => [],
      onSome: ({ server, endpoint }) => [
        StepData.world({ words: [act(endpointOf(server, endpoint))] }),
      ],
    });

  const wire: ReadonlyArray<Word> = [
    {
      verb: VERB.host,
      label: "serverHold",
      host: ["serverHold"],
      steps: () => [
        StepData.world({
          words: samples.servers.flatMap(({ server }) =>
            Object.keys(server.endpoints).map((name) => endpointOf(server, name).hold()),
          ),
        }),
      ],
    },
    {
      verb: VERB.host,
      label: "serverRelease",
      host: ["serverRelease"],
      steps: (view) => oldest(view, (handle) => handle.release()),
    },
    {
      verb: VERB.host,
      label: "serverLose",
      host: ["serverLose"],
      steps: (view) => oldest(view, (handle) => handle.lose()),
    },
  ];

  return [...actors, ...sends, ...host, ...wire];
};

/**
 * What a pair sweep's sequences reached: the distinct whole-state summaries first reached at each
 * depth from 2, where the search saturated (no new summary) or the depth it was bounded to, the
 * report, the verbs its sequences crossed, the host words its alphabet draws, its two-witness checks and their
 * mismatches, the restores that brought back no committed cut, and every sequence that broke a
 * rule, printed as a Story.
 */
export type Sequences = {
  readonly depths: ReadonlyArray<{ readonly depth: number; readonly summaries: number }>;
  readonly saturated: Option.Option<number>;
  readonly bounded: number;
  readonly report: string;
  readonly verbs: ReadonlyArray<string>;
  readonly hostWords: ReadonlyArray<string>;
  readonly witnessed: number;
  readonly mismatches: ReadonlyArray<string>;
  readonly restores: ReadonlyArray<string>;
  readonly failures: ReadonlyArray<{
    readonly verbs: ReadonlyArray<string>;
    readonly story: string;
    readonly breaches: ReadonlyArray<string>;
  }>;
};

// One sequence's run: every sample actor ensured, the words' steps, then the closing. None when a
// word is not enabled where it falls, or its script faults there.
const runSequence = (
  samples: Samples,
  id: string,
  words: ReadonlyArray<Word>,
  properties: ReadonlyArray<Rule>,
) => {
  const queue: Array<Step> = samples.actors.map(({ actor, context }) =>
    StepData.ensure({ actor, context }),
  );

  const quiet = quieting();
  const none: ReadonlyArray<string> = [];
  const state = { next: 0, enabled: true, summary: "", pending: none };

  const source: Source = (view) => {
    const queued = queue.shift();

    if (queued !== undefined) return queued;
    const word = words[state.next];

    if (word !== undefined) {
      const steps = word.steps(view);
      state.next += 1;
      state.enabled = steps.length > 0;
      queue.push(...steps);

      return state.enabled ? "skip" : "done";
    }

    if (state.summary === "") state.summary = view.summary();
    const step = quiet(view);

    if (step === "done") state.pending = pendingOf(view);

    return step;
  };

  const ran = Result.try(() => runSource(samples, id, source, true));

  if (Result.isFailure(ran)) {
    if (ran.failure instanceof StoryScriptFault) return Option.none();

    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a defect of the run is the sweep's, never a finding about the app
    throw ran.failure;
  }

  if (!state.enabled || state.summary === "") return Option.none();
  const { run, steps } = ran.success;

  return Option.some({
    run,
    summary: state.summary,
    story: print(samples, id, steps),
    breaches: judgeSweepRun(samples, run, properties, state.pending),
  });
};

type Sequenced = NonNullable<Option.Option.Value<ReturnType<typeof runSequence>>>;

// A restore after the sequence's last word, a reload: the first cut its boot noted, before any
// batch of the new open landed, holds the records the store held (Records I20, restore).
const restoredWrong = (sequenced: Sequenced, label: string) => {
  const { run } = sequenced;
  const reloaded = run.steps.findLastIndex(StepData.$is("reload"));
  const first = run.end.records.images.find((i) => i.step > reloaded);

  if (first === undefined) return [];

  const landedFirst = run.end.records.batches.some(
    (b) =>
      b.status === "landed" &&
      b.step >= reloaded &&
      b.step <= first.step &&
      Option.isSome(b.answered),
  );

  return !landedFirst && first.image !== first.stored
    ? [`${label}: the boot after the reload restored no committed cut at step ${first.step}`]
    : [];
};

// The most distinct keys a run minted Attempts under for one operation.
const keysOf = (minted: Map<string, Set<string>>, run: StoryRun) => {
  for (const e of run.evidence)
    if (Evidence.$is("Minted")(e))
      minted.set(
        e.operation,
        (minted.get(e.operation) ?? new Set()).add(Formatter.formatJson(e.key)),
      );
};

// The rules a run broke, each named once, in order.
const rulesOf = (ran: Sequenced) =>
  [...new Set(ran.breaches.map((b) => b.split(": ")[0] ?? b))].toSorted().join("\n");

// What a sequence sweep gathers as it goes: the summaries met and each one's first path, the
// summaries already witnessed twice, the keys minted per operation, and its findings.
const gathered = () => ({
  visited: new Map<string, ReadonlyArray<Word>>(),
  witnessedAt: new Set<string>(),
  minted: new Map<string, Set<string>>(),
  verbs: new Set<string>(),
  witnessed: { count: 0 },
  mismatches: new Array<string>(),
  restores: new Array<string>(),
  failures: new Array<Sequences["failures"][number]>(),
});

// The sequences of a samples set, breadth first from its start, each depth extending only the
// sequences that reached a new summary, until a depth reaches none or `depth` is run.
const sequencesOf = (samples: Samples, properties: ReadonlyArray<Rule>, depth: number) => {
  const words = lifecycleWords(samples);
  const extension = Option.fromUndefinedOr(words.find((w) => w.label === "reload"));
  const seen = gathered();

  const idOf = (seq: ReadonlyArray<Word>) =>
    `${samples.id}/sequence-${seq.map((w) => w.label.replaceAll(" ", "-")).join(".")}`;

  const sequence = (seq: ReadonlyArray<Word>) => runSequence(samples, idOf(seq), seq, properties);

  // A run that broke a rule, printed as a Story.
  const noteFailure = (seq: ReadonlyArray<Word>, ran: Sequenced) => {
    if (ran.breaches.length > 0)
      seen.failures.push({
        verbs: seq.map((w) => w.verb),
        story: ran.story,
        breaches: ran.breaches,
      });
  };

  // Two paths to one summary: each is extended by one more word, a reload, and both must agree on
  // the summary and on the rules broken (a breach's text names steps, which two paths number apart).
  const witness = (summary: string, first: ReadonlyArray<Word>, seq: ReadonlyArray<Word>) => {
    seen.witnessedAt.add(summary);

    if (Option.isSome(extension)) {
      const reload = extension.value;
      const [a, b] = [sequence([...first, reload]), sequence([...seq, reload])];
      const both = Option.all([a, b]);

      if (Option.isSome(both)) {
        const [x, y] = both.value;
        seen.witnessed.count += 1;

        for (const [path, ran] of [
          [first, x],
          [seq, y],
        ] as const)
          noteFailure([...path, reload], ran);

        const apart: Array<string> = [];

        if (x.summary !== y.summary) apart.push("summaries");

        if (rulesOf(x) !== rulesOf(y)) apart.push("the rules broken");

        if (apart.length > 0)
          seen.mismatches.push(
            `${idOf(first)} and ${idOf(seq)} share a summary a reload tells apart: ${apart.join(" and ")}`,
          );
      }
    }
  };

  // A sequence run: its findings noted, and whether its summary is new.
  const visit = (prefix: ReadonlyArray<Word>, last: Word, ran: Sequenced) => {
    const seq = [...prefix, last];
    seen.verbs.add(last.verb);
    keysOf(seen.minted, ran.run);

    noteFailure(seq, ran);

    if (last.verb === VERB.reload) seen.restores.push(...restoredWrong(ran, idOf(seq)));
    const first = seen.visited.get(ran.summary);

    if (first === undefined) seen.visited.set(ran.summary, seq);
    else if (!seen.witnessedAt.has(ran.summary)) witness(ran.summary, first, seq);

    return first === undefined;
  };

  const root = sequence([]);

  if (Option.isSome(root)) seen.visited.set(root.value.summary, []);
  const depths: Array<{ readonly depth: number; readonly summaries: number }> = [];
  let frontier: ReadonlyArray<ReadonlyArray<Word>> = seen.visited.size > 0 ? [[]] : [];
  let reached = 0;

  while (reached < depth && frontier.length > 0) {
    reached += 1;
    frontier = frontier.flatMap((prefix) =>
      words.flatMap((word) =>
        Option.toArray(sequence([...prefix, word])).flatMap((ran) =>
          visit(prefix, word, ran) ? [[...prefix, word]] : [],
        ),
      ),
    );

    if (reached >= 2) depths.push({ depth: reached, summaries: frontier.length });
  }

  const saturated = frontier.length === 0 ? Option.some(reached) : Option.none<number>();
  const keys = Math.max(0, ...[...seen.minted.values()].map((k) => k.size));

  const where = Option.match(saturated, {
    onSome: (d) => `saturated at depth ${d}`,
    onNone: () => `bounded to depth ${reached}`,
  });

  return {
    depths,
    saturated,
    bounded: reached,
    report: `${where} over ${words.length} words with ${keys} keys per operation`,
    verbs: [...seen.verbs],
    hostWords: [...new Set(words.flatMap((w) => w.host))],
    witnessed: seen.witnessed.count,
    mismatches: seen.mismatches,
    restores: seen.restores,
    failures: seen.failures,
  } satisfies Sequences;
};

/**
 * What a pair sweep gives: every cell, and its sequences' report.
 */
export type PairSwept = { readonly cells: ReadonlyArray<Cell>; readonly sequences: Sequences };

/**
 * Drives a fixture until a write stands in each phase, then gives it each fault, quiets the world
 * and applies the properties.
 *
 * **When to use**
 *
 * Once per fixture as the deterministic floor of a test gate: every phase a write can hold, crossed
 * with every fault, each driven once.
 *
 * **Details**
 *
 * The drive is the usual profile with lost answers and held and refused writes, from each seed in
 * turn until every phase in `stopAt` is found (all of `PHASES` drives every seed), so a phase that
 * only a loss or a held write opens is reached.
 * The fault is given at the first step boundary where a write of a sampled actor stands in the
 * phase, and only if the drive's steps replayed put it there again; a lost answer loses the write's
 * own call (the held call carrying its Attempt's id, when it is its endpoint's oldest), and a
 * storage refusal refuses the held store write that acknowledges the write when it is the oldest
 * held one, or else counts only when the write it refuses is issued in a step that began with the
 * write still in the phase. A reached cell's breaches include work still pending after the quiet
 * phase and a run that recorded nothing, as `propertyTest` judges them. Every cell is returned:
 * reached with its breaches, or unreached with why.
 */
export const pairSweep = entry(
  "pairSweep",
  // RETURN_TYPE: the exported contract: read-only cells beside the sequences' report.
  <Ds extends AnyDefinition>(
    samples: Samples<Ds>,
    options: {
      readonly properties: ReadonlyArray<Rule<string, Ds>>;
      readonly seeds: ReadonlyArray<number>;
      readonly stopAt: ReadonlyArray<Phase["_tag"]>;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public option: a sweep with no depth runs its cells alone
      readonly depth?: number;
    },
  ): PairSwept => {
    // SAFETY: each rule reads runs drawn from samples of Ds, which is every run the sweep judges.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the sweep runs erased; its runs are the samples' own
    const properties = options.properties as ReadonlyArray<Rule>;
    const found = new Map<string, Reach>();

    for (const seed of options.seeds)
      if (!options.stopAt.every((phase) => found.has(phase))) reachOf(samples, seed, found);

    const cells = PHASES.flatMap((phase) =>
      FAULTS.map((fault) => {
        const reach = found.get(phase);

        return reach === undefined
          ? ({
              phase,
              fault,
              outcome: UnreachedPhaseOutcome.Unreached({ why: "no write in the phase" }),
            } satisfies Cell)
          : cellOf(samples, phase, fault, reach, properties);
      }),
    );

    return { cells, sequences: sequencesOf(samples, properties, options.depth ?? 0) };
  },
);
