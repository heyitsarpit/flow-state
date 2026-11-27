import type { Values } from "../core/compiled.ts";
import type { Lifecycle } from "../core/life.ts";
import type { AnyRow } from "../core/rows.ts";
import type { AnyDefinition, Operations, SnapshotOperations } from "../definition.ts";
import type { Parts } from "../derive.ts";
import type { Diagnostic } from "../error.ts";
import type { ShownMemory } from "../fragment-types.ts";
import type { Timers, TimersOf } from "./snapshot-timers.ts";

// A definition whose leaves are text is the erased one: its snapshot keeps text and Values.
type Erased<D extends AnyDefinition> = Parts<D>["Leaves"] extends infer L
  ? string extends L
    ? true
    : false
  : never;

/**
 * What a handle shows of an identity: its leaf state, its memory and its write lanes'
 * rows.
 *
 * **Details**
 *
 * `Snapshot<D>` types `state` as the definition's leaf paths, `operations` by the definition's
 * operation names, `context` by its slots and `props` by its props, each absent while the actor
 * rests. `View` is whose
 * memory it shows: `"inside"`, a Story's `read(ref)`, has every field, `Flow.private` ones
 * included; `"outside"`, a handle's `getSnapshot()`, omits the private ones. `Snapshot` with no
 * definition is erased: `state` is a string and `memory` and `context` are `Values`.
 */
export type Snapshot<
  D extends AnyDefinition = AnyDefinition,
  View extends "inside" | "outside" = "inside",
> = {
  // A phantom type: the definition this snapshot belongs to, for `check(snapshot, event)`.
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- phantom key for definition inference; no runtime property
  readonly "~definition"?: () => D;
  readonly state: Erased<D> extends true ? string : Parts<D>["Leaves"];
  readonly memory: Erased<D> extends true
    ? Values
    : View extends "outside"
      ? ShownMemory<D, Parts<D>["Outside"]>
      : ShownMemory<D, Parts<D>["Memory"]>;
  readonly operations: Erased<D> extends true
    ? Operations
    : ReadonlyMap<keyof Parts<D>["Operations"] & string, ReadonlyMap<string, AnyRow>> &
        SnapshotOperations<Parts<D>["Operations"]>;
  readonly lifecycle: Lifecycle;
  readonly context: Erased<D> extends true ? Values : Parts<D>["Context"];
  readonly props: Erased<D> extends true ? Values : Parts<D>["Props"];
  readonly issues: ReadonlyArray<Diagnostic>;
  readonly schedules: Erased<D> extends true ? Timers : TimersOf<D>;
};
