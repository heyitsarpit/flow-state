import type { Duration, Schedule, Schema } from "effect";
import type { Values } from "./core/compiled.ts";
import type { Row } from "./core/rows.ts";
import type { Ending, Fields } from "./contract.ts";
import type { Entry, Plain } from "./flow.ts";

/**
 * One schedule as its definition declares it: the fields of its key when it has a timer per key,
 * the reasons that pause it, and the Schema of its `restartOn` selection. `{}` declares a plain
 * schedule.
 */
export type ScheduleDecl = {
  readonly key?: Fields;
  readonly pausedBy?: ReadonlyArray<string>;
  readonly restartOn?: Plain;
};

/**
 * A definition's schedules, by name.
 */
export type ScheduleDecls = Readonly<Record<string, ScheduleDecl>>;

/**
 * A declared schedule's key: the record of its key fields, or `undefined` for an unkeyed one.
 */
export type KeyOfDecl<Dc> = Dc extends { readonly key: infer F extends Schema.Struct.Fields }
  ? Schema.Struct<F>["Type"]
  : undefined;

// A keyed declaration's key record; `never` for an unkeyed one.
type KeyRecordOf<Dc> = Dc extends { readonly key: infer F extends Schema.Struct.Fields }
  ? Schema.Struct<F>["Type"]
  : never;

/**
 * A declared schedule's pause reasons, as a union of their names.
 */
export type ReasonOfDecl<Dc> = Dc extends {
  readonly pausedBy: ReadonlyArray<infer R extends string>;
}
  ? R
  : never;

/**
 * A declared schedule's `restartOn` selection, or `never` when it declares none.
 */
export type SelOfDecl<Dc> = Dc extends { readonly restartOn: infer S extends Schema.Top }
  ? S["Type"]
  : never;

/**
 * What a schedule's send maps from: the firing's metadata, times in Runtime Clock milliseconds,
 * its name and its key `K` as declared.
 */
export type ScheduleMetadata<K = unknown, Name extends string = string> = {
  readonly name: Name;
  readonly attempt: number;
  readonly armedAt: number;
  readonly dueAt: number;
  readonly firedAt: number;
  // FLOW_STATE_ALLOW_UNKNOWN: an Effect Schedule's output, whatever its type; a Duration has none.
  readonly output: unknown;
  readonly key: K;
};

// What a schedule's functions read: its key `K` (keyed schedules), the after memory, the context
// `Cx` and, for the delay, the arming turn's now.
type ScheduleInput<M, Cx, K> = {
  readonly key: K;
  readonly memory: M;
  readonly context: Cx;
  readonly now: number;
};

// The write lanes a schedule's keys and pause reasons read, by `O.x.get`.
type ScheduleOperations = ReadonlyMap<never, ReadonlyMap<string, Row>>;

// An event of this definition in `armOn` or `disarmOn`: its token.
type ScheduleEvent<Ev, Id extends string> = {
  readonly tag: keyof Ev & string;
  readonly "~definition"?: Id;
};

// FLOW_STATE_ALLOW_UNKNOWN: any Effect Schedule, whatever its output; the host reads only its delays.
type AnySchedule = Schedule.Schedule<unknown>;

type In<M, Cx, Dc, X> = Omit<ScheduleInput<M, Cx, KeyOfDecl<Dc>>, "now"> & X;

/**
 * A placement of a declared schedule in a state: its delay, the event it sends, what arms
 * and disarms it, and, as its declaration `Dc` requires, its `keys`, its `restartOn` selection
 * and a callback for each of its pause reasons. Every callback reads the declared key.
 */
export type ScheduleBodyOf<
  M,
  Ev,
  Id extends string,
  Cx,
  Dc,
  X = Record<never, never>,
  Name extends string = string,
> = {
  readonly schedule:
    | Duration.Input
    | AnySchedule
    | ((input: ScheduleInput<M, Cx, KeyOfDecl<Dc>> & X) => Duration.Input | AnySchedule);
  readonly send: (
    | { readonly tag: keyof Ev & string }
    | { readonly ending: { readonly event: keyof Ev & string } }
  ) &
    Ending<ScheduleMetadata<KeyOfDecl<Dc>, Name>, Id>;
  readonly armOn?: ReadonlyArray<ScheduleEvent<Ev, Id> | Entry>;
  readonly disarmOn?: ReadonlyArray<ScheduleEvent<Ev, Id>>;
} & ([KeyOfDecl<Dc>] extends [undefined]
  ? { readonly keys?: never }
  : {
      readonly keys: (
        input: {
          readonly memory: M;
          readonly operations: ScheduleOperations;
        } & X,
      ) => ReadonlyArray<KeyRecordOf<Dc>>;
    }) &
  ([SelOfDecl<Dc>] extends [never]
    ? { readonly restartOn?: never }
    : { readonly restartOn: (input: In<M, Cx, Dc, X>) => SelOfDecl<Dc> }) &
  ([ReasonOfDecl<Dc>] extends [never]
    ? { readonly paused?: never }
    : {
        readonly paused: {
          readonly [P in ReasonOfDecl<Dc>]: (
            input: In<M, Cx, Dc, X> & { readonly operations: ScheduleOperations },
          ) => boolean;
        };
      });

/**
 * A state's `schedules`: a placement of each declared schedule it arms, by name.
 */
export type SchedulesOf<M, Ev, Id extends string, Cx, Sch, X = Record<never, never>> = {
  readonly [N in keyof Sch & string]?: ScheduleBodyOf<M, Ev, Id, Cx, Sch[N], X, N>;
};

/**
 * A placement as the compiler reads it, its literal types erased: every callback takes `never`, so
 * each placement a body writes assigns to it, and only `slot` hands one to the core.
 */
export type ErasedPlacement = {
  // FLOW_STATE_ALLOW_UNKNOWN: a computed delay's value, checked when it is planned.
  readonly schedule: Duration.Input | AnySchedule | ((input: never) => unknown);
  // FLOW_STATE_ALLOW_UNKNOWN: an ending, read as made when it compiles.
  readonly send: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: event tokens and Flow.entry, read as made when it compiles.
  readonly armOn?: ReadonlyArray<unknown>;
  // FLOW_STATE_ALLOW_UNKNOWN: event tokens, read as made when it compiles.
  readonly disarmOn?: ReadonlyArray<unknown>;
  readonly keys?: (input: never) => ReadonlyArray<Values>;
  // FLOW_STATE_ALLOW_UNKNOWN: a selection of any type, compared by Equal.equals.
  readonly restartOn?: (input: never) => unknown;
  readonly paused?: Readonly<Record<string, (input: never) => boolean>>;
};
