import { Option, Result } from "effect";
import type { Alternative, Compiled, FragmentSlot, Values } from "./compiled.ts";
import {
  type AddressKey,
  type Instance,
  type InstanceStep,
  type Repair,
  ROOT,
} from "./instances.ts";
import { readsOf } from "./reads.ts";
import { sameValue } from "./same.ts";
import { type Move, moveOf } from "./tree.ts";
import { Resolved, resolve } from "./turn.ts";
import { armingsOf, disarmedBy } from "./turn-arms.ts";
import { type PartRun, type ScopeWork, type TurnInput, TurnResult } from "./walk-types.ts";
import type { ActivationId } from "./world.ts";

/**
 * One scope as the walk reads it: the root, or an instance of a fragment, with its control and its
 * before memory (the pre-turn memory, or a started instance's first memory), its host and slot.
 */
export type View = {
  readonly key: AddressKey;
  readonly compiled: Compiled;
  readonly state: string;
  readonly activations: ReadonlyArray<ActivationId>;
  readonly history: ReadonlyMap<string, string>;
  readonly before: Values;
  readonly context: Values;
  readonly props: Values;
  readonly copy: Values;
  readonly slot: Option.Option<FragmentSlot>;
  readonly host: AddressKey;
};

/**
 * One part as the walk keeps it: its run, the alternative it ran, its scope and node, and its site
 * (one alternative at one address).
 */
export type Visited = {
  readonly run: PartRun;
  readonly alternative: Alternative;
  readonly scope: AddressKey;
  readonly handler: string;
  readonly site: string;
  // What its payload mappers read: its scope's before memory with its site's earlier writes, not
  // its own patch.
  readonly before: Values;
};

/**
 * What the walk leaves for the turn's record.
 */
export type Walked = {
  readonly parts: ReadonlyArray<Visited>;
  readonly changers: ReadonlyMap<AddressKey, Visited>;
  readonly ended: ReadonlyMap<AddressKey, Instance>;
  readonly endedAt: ReadonlyMap<AddressKey, number>;
  readonly live: ReadonlyMap<AddressKey, Instance>;
  readonly after: ReadonlyMap<AddressKey, Values>;
  readonly firsts: ReadonlyMap<AddressKey, Values>;
  readonly steps: ReadonlyArray<InstanceStep>;
  readonly repairs: ReadonlyArray<Repair>;
  readonly skipped: ReadonlyArray<AddressKey>;
  readonly memoryOf: (key: AddressKey) => Values;
  readonly viewOf: (key: AddressKey) => Option.Option<View>;
};

// Whether the part at `index` ran in an instance the turn ended after it, though a new instance may
// have started at its address.
const ofEnded = (walked: Walked, index: number, scope: AddressKey) =>
  index < (walked.endedAt.get(scope) ?? 0);

// Whether an action outlives the instance that issued it in the turn it ended: a write's command
// (commit, retry, cancel) is its lane's, a send its target's, a cache command the entry's; a read
// placed for the ended instance ends with it.
const OUTLIVES = {
  Commit: true,
  Retry: true,
  Cancel: true,
  Lookup: false,
  Refetch: false,
  Bookmark: false,
  Invalidate: true,
  Clear: true,
  Send: true,
} satisfies Record<Resolved["_tag"], boolean>;

const outlivesItsScope = (action: Resolved) => OUTLIVES[action._tag];

// Each part's actions resolved on the after view of its scope, an ended instance's on its memory
// as it ended; a select that fails refuses. An ended instance's part keeps the actions that
// outlive it; the end's listed cancels apply after them.
const resolvedParts = (walked: Walked) => {
  const resolved: Array<PartRun> = [];

  for (const [index, { run, alternative, scope }] of walked.parts.entries()) {
    const seen = walked.viewOf(scope);
    const copy = Option.match(seen, { onNone: () => ({}), onSome: (v) => v.copy });
    const props = Option.match(seen, { onNone: () => ({}), onSome: (v) => v.props });
    const ended = ofEnded(walked, index, scope);

    const memory = Option.getOrElse(
      Option.filter(
        Option.map(Option.fromUndefinedOr(walked.ended.get(scope)), (i) => i.memory),
        () => ended,
      ),
      () => walked.memoryOf(scope),
    );

    const select = readsOf({ state: "", memory, context: {}, props, copy }, "Select", {
      event: run.event.payload,
    });

    const actions = Result.all(alternative.actions.map((action) => resolve(action, select)));

    if (Result.isFailure(actions)) return Result.fail(actions.failure.slot);

    resolved.push({
      ...run,
      actions: ended ? actions.success.filter(outlivesItsScope) : actions.success,
    });
  }

  return Result.succeed(resolved);
};

// Each scope's move by its changer, for every scope the turn did not end.
const movesOf = (walked: Walked) => {
  const moves = new Map<AddressKey, Move>();

  for (const [key, changer] of walked.changers)
    if (Option.isSome(changer.alternative.target)) {
      const view = walked.viewOf(key);

      if (Option.isSome(view) && !walked.ended.has(key))
        moves.set(
          key,
          moveOf(
            view.value.compiled,
            view.value.state,
            changer.handler,
            changer.alternative.target.value,
            view.value.history,
          ),
        );
    }

  return moves;
};

// Each live instance's memory after the turn: written, or started.
const memoriesOf = (walked: Walked) =>
  new Map(
    [...walked.live.keys()].flatMap((key) =>
      Option.toArray(
        Option.map(
          Option.fromUndefinedOr(walked.after.get(key) ?? walked.firsts.get(key)),
          (m) => [key, m] as const,
        ),
      ),
    ),
  );

// The scopes the turn touched: each a part ran in, that moved, whose memory it wrote or started,
// where it armed or disarmed a schedule, or that a step started, ended, froze or thawed; the root
// among them when its memory was written.
const touchedOf = (
  input: TurnInput,
  walked: Walked,
  moves: ReadonlyMap<AddressKey, Move>,
  work: ReadonlyArray<ScopeWork>,
) =>
  new Set([
    ...walked.parts.map((p) => p.scope),
    ...moves.keys(),
    ...[...walked.after].flatMap(([key, memory]) =>
      key === ROOT && memory === input.memory ? [] : [key],
    ),
    ...walked.firsts.keys(),
    ...work.filter((w) => w.started.length > 0 || w.disarmed.length > 0).map((w) => w.scope),
    ...walked.steps.map((step) => step.at),
  ]);

// The repairs of the lists the turn changed: a list the turn left as it was repairs nothing new.
const changedRepairs = (input: TurnInput, walked: Walked) =>
  walked.repairs.filter((repair) => {
    const before = repair.host === ROOT ? input.memory : input.instances.get(repair.host)?.memory;

    return (
      before === undefined ||
      !sameValue(before[repair.field], walked.memoryOf(repair.host)[repair.field])
    );
  });

/**
 * The turn's record on the after view: each part's actions resolved in its scope, the moves, the
 * memories, the repairs and the root's schedule work; a turn's own arm with a bad delay refuses
 * it, but one its source cannot send again commits with that start refused.
 */
// RETURN_TYPE: each branch builds one TurnResult variant; the union is the contract.
export const accepted = (input: TurnInput, walked: Walked): TurnResult => {
  const resolved = resolvedParts(walked);

  if (Result.isFailure(resolved))
    return TurnResult.Refused({ code: "InvalidTurn", slot: resolved.failure });

  const moves = movesOf(walked);
  const move = Option.fromUndefinedOr(moves.get(ROOT));
  const leaf = Option.match(move, { onNone: () => input.state, onSome: (m) => m.leaf });
  const entered = new Set(Option.match(move, { onNone: () => [], onSome: (m) => m.enters }));
  const source = walked.parts[0];
  const handler = source?.scope === ROOT ? source.handler : "";
  const tag = input.at === ROOT ? input.tag : "";

  const started = armingsOf(
    input.compiled,
    leaf,
    entered,
    tag,
    {
      state: leaf,
      memory: walked.memoryOf(ROOT),
      context: input.context,
      props: input.props,
      copy: {},
    },
    input.now,
    input.step,
  );

  const failedArm = Option.flatMap(
    Option.fromUndefinedOr(started.find((a) => Result.isFailure(a.first))),
    (a) => Result.getFailure(a.first),
  );

  if (Option.isSome(failedArm) && !input.unrepeatable)
    return TurnResult.Refused({ code: "InvalidTurn", slot: failedArm.value });

  const work = [
    {
      scope: ROOT,
      path: handler === "" ? Option.none<string>() : Option.some(handler),
      disarmed: disarmedBy(input.compiled, leaf, tag),
      started,
    },
    ...instanceWork(input, walked, moves),
  ];

  return TurnResult.Accepted({
    turn: {
      parts: resolved.success,
      move,
      moves,
      memory: walked.memoryOf(ROOT),
      memories: memoriesOf(walked),
      steps: walked.steps,
      repairs: changedRepairs(input, walked),
      skipped: walked.skipped,
      touched: touchedOf(input, walked, moves, work),
      work,
    },
  });
};

// Each live instance scope's schedule work: the schedules each of its parts' own events arms and
// disarms there, on the leaf its own move reaches, read on its memory after the turn. An instance
// the turn ended is not resolved: an ended scope hears nothing, and a new instance at its address
// takes none of its parts.
const instanceWork = (input: TurnInput, walked: Walked, moves: ReadonlyMap<AddressKey, Move>) => {
  const own = walked.parts.filter((p, index) => !ofEnded(walked, index, p.scope));

  return [...new Set(own.map((p) => p.scope))]
    .filter((scope) => scope !== ROOT && walked.live.has(scope))
    .flatMap((scope) =>
      Option.toArray(
        Option.map(walked.viewOf(scope), (view) => {
          const move = Option.fromUndefinedOr(moves.get(scope));
          const leaf = Option.match(move, { onNone: () => view.state, onSome: (m) => m.leaf });

          const entered = new Set(
            Option.match(move, { onNone: () => [], onSome: (m) => m.enters }),
          );

          const tags = [
            ...new Set(own.filter((p) => p.scope === scope).map((p) => p.run.event.tag)),
          ];

          const read = {
            state: leaf,
            memory: walked.memoryOf(scope),
            context: {},
            props: view.props,
            copy: view.copy,
          };

          return {
            scope,
            path: Option.none(),
            disarmed: tags.flatMap((tag) => disarmedBy(view.compiled, leaf, tag)),
            started: tags.flatMap((tag) =>
              armingsOf(view.compiled, leaf, entered, tag, read, input.now, input.step),
            ),
          } satisfies ScopeWork;
        }),
      ),
    );
};
