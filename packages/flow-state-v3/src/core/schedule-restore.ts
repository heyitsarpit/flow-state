import { readsOf } from "./reads.ts";
import { Array as Arr, Data, Option, Predicate, Result, Schema } from "effect";
import {
  callSlot,
  type Compiled,
  Delay,
  Planned,
  type Schedule,
  type ScheduleCodecs,
  type Series,
  type Values,
} from "./compiled.ts";
import { SavedSchedule, savedSchedule, savedTimer } from "./schedule-decision.ts";
import {
  declaredIn,
  instanceScoped,
  rootScoped,
  type Scoped,
  schedulesOf,
  seriesId,
} from "./schedule-plan.ts";
import type { ScheduleSteps } from "./schedules.ts";
import type { Machines, Tx } from "./tx.ts";
import {
  SavedArming,
  type SavedSchedules,
  type SavedTimer,
  type ScheduleMap,
} from "./record-shape.ts";
import { type Incarnation, trackOf } from "./world.ts";
import {
  Arming,
  Cursor,
  type Failure,
  Outcome,
  Checked,
  Scheduled,
  Selection,
  type TimerKey,
  timersIn,
  Timing,
  type Tracked,
  valueOf,
} from "./timers.ts";

// The saved form of an incarnation's schedules: one saved per timer, the record's encoded side,
// and the decoder table that reads it back against the current definition.

const failureOf = (failure: Failure) => ({ code: failure.code, slot: failure.slot });

const jsonText = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Json));

// A key's text is the JSON its codec wrote: the record keeps it as JSON.
const keyJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Json));

const savedArmingOf = (tracked: Tracked) =>
  Arming.$match(tracked.arming, {
    // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- encoded SavedTimer["arming"] wire record shape
    Idle: () => ({ _tag: "Idle" }) as const,
    // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- encoded SavedTimer["arming"] wire record shape
    Refused: ({ failure }) => ({ _tag: "Refused", ...failureOf(failure) }) as const,
    Armed: ({ run }) =>
      Timing.$match(run.timing, {
        Due: ({ dueAt }) =>
          // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- encoded SavedTimer["arming"] wire record shape
          ({ _tag: "Due", armedAt: run.armedAt, attempt: run.attempt, dueAt }) as const,
        Held: ({ left }) =>
          // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- encoded SavedTimer["arming"] wire record shape
          ({ _tag: "Held", armedAt: run.armedAt, attempt: run.attempt, left }) as const,
      }),
  });

const savedSelectionOf = (selection: Checked<Selection>) => {
  const value = valueOf(selection);
  const text = Selection.$is("Selected")(value) ? { selection: value.text } : {};

  return Checked.$is("Failed")(selection)
    ? { ...text, selectionFailed: failureOf(selection.failure) }
    : text;
};

/**
 * One timer as its record saves it: the clean outcomes are absent.
 */
export const savedTimerOf = (tracked: Tracked) => {
  const reasons = valueOf(tracked.reasons);

  const saved: SavedTimer = {
    ...Option.match(
      Option.flatMap(tracked.key, (k) => Result.getSuccess(keyJson(k.text))),
      {
        onNone: () => ({}),
        onSome: (key) => ({ key }),
      },
    ),
    ...savedSelectionOf(tracked.selection),
    ...Option.match(Option.liftPredicate(reasons, Arr.isReadonlyArrayNonEmpty), {
      onNone: () => ({}),
      onSome: (r) => ({ reasons: r }),
    }),
    arming: savedArmingOf(tracked),
    ...Outcome.$match(tracked.firing, {
      Clean: () => ({}),
      Failed: ({ failure }) => ({ firing: failureOf(failure) }),
    }),
  };

  return saved;
};

/**
 * An incarnation's schedules as its record saves them: by the state path that declares each, then
 * by name, every timer saved, idle ones included.
 */
export const savedSchedulesOf = (machines: Machines, incarnation: Incarnation) => {
  const saved: Record<string, Record<string, SavedTimer | ReadonlyArray<SavedTimer>>> = {};
  const declared = schedulesOf(machines, incarnation.actor.machine);

  for (const path of machines.get(incarnation.actor.machine)?.states.get(incarnation.state)
    ?.chain ?? [])
    for (const schedule of declared(path)) {
      const scheduled = incarnation.schedules.get(schedule.slot);

      if (scheduled === undefined) continue;

      saved[path] = {
        ...saved[path],
        [schedule.name]: Scheduled.$is("Single")(scheduled)
          ? savedTimerOf(scheduled.timer)
          : timersIn(scheduled).map(savedTimerOf),
      };
    }

  return saved;
};

/**
 * One scope's schedules as its record saves them: each declared at its leaf, by name, every timer
 * saved, idle ones included.
 */
export const savedScopeOf = (
  compiled: Compiled,
  state: string,
  schedules: ReadonlyMap<string, Scheduled>,
) => {
  const saved: Record<string, SavedTimer | ReadonlyArray<SavedTimer>> = {};

  for (const schedule of declaredIn(compiled, state)) {
    const scheduled = schedules.get(schedule.slot);

    if (scheduled === undefined) continue;

    saved[schedule.name] = Scheduled.$is("Single")(scheduled)
      ? savedTimerOf(scheduled.timer)
      : timersIn(scheduled).map(savedTimerOf);
  }

  return saved;
};

/**
 * Each instance's schedules as its record saves them, by address text.
 */
export const savedInstancesOf = (incarnation: Incarnation) =>
  new Map(
    [...incarnation.instances.values()].map(
      (i) => [i.at, savedScopeOf(i.slot.fragment, i.state, i.schedules)] as const,
    ),
  );

// A saved selection read by the declared codec: its text again, or no baseline when the codec no
// longer reads it or `restartOn` is no longer declared.
const selectionRead = (codecs: Option.Option<ScheduleCodecs>, text: string) =>
  Option.match(
    Option.flatMap(
      Option.flatMap(codecs, (c) => c.selection),
      (codec) =>
        Result.getSuccess(
          Result.flatMap(Schema.decodeUnknownResult(codec)(text), (value) =>
            Schema.encodeUnknownResult(codec)(value),
          ),
        ),
    ),
    {
      onNone: () => Selection.Unselected(),
      onSome: (again) => Selection.Selected({ text: again }),
    },
  );

// RETURN_TYPE: the Checked union, whichever branch builds it.
const savedSelection = (
  schedule: Schedule,
  codecs: Option.Option<ScheduleCodecs>,
  saved: SavedTimer,
): Checked<Selection> => {
  const value =
    saved.selection === undefined || Option.isNone(schedule.restartOn)
      ? Selection.Unselected()
      : selectionRead(codecs, saved.selection);

  return saved.selectionFailed === undefined
    ? Checked.Read({ value })
    : Checked.Failed({ failure: saved.selectionFailed, last: value });
};

/**
 * Restoring an incarnation's timers from its record, by the decoder table.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a restored delay reads no rows; the map is typed as the callbacks see it.
const NO_OPERATIONS: ReadonlyMap<string, ReadonlyMap<string, unknown>> = new Map();

export const makeScheduleRestore = (tx: Tx, schedules: ScheduleSteps) => {
  // The Effect Schedule a saved run steps, planned again from the restored memory: none for a
  // Duration; its slot's failure when a computed delay throws.
  const plannedOf = (scoped: Scoped, key: Option.Option<TimerKey>, schedule: Schedule) =>
    Result.map(
      Delay.$match(schedule.delay, {
        Fixed: ({ planned }) => Result.succeed(planned),
        Computed: ({ plan }) =>
          callSlot(
            plan,
            readsOf(scoped.reads, "Schedule", {
              key,
              operations: NO_OPERATIONS,
              now: tx.env.now,
            }),
          ),
      }),
      (planned) =>
        Planned.$match(planned, {
          Ms: () => Option.none<Series>(),
          Stepped: ({ series }) => Option.some(series),
        }),
    );

  // A saved run's cursor: a Duration fires once; a series is replayed to its saved step from its
  // arming, and fires once when it ends before it; a delay that throws is broken.
  const resume = (
    scoped: Scoped,
    schedule: Schedule,
    key: Option.Option<TimerKey>,
    run: { readonly armedAt: number; readonly attempt: number },
  ) => {
    const planned = plannedOf(scoped, key, schedule);

    if (Result.isFailure(planned))
      return Cursor.Broken({ failure: { code: "InvalidTurn", slot: planned.failure } });

    return Option.match(planned.success, {
      onNone: () => Cursor.Once(),
      onSome: (series) => {
        const step = Result.try(() =>
          tx.env.step({
            id: seriesId(scoped.incarnation.actor, trackOf(schedule.slot, key), run.armedAt),
            series,
            attempt: run.attempt + 1,
            armedAt: run.armedAt,
            now: run.armedAt,
          }),
        );

        if (Result.isFailure(step))
          return Cursor.Broken({ failure: { code: "InvalidTurn", slot: schedule.slot } });

        return Option.match(step.success, {
          onNone: () => Cursor.Once(),
          onSome: ({ output }) => Cursor.Stepping({ series, output }),
        });
      },
    });
  };

  const savedArming = (
    scoped: Scoped,
    schedule: Schedule,
    key: Option.Option<TimerKey>,
    arming: SavedTimer["arming"],
  ) => {
    const armed = (run: { readonly armedAt: number; readonly attempt: number }, timing: Timing) =>
      Arming.Armed({
        run: {
          arming: tx.mintArming(),
          armedAt: run.armedAt,
          attempt: run.attempt,
          cursor: resume(scoped, schedule, key, run),
          timing,
        },
      });

    return SavedArming.match(arming, {
      Idle: () => Arming.Idle(),
      Refused: ({ code, slot }) => Arming.Refused({ failure: { code, slot } }),
      Due: (due) => armed(due, Timing.Due({ dueAt: due.dueAt })),
      Held: (held) => armed(held, Timing.Held({ left: held.left })),
    });
  };

  // A saved timer against the current definition: an undeclared reason name dropped, a selection
  // the codec no longer reads no baseline, a run with a new arming id and its cursor resumed.
  const timerOf = (
    scoped: Scoped,
    schedule: Schedule,
    key: Option.Option<TimerKey>,
    saved: SavedTimer,
  ) => {
    const codecs = Option.fromUndefinedOr(scoped.compiled.schedules.get(schedule.name));

    const declared = new Set(schedule.paused.map((p) => p.reason));

    return savedTimer({
      name: schedule.name,
      key,
      selection: savedSelection(schedule, codecs, saved),
      reasons: Checked.Read({ value: (saved.reasons ?? []).filter((r) => declared.has(r)) }),
      arming: savedArming(scoped, schedule, key, saved.arming),
      firing:
        saved.firing === undefined
          ? Outcome.Clean()
          : Outcome.Failed({ failure: { code: saved.firing.code, slot: saved.firing.slot } }),
    });
  };

  // One schedule's entry, as the wake keeps it: none when its keying changed.
  // RETURN_TYPE: an Option of the decided state, whichever branch builds it.
  const scheduledOf = (scoped: Scoped, entry: WakeEntry): Option.Option<Scheduled> =>
    WakeEntry.$match(entry, {
      Single: ({ schedule, saved }) =>
        Option.some(
          savedSchedule(
            SavedSchedule.Single({
              timer: timerOf(scoped, schedule, Option.none(), saved),
            }),
          ),
        ),
      Keyed: ({ schedule, timers }) =>
        Option.some(
          savedSchedule(
            SavedSchedule.Keyed({
              timers: new Map(
                timers.map(
                  ({ key, saved }) =>
                    [
                      key.text,
                      timerOf(
                        scoped,
                        schedule,
                        Option.some({ text: key.text, value: tx.env.admit(key.value) }),
                        saved,
                      ),
                    ] as const,
                ),
              ),
            }),
          ),
        ),
    });

  // A scope's saved entries decoded, by schedule name.
  const decodedIn = (scoped: Scoped, entries: ReadonlyArray<WakeEntry>) => {
    const decoded = new Map<string, Scheduled>();

    for (const entry of entries) {
      const scheduled = scheduledOf(scoped, entry);

      if (Option.isSome(scheduled)) decoded.set(entry.schedule.slot, scheduled.value);
    }

    return decoded;
  };

  /**
   * An incarnation's timers from its record: each saved entry the wake keeps, decoded, then
   * every schedule woken; then each instance's, from its own saved schedules.
   */
  const restore = (
    incarnation: Incarnation,
    saved: SavedSchedules,
    instances: ReadonlyMap<string, ScheduleMap>,
  ) => {
    const root = Option.match(Option.fromUndefinedOr(tx.machines.get(incarnation.actor.machine)), {
      onNone: () => new Map<string, Scheduled>(),
      onSome: (compiled) =>
        decodedIn(
          rootScoped(compiled, incarnation),
          wakeEntries(tx.machines, incarnation.actor.machine, incarnation.state, saved),
        ),
    });

    const woken = schedules.woke(incarnation, root);

    return schedules.instancesWoke(woken, (instance) =>
      decodedIn(
        instanceScoped(woken, instance),
        scopeEntries(instance.slot.fragment, instance.state, instances.get(instance.at) ?? {}),
      ),
    );
  };

  return { restore };
};

// FLOW_STATE_ALLOW_UNKNOWN: a saved entry, one timer or a keyed list.
// RETURN_TYPE: a type guard states the type it narrows to.
const isOneTimer = (entry: unknown): entry is SavedTimer =>
  Predicate.isObject(entry) && !Array.isArray(entry);

/**
 * One saved schedule entry as a wake keeps it: an unkeyed schedule's timer, or a keyed one's
 * timers whose keys the declared key codec still reads, in key-text order.
 */
export type WakeEntry = Data.TaggedEnum<{
  Single: { schedule: Schedule; saved: SavedTimer };
  Keyed: {
    schedule: Schedule;
    timers: ReadonlyArray<{
      readonly key: { readonly text: string; readonly value: Values };
      readonly saved: SavedTimer;
    }>;
  };
}>;

/**
 * Constructors and matchers for {@link WakeEntry}.
 */
export const WakeEntry = Data.taggedEnum<WakeEntry>();

// A saved key read by the declared key codec: its text again and its value, or none when the
// codec no longer reads it.
const savedKeyOf = (codec: Option.Option<Schema.Codec<Values, string>>, json: SavedTimer["key"]) =>
  Option.flatMap(codec, (c) =>
    Option.flatMap(
      Result.getSuccess(
        Result.flatMap(jsonText(json), (text) => Schema.decodeUnknownResult(c)(text)),
      ),
      (value) =>
        Option.map(Result.getSuccess(Schema.encodeUnknownResult(c)(value)), (text) => ({
          text,
          value,
        })),
    ),
  );

// One saved entry as the wake keeps it: none when its keying changed.
// RETURN_TYPE: an Option of the WakeEntry union, whichever branch builds it.
const entryOf = (
  compiled: Option.Option<Compiled>,
  schedule: Schedule,
  entry: SavedTimer | ReadonlyArray<SavedTimer>,
): Option.Option<WakeEntry> => {
  if (Option.isNone(schedule.keys))
    return isOneTimer(entry)
      ? Option.some(WakeEntry.Single({ schedule, saved: entry }))
      : Option.none();

  if (isOneTimer(entry)) return Option.none();

  const codec = Option.flatMap(
    Option.flatMap(compiled, (c) => Option.fromUndefinedOr(c.schedules.get(schedule.name))),
    (c) => c.key,
  );

  const timers = entry
    .flatMap((one) =>
      Option.toArray(Option.map(savedKeyOf(codec, one.key), (key) => ({ key, saved: one }))),
    )
    .toSorted((a, b) => (a.key.text < b.key.text ? -1 : Number(a.key.text > b.key.text)));

  return Option.some(WakeEntry.Keyed({ schedule, timers }));
};

/**
 * The saved entries a wake decodes, in the declared order of the record's chain: each schedule
 * declared on the chain, from the state path that declares it, whose keying is unchanged; a keyed
 * timer whose key no longer reads is dropped. The restore and a resting snapshot read the same
 * entries.
 */
export const wakeEntries = (
  machines: Machines,
  machine: string,
  state: string,
  saved: SavedSchedules,
) => {
  const declared = schedulesOf(machines, machine);
  const entries: Array<WakeEntry> = [];

  for (const path of machines.get(machine)?.states.get(state)?.chain ?? [])
    for (const schedule of declared(path)) {
      const entry = Option.fromUndefinedOr(saved[path]?.[schedule.name]);

      if (Option.isSome(entry)) {
        const kept = entryOf(Option.fromUndefinedOr(machines.get(machine)), schedule, entry.value);

        if (Option.isSome(kept)) entries.push(kept.value);
      }
    }

  return entries;
};

/**
 * One scope's saved entries a wake decodes: each schedule declared at its leaf, in declared order,
 * whose keying is unchanged, from its saved entry by name.
 */
export const scopeEntries = (compiled: Compiled, state: string, saved: ScheduleMap) =>
  declaredIn(compiled, state).flatMap((schedule) =>
    Option.toArray(
      Option.flatMap(Option.fromUndefinedOr(saved[schedule.name]), (entry) =>
        entryOf(Option.some(compiled), schedule, entry),
      ),
    ),
  );
