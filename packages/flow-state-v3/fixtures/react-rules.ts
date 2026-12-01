import { Option, Predicate } from "effect";
import {
  type Broken,
  type Rule,
  Step,
  type StoryRun,
  type TabOpen,
} from "../src/host/testing/index.ts";

const tabOpenKey = (tab: TabOpen) => `${tab.name}:${String(tab.open)}`;

const actorIdText = (actor: { readonly machine: string; readonly name: string }) =>
  `${actor.machine}/${actor.name}`;

// RETURN_TYPE: preserves generic rule literal R across broken records without widening to string.
const makeBroken = <R extends string>(
  rule: R,
  step: number,
  tab: TabOpen,
  at: string,
  summary: string,
): Broken<R> => ({ rule, step, tab, at, evidence: [], summary });

type TraceEv = StoryRun["trace"]["events"][number];

type RecordedProps = Extract<
  StoryRun["evidence"][number],
  { readonly _tag: "PropsChanged" }
>["props"];

type PropValue = RecordedProps[string];

const enqueueObjectPairs = (
  a: RecordedProps,
  b: RecordedProps,
  pairs: Array<readonly [PropValue, PropValue]>,
) => {
  const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
  const keysB = Object.keys(b).filter((k) => b[k] !== undefined);

  if (keysA.length !== keysB.length) return false;

  for (const k of keysA) {
    if (!Object.hasOwn(b, k) || b[k] === undefined) return false;

    pairs.push([a[k], b[k]]);
  }

  return true;
};

const enqueueArrayPairs = (
  a: ReadonlyArray<PropValue>,
  b: ReadonlyArray<PropValue>,
  pairs: Array<readonly [PropValue, PropValue]>,
) => {
  if (a.length !== b.length) return false;

  for (let i = 0; i < a.length; i += 1) pairs.push([a[i], b[i]]);

  return true;
};

const enqueuePair = (a: PropValue, b: PropValue, pairs: Array<readonly [PropValue, PropValue]>) => {
  if (Object.is(a, b)) return true;

  if (Predicate.isDate(a) && Predicate.isDate(b)) return a.getTime() === b.getTime();

  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && enqueueArrayPairs(a, b, pairs);

  return Predicate.isObject(a) && Predicate.isObject(b) && enqueueObjectPairs(a, b, pairs);
};

const samePlainProps = (left: PropValue, right: PropValue) => {
  const pairs: Array<readonly [PropValue, PropValue]> = [[left, right]];

  for (let next = pairs.pop(); next !== undefined; next = pairs.pop())
    if (!enqueuePair(next[0], next[1], pairs)) return false;

  return true;
};

// RETURN_TYPE: recursive across openTab and inTab scopes.
const stepIncludesProps = (step: Step): boolean =>
  Step.$is("props")(step) ||
  ((Step.$is("openTab")(step) || Step.$is("inTab")(step)) && step.steps.some(stepIncludesProps));

type TurnTrack = {
  readonly seq: number;
  readonly actor: string;
  readonly emits: Array<{ readonly address: string; readonly name: string }>;
  pubMinVersion: number;
  readonly cursors: Map<number, number>;
};

const trackOf = <T>(byOpen: Map<string, T>, tab: TabOpen, init: () => T) => {
  const k = tabOpenKey(tab);
  const existing = byOpen.get(k);

  if (existing !== undefined) return existing;

  const created = init();
  byOpen.set(k, created);

  return created;
};

type PublishedEvidence = Extract<StoryRun["evidence"][number], { readonly _tag: "Published" }>;

const makeEmitTrack = () => ({
  disposed: false,
  pubVersion: 0,
  lastPublishedActor: "",
  lastPublishedWhy: "",
  boundarySincePublish: true,
  lastPublished: new Map<string, PublishedEvidence>(),
  commits: new Map<number, { readonly seq: number; readonly version: number }>(),
  turns: new Map<number, TurnTrack>(),
  activeTurnByActor: new Map<string, number>(),
  pendingPubTurns: new Set<number>(),
  finishedActors: new Set<string>(),
});

type EmitOpenTrack = ReturnType<typeof makeEmitTrack>;

const samePublishedSnap = (prev: Option.Option<PublishedEvidence>, next: PublishedEvidence) =>
  Option.exists(
    prev,
    (p) =>
      p.incarnation === next.incarnation &&
      p.state === next.state &&
      samePlainProps(p.memory, next.memory) &&
      samePlainProps(p.instances, next.instances),
  );

const bumpPubVersion = (open: EmitOpenTrack, actor: string, why: string) => {
  const newBatch =
    open.pubVersion === 0 ||
    open.boundarySincePublish ||
    why !== "Turn" ||
    open.lastPublishedWhy !== "Turn" ||
    open.lastPublishedActor === actor;

  if (newBatch) open.pubVersion += 1;

  open.boundarySincePublish = false;
  open.lastPublishedActor = actor;
  open.lastPublishedWhy = why;
};

const notePublished = (open: EmitOpenTrack, actor: string, e: PublishedEvidence) => {
  const changed = !samePublishedSnap(Option.fromUndefinedOr(open.lastPublished.get(actor)), e);
  open.lastPublished.set(actor, e);

  if (changed) bumpPubVersion(open, actor, e.why);

  for (const tSeq of open.pendingPubTurns) {
    const turn = open.turns.get(tSeq);

    if (turn !== undefined && turn.pubMinVersion < open.pubVersion)
      turn.pubMinVersion = open.pubVersion;
  }

  open.pendingPubTurns.clear();
};

const matchNextEmit = (turn: TurnTrack, handler: number, name: string, address: string) => {
  const startAt = turn.cursors.get(handler) ?? 0;

  for (let i = startAt; i < turn.emits.length; i += 1) {
    const item = turn.emits[i];

    if (item !== undefined && item.name === name && item.address === address) return i;
  }

  return -1;
};

const heardFailure = (ev: TraceEv, actor: string, summary: string) => [
  makeBroken("React O3; Host R3, I4; Changes R19", ev.step, ev.tab, actor, summary),
];

type HeardEvidence = Extract<StoryRun["evidence"][number], { readonly _tag: "Heard" }>;

const validateHeardCommit = (
  open: EmitOpenTrack,
  ev: TraceEv,
  e: HeardEvidence,
  actor: string,
  turn: TurnTrack,
) => {
  const commit = open.commits.get(e.commit);

  if (commit === undefined || commit.seq <= turn.seq || commit.seq >= ev.sequence)
    return heardFailure(
      ev,
      actor,
      `React O3: ${e.name} fired before commit rendering turn #${String(e.turn)}`,
    );

  if (commit.version < turn.pubMinVersion)
    return heardFailure(
      ev,
      actor,
      `React O3: ${e.name} ran on stale commit version ${String(commit.version)} below turn publication ${String(turn.pubMinVersion)}`,
    );

  return [];
};

const checkHeard = (open: EmitOpenTrack, ev: TraceEv, e: HeardEvidence) => {
  const actor = actorIdText(e.actor);

  if (open.disposed)
    return heardFailure(ev, actor, `React O3: ${e.name} fired on ${actor} after RuntimeDisposed`);

  if (open.finishedActors.has(actor))
    return heardFailure(ev, actor, `React O3: ${e.name} fired on ${actor} after Finished`);

  if (!Number.isInteger(e.handler) || e.handler < 1)
    return heardFailure(
      ev,
      actor,
      `React O3: Heard ${e.name} has invalid handler ordinal ${String(e.handler)}`,
    );
  const turn = open.turns.get(e.turn);

  if (turn === undefined || turn.actor !== actor || turn.seq >= ev.sequence)
    return heardFailure(ev, actor, `React O3: Heard ${e.name} has invalid turn #${String(e.turn)}`);
  const commitIssues = validateHeardCommit(open, ev, e, actor, turn);

  if (commitIssues.length > 0) return commitIssues;
  const matched = matchNextEmit(turn, e.handler, e.name, e.address);

  if (matched < 0)
    return heardFailure(
      ev,
      actor,
      `React O3: Heard ${e.name} (handler #${String(e.handler)}) duplicated or out of turn order for turn #${String(e.turn)}`,
    );
  turn.cursors.set(e.handler, matched + 1);

  return [];
};

const stepEmitsTrack = (
  open: EmitOpenTrack,
  ev: TraceEv,
  found: Array<Broken<"React O3; Host R3, I4; Changes R19">>,
) => {
  const rec = ev.record;

  if (Predicate.isTagged(rec, "Step")) {
    open.boundarySincePublish = true;

    return;
  }

  if (Predicate.isTagged(rec, "Commit")) {
    open.boundarySincePublish = true;
    open.commits.set(ev.sequence, { seq: ev.sequence, version: rec.version });

    return;
  }

  if (!Predicate.isTagged(rec, "Runtime")) return;

  const e = rec.evidence;

  if (Predicate.isTagged(e, "Incarnated")) {
    open.finishedActors.delete(actorIdText(e.actor));
    open.boundarySincePublish = true;

    return;
  }

  if (Predicate.isTagged(e, "Finished")) return void open.finishedActors.add(actorIdText(e.actor));

  if (Predicate.isTagged(e, "RuntimeDisposed")) return void (open.disposed = true);

  if (Predicate.isTagged(e, "Turn")) {
    const actor = actorIdText(e.actor);

    open.turns.set(ev.sequence, {
      seq: ev.sequence,
      actor,
      emits: [],
      pubMinVersion: open.pubVersion,
      cursors: new Map(),
    });
    open.activeTurnByActor.set(actor, ev.sequence);
    open.pendingPubTurns.add(ev.sequence);

    return;
  }

  if (Predicate.isTagged(e, "Published")) return notePublished(open, actorIdText(e.actor), e);

  if (Predicate.isTagged(e, "Emitted")) {
    const tSeq = open.activeTurnByActor.get(actorIdText(e.actor));

    if (tSeq !== undefined) open.turns.get(tSeq)?.emits.push({ address: e.address, name: e.name });

    return;
  }

  if (Predicate.isTagged(e, "Heard")) found.push(...checkHeard(open, ev, e));
};

/**
 * Enforces commit-ordered `useOnEmit` delivery across every live open (`React O3`).
 */
export const emitsAfterCommit: Rule<"React O3; Host R3, I4; Changes R19"> = {
  rule: "React O3; Host R3, I4; Changes R19",
  broken: (run) => {
    if (!run.evidence.some(Predicate.isTagged("Heard"))) return [];

    const found: Array<Broken<"React O3; Host R3, I4; Changes R19">> = [];
    const byOpen = new Map<string, EmitOpenTrack>();

    for (const ev of run.trace.events)
      stepEmitsTrack(trackOf(byOpen, ev.tab, makeEmitTrack), ev, found);

    return found;
  },
};

const makePropsTrack = () => ({
  stepAllowsProps: false,
  hasCommitInStep: false,
  lastCommitSeq: 0,
  turnSinceCommit: false,
  incarnatedAtCommit: new Map<string, number>(),
  lastProps: new Map<string, RecordedProps>(),
});

type PropsOpenState = ReturnType<typeof makePropsTrack>;

const checkPropsChanged = (
  open: PropsOpenState,
  ev: TraceEv,
  e: Extract<StoryRun["evidence"][number], { readonly _tag: "PropsChanged" }>,
) => {
  const actor = actorIdText(e.actor);

  const fail = (summary: string) =>
    makeBroken("React O2; Changes R20, I16", ev.step, ev.tab, actor, summary);

  if (!open.stepAllowsProps) {
    if (!open.hasCommitInStep)
      return [fail(`React O2: PropsChanged for ${actor} queued without a committed render`)];

    if (open.incarnatedAtCommit.get(actor) === open.lastCommitSeq)
      return [fail(`React O2: PropsChanged for ${actor} emitted on initial Incarnated commit`)];

    if (open.turnSinceCommit)
      return [fail(`React O2: PropsChanged for ${actor} landed after a passive Turn in commit`)];
  }

  const prev = open.lastProps.get(actor);

  if (prev !== undefined && samePlainProps(prev, e.props))
    return [fail(`React O2: PropsChanged for ${actor} repeated identical props across commits`)];

  open.lastProps.set(actor, e.props);

  return [];
};

const stepPropsTrack = (
  open: PropsOpenState,
  ev: TraceEv,
  found: Array<Broken<"React O2; Changes R20, I16">>,
) => {
  const rec = ev.record;

  if (Predicate.isTagged(rec, "Step")) {
    open.stepAllowsProps = stepIncludesProps(rec.step);
    open.hasCommitInStep = false;
    open.turnSinceCommit = false;

    return;
  }

  if (Predicate.isTagged(rec, "Commit")) {
    open.hasCommitInStep = true;
    open.lastCommitSeq = ev.sequence;
    open.turnSinceCommit = false;

    return;
  }

  if (!Predicate.isTagged(rec, "Runtime")) return;

  const e = rec.evidence;

  if (Predicate.isTagged(e, "Incarnated")) {
    const actor = actorIdText(e.actor);
    open.incarnatedAtCommit.set(actor, open.lastCommitSeq);
    open.lastProps.delete(actor);
  }

  if (Predicate.isTagged(e, "Finished")) {
    const actor = actorIdText(e.actor);
    open.incarnatedAtCommit.delete(actor);
    open.lastProps.delete(actor);
  }

  if (Predicate.isTagged(e, "Turn") && open.lastCommitSeq > 0) open.turnSinceCommit = true;

  if (Predicate.isTagged(e, "PropsChanged")) found.push(...checkPropsChanged(open, ev, e));
};

/**
 * Enforces layout `PropsChanged` commit ordering and equality deduplication (`React O2`).
 */
export const propsFromRender: Rule<"React O2; Changes R20, I16"> = {
  rule: "React O2; Changes R20, I16",
  broken: (run) => {
    if (!run.evidence.some(Predicate.isTagged("PropsChanged"))) return [];

    const found: Array<Broken<"React O2; Changes R20, I16">> = [];
    const byOpen = new Map<string, PropsOpenState>();

    for (const ev of run.trace.events)
      stepPropsTrack(trackOf(byOpen, ev.tab, makePropsTrack), ev, found);

    return found;
  },
};

/**
 * Enforces per-snapshot selector failure caching (`React O5`).
 */
export const selectorFailureCached: Rule<"React O5"> = {
  rule: "React O5",
  broken: (run) => {
    const found: Array<Broken<"React O5">> = [];
    const seenByOpen = new Map<string, Set<string>>();

    for (const ev of run.trace.events) {
      if (!Predicate.isTagged(ev.record, "SelectorThrow")) continue;

      const rec = ev.record;
      const actor = actorIdText(rec.actor);
      const seen = trackOf(seenByOpen, ev.tab, () => new Set<string>());
      const pair = `${actor}\0${String(rec.selector)}\0${String(rec.snapshot)}`;
      const push = (msg: string) => found.push(makeBroken("React O5", ev.step, ev.tab, actor, msg));

      if (!rec.cached) {
        if (seen.has(pair))
          push(
            `React O5: selector #${String(rec.selector)} re-executed uncached on snapshot #${String(rec.snapshot)} of ${actor}`,
          );
        else seen.add(pair);
      } else if (!seen.has(pair)) {
        push(
          `React O5: selector #${String(rec.selector)} reported cached throw before initial failure on snapshot #${String(rec.snapshot)} of ${actor}`,
        );
      }
    }

    return found;
  },
};

/**
 * Enforces virtual Runtime Clock fidelity on committed `useNow` reads (`React O4`).
 */
export const useNowVirtualClock: Rule<"React O4"> = {
  rule: "React O4",
  broken: (run) => {
    const found: Array<Broken<"React O4">> = [];
    const stepNowByOpen = new Map<string, number>();

    for (const ev of run.trace.events) {
      const k = tabOpenKey(ev.tab);

      if (Predicate.isTagged(ev.record, "Step")) {
        stepNowByOpen.set(k, ev.now);
        continue;
      }

      if (!Predicate.isTagged(ev.record, "Commit")) continue;
      const stepStartNow = stepNowByOpen.get(k) ?? ev.now;

      const bad = ev.record.nowReads.find(
        (read) =>
          !Number.isFinite(read) || (read !== ev.now && (read <= stepStartNow || read > ev.now)),
      );

      if (bad !== undefined) {
        const msg = `React O4: useNow committed ${String(bad)} when virtual clock was ${String(ev.now)}`;
        found.push(makeBroken("React O4", ev.step, ev.tab, "useNow", msg));
      }
    }

    return found;
  },
};
