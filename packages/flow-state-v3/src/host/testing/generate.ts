import { processKey } from "../redact.ts";
import { besideRun } from "../trace-redact.ts";
import type { Trace } from "../trace-record.ts";
import type { AnyDefinition } from "../../definition.ts";
// @effect-diagnostics unstableApiUsage:off -- generation and shrinking are Effect's Arbitrary, which Effect marks unstable; chosen over a generator of our own.
import {
  Arbitrary,
  Data,
  Duration,
  Effect,
  Formatter,
  Match,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { compiledOf } from "../../compiled-of.ts";
import { checkedProps } from "../actor-handle.ts";
import { machineOf } from "../runtime.ts";
import { type ActorId, sameActor } from "../../core/world.ts";
import { type AnyServer, endpointOf, Fake } from "./fake.ts";
import { mixOf, sharedOf } from "./mix.ts";
import { runFrom, type Source, type StoryRun, type View } from "./run.ts";
import { print, printMix, type Samples } from "./samples.ts";
import type { MachineStory } from "./machine-story.ts";
import {
  type Cleanup,
  DEFAULT_TAB,
  invalidDuration,
  scriptFault,
  Step,
  StepData,
  isStoryFault,
  StoryScriptFault,
  type StreamWord,
  Tab,
  type StepOf,
  WorldWord,
} from "./steps.ts";
import { type Scripted, type Story, SubjectId } from "./story.ts";
import {
  attachRunToolingMeta,
  Horizon,
  judgeAndRecord,
  passedVerdict,
  type Rule,
  runToolingMetaOf,
  type ToolingRule,
  type Verdict,
} from "./verdict.ts";
import type { EvidenceIn } from "./select.ts";
import { door, entry } from "../../entry.ts";

/**
 * The profiles a generated run draws with: `usual`, people on a healthy network; `stress`,
 * everything at once; and `mix`, several apps on one page whose work overlaps: slow and refused
 * store writes, answers in flight, reloads and an offline span.
 */
export type Profile = "usual" | "stress" | "mix";

/**
 * A drawing: one of the two profiles, or the pair sweep's drive, the usual profile with lost
 * answers and held and refused writes.
 */
export type Drawing = Profile | "drive";

type StepKind =
  | "nothing"
  | "user"
  | "burst"
  | "think"
  | "gap"
  | "reload"
  | "disposeRuntime"
  | "disposeActor"
  | "navigate"
  | "control"
  | "page"
  | "tab"
  | "storeClose";

type Answer =
  | "ok"
  | "latency"
  | "fail"
  | "lost"
  | "lostButLanded"
  | "heldThenLost"
  | "failButLanded"
  | "never"
  | "slow"
  | "reordered"
  | "late";

type Write = "ack" | "refuse" | "hang" | "land" | "slow";

type Table<K> = ReadonlyArray<readonly [K, number]>;

// The usual, stress and mix runs: what a person does per step, what the server answers per
// request, and what the store does per write batch.
const STEPS: Record<Drawing, Table<StepKind>> = {
  usual: [
    ["user", 55],
    ["think", 41],
    ["navigate", 2],
    ["control", 2],
  ],
  // The page, tab and store-close kinds take their weight from the end of user's span, so a draw
  // past it keeps the kind it had before them and a saved seed keeps its shape.
  stress: [
    ["user", 58],
    ["page", 4],
    ["tab", 1],
    ["storeClose", 1],
    ["burst", 1],
    ["gap", 28],
    ["reload", 3],
    ["disposeRuntime", 1],
    ["disposeActor", 1],
    ["navigate", 1],
    ["control", 1],
  ],
  drive: [
    ["user", 60],
    ["think", 38],
    ["control", 2],
  ],
  mix: [
    ["user", 60],
    ["think", 20],
    ["gap", 12],
    ["reload", 4],
    ["disposeRuntime", 1],
    ["disposeActor", 1],
    ["navigate", 1],
    ["control", 1],
  ],
};

const ANSWERS: Record<Drawing, Table<Answer>> = {
  usual: [
    ["latency", 97],
    ["fail", 3],
  ],
  stress: [
    ["ok", 35],
    ["fail", 10],
    ["lost", 5],
    ["lostButLanded", 10],
    ["heldThenLost", 5],
    ["failButLanded", 5],
    ["never", 5],
    ["slow", 10],
    ["reordered", 10],
    ["late", 5],
  ],
  drive: [
    ["latency", 88],
    ["fail", 2],
    ["lost", 5],
    ["lostButLanded", 5],
  ],
  mix: [
    ["latency", 80],
    ["fail", 5],
    ["lost", 5],
    ["lostButLanded", 5],
    ["never", 5],
  ],
};

const WRITES: Record<Drawing, Table<Write>> = {
  usual: [["ack", 100]],
  stress: [
    ["ack", 75],
    ["refuse", 15],
    ["hang", 5],
    ["land", 5],
  ],
  drive: [
    ["ack", 80],
    ["slow", 15],
    ["refuse", 5],
  ],
  mix: [
    ["ack", 50],
    ["slow", 35],
    ["refuse", 15],
  ],
};

const LENGTHS: Record<Drawing, readonly [number, number]> = {
  usual: [40, 150],
  stress: [100, 300],
  drive: [40, 150],
  mix: [60, 200],
};

/**
 * What each drawing draws: a person's steps, the server's answers and the store's writes, each
 * by weight out of 100, and a run's length as the least and most draws.
 *
 * **When to use**
 *
 * Read it to check a profile's draws against its own mix; it is the mix's one source.
 *
 * **Details**
 *
 * The usual and stress mixes come from the fixture plan's usual and stress runs (Testing O6).
 * The lengths give a usual run about a hundred steps and a stress run two to three hundred, the
 * size of the hand-written long Stories.
 */
export const profileTables = { steps: STEPS, answers: ANSWERS, writes: WRITES, lengths: LENGTHS };

const RANGE = 1000;

// The share of a person's steps, out of 100, that send an edge value instead of a usual sample.
const EDGE_WEIGHT = 5;

/**
 * One draw: the kind of step, and three numbers that pick within it and draw the answers and
 * writes armed before it.
 */
type Draw = readonly [number, number, number, number];

// The other tabs a generated run opens beside the default one, at most one per name.
const TAB_NAMES = ["second", "third", "fourth"] as const;

// Drawn from a wide range and spread down to 0..999: Arbitrary favours small values and 0, so a
// narrow range would draw the first weight far too often.
const digit = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 })),
);

// Arbitrary favours the ends of a range; multiplying by a prime coprime to the range spreads its
// digits evenly over the weights, and keeps 0, toward which a draw shrinks, at 0.
const spread = (d: number) => (d === 0 ? 0 : 1 + ((Math.imul(d, 0x9e3779b1) >>> 0) % (RANGE - 1)));

// RETURN_TYPE: the Draw tuple, which the array literal would widen to number[].
const spreadDraw = ([a, b, c, d]: Draw): Draw => [spread(a), spread(b), spread(c), spread(d)];

const drawsOf = (drawing: Drawing) =>
  Arbitrary.array(Arbitrary.all([digit, digit, digit, digit]).pipe(Arbitrary.map(spreadDraw)), {
    minLength: LENGTHS[drawing][0],
    maxLength: LENGTHS[drawing][1],
  });

const weighted = <K>(table: Table<K>, at: number) => {
  const total = table.reduce((sum, [, w]) => sum + w, 0);
  let left = (at * total) / RANGE;

  for (const [kind, w] of table) {
    if (left < w) return Option.some(kind);
    left -= w;
  }

  return Option.fromUndefinedOr(table.at(-1)?.[0]);
};

// A draw shrinks toward 0, so a kind digit of 0 gives no step: shrinking a run whose length is
// bounded below empties the draws a failure does not need.
// RETURN_TYPE: the step kinds' union, which the literal "nothing" would widen to a string.
const stepKind = (drawing: Drawing, at: number): StepKind =>
  at === 0 ? "nothing" : Option.getOrElse(weighted(STEPS[drawing], at - 1), () => "nothing");

const pick = <A>(items: ReadonlyArray<A>, at: number) =>
  Option.fromUndefinedOr(items[at % Math.max(items.length, 1)]);

// A duration from lo to hi milliseconds, log-uniform over the digit.
const span = (lo: number, hi: number, at: number) =>
  Math.round(lo * (hi / lo) ** (at / (RANGE - 1)));

// A digit for the n-th of several draws made from one.
// An independent digit for each use of one drawn digit (an endpoint's answer, its delay, the
// store's write), hashed with a salt.
const mix = (at: number, salt: number) => {
  let h = Math.imul((at + 1) ^ Math.imul(salt + 1, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);

  return ((h ^ (h >>> 16)) >>> 0) % RANGE;
};

// The salt of a write's digits, apart from any answer's.
const WRITE_SALT = 1000;

// A digit of the world's answer to an endpoint's next call: keyed to the endpoint's name and its
// call count, and to the draw whose step is current when that count is reached, so a shrunk draw
// changes only the answers its own steps meet, and dropping another fixture moves none.
const worldDigit = (digit: number, key: string, count: number, use: number) => {
  let h = Math.imul(digit + 1, 0x9e3779b1);

  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);

  return mix(h ^ Math.imul(count + 1, 0x85ebca6b), use);
};

// Which digit of a draw each use of an answer reads: its pick of a failure, its delay, and the
// answer itself (offline too).
const PICK = 1;

const DELAY = 2;

const ANSWER = 3;

/**
 * A stretch of a run's virtual time, from its start up to its end, in milliseconds, and the
 * indices of the steps that open and close it in the run's steps.
 */
export type Span = {
  readonly from: number;
  readonly until: number;
  readonly fromStep: number;
  readonly untilStep: number;
};

const advance = (ms: number) => StepData.advance({ duration: `${ms} millis` });

const millisOf = (step: Step) =>
  StepData.$is("advance")(step) ? Duration.toMillis(Duration.fromInputUnsafe(step.duration)) : 0;

type Endpoint = { readonly server: AnyServer; readonly endpoint: string };

const keyOf = (at: Endpoint) => `${at.server.name}.${at.endpoint}`;

const endpointsOf = (samples: Samples) =>
  samples.servers.flatMap(({ server }) =>
    Object.keys(server.endpoints).map((endpoint) => ({ server, endpoint })),
  );

/**
 * What a run picks from, slot by slot: every fixture's steps, actors, endpoints and control words,
 * with a dropped fixture's slots kept empty, so the fixtures left pick as they did before; `mixed`
 * when drawn over several fixtures.
 */
type Pools = {
  readonly mixed: boolean;
  readonly starts: ReadonlyArray<Option.Option<Step>>;
  readonly accepts: (step: Step) => boolean;
  readonly steps: ReadonlyArray<Option.Option<Step>>;
  readonly edges: ReadonlyArray<Option.Option<Step>>;
  readonly actors: ReadonlyArray<Option.Option<Samples["actors"][number]>>;
  readonly endpoints: ReadonlyArray<Option.Option<Endpoint>>;
  readonly failures: ReadonlyArray<Option.Option<WorldWord | StreamWord>>;
  readonly landedFailures: ReadonlyArray<Option.Option<WorldWord | StreamWord>>;
  readonly controls: ReadonlyArray<Option.Option<WorldWord | StreamWord>>;
};

const slots = <A>(
  all: ReadonlyArray<Samples>,
  kept: ReadonlyArray<Samples>,
  of: (part: Samples) => ReadonlyArray<A>,
) =>
  all.flatMap((part) =>
    of(part).map((a) => (kept.includes(part) ? Option.some(a) : Option.none<A>())),
  );

// Whether a step is one its run may give: a props patch its machine's Props Schemas refuse
// throws at setProps, so it is invalid wherever it falls.
const propsAccepted = (all: ReadonlyArray<Samples>) => {
  const machines = new Map(
    all
      .flatMap((p) => Object.values(p.story[SubjectId].config.app.machines))
      .map((m) => compiledOf(machineOf(m)))
      .map((c) => [c.id, c] as const),
  );

  return (step: Step) =>
    !StepData.$is("props")(step) ||
    Option.exists(Option.fromUndefinedOr(machines.get(step.actor.machine)), (c) =>
      Result.isSuccess(Result.try(() => checkedProps(c, step.patch, "props"))),
    );
};

// RETURN_TYPE: the Pools contract, whose slot lists inference would widen per field.
const poolsOf = (all: ReadonlyArray<Samples>, kept: ReadonlyArray<Samples>): Pools => ({
  mixed: all.length > 1,
  starts: slots(all, kept, (p) => p.story.steps),
  accepts: propsAccepted(all),
  steps: slots(all, kept, (p) => p.steps),
  edges: slots(all, kept, (p) => p.edges),
  actors: slots(all, kept, (p) => p.actors),
  endpoints: slots(all, kept, endpointsOf),
  failures: slots(all, kept, (p) => p.failures),
  landedFailures: slots(all, kept, (p) => p.landedFailures),
  controls: slots(all, kept, (p) => p.controls),
});

const pickSlot = <A>(items: ReadonlyArray<Option.Option<A>>, at: number) =>
  Option.flatten(pick(items, at));

// An endpoint's own wire words, as its handle builds them, so the printed Story is the generated one.
const wordsOf = (at: Endpoint) => endpointOf(at.server, at.endpoint);

// The store's own words, so a drawn word is the word a Story writes.
const storage = (word: "hold" | "refuse" | "release" | "refuseHeld" | "refuseLoad" | "close") =>
  StepData.world({ words: [Fake.storage[word]()] });

const network = (word: "offline" | "online") =>
  StepData.world({ words: [WorldWord.network({ word })] });

const control = (word: WorldWord | StreamWord) => StepData.world({ words: [word] });

// Two quiet rounds in a row, so a release that wakes more work is followed by one more round.
const QUIET_ROUNDS = 2;

// The pulls a quieting may take: the most measured is 385 (a burst of held calls released one
// by one), and the limit is four times that.
const QUIET_LIMIT = 1540;

// The latest an answer is drawn to come back: a late answer arrives 61 to 120 s after its call.
const LATEST_ANSWER = "2 minutes";

// The horizon a generated run quiets within: past the latest answer a drawing gives.
const QUIET_MS = Duration.toMillis(Duration.fromInputUnsafe(LATEST_ANSWER));

// propertyTest's `quietWithin` unless given: 60 seconds of virtual time.
const QUIET_WITHIN_MS = Duration.toMillis(Duration.minutes(1));

/**
 * Quiets the world: releases every held call and write, then moves time past every deadline and
 * bound, until nothing is held through two quiet rounds. Past its limit it ends, and the run's end
 * shows what is still pending.
 */
// RETURN_TYPE: the Source contract types the view each pull receives.
export const quieting = (
  quietMs: number = QUIET_MS,
  // Whether a held call comes back within the horizon; one that does not stays held, pending.
  backInTime: (held: View["held"][number]) => boolean = () => true,
): Source => {
  const QUIET = StepData.advance({ duration: Duration.millis(quietMs) });
  // The first advance counts as a quiet round unless something is held after it.
  let rounds = 1;
  let pulls = 0;

  return (view) => {
    pulls += 1;
    const held = view.held.find(backInTime);

    if (pulls > QUIET_LIMIT) return "done";

    // A frozen page runs nothing, so it comes back first, as a person returns to it.
    if (view.page === "Frozen") return StepData.resume({ tab: DEFAULT_TAB });

    // Time passes every deadline first, so an answer never released (Never) comes too late.
    if (pulls === 1) return QUIET;

    if (held !== undefined) {
      rounds = 0;

      return control(wordsOf(held).release());
    }

    if (view.inflight.length > 0) {
      rounds = 0;

      return storage("release");
    }

    return rounds++ < QUIET_ROUNDS ? QUIET : "done";
  };
};

// How a held call's cleanup ends once interrupted, by its pick: one in four dies, one in four
// fails, the rest are clean.
const CLEANUPS: ReadonlyArray<Option.Option<Cleanup>> = [
  Option.some("dies"),
  Option.some("fails"),
  Option.none(),
  Option.none(),
];

// What the step words of an armed answer are, before the call it answers arrives: a held call
// arms a cleanup that dies or fails half the time, so a mix crosses each kind of task with one.
const armedSteps = (pools: Pools, at: Endpoint, answer: Answer, n: number) => {
  const hold = [
    StepData.world({
      words: [
        wordsOf(at).hold(),
        ...Option.toArray(
          Option.map(Option.flatten(pick(CLEANUPS, n)), (outcome) =>
            WorldWord.cleanup({ server: at.server, endpoint: at.endpoint, outcome }),
          ),
        ),
      ],
    }),
  ];

  const lostButLanded = [control(wordsOf(at).drop({ at: "response" }))];

  const steps: Record<Answer, () => ReadonlyArray<Step>> = {
    ok: () => [],
    latency: () => hold,
    slow: () => hold,
    reordered: () => hold,
    late: () => hold,
    never: () => hold,
    heldThenLost: () => hold,
    fail: () => Option.toArray(Option.map(pickSlot(pools.failures, n), control)),
    failButLanded: () =>
      Option.match(pickSlot(pools.landedFailures, n), {
        onNone: () => lostButLanded,
        onSome: (word) => [control(word)],
      }),
    lost: () => [control(wordsOf(at).drop())],
    lostButLanded: () => lostButLanded,
  };

  return steps[answer]();
};

// When an answer held at the server is released, from the time its call arrived.
const delayOf = (answer: Answer, at: number) => {
  const delays: Partial<Record<Answer, () => number>> = {
    latency: () => (at < 20 ? span(2000, 5000, at * 50) : span(50, 800, at)),
    heldThenLost: () => span(50, 800, at),
    slow: () => span(1000, 90_000, at),
    late: () => span(61_000, Duration.toMillis(Duration.fromInputUnsafe(LATEST_ANSWER)), at),
  };

  return Option.map(Option.fromUndefinedOr(delays[answer]), (delay) => delay());
};

// What ends a held answer or write: its delay passing (an answer released, or lost on its way back
// when it was drawn heldThenLost; with no endpoint, the store's oldest held write released), or,
// for a reordered answer, its endpoint taking a later call.
type Timer = Data.TaggedEnum<{
  Due: {
    due: number;
    answer: Option.Option<{ readonly at: Endpoint; readonly drawn: Answer }>;
  };
  AfterCalls: { at: Endpoint; calls: number };
}>;

const Timer = Data.taggedEnum<Timer>();

/**
 * What is still pending when a run stops: held calls and writes, lanes in flight, and reads still
 * waiting for their answer, such as one a Promise-based adapter would end after the run, which a
 * run that steps synchronously never sees.
 */
export const pendingOf = (view: View) => [
  ...view.held.map((h) => `a call held at ${keyOf(h)}`),
  ...Array.from({ length: view.inflight.length }, () => "a held write"),
  ...view
    .lanes()
    .filter((lane) => lane.state === "InFlight")
    .map((lane) => `${lane.actor}'s ${lane.operation} lane ${lane.phase}`),
  ...view
    .work()
    .filter((work) => work.kind === "read")
    .map((work) => `a ${work.operation} read waiting for its answer`),
];

/**
 * A step source over draws: it ensures every actor first, arms each endpoint's next answer and the
 * store's next write from the drawing's tables, releases held answers when their delay passes,
 * gives each draw's steps (skipping a draw invalid where it falls), and then quiets the world.
 */
const sourceOf = (
  pools: Pools,
  drawing: Drawing,
  draws: ReadonlyArray<Draw>,
  seed: number,
  quietMs: number = QUIET_MS,
) => {
  let pending: ReadonlyArray<string> = [];

  const queue: Array<Step> = [
    ...pools.starts.flatMap((slot) => Option.toArray(slot)),
    ...pools.actors.flatMap((slot) =>
      Option.toArray(Option.map(slot, ({ actor, context }) => StepData.ensure({ actor, context }))),
    ),
  ];

  const front: Array<Step> = [];
  const endpoints = pools.endpoints.flatMap((slot) => Option.toArray(slot));
  // The run's world: one drawn digit every answer is keyed by, beside its endpoint and call count.
  const world = draws[0]?.[3] ?? 0;
  const armed = new Map<string, { readonly calls: number; readonly answer: Answer }>();
  const timers: Array<Timer> = [];
  // When the quieting started: an answer drawn to come back after it plus the horizon stays held.
  let quietFrom = Option.none<number>();

  const quiet = quieting(quietMs, (held) =>
    timers.every(
      (t) =>
        !Timer.$is("Due")(t) ||
        t.due <= Option.getOrElse(quietFrom, () => now) + quietMs ||
        !Option.exists(
          t.answer,
          ({ at }) => at.server === held.server && at.endpoint === held.endpoint,
        ),
    ),
  );

  let writes: Option.Option<{ readonly count: number; readonly write: Write }> = Option.none();
  let landOnReload = false;
  // The other tabs this run opened, in order.
  const tabs: Array<Tab> = [];
  let now = 0;
  let rest = 0;
  let next = 0;

  // The one offline span of a stress run starts at a drawn draw, counted from the end, so a shrunk
  // draw of 0 puts it after everything a failure needs.
  const offlineAt =
    drawing === "stress" || drawing === "mix"
      ? draws.length - 1 - Math.floor(((draws[0]?.[1] ?? 0) * draws.length) / RANGE)
      : -1;

  let offlineLeft = 0;

  // The span's steps are known once its offline and online words are given.
  let offline: Option.Option<{
    readonly from: number;
    readonly until: number;
    readonly fromStep: Option.Option<number>;
    readonly untilStep: Option.Option<number>;
  }> = Option.none();

  let online = false;
  let given = 0;
  const tally = new Map<string, string>();
  let quieted = false;
  const offlineNow = () => Option.exists(offline, (o) => now >= o.from && now < o.until);

  // Once the call an answer was armed for has arrived, its release is timed and the endpoint's
  // next answer is armed; offline, every answer is Lost or Never.
  const armEndpoint = (view: View, digits: Draw, at: Endpoint, slot: number) => {
    const calls = view.calls(at.server, at.endpoint);
    const before = armed.get(keyOf(at));

    if (before !== undefined && calls === before.calls) return;
    // Over one fixture an answer reads the current draw, so a shrunk draw changes the answers its
    // own steps meet. Over several it reads the run's world digit by endpoint and call count, so
    // dropping a fixture moves no answer of the rest.
    const n = slot * 1_000_003 + calls;

    const digit = (use: number) =>
      pools.mixed ? worldDigit(world, keyOf(at), calls, use) : mix(digits[use] ?? 0, n);

    if (before !== undefined) {
      const delay = delayOf(before.answer, digit(DELAY));

      if (Option.isSome(delay))
        timers.push(
          Timer.Due({
            due: now + delay.value,
            answer: Option.some({ at, drawn: before.answer }),
          }),
        );

      if (before.answer === "reordered") timers.push(Timer.AfterCalls({ at, calls: calls + 1 }));
    }

    const offlineAnswer: Answer = digit(ANSWER) % 2 === 0 ? "lost" : "never";

    const answer = offlineNow()
      ? offlineAnswer
      : Option.getOrElse(weighted(ANSWERS[drawing], digit(ANSWER)), () => "ok" as const);

    armed.set(keyOf(at), { calls, answer });

    if (!offlineNow())
      tally.set(
        pools.mixed ? `answer ${seed}:${keyOf(at)}:${calls}` : `answer ${digits[ANSWER]}:${n}`,
        answer,
      );
    front.push(...armedSteps(pools, at, answer, digit(PICK)));
  };

  // A write's digits come from the draw current when it is armed and its count. Over several
  // fixtures the count starts again at each draw, so dropping one fixture, whose batches share the
  // store, moves no other fixture's writes.
  let drawOf = { draw: -1, firstWrite: 0 };

  const arm = (view: View, digits: Draw) => {
    for (const [slot, at] of endpoints.entries()) armEndpoint(view, digits, at, slot);
    const count = view.writes.length;

    if (Option.exists(writes, (w) => w.count === count)) return;

    if (drawOf.draw !== next) drawOf = { draw: next, firstWrite: count };
    const salt = WRITE_SALT + count - (pools.mixed ? drawOf.firstWrite : 0);

    if (Option.exists(writes, (w) => w.write === "slow"))
      timers.push(
        Timer.Due({
          due: now + span(50, 800, mix(digits[2], salt)),
          answer: Option.none(),
        }),
      );

    landOnReload = landOnReload || Option.exists(writes, (w) => w.write === "land");

    const write = Option.getOrElse(
      weighted(WRITES[drawing], mix(digits[3], salt)),
      () => "ack" as const,
    );

    writes = Option.some({ count, write });
    tally.set(`write ${digits[3]}:${count}`, `write ${write}`);

    if (write === "refuse") front.push(storage("refuse"));
    else if (write !== "ack") front.push(storage("hold"));
  };

  const fire = (view: View) => {
    const due = timers.findIndex((t) =>
      Timer.$is("Due")(t) ? t.due <= now : view.calls(t.at.server, t.at.endpoint) >= t.calls,
    );

    const timer = timers[due];

    if (timer === undefined) return Option.none<Step>();
    timers.splice(due, 1);

    const held = (at: Endpoint) => view.held.some((h) => keyOf(h) === keyOf(at));

    return Timer.$match(timer, {
      AfterCalls: ({ at }) =>
        held(at) ? Option.some(control(wordsOf(at).release())) : Option.none(),
      Due: ({ answer }) =>
        Option.match(answer, {
          onNone: () =>
            view.inflight.length > 0 ? Option.some(storage("release")) : Option.none(),
          onSome: ({ at, drawn }) => {
            const end = drawn === "heldThenLost" ? wordsOf(at).lose() : wordsOf(at).release();

            return held(at) ? Option.some(control(end)) : Option.none();
          },
        }),
    });
  };

  // In an app mix, a person acts on a screen they have open: a send to an actor no one uses opens
  // it first, then sends, so a reload that attaches nothing leaves the mix's apps reachable.
  const opening = (view: View, step: Step) =>
    drawing === "mix" && StepData.$is("send")(step) && view.uses(step.actor) === 0
      ? Option.match(
          Option.flatten(
            Option.fromUndefinedOr(
              pools.actors.find((slot) =>
                Option.exists(slot, (it) => sameActor(it.actor, step.actor)),
              ),
            ),
          ),
          {
            onNone: () => [],
            onSome: (it) => [StepData.ensure({ actor: it.actor, context: it.context })],
          },
        )
      : [];

  const edged = pools.edges.some(Option.isSome);

  // A person's step comes from the edge values at their low weight, else from the usual samples.
  const userSteps = (b: number) => (edged && b % 100 < EDGE_WEIGHT ? pools.edges : pools.steps);

  const drawn = (view: View, [kind, a, b]: Draw) => {
    const live = !view.disposed;

    const step = live
      ? Option.filter(pickSlot(userSteps(b), a), pools.accepts)
      : Option.none<Step>();

    const opened = Option.match(step, { onNone: () => [], onSome: (s) => opening(view, s) });
    const user = [...opened, ...Option.toArray(step)];

    const actor = pickSlot(pools.actors, a);

    const steps: Record<StepKind, () => ReadonlyArray<Step>> = {
      nothing: () => [],
      user: () => user,
      burst: () => [
        ...opened,
        ...Option.toArray(step).flatMap((s) => Array.from({ length: span(50, 2000, b) }, () => s)),
      ],
      think: () => {
        rest = span(80, 20_000, b);

        return [];
      },
      gap: () => {
        rest = b % 21;

        return [];
      },
      reload: () => {
        const inflight = landOnReload ? "land" : "abort";
        landOnReload = false;

        // One reload in five is a crash, which hears no pagehide.
        const reload = Step.reload({ reattach: b % 2 === 0, inflight, hide: b % 5 !== 4 });

        // In a stress run one reload in four finds the store unreadable, so the tab runs on with no
        // persistence.
        return drawing === "stress" && b % 4 === 3 ? [storage("refuseLoad"), reload] : [reload];
      },
      // In a stress run every other disposal forgets the Runtime's records too.
      disposeRuntime: () =>
        live ? [StepData.disposeRuntime({ forget: drawing === "stress" && b % 2 === 1 })] : [],
      // An app closes a provider's consumers before it: the Runtime refuses it while they are bound.
      disposeActor: () =>
        live
          ? Option.match(actor, {
              onNone: () => [],
              onSome: (it) =>
                b % 2 === 0
                  ? closing(view, it.actor).map((closed) =>
                      StepData.dispose({ actor: closed, how: "dispose" }),
                    )
                  : [StepData.dispose({ actor: it.actor, how: "forget" })],
            })
          : [],
      navigate: () =>
        live
          ? Option.toArray(
              Option.map(actor, (it) =>
                view.uses(it.actor) > 0
                  ? StepData.detach({ actor: it.actor })
                  : StepData.ensure({ actor: it.actor, context: it.context }),
              ),
            )
          : [],
      control: () => Option.toArray(Option.map(pickSlot(pools.controls, a), control)),
      // The default tab's page: a shown page hides; a hidden one shows, or freezes one time in
      // three; a frozen one resumes.
      page: () => {
        if (!live) return [];

        if (view.page === "Shown") return [Step.hide()];

        if (view.page === "Frozen") return [StepData.resume({ tab: DEFAULT_TAB })];

        return b % 3 === 0 ? [StepData.freeze({ tab: DEFAULT_TAB })] : [Step.show()];
      },
      // Another tab of the app, up to three: a new one opens and ensures a sample's actor, or one
      // already open takes a sample step. Each boots Second while the default tab owns the scope.
      tab: () => {
        const extra = Option.fromUndefinedOr(tabs[b % Math.max(tabs.length, 1)]);

        const named = Option.fromUndefinedOr(TAB_NAMES[tabs.length]);

        if (Option.isSome(named) && (b % 2 === 0 || Option.isNone(extra))) {
          const tab = Tab(named.value);
          tabs.push(tab);

          return [
            StepData.openTab({
              tab,
              steps: Option.toArray(
                Option.map(actor, (it) =>
                  StepData.ensure({ actor: it.actor, context: it.context }),
                ),
              ),
            }),
          ];
        }

        return Option.toArray(
          Option.flatMap(extra, (tab) =>
            Option.map(Option.filter(step, StepData.$is("send")), (s) =>
              StepData.inTab({
                tab,
                steps: [...opening(view, s), s],
              }),
            ),
          ),
        );
      },
      // A version change closes the store's connection: the open's later batches are refused.
      storeClose: () => (live ? [storage("close")] : []),
    };

    // A disposed Runtime takes no step but a reload: the next draw opens the tab again. A frozen
    // page runs nothing until the next draw resumes it.
    const drawnKind = stepKind(drawing, kind);

    if (view.page === "Frozen" && drawnKind !== "nothing") return steps.page();

    return steps[live || drawnKind === "nothing" ? drawnKind : "reload"]();
  };

  const give = (step: Step) => {
    const index = given++;
    now += millisOf(step);
    const word = StepData.$is("world")(step) ? step.words[0] : undefined;

    if (word?._tag === "network")
      offline = Option.map(offline, (o) =>
        word.word === "offline"
          ? { ...o, fromStep: Option.some(index) }
          : { ...o, untilStep: Option.some(index) },
      );

    return step;
  };

  const quietly: Source = (view) => {
    if (Option.isNone(quietFrom)) quietFrom = Option.some(now);

    const step = quiet(view);

    if (step === "done") pending = pendingOf(view);

    return step === "skip" || step === "done" ? step : give(step);
  };

  // Moves time on by what is left of a think time or gap, stopping at the next timer.
  const waited = () => {
    const dues = timers.flatMap((t) => (Timer.$is("Due")(t) ? [t.due - now] : []));
    const step = Math.max(0, Math.min(rest, ...dues));
    rest -= step;

    return step > 0 ? give(advance(step)) : "skip";
  };

  const source: Source = (view) => {
    const fronted = front.shift();

    if (fronted !== undefined) return give(fronted);

    if (quieted) return quietly(view);

    if (
      !online &&
      rest === 0 &&
      offlineLeft === 0 &&
      Option.exists(offline, (o) => now >= o.until)
    ) {
      online = true;

      return give(network("online"));
    }

    arm(view, draws[Math.min(next, draws.length - 1)] ?? [0, 0, 0, 0]);

    if (front.length > 0) return "skip";
    const fired = fire(view);

    if (Option.isSome(fired)) return give(fired.value);
    const queued = queue.shift();

    if (queued !== undefined) return give(queued);

    return rest > 0 ? waited() : drawNext(view);
  };

  // RETURN_TYPE: a Source's pull result, which its "skip" literal would widen to a string.
  const drawNext = (view: View): ReturnType<Source> => {
    const draw = draws[next];

    if (draw === undefined) {
      quieted = true;

      // A span still open when the draws end runs to its end before the world quiets.
      if (!online && Option.isSome(offline)) {
        if (offline.value.until > now) front.push(advance(offline.value.until - now));

        front.push(network("online"));
      }

      online = true;

      return "skip";
    }

    next += 1;

    // Offline, a few draws run, then time moves on to the span's end, still offline.
    if (next - 1 === offlineAt) {
      offline = Option.some({
        from: now,
        until: now + span(5000, 120_000, draw[2]),
        fromStep: Option.none(),
        untilStep: Option.none(),
      });
      offlineLeft = 5 + (draw[2] % 16);
      front.push(network("offline"));
    } else if (offlineLeft > 0) {
      offlineLeft -= 1;

      if (offlineLeft === 0)
        rest = Option.match(offline, {
          onNone: () => 0,
          onSome: (o) => Math.max(0, o.until - now),
        });
    }

    queue.push(...drawn(view, draw));

    return "skip";
  };

  // RETURN_TYPE: the exported Span, once both of its steps were given.
  const offlineSpan = (): Option.Option<Span> =>
    Option.flatMap(offline, ({ from, until, fromStep, untilStep }) =>
      Option.flatMap(fromStep, (opened) =>
        Option.map(untilStep, (closed) => ({ from, until, fromStep: opened, untilStep: closed })),
      ),
    );

  return { source, pending: () => pending, offline: offlineSpan, tally: () => new Map(tally) };
};

/**
 * A generated run: its steps as a Story would hold them (unused words left out), what it recorded,
 * what was still pending at its horizon, its offline span, each answer and write it drew outside
 * that span (an answer by seed, endpoint and call count, a write by the draw's digit and count),
 * and, for several fixtures in one Runtime, how many steps
 * touched two or more of them (`shared`; 0 for one fixture).
 *
 * **Gotchas**
 *
 * - An answer is drawn for each endpoint's next call; further calls of that endpoint within the same
 *   step are answered at once.
 */
export type Generated<Ds extends AnyDefinition = AnyDefinition> = {
  readonly steps: ReadonlyArray<StepOf<Ds>>;
  readonly run: StoryRun<never, Ds>;
  readonly pending: ReadonlyArray<string>;
  readonly offline: Option.Option<Span>;
  readonly tally: ReadonlyMap<string, string>;
  readonly shared: number;
};

/**
 * Runs a source over a fixture's samples, keeping the Story's own store order and session seeds so
 * the printed steps replay it exactly as a Story; with `images`, the run notes its committed cuts.
 */
export const runSource = (samples: Samples, id: string, source: Source, images = false) => {
  const drawn = runFrom(samples.story[SubjectId], id, source, {
    seed: Option.none(),
    lenient: true,
    frames: false,
    digestKey: processKey,
    images,
  });

  const unused = new Set(drawn.unused);

  return { steps: drawn.run.steps.filter((_, n) => !unused.has(n)), run: drawn.run };
};

// The draws a seed gives a drawing, as Arbitrary's first run from that seed draws them.
const drawsFrom = (drawing: Drawing, seed: number) => {
  let found: ReadonlyArray<Draw> = [];

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a generated run is drawn synchronously at the test's boundary
  Effect.runSync(
    Arbitrary.checkEffect(
      drawsOf(drawing),
      (draws) => {
        found = draws;

        return true;
      },
      { runs: 1, seed, size: LENGTHS[drawing][1] },
    ),
  );

  return found;
};

/**
 * The fixtures a generated run draws from: one fixture's samples, or several run in one Runtime.
 */
type Fixtures = Samples | ReadonlyArray<Samples>;

// RETURN_TYPE: a list of parts, which the one-fixture branch would type as a tuple.
const partsOf = (fixtures: Fixtures): ReadonlyArray<Samples> =>
  "id" in fixtures ? [fixtures] : fixtures;

/**
 * One run's drawing: every fixture it was drawn over, the fixtures it keeps (the rest dropped,
 * their slots left empty), the drawing and the seed.
 */
type Drawn = {
  readonly all: ReadonlyArray<Samples>;
  readonly kept: ReadonlyArray<Samples>;
  readonly drawing: Drawing;
  readonly seed: number;
  // The horizon it quiets within, in milliseconds.
  readonly quiet: number;
};

const idOf = (at: Drawn) => `${mixOf(at.kept).id}/${at.drawing}-${at.seed}`;

// RETURN_TYPE: the exported Generated contract.
const drawnRun = (at: Drawn, draws: ReadonlyArray<Draw>): Generated => {
  const samples = mixOf(at.kept);
  const drawn = sourceOf(poolsOf(at.all, at.kept), at.drawing, draws, at.seed, at.quiet);
  const ran = runSource(samples, idOf(at), drawn.source);

  return {
    ...ran,
    pending: drawn.pending(),
    offline: drawn.offline(),
    tally: drawn.tally(),
    shared: at.kept.length > 1 ? sharedOf(ran.run, at.kept) : 0,
  };
};

/**
 * An actor and every live consumer reading it as context, directly or not, consumers first, each
 * once: the order an app closes them in.
 */
// RETURN_TYPE: the function recurses, so its result type cannot be inferred.
export const closing = (view: View, actor: ActorId): ReadonlyArray<ActorId> => {
  const order = [...view.dependents(actor).flatMap((d) => closing(view, d)), actor];

  return order.filter((a, at) => order.findIndex((o) => sameActor(o, a)) === at);
};

/**
 * The step source one drawing of a fixture's samples gives from a seed.
 */
export const generateSource = (samples: Samples, drawing: Drawing, seed: number) =>
  sourceOf(poolsOf([samples], [samples]), drawing, drawsFrom(drawing, seed), seed).source;

/**
 * Runs one drawing of a fixture's samples, or of several fixtures' in one Runtime, from a seed and
 * returns the run it gives.
 */
export const generate = entry(
  "generate",
  // RETURN_TYPE: the exported Generated contract, by the samples' app.
  <Ds extends AnyDefinition>(
    fixtures: Samples<Ds> | ReadonlyArray<Samples<Ds>>,
    options: { readonly drawing: Drawing; readonly seed: number },
  ): Generated<Ds> => {
    const all = partsOf(fixtures);

    // SAFETY: every step and record of a run drawn from samples of Ds names one of Ds's machines.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the drawing runs erased; its steps are the samples' own
    return drawnRun(
      { all, kept: all, drawing: options.drawing, seed: options.seed, quiet: QUIET_MS },
      drawsFrom(options.drawing, options.seed),
    ) as Generated<Ds>;
  },
);

const TOOLING_RULES = [
  "UnusedWireRule",
  "CleanupLeft",
  "PromisePending",
  "PublicationDrift",
  "RuleThrew",
  "TerminalLeft",
] as const;

const HORIZON_RULE = "inconclusive";

const RESERVED_RULE_NAMES: ReadonlySet<string> = new Set([
  ...TOOLING_RULES,
  HORIZON_RULE,
  "unfinished",
  "turn limit",
]);

// Flow's own tooling and horizon rules, which no project property may take.
type ReservedRuleName = ToolingRule | typeof HORIZON_RULE | "unfinished" | "turn limit";

// A property named for one of Flow's own tooling rules is a type error at the call.
type NoOwnRule<R extends string> = [Extract<R, ReservedRuleName>] extends [never]
  ? unknown
  : { readonly "a property may not share a tooling rule name": never };

export type FailureRule<R extends string = string> = [0] extends [1 & R]
  ? string
  : R | ToolingRule | typeof HORIZON_RULE | "unfinished";

const horizonOfGenerated = (parts: ReadonlyArray<Samples>, generated: Generated) => {
  if (generated.pending.length > 0) {
    return Option.some<Horizon>(Horizon.Pending({ pending: generated.pending }));
  }

  if (generated.run.evidence.length === 0) {
    return Option.some<Horizon>(Horizon.NoEvidence());
  }

  if (parts.length > 1 && generated.shared === 0) {
    return Option.some<Horizon>(Horizon.Unshared());
  }

  return Option.none<Horizon>();
};

const horizonMessages = (horizon: Horizon) =>
  Horizon.$match(horizon, {
    Pending: ({ pending }) => pending.map((p) => `inconclusive: ${p} at the horizon`),
    NoEvidence: () => ["inconclusive: the run recorded no evidence"],
    Unshared: () => ["inconclusive: no step touched two fixtures"],
    Arbitrary: ({ reason }) => [`inconclusive: ${reason}`],
  });

const primaryFailureKey = (verdict: Verdict) => {
  const firstBroken = verdict.broken[0];

  if (firstBroken !== undefined) return Option.some(firstBroken.rule);

  if (Option.isSome(verdict.unfinished)) return Option.some("unfinished");

  if (Option.isSome(verdict.inconclusive)) return Option.some<string>(HORIZON_RULE);

  const firstNever = verdict.neverBroke[0];

  if (firstNever !== undefined) return Option.some(firstNever);

  return Option.none<string>();
};

const breachesForFailure = (verdict: Verdict, target: string) => {
  const matching = verdict.broken.filter((b) => b.rule === target).map((b) => b.summary);

  if (matching.length > 0) return matching;

  if (target === "unfinished" && Option.isSome(verdict.unfinished)) {
    return [`unfinished: ${verdict.unfinished.value}`];
  }

  if (target === HORIZON_RULE && Option.isSome(verdict.inconclusive)) {
    return horizonMessages(verdict.inconclusive.value);
  }

  return verdict.neverBroke.filter((r) => r === target).map((r) => `neverBroke: ${r}`);
};

const judged = (at: Drawn, draws: ReadonlyArray<Draw>, properties: ReadonlyArray<Rule>) => {
  try {
    const generated = drawnRun(at, draws);
    const subject = mixOf(at.kept).story[SubjectId];
    const horizon = horizonOfGenerated(at.kept, generated);
    const maybeMeta = runToolingMetaOf(generated.run);

    if (Option.isSome(maybeMeta)) {
      attachRunToolingMeta(generated.run, {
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

    const hasInjectedCleanup = generated.run.steps.some(
      (step) => StepData.$is("world")(step) && step.words.some((w) => WorldWord.$is("cleanup")(w)),
    );

    const offIds = hasInjectedCleanup
      ? [...new Set([...subject.off.ids, "CleanupLeft"])]
      : subject.off.ids;

    const verdict = judgeAndRecord(
      generated.run,
      combinedRules,
      { expectBroken: [], off: offIds },
      subject.off.all,
    );

    return {
      generated: Option.some(generated),
      verdict,
      failureKey: passedVerdict(verdict) ? Option.none<string>() : primaryFailureKey(verdict),
    };
  } catch (fault) {
    if (isStoryFault(fault)) {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- script faults abort propertyTest at once per spec
      throw fault;
    }

    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- rethrow unexpected generator defects cleanly
    throw fault;
  }
};

// The shrink budget of one failure: the most a planted fault used is 419 shrinks.
const MAX_SHRINKS = 1000;

/**
 * A generated run that broke a property: its seed, the rule, the breaches of its shrunk run, the
 * number of draws it was drawn with, the shrink candidates tried (at most 1,000, the bound), the
 * fixtures it kept, and the shrunk run as steps and printed:
 * as a Story for one fixture, as steps under a comment line for several.
 */
export type Failure<R extends string = string> = {
  readonly seed: number;
  readonly rule: FailureRule<R>;
  readonly breaches: ReadonlyArray<string>;
  readonly drawn: number;
  readonly shrinks: number;
  // Whether shrinking stopped at its 1,000-candidate bound rather than at a smallest failure.
  readonly shrinkBoundHit: boolean;
  readonly fixtures: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<Step>;
  readonly story: string;
};

type StoryDefsOf<S> = [0] extends [1 & S]
  ? AnyDefinition
  : S extends Story<infer _N, infer Ds, infer _R>
    ? Ds
    : S extends MachineStory<infer _N, infer D, infer _R>
      ? D
      : S extends Samples<infer Ds>
        ? Ds
        : AnyDefinition;

/**
 * Summary report returned when {@link propertyTest} completes or carried on {@link PropertyTestFailed}.
 */
export type PropertyResult<Ds extends AnyDefinition = AnyDefinition, R extends string = string> = {
  readonly seed: number;
  readonly completedRuns: number;
  readonly failures: ReadonlyArray<Failure<R>>;
  readonly evidence: ReadonlyArray<EvidenceIn<Ds>>;
};

class PropertyTestFailedError extends Data.TaggedError("PropertyTestFailed")<{
  readonly result: PropertyResult;
}> {}

// The run each failure was shrunk to, so a thrown failure is redacted by that run's own redaction.
const runOfFailure = new WeakMap<Failure, Trace>();

// A failure, remembered with the last run its search judged.
const withRun = (failure: Failure, trace: Option.Option<Trace>) => {
  Option.map(trace, (t) => runOfFailure.set(failure, t));

  return failure;
};

type RuleOf<R extends string> = [string] extends [R] ? string : R;

/**
 * Error rejecting {@link propertyTest} when any seed fails a rule, hits a turn/settle limit, or
 * reaches an inconclusive horizon, carrying the typed {@link PropertyResult} including `evidence`.
 */
export class PropertyTestFailed<
  S = Scripted,
  R extends string = string,
> extends PropertyTestFailedError {
  declare readonly result: PropertyResult<StoryDefsOf<S>, RuleOf<R>>;

  constructor(args: { readonly result: PropertyResult<StoryDefsOf<S>, R> }) {
    super(args);
  }

  override get message() {
    const first = this.result.failures[0];

    const raw =
      first === undefined
        ? `propertyTest failed (${this.result.completedRuns} run(s))`
        : `${first.rule}: ${first.breaches[0] ?? "failed"}`;

    return Option.match(this.beside(), { onNone: () => raw, onSome: (b) => b.text(raw) });
  }

  // The failing run's redaction, when its evidence names one.
  private beside() {
    return Option.map(
      Option.flatMap(Option.fromUndefinedOr(this.result.failures[0]), (first) =>
        Option.fromUndefinedOr(runOfFailure.get(first)),
      ),
      besideRun,
    );
  }

  /**
   * The error as a test runner or logger prints it: its message and its result, every evidence
   * record and Story step digested by the failing run's own redaction; the raw result stays in
   * process.
   */
  override toJSON() {
    const shown = Option.map(this.beside(), (b) => {
      const evidence = this.result.evidence.map(b.evidence);

      const failures = this.result.failures.map((f) => ({ ...f, steps: f.steps.map(b.step) }));

      return b.value({ ...this.result, evidence, failures });
    });

    return {
      _tag: this._tag,
      message: this.message,
      result: Option.getOrElse(shown, () => ({
        seed: this.result.seed,
        completedRuns: this.result.completedRuns,
      })),
    };
  }
}

type Check = {
  readonly profile: Profile;
  readonly properties: ReadonlyArray<Rule>;
  readonly quiet: number;
};

// Checks a seed's draws with Arbitrary: with no target, the run must pass its verdict, and the
// primary failure key becomes the target; with a target, it shrinks until the target disappears.
const search = (at: Drawn, check: Check, target: Option.Option<string>, shrinks: number) => {
  let rule = target;
  let lastEvidence: ReadonlyArray<EvidenceIn<AnyDefinition>> = [];
  let lastVerdict: Option.Option<Verdict> = Option.none();
  let lastSteps: ReadonlyArray<Step> = [];
  let lastTrace = Option.none<Trace>();
  // Every run the search judged: the first, then each shrink candidate.
  let judgedRuns = 0;

  const property = (draws: ReadonlyArray<Draw>) => {
    judgedRuns += 1;
    const evaluated = judged(at, draws, check.properties);

    if (Option.isSome(evaluated.generated)) {
      lastEvidence = evaluated.generated.value.run.evidence;
      lastSteps = evaluated.generated.value.steps;
      lastTrace = Option.some(evaluated.generated.value.run.trace);
    }

    lastVerdict = Option.some(evaluated.verdict);

    return Option.match(rule, {
      onNone: () => {
        rule = evaluated.failureKey;

        return Option.isNone(evaluated.failureKey);
      },
      onSome: (wanted) => !Option.contains(evaluated.failureKey, wanted),
    });
  };

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- a generated run is checked synchronously at the test's boundary
  const result = Effect.runSync(
    Arbitrary.checkEffect(drawsOf(check.profile), property, {
      runs: 1,
      seed: at.seed,
      size: LENGTHS[check.profile][1],
      maxShrinks: shrinks,
    }),
  );

  return {
    result,
    rule,
    lastEvidence,
    lastVerdict,
    lastSteps,
    lastTrace,
    candidates: Math.max(0, judgedRuns - 1),
  };
};

// A mix drops fixtures by subset while there are at most 64: a mix of up to six fixtures.
const MAX_SUBSETS = 64;

// Every nonempty subset of the parts, smallest first, while there are at most 64 of them.
const subsetsOf = (parts: ReadonlyArray<Samples>) =>
  2 ** parts.length > MAX_SUBSETS
    ? []
    : Array.from({ length: 2 ** parts.length - 1 }, (_, n) =>
        parts.filter((_, k) => ((n + 1) >> k) % 2 === 1),
      ).toSorted((a, b) => a.length - b.length);

// Drops whole fixtures while the draws still fail with the same primary failure key.
const dropped = (at: Drawn, check: Check, rule: string, draws: ReadonlyArray<Draw>) => {
  const breaks = (kept: ReadonlyArray<Samples>) =>
    Option.contains(judged({ ...at, kept }, draws, check.properties).failureKey, rule);

  const smallest = subsetsOf(at.kept).find(
    (kept) => kept.length === at.kept.length || breaks(kept),
  );

  return (
    smallest ??
    at.kept.reduce<ReadonlyArray<Samples>>((kept, part) => {
      const rest = kept.filter((p) => p !== part);

      return rest.length > 0 && breaks(rest) ? rest : kept;
    }, at.kept)
  );
};

// RETURN_TYPE: the exported Failure contract, which the inconclusive and shrunk branches would split.
const inconclusive = (
  seed: number,
  parts: ReadonlyArray<Samples>,
  message: string,
): Failure<never> => ({
  seed,
  rule: HORIZON_RULE,
  breaches: [`inconclusive: ${message}`],
  drawn: 0,
  shrinks: 0,
  shrinkBoundHit: false,
  fixtures: parts.map((p) => p.id),
  steps: [],
  story: "",
});

const shrinkFailure = (
  check: Check,
  seed: number,
  first: Drawn,
  draws: ReadonlyArray<Draw>,
  target: string,
) => {
  const drop = (at: Drawn, over: ReadonlyArray<Draw>) =>
    target === HORIZON_RULE ? at : { ...at, kept: dropped(at, check, target, over) };

  const once = drop(first, draws);
  const shrunk = search(once, check, Option.some(target), MAX_SHRINKS);

  if (!Predicate.isTagged(shrunk.result, "Falsified")) {
    return {
      failure: inconclusive(
        seed,
        once.kept,
        Arbitrary.formatCheckFailure(shrunk.result) ?? shrunk.result._tag,
      ),
      evidence: shrunk.lastEvidence,
    };
  }

  const at = drop(once, shrunk.result.shrunkInput);
  const parts = at.kept;
  const id = idOf(at);
  const last = judged(at, shrunk.result.shrunkInput, check.properties);
  const steps = Option.match(last.generated, { onNone: () => [], onSome: (g) => g.steps });

  const evidence = Option.match(last.generated, {
    onNone: () => shrunk.lastEvidence,
    onSome: (g) => g.run.evidence,
  });

  const [only] = parts;

  const failure: Failure = {
    seed,
    rule: target,
    breaches: breachesForFailure(last.verdict, target),
    drawn: draws.length,
    shrinks: shrunk.candidates,
    shrinkBoundHit: shrunk.candidates >= MAX_SHRINKS,
    fixtures: parts.map((p) => p.id),
    steps,
    story:
      parts.length === 1 && only !== undefined
        ? print(only, id, steps)
        : printMix(parts, mixOf(parts), id, steps),
  };

  return {
    failure: withRun(
      failure,
      Option.map(last.generated, (g) => g.run.trace),
    ),
    evidence,
  };
};

const evaluateFalsifiedSeed = (
  all: ReadonlyArray<Samples>,
  check: Check,
  seed: number,
  first: Drawn,
  initialInput: ReadonlyArray<Draw>,
  found: ReturnType<typeof search>,
  seenKeys: Set<string>,
) => {
  const target = Option.getOrElse(found.rule, () => HORIZON_RULE);

  if (seenKeys.has(target)) {
    const verdict = Option.getOrElse(found.lastVerdict, () => ({
      broken: [],
      neverBroke: [],
      unfinished: Option.none(),
      inconclusive: Option.none(),
    }));

    const [only] = all;
    const id = idOf(first);

    return {
      failure: Option.some(
        withRun(
          {
            seed,
            rule: target,
            breaches: breachesForFailure(verdict, target),
            drawn: initialInput.length,
            shrinks: 0,
            shrinkBoundHit: false,
            fixtures: all.map((p) => p.id),
            steps: found.lastSteps,
            story:
              all.length === 1 && only !== undefined
                ? print(only, id, found.lastSteps)
                : printMix(all, mixOf(all), id, found.lastSteps),
          },
          found.lastTrace,
        ),
      ),
      evidence: found.lastEvidence,
    };
  }

  seenKeys.add(target);
  const shrunk = shrinkFailure(check, seed, first, initialInput, target);

  return {
    failure: Option.some<Failure>(shrunk.failure),
    evidence: shrunk.evidence,
  };
};

const evaluateSeed = (
  all: ReadonlyArray<Samples>,
  profile: Profile,
  check: Check,
  seed: number,
  seenKeys: Set<string>,
) => {
  const first: Drawn = { all, kept: all, drawing: profile, seed, quiet: check.quiet };
  const found = search(first, check, Option.none(), 0);

  const judgedNothing = (result: Exclude<typeof found.result, { readonly _tag: "Passed" }>) => ({
    failure: Option.some(
      withRun(
        inconclusive(seed, all, Arbitrary.formatCheckFailure(result) ?? result._tag),
        found.lastTrace,
      ),
    ),
    evidence: found.lastEvidence,
  });

  return Match.valueTags(found.result, {
    Passed: () => ({ failure: Option.none<Failure>(), evidence: found.lastEvidence }),
    Falsified: (falsified) =>
      evaluateFalsifiedSeed(all, check, seed, first, falsified.initialInput, found, seenKeys),
    Exhausted: judgedNothing,
    ReplayMismatch: judgedNothing,
  });
};

type PropertyTestPublic = <const R extends string, Ds extends AnyDefinition>(
  fixtures: Samples<Ds> | ReadonlyArray<Samples<Ds>>,
  options: {
    readonly profile: Profile;
    readonly properties: ReadonlyArray<Rule<R, Ds>>;
    readonly seeds: ReadonlyArray<number>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: 60 virtual seconds unless given
    readonly quietWithin?: Duration.Input;
  } & NoOwnRule<R>,
) => Promise<PropertyResult<Ds, R>>;

// propertyTest's quietWithin in milliseconds: finite and nonnegative, else InvalidDuration before
// any run.
const quietMsOf = (input: Duration.Input) =>
  Option.getOrElse(
    Option.filter(
      Option.flatMap(
        Option.liftPredicate(input, (i) => !Predicate.isNumber(i) || i >= 0),
        (i) => Option.map(Duration.fromInput(i), Duration.toMillis),
      ),
      (ms) => Number.isFinite(ms) && ms >= 0,
    ),
    () =>
      invalidDuration(`quietWithin ${Formatter.format(input)}: not a finite duration of 0 or more`),
  );

const runErasedPropertyTest = (
  fixtures: Samples | ReadonlyArray<Samples>,
  options: {
    readonly profile: Profile;
    readonly properties: ReadonlyArray<Rule>;
    readonly seeds: ReadonlyArray<number>;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: 60 virtual seconds unless given
    readonly quietWithin?: Duration.Input;
  },
) => {
  const all = partsOf(fixtures);

  const check: Check = {
    profile: options.profile,
    properties: options.properties,
    quiet: Option.match(Option.fromUndefinedOr(options.quietWithin), {
      onNone: () => QUIET_WITHIN_MS,
      onSome: quietMsOf,
    }),
  };

  const reserved = check.properties.find((p) => RESERVED_RULE_NAMES.has(p.rule));

  if (reserved !== undefined) {
    scriptFault(`a property is named ${reserved.rule}, one of Flow's own rules`);
  }

  const failures: Array<Failure> = [];
  const seenKeys = new Set<string>();

  let firstFailingEvidence: Option.Option<ReadonlyArray<EvidenceIn<AnyDefinition>>> = Option.none();

  let lastEvidence: ReadonlyArray<EvidenceIn<AnyDefinition>> = [];

  for (const seed of options.seeds) {
    const evaluated = evaluateSeed(all, options.profile, check, seed, seenKeys);

    lastEvidence = evaluated.evidence;

    if (Option.isNone(evaluated.failure)) continue;

    failures.push(evaluated.failure.value);

    if (Option.isNone(firstFailingEvidence)) {
      firstFailingEvidence = Option.some(evaluated.evidence);
    }
  }

  const report: PropertyResult = {
    seed: failures[0]?.seed ?? options.seeds[0] ?? 0,
    completedRuns: options.seeds.length,
    failures,
    evidence: Option.getOrElse(firstFailingEvidence, () => lastEvidence),
  };

  if (failures.length > 0) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- propertyTest rejects PropertyTestFailed on failing runs
    throw new PropertyTestFailed({ result: report });
  }

  return report;
};

/**
 * Generates runs of a fixture, or of several fixtures in one Runtime, across every seed in order,
 * resolves with {@link PropertyResult} when every seed passes, or rejects with
 * {@link PropertyTestFailed} when any seed fails.
 *
 * **When to use**
 *
 * Over a fixture's samples, with the run rules and declared machine rules, to find sequences no
 * hand-written Story tried. Over several fixtures, to test shared store, network, clock, and tab
 * interactions.
 *
 * **Details**
 *
 * Runs every seed without stopping at the first failure, shrinking only the first failing seed for
 * each distinct primary failure key (`broken[0].rule`, `unfinished`, `inconclusive`, or
 * `neverBroke[0]`). Script faults reject immediately with {@link StoryScriptFault}.
 */
export const propertyTest: PropertyTestPublic = door(
  "propertyTest",
  (
    fixtures: Samples | ReadonlyArray<Samples>,
    options: {
      readonly profile: Profile;
      readonly properties: ReadonlyArray<Rule>;
      readonly seeds: ReadonlyArray<number>;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: 60 virtual seconds unless given
      readonly quietWithin?: Duration.Input;
    },
  ) =>
    Result.match(
      Result.try({
        try: () => runErasedPropertyTest(fixtures, options),
        catch: (thrown) => thrown,
      }),
      {
        onSuccess: (report) => Promise.resolve(report),
        onFailure: (fault) => {
          // A named Story error rejects as itself; a script fault passes to the door.
          if (
            fault instanceof PropertyTestFailed ||
            (isStoryFault(fault) && !(fault instanceof StoryScriptFault))
          )
            return Promise.reject(fault);

          // oxlint-disable-next-line lint-bomb/no-throw-in-core -- synchronous faults pass through so door wraps non-FlowErrors once
          throw fault;
        },
      },
    ),
);
