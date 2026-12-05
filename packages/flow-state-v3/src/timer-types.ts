import type { Values } from "./core/compiled.ts";
import type { AnyDefinition, KeyOfDecl, ReasonOfDecl } from "./definition.ts";
import type { Parts } from "./derive.ts";

/**
 * One timer entry on a snapshot's `schedules` map: armed with its due millisecond, or paused on
 * hold reasons with its remaining milliseconds.
 */
export type TimerView<R extends string = string> =
  | { readonly dueAt: number }
  | { readonly left: number; readonly pausedBy: ReadonlyArray<R> };

/**
 * Typed view of a definition's armed timers in snapshots and rule callbacks: unkeyed schedules map
 * to `TimerView`, keyed ones to sorted arrays carrying each key.
 */
export type TimersOf<D extends AnyDefinition> = {
  readonly [N in keyof Parts<D>["Schedules"]]?: [KeyOfDecl<Parts<D>["Schedules"][N]>] extends [
    undefined,
  ]
    ? TimerView<ReasonOfDecl<Parts<D>["Schedules"][N]>>
    : ReadonlyArray<
        { readonly key: KeyOfDecl<Parts<D>["Schedules"][N]> } & TimerView<
          ReasonOfDecl<Parts<D>["Schedules"][N]>
        >
      >;
};

/**
 * A snapshot's armed timers by schedule name: a keyed schedule's as a list in key order, each with
 * its key. A schedule with no armed timer is absent.
 */
export type Timers = Readonly<
  Record<string, TimerView | ReadonlyArray<{ readonly key: Values } & TimerView>>
>;
