import { Equal, Option, Predicate, Schema } from "effect";
import {
  Step,
  type Batch,
  type Broken,
  type Cut,
  type Rule,
  type RunIndex,
  type StoryRun,
  type TabOpen,
} from "../src/host/testing/index.ts";
import { emitsAfterCommit, propsFromRender } from "./react-rules.ts";
import { selectorFailureCached, useNowVirtualClock } from "./react-view-rules.ts";

const DEFAULT_TAB: TabOpen = { name: "main", open: 1 };

const isJsonValue = Schema.is(Schema.Json);

// FLOW_STATE_ALLOW_UNKNOWN: inspects runtime memory values at Story boundaries to distinguish app objects from JSON.
const isApplicationValue = (value: unknown) => {
  if (!Predicate.isObject(value)) return false;

  // FLOW_STATE_ALLOW_UNKNOWN: compare an instance prototype by identity only.
  const proto: unknown = Object.getPrototypeOf(value);

  return proto !== Object.prototype && proto !== null;
};

const tabForStep = (run: StoryRun<string>, step: number) =>
  run.trace.events.find((e) => e.step === step)?.tab ?? run.trace.events[0]?.tab ?? DEFAULT_TAB;

// RETURN_TYPE: preserves generic rule literal R on the returned Broken record.
const makeBroken = <R extends string>(
  rule: R,
  step: number,
  tab: TabOpen,
  at: string,
  summary: string,
): Broken<R> => ({
  rule,
  step,
  tab,
  at,
  evidence: [],
  summary,
});

const unsavedRows = (run: StoryRun<string>, cut: Cut, name: string, step: number) => {
  const tab = tabForStep(run, step);

  return cut.inspection.owed
    .filter((r) => r.delivery === "Queued" || r.delivery === "Retrying")
    .filter((r) => !(r.channel === "unknown" && r.reason === "Restored"))
    .map((r) =>
      makeBroken(
        "WriteAhead I20",
        step,
        tab,
        r.actor,
        `WriteAhead I20: at ${name}, ${r.actor}'s ${r.operation} ${r.channel} ${r.reason} is ${r.delivery} and in no owed record`,
      ),
    );
};

const ownedRowsSaved: Rule<"WriteAhead I20"> = {
  rule: "WriteAhead I20",
  broken: (run: StoryRun<string>) => {
    const checkpointStep = new Map<string, number>();

    for (const [i, step] of run.steps.entries())
      if (Step.$is("checkpoint")(step)) checkpointStep.set(step.name, i);

    const endStep = Math.max(0, run.steps.length - 1);

    return [
      ...Object.entries(run.checkpoints).flatMap(([name, cut]) =>
        unsavedRows(run, cut, name, checkpointStep.get(name) ?? 0),
      ),
      ...unsavedRows(run, run.end, "the end", endStep),
    ];
  },
};

const publishedPlainData: Rule<"Turn R24"> = {
  rule: "Turn R24",
  broken: (run, index: RunIndex) => {
    const published = index.byKind.get("Published") ?? [];
    const found: Array<Broken<"Turn R24">> = [];

    for (const e of published) {
      if (!Predicate.isTagged(e, "Published")) continue;

      const valid = Object.values(e.memory).every(
        (v) => isJsonValue(v) || v === undefined || isApplicationValue(v),
      );

      if (!valid) {
        const actor = `${e.actor.machine}/${e.actor.name}`;

        const traceEv = run.trace.events.find(
          (ev) => Predicate.isTagged(ev.record, "Runtime") && ev.record.evidence === e,
        );

        found.push(
          makeBroken(
            "Turn R24",
            traceEv?.step ?? 0,
            traceEv?.tab ?? DEFAULT_TAB,
            actor,
            `Turn R24: ${actor} published memory that is not plain data`,
          ),
        );
      }
    }

    return found;
  },
};

const answersInOrder: Rule<"Host I8"> = {
  rule: "Host I8",
  broken: (run) => {
    const last = new Map<string, Batch>();
    const landed = new Map<string, number>();
    const found: Array<Broken<"Host I8">> = [];

    for (const [n, b] of run.end.records.batches.entries()) {
      const open = `${b.tab.name}:${b.tab.open}`;
      const before = last.get(open);
      last.set(open, b);

      const early = Option.exists(b.answered, (at) =>
        Option.match(Option.fromUndefinedOr(before), {
          onNone: () => false,
          onSome: (a) =>
            a.status === "held" || Option.exists(a.answered, (earlier) => at < earlier),
        }),
      );

      const overtook = b.status === "landed" && b.landing < (landed.get(open) ?? -1);

      if (b.status === "landed") landed.set(open, b.landing);

      if (early) {
        found.push(
          makeBroken(
            "Host I8",
            b.step,
            b.tab,
            "store",
            `Host I8: batch ${n} of tab ${open} was answered before the batch issued ahead of it`,
          ),
        );
      }

      if (overtook) {
        found.push(
          makeBroken(
            "Host I8",
            b.step,
            b.tab,
            "store",
            `Host I8: batch ${n} of tab ${open} landed before a batch issued ahead of it`,
          ),
        );
      }
    }

    return found;
  },
};

const MINTED_ID = /^att-[\da-f]+-\d+$/u;

type MintedEvidence = Extract<StoryRun["evidence"][number], { readonly _tag: "Minted" }>;

type CallWithMeta = StoryRun["end"]["calls"][number];

const collectMintedAttempts = (run: StoryRun, index: RunIndex) => {
  const mints = (index.byKind.get("Minted") ?? []).flatMap((e) =>
    Predicate.isTagged(e, "Minted") ? [e] : [],
  );

  const putIds = run.steps.flatMap((step) =>
    Step.$is("world")(step)
      ? step.words.flatMap((w) =>
          Predicate.isTagged(w, "stored") ? (w.text.match(/att-[\da-f]+-\d+/gu) ?? []) : [],
        )
      : [],
  );

  return { mints, minted: new Set([...mints.map((e) => e.attempt), ...putIds]) };
};

const duplicateMintBreaks = (mints: ReadonlyArray<MintedEvidence>) => {
  const found: Array<Broken<"WriteLanes I6">> = [];
  const seen = new Set<string>();

  for (const e of mints) {
    if (seen.has(e.attempt)) {
      found.push(
        makeBroken(
          "WriteLanes I6",
          0,
          DEFAULT_TAB,
          `${e.actor.machine}/${e.actor.name}`,
          `WriteLanes I6: two Attempts were minted with the id ${e.attempt}`,
        ),
      );
    }

    seen.add(e.attempt);
  }

  return found;
};

// FLOW_STATE_ALLOW_UNKNOWN: inspects runtime call input fields to locate attempt identifiers.
const isAttemptFieldValue = (value: unknown, minted: ReadonlySet<string>) =>
  Predicate.isString(value) && (minted.has(value) || MINTED_ID.test(value));

const attemptIdFieldsByEndpoint = (
  calls: ReadonlyArray<CallWithMeta>,
  minted: ReadonlySet<string>,
) => {
  const fields = new Map<string, Set<string>>();

  for (const c of calls) {
    const where = `${c.server}.${c.endpoint}`;

    for (const [field, value] of Object.entries(c.input)) {
      if (!isAttemptFieldValue(value, minted)) continue;
      const existing = fields.get(where) ?? new Set<string>();
      existing.add(field);
      fields.set(where, existing);
    }
  }

  return fields;
};

const callAttemptBreaks = (
  calls: ReadonlyArray<CallWithMeta>,
  minted: ReadonlySet<string>,
  idFields: ReadonlyMap<string, ReadonlySet<string>>,
) => {
  const found: Array<Broken<"WriteLanes I6">> = [];
  const inputs = new Map<string, CallWithMeta["input"]>();

  for (const c of calls) {
    const where = `${c.server}.${c.endpoint}`;

    for (const field of idFields.get(where) ?? []) {
      const id = String(c.input[field]);

      if (!minted.has(id)) {
        found.push(
          makeBroken(
            "WriteLanes I6",
            c.step,
            c.tab,
            where,
            `WriteLanes I6: ${where} received ${field} ${id} from tab ${c.tab.name}:${c.tab.open}, which names no minted Attempt`,
          ),
        );
        continue;
      }

      const key = `${where} ${id}`;
      const first = inputs.get(key) ?? c.input;
      inputs.set(key, first);

      if (!Equal.equals(first, c.input)) {
        found.push(
          makeBroken(
            "WriteLanes I6",
            c.step,
            c.tab,
            where,
            `WriteLanes I6: ${where} received Attempt ${id} with two inputs`,
          ),
        );
      }
    }
  }

  return found;
};

const oneIdOneInput: Rule<"WriteLanes I6"> = {
  rule: "WriteLanes I6",
  broken: (run, index) => {
    const { mints, minted } = collectMintedAttempts(run, index);
    const idFields = attemptIdFieldsByEndpoint(run.end.calls, minted);

    return [...duplicateMintBreaks(mints), ...callAttemptBreaks(run.end.calls, minted, idFields)];
  },
};

const START_TAGS = new Set(["Published", "Unparked", "Ended", "Reported"]);

const startsWindow = (e: StoryRun["evidence"][number], current: boolean) => {
  const startsInstance =
    Predicate.isTagged(e, "Turn") &&
    e.steps.some((s) => Predicate.isTagged(s, "Start") || Predicate.isTagged(s, "Thaw"));

  if (Predicate.isTagged(e, "Incarnated") || startsInstance) return true;

  return START_TAGS.has(e._tag) ? current : false;
};

const unparkedBreakAt = (run: StoryRun, e: StoryRun["evidence"][number], n: number) => {
  if (!Predicate.isTagged(e, "Unparked")) return [];

  const traceEv = run.trace.events.find(
    (ev) => Predicate.isTagged(ev.record, "Runtime") && ev.record.evidence === e,
  );

  return [
    makeBroken(
      "Actors R10",
      traceEv?.step ?? 0,
      traceEv?.tab ?? DEFAULT_TAB,
      "run",
      `Actors R10: record ${n} unparks ${e.operation} outside a start`,
    ),
  ];
};

const oneStart: Rule<"Actors R10"> = {
  rule: "Actors R10",
  broken: (run) => {
    const found: Array<Broken<"Actors R10">> = [];
    let starting = false;

    for (const [n, e] of run.evidence.entries()) {
      starting = startsWindow(e, starting);

      if (!starting) found.push(...unparkedBreakAt(run, e, n));
    }

    return found;
  },
};

/**
 * Pure project run rules passed to Stories across the test suite.
 *
 * **When to use**
 *
 * Pass as `{ runRules }` to `Story.app`, `Story.machine`, or `Story.fragment` so every run judges
 * core host and runtime invariants automatically.
 */
export const runRules: ReadonlyArray<Rule> = [
  ownedRowsSaved,
  publishedPlainData,
  answersInOrder,
  oneIdOneInput,
  oneStart,
  emitsAfterCommit,
  propsFromRender,
  selectorFailureCached,
  useNowVirtualClock,
];
