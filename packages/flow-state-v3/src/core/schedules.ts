import { makeScheduleAlarms } from "./schedule-alarms.ts";
import { Scopes } from "./scopes.ts";
import { Option, Predicate, Result, Schema } from "effect";
import {
  callSlot,
  type Compiled,
  type Schedule,
  type ScheduleInput,
  type Series,
} from "./compiled.ts";
import { encodeCanonical } from "./codec.ts";
import { Act } from "./evidence-of.ts";
import {
  decide,
  type Firing,
  Occasion,
  type Raised,
  type Reads,
  type Seen,
} from "./schedule-decision.ts";
import {
  declaredIn,
  instanceScoped,
  instanceWithId,
  rootScoped,
  type Scoped,
  firstStep,
  operationsOf,
  seriesId,
} from "./schedule-plan.ts";
import { issueOf } from "./schedule-issues.ts";
import type { Arming as TurnArming } from "./turn.ts";
import type { Tx } from "./tx.ts";
import { readsOf } from "./reads.ts";
import { armingsOf } from "./turn-arms.ts";
import { type ActorId, type Incarnation, trackOf } from "./world.ts";
import { type AddressKey, type Instance, InstanceStep } from "./instances.ts";
import type { Move } from "./tree.ts";
import type { ScopeWork } from "./walk-types.ts";
import { Arming, type Failure, Scheduled, type TimerKey } from "./timers.ts";
import { addressKey } from "./address.ts";

// What a committed turn decided for the instances: its steps, each scope's work and each
// subroutine's own move.
type TurnHeard = {
  readonly steps: ReadonlyArray<InstanceStep>;
  readonly work: ReadonlyArray<ScopeWork>;
  readonly moves: ReadonlyMap<AddressKey, Move>;
};

// What one instance's scope heard of a turn it touched: its parts' arms and disarms, its own move's
// exits and a firing of its timer.
const heardBy = (
  turn: TurnHeard,
  key: AddressKey,
  instance: Instance,
  fired: Option.Option<Firing>,
) => {
  const work = turn.work.filter((w) => w.scope === key);
  const moved = Option.fromUndefinedOr(turn.moves.get(key));

  return {
    exits: Option.match(moved, { onNone: () => [], onSome: (m) => m.exits }),
    arms: work.flatMap((w) => w.started),
    disarms: work.flatMap((w) => w.disarmed),
    fired: Option.filter(fired, (f) => Option.exists(f.scope, (id) => id === instance.id)),
  } satisfies TurnWork;
};

// Schedules: the owner of an incarnation's timers. Each schedule's state for an occasion is decided
// by `decide`, the only code that builds it; `pass` hands each declared schedule its occasion,
// records what the decision met, and keeps the host alarms in step with the due runs.

// FLOW_STATE_ALLOW_UNKNOWN: the rows a schedule's callbacks read, typed by the definition.
type Operations = ReadonlyMap<string, ReadonlyMap<string, unknown>>;

const NO_NAMES: ReadonlySet<string> = new Set();

// What a committed turn did to the schedules of its incarnation: the states it exited, the armings
// it checked, the schedules its event lists in `disarmOn`, and the firing whose send it was.
type TurnWork = {
  readonly exits: ReadonlyArray<string>;
  readonly arms: ReadonlyArray<TurnArming>;
  readonly disarms: ReadonlyArray<string>;
  readonly fired: Option.Option<Firing>;
};

// The key of the timer a firing came from: the one whose run carries its arming.
const firedKey = (schedules: ReadonlyMap<string, Scheduled>, firing: Firing) =>
  Option.flatMap(Option.fromUndefinedOr(schedules.get(firing.slot)), (scheduled) =>
    Option.flatMap(
      Option.fromUndefinedOr(
        Scheduled.$match(scheduled, {
          Single: ({ timer }) => [timer],
          Keyed: ({ timers }) => [...timers.values()],
        }).find(
          (timer) => Arming.$is("Armed")(timer.arming) && timer.arming.run.arming === firing.arming,
        ),
      ),
      (timer) => Option.map(timer.key, (key) => key.value),
    ),
  );

export const makeSchedules = (tx: Tx) => {
  const { syncAlarms, wake } = makeScheduleAlarms(tx);

  // A timer's firing whose send a turn committed.
  const noteFire = (
    incarnation: Incarnation,
    firing: Firing,
    schedules: ReadonlyMap<string, Scheduled>,
    address: string,
  ) =>
    tx.act(
      Act.Schedule({
        actor: incarnation.actor,
        schedule: firing.name,
        address,
        action: "fire",
        key: firedKey(schedules, firing),
        reasons: [],
        dueAt: Option.none(),
        left: Option.none(),
      }),
    );

  const stepper =
    (actor: ActorId, track: string, armedAt: number) => (series: Series, attempt: number) =>
      tx.env.step({
        id: seriesId(actor, track, armedAt),
        series,
        attempt,
        armedAt,
        now: tx.env.now,
      });

  // A declared schedule's codecs, by the machine or fragment that declares it.
  const codecsOf = (compiled: Compiled, name: string) =>
    Option.fromUndefinedOr(compiled.schedules.get(name));

  /**
   * A key's text by the schedule's declared key codec; a key that is no record or that the codec
   * refuses fails.
   */
  const keyOf = (
    compiled: Compiled,
    name: string,
    // FLOW_STATE_ALLOW_UNKNOWN: whatever a keys callback returned, checked here.
    value: unknown,
  ) => {
    if (!Predicate.isReadonlyObject(value) || Array.isArray(value)) return Result.fail("key");

    const text = Option.match(
      Option.flatMap(codecsOf(compiled, name), (c) => c.key),
      {
        onNone: () => Result.mapError(encodeCanonical(value), () => "key"),
        onSome: (codec) => Result.mapError(Schema.encodeUnknownResult(codec)(value), () => "key"),
      },
    );

    return Result.map(text, (t) => ({ text: t, value: tx.env.admit(value) }) satisfies TimerKey);
  };

  // The keys a keyed schedule returns, each repeat dropped, or its slot when it throws or returns
  // something other than keys its codec reads.
  const keysOf = (
    compiled: Compiled,
    schedule: Schedule,
    keys: Option.Option.Value<Schedule["keys"]>,
    read: ScheduleInput,
  ) =>
    Result.flatMap(callSlot(keys, read), (list) => {
      if (!Array.isArray(list)) return Result.fail(keys.slot);

      const seen = new Map<string, TimerKey>();

      for (const value of list) {
        const key = keyOf(compiled, schedule.name, value);

        if (Result.isFailure(key)) return Result.fail(keys.slot);

        if (!seen.has(key.success.text)) seen.set(key.success.text, key.success);
      }

      return Result.succeed([...seen.values()]);
    });

  // A `restartOn` selection as its declared codec's text; a value the codec refuses is the read's
  // failure.
  const selectionOf = (
    compiled: Compiled,
    schedule: Schedule,
    restartOn: Option.Option.Value<Schedule["restartOn"]>,
    read: ScheduleInput,
  ) =>
    Result.flatMap(callSlot(restartOn, read), (value) =>
      Option.match(
        Option.flatMap(codecsOf(compiled, schedule.name), (c) => c.selection),
        {
          onNone: () => Result.mapError(encodeCanonical({ value }), () => restartOn.slot),
          onSome: (codec) =>
            Result.mapError(Schema.encodeUnknownResult(codec)(value), () => restartOn.slot),
        },
      ),
    );

  // The active reason names of a timer, in declaration order, or the slot of the one that threw.
  const reasonsOf = (schedule: Schedule, read: ScheduleInput) => {
    const active: Array<string> = [];

    for (const { reason, check } of schedule.paused) {
      const held = callSlot(check, read);

      if (Result.isFailure(held)) return Result.fail(held.failure);

      if (held.success === true) active.push(reason);
    }

    return Result.succeed<ReadonlyArray<string>>(active);
  };

  // What one schedule's functions read for the decision, after the occasion; the lanes' rows are
  // gathered once, when a function first reads them.
  const checksOf = (scoped: Scoped, schedule: Schedule, operations: () => Operations) => {
    const { compiled, incarnation } = scoped;

    const read = (key: Option.Option<TimerKey>) =>
      readsOf(scoped.reads, "Schedule", { key, operations: operations(), now: tx.env.now });

    return {
      keys: () =>
        Option.match(schedule.keys, {
          onNone: () => Result.succeed([]),
          onSome: (keys) => keysOf(compiled, schedule, keys, read(Option.none())),
        }),
      selection: (key: Option.Option<TimerKey>) =>
        Option.match(schedule.restartOn, {
          onNone: () => Result.succeed(""),
          onSome: (restartOn) => selectionOf(compiled, schedule, restartOn, read(key)),
        }),
      reasons: (key: Option.Option<TimerKey>) => reasonsOf(schedule, read(key)),
      first: (key: Option.Option<TimerKey>) =>
        Result.mapError(
          firstStep(
            schedule,
            read(key),
            stepper(incarnation.actor, trackOf(schedule.slot, key), tx.env.now),
          ),
          (slot) => ({ code: "InvalidTurn", slot }) satisfies Failure,
        ),
    } satisfies Reads;
  };

  // A decision's timer changes and its failures, each recorded; neither is state.
  const reported = (
    scoped: Scoped,
    schedule: Schedule,
    seen: ReadonlyArray<Seen>,
    raised: ReadonlyArray<Raised>,
  ) => {
    const { incarnation } = scoped;
    const address = Option.match(scoped.scopeAddress, { onNone: () => "", onSome: addressKey });

    for (const s of seen)
      tx.act(Act.Schedule({ actor: incarnation.actor, schedule: schedule.name, address, ...s }));

    for (const failure of raised)
      tx.refuse(incarnation.actor, issueOf(schedule.name, failure.key, failure));
  };

  /**
   * The schedules a fresh start arms on its first state, each with its first step read on the
   * start's memory.
   */
  const entryArms = (incarnation: Incarnation) =>
    Option.match(Option.fromUndefinedOr(tx.machines.get(incarnation.actor.machine)), {
      onNone: () => [],
      onSome: (compiled) => startArms(rootScoped(compiled, incarnation)),
    });

  // The schedules a scope's start arms: on its root level and each state of its first chain,
  // those armed on entry, each with its first step read on its first memory.
  const startArms = (scoped: Scoped) =>
    armingsOf(
      scoped.compiled,
      scoped.state,
      new Set(["", ...(scoped.compiled.states.get(scoped.state)?.chain ?? [])]),
      "",
      scoped.reads,
      tx.env.now,
      (name, series, attempt) =>
        stepper(scoped.incarnation.actor, name, tx.env.now)(series, attempt),
    );

  // Decides every schedule declared in one scope for one occasion, from `before`; a schedule
  // placement in `fresh` starts again, with no state. The same map when nothing changes.
  const passIn = (
    scoped: Scoped,
    before: ReadonlyMap<string, Scheduled>,
    occasionOf: (schedule: Schedule) => Occasion,
    fresh: ReadonlySet<string>,
  ) => {
    const declared = declaredIn(scoped.compiled, scoped.state);

    if (declared.length === 0 && before.size === 0 && scoped.schedules.size === 0)
      return scoped.schedules;

    let rows: Option.Option<Operations> = Option.none();

    const operations = () =>
      Option.getOrElse(rows, () => {
        const gathered = operationsOf(
          tx.world(),
          tx.machines,
          scoped.incarnation.actor,
          scoped.prefix,
          scoped.scopeAddress,
        );

        rows = Option.some(gathered);

        return gathered;
      });

    const after = new Map<string, Scheduled>();
    let changed = before !== scoped.schedules;

    for (const schedule of declared) {
      const was = fresh.has(schedule.slot)
        ? Option.none<Scheduled>()
        : Option.fromUndefinedOr(before.get(schedule.slot));

      const decision = decide(
        schedule,
        was,
        occasionOf(schedule),
        checksOf(scoped, schedule, operations),
        { now: tx.env.now, mint: tx.mintArming },
      );

      reported(scoped, schedule, decision.seen, decision.raised);
      after.set(schedule.slot, decision.after);
      changed = changed || !Option.exists(was, (w) => w === decision.after);
    }

    changed = changed || [...before.keys()].some((slot) => !after.has(slot));

    return changed ? after : scoped.schedules;
  };

  // The root scope's pass, as the incarnation it leaves.
  const pass = (
    incarnation: Incarnation,
    before: ReadonlyMap<string, Scheduled>,
    occasionOf: (schedule: Schedule) => Occasion,
    fresh: ReadonlySet<string>,
  ) =>
    Option.match(Option.fromUndefinedOr(tx.machines.get(incarnation.actor.machine)), {
      onNone: () => incarnation,
      onSome: (compiled) => {
        const schedules = passIn(rootScoped(compiled, incarnation), before, occasionOf, fresh);

        return schedules === incarnation.schedules ? incarnation : { ...incarnation, schedules };
      },
    });

  // The occasion a committed turn gives a schedule: whether it disarmed it, the first step of the
  // arming it gave, and the firing whose send it was.
  const turnOccasion = (work: TurnWork) => (schedule: Schedule) =>
    Occasion.Turn({
      disarmed: work.disarms.includes(schedule.slot),
      started: Option.map(
        Option.fromUndefinedOr(work.arms.find((a) => a.slot === schedule.slot)),
        (a) => a.first,
      ),
      fired: Option.filter(work.fired, (f) => f.slot === schedule.slot),
    });

  /**
   * An instance's schedules after a turn that touched its scope, its start included (with no
   * schedules before it): the instance with the schedules its pass left.
   */
  const instanceTurned = (
    incarnation: Incarnation,
    instance: Instance,
    before: ReadonlyMap<string, Scheduled>,
    work: TurnWork,
  ) => {
    const scoped = instanceScoped(incarnation, instance);

    const schedules = passIn(
      scoped,
      before,
      turnOccasion(work),
      namesIn(scoped.compiled, work.exits),
    );

    return schedules === instance.schedules ? instance : { ...instance, schedules };
  };

  /**
   * The schedules an instance's start arms, read on its first memory.
   */
  const instanceStartArms = (incarnation: Incarnation, instance: Instance) =>
    startArms(instanceScoped(incarnation, instance));

  const namesIn = (compiled: Compiled, paths: ReadonlyArray<string>) =>
    new Set(paths.flatMap((path) => compiled.states.get(path)?.schedules.map((s) => s.slot) ?? []));

  /**
   * Decides an incarnation's schedules after a committed turn, its creation included: a schedule
   * of a state the turn exited starts again with no state; the turn's armings, disarms and firing
   * apply; keys, `restartOn` and the pause reasons read the memory and lanes the turn left.
   * `before` holds its schedules when the turn began.
   */
  const turned = (
    incarnation: Incarnation,
    before: ReadonlyMap<string, Scheduled>,
    work: TurnWork,
  ) => {
    Option.map(
      Option.filter(work.fired, (firing) => Option.isNone(firing.scope)),
      (firing) => noteFire(incarnation, firing, before, ""),
    );

    return pass(
      incarnation,
      before,
      turnOccasion(work),
      Option.match(Option.fromUndefinedOr(tx.machines.get(incarnation.actor.machine)), {
        onNone: () => NO_NAMES,
        onSome: (compiled) => namesIn(compiled, work.exits),
      }),
    );
  };

  /**
   * Decides an incarnation's schedules after a firing whose send did not commit: the fired
   * schedule hears its firing and its refusal, if refused; every other schedule hears a lane move.
   */
  const firingSettled = (
    incarnation: Incarnation,
    firing: Firing,
    refusal: Option.Option<Failure>,
  ) => {
    const occasionOf = (schedule: Schedule) =>
      schedule.slot === firing.slot ? Occasion.Settled({ firing, refusal }) : Occasion.Lanes();

    return Option.match(firing.scope, {
      onNone: () => pass(incarnation, incarnation.schedules, occasionOf, NO_NAMES),
      onSome: (id) =>
        Option.match(instanceWithId(incarnation, id), {
          onNone: () => incarnation,
          onSome: (instance) => {
            const scoped = instanceScoped(incarnation, instance);
            const schedules = passIn(scoped, instance.schedules, occasionOf, NO_NAMES);

            return schedules === instance.schedules
              ? incarnation
              : {
                  ...incarnation,
                  instances: new Map(incarnation.instances).set(instance.at, {
                    ...instance,
                    schedules,
                  }),
                };
          },
        }),
    });
  };

  /**
   * Each live instance's schedules after a committed turn: a started one arms on its entry with
   * no schedules before it; one the change touched (`scopes`: a part in its scope, its own move,
   * a firing of its timer, its memory written, a step at it) hears the turn; the rest are not
   * visited and stay the same objects.
   */
  const instancesTurned = (
    incarnation: Incarnation,
    turn: TurnHeard,
    fired: Option.Option<Firing>,
    scopes: Scopes,
  ) => {
    const started = new Set(turn.steps.filter(InstanceStep.$is("Start")).map((s) => s.at));

    Option.map(fired, (firing) =>
      Option.map(firing.scope, (id) => {
        for (const instance of incarnation.instances.values())
          if (instance.id === id)
            noteFire(incarnation, firing, instance.schedules, addressKey(instance.address));
      }),
    );

    const keys = Scopes.$match(scopes, {
      All: () => incarnation.instances.keys(),
      Some: ({ scopes: touched }) => touched,
    });

    const turned = [...keys].flatMap((key) => {
      const instance = incarnation.instances.get(key);

      if (instance === undefined || instance.status !== "Live") return [];

      const fresh = started.has(key);
      const heard = heardBy(turn, key, instance, fired);

      const after = instanceTurned(incarnation, instance, fresh ? new Map() : instance.schedules, {
        ...heard,
        arms: [...(fresh ? instanceStartArms(incarnation, instance) : []), ...heard.arms],
      });

      return after === instance ? [] : [[key, after] as const];
    });

    if (turned.length === 0) return incarnation;

    const instances = new Map(incarnation.instances);

    for (const [key, instance] of turned) instances.set(key, instance);

    return { ...incarnation, instances };
  };

  /**
   * Re-checks an incarnation's schedules, root and live instances, on a context change or a lane move.
   */
  const rechecked = (incarnation: Incarnation, occasion: Occasion) => {
    const root = pass(incarnation, incarnation.schedules, () => occasion, NO_NAMES);

    if (root.instances.size === 0) return root;

    let changed = false;
    const instances = new Map(root.instances);

    for (const [key, instance] of root.instances) {
      if (instance.status !== "Live") continue;

      const scoped = instanceScoped(root, instance);
      const next = passIn(scoped, instance.schedules, () => occasion, NO_NAMES);

      if (next !== instance.schedules) {
        instances.set(key, { ...instance, schedules: next });
        changed = true;
      }
    }

    return changed ? { ...root, instances } : root;
  };

  /**
   * An incarnation's schedules woken from their decoded record: each decided on a silent wake.
   */
  const woke = (incarnation: Incarnation, saved: ReadonlyMap<string, Scheduled>) =>
    pass({ ...incarnation, schedules: saved }, saved, () => Occasion.Wake(), NO_NAMES);

  /**
   * Each instance's schedules woken from its decoded record, decided on a silent wake.
   */
  const instancesWoke = (
    incarnation: Incarnation,
    savedOf: (instance: Instance) => ReadonlyMap<string, Scheduled>,
  ) => {
    if (incarnation.instances.size === 0) return incarnation;

    const next = new Map(
      [...incarnation.instances].map(([key, instance]) => {
        const saved = savedOf(instance);
        const scoped = instanceScoped(incarnation, { ...instance, schedules: saved });

        return [
          key,
          { ...instance, schedules: passIn(scoped, saved, () => Occasion.Wake(), NO_NAMES) },
        ] as const;
      }),
    );

    return { ...incarnation, instances: next };
  };

  return {
    turned,
    instancesTurned,
    instancesWoke,
    rechecked,
    firingSettled,
    woke,
    syncAlarms,
    stepper,
    keyOf,
    wake,
    entryArms,
  };
};

/**
 * Schedules.
 */
export type ScheduleSteps = ReturnType<typeof makeSchedules>;
