import { Option } from "effect";
import { Origin, type Change } from "./change.ts";
import type { ContextSteps } from "./context.ts";
import { defect } from "./defect.ts";
import type { EntrySteps } from "./entries.ts";
import { Act } from "./evidence-of.ts";
import { begunInstances, releasesOf } from "./instance-steps.ts";
import type { Instance } from "./instances.ts";
import { inputOfName } from "./identity.ts";
import type { Persistence } from "./persist.ts";
import type { StreamSteps } from "./streams.ts";
import { shownMemory } from "./shown.ts";
import { create } from "./tree.ts";
import type { Tx } from "./tx.ts";
import { type ActorRecord, actorKey, type Incarnation } from "./world.ts";

/**
 * The writes that start and drop an incarnation, for the applier's write row: `begun` mints one
 * for a `Begin`, with the outcomes its slots' binding owes, which the applier writes as its
 * issues; `dropped` ends one at an actor's end.
 */
export const makeActorWrites = (
  tx: Tx,
  parts: {
    readonly context: ContextSteps;
    readonly persistence: Persistence;
    readonly entries: EntrySteps;
    readonly streams: StreamSteps;
    readonly release: (incarnation: Incarnation, instance: Instance, operation: string) => void;
  },
) => {
  // The write of `Begin`: the incarnation minted, bound and read once. A start from a record keeps its
  // saved selections while a selector throws, and its reactions' saved baselines.
  const begun = (change: Extract<Change, { readonly _tag: "Begin" }>) => {
    const { actor, origin } = change;
    const compiled = tx.machines.get(actor.machine) ?? defect(`no machine ${actor.machine}`);

    const record = Origin.$match(origin, {
      Fresh: () => Option.none<ActorRecord>(),
      Restored: ({ record: r }) => Option.some(r),
    });

    const minted = tx.mintIncarnation();
    const state = Option.match(record, { onNone: () => compiled.initial, onSome: (r) => r.state });

    tx.drop("ended", actorKey(actor));

    // A live identity's record is read from its incarnation: the World keeps none beside it.
    if (tx.world().records.has(actorKey(actor))) tx.drop("records", actorKey(actor));
    tx.act(Act.Started({ actor }));

    const saved = Option.match(record, {
      onNone: () => new Map(),
      onSome: (r) =>
        new Map(
          [...r.seen].map(([slot, s]) => [slot, { ...s, value: tx.env.admit(s.value) }] as const),
        ),
    });

    // Its slots bind before its first publication: the baselines are silent.
    const bound = parts.context.bind(actor, saved, change.wiring, change.graph);

    const activations = (compiled.states.get(state)?.chain ?? []).map(() => tx.mintActivation());

    const memory = tx.env.admit(
      Origin.$match(origin, {
        Fresh: ({ input }) => create(compiled, input),
        Restored: ({ record: r }) => r.memory,
      }),
    );

    const instances = begunInstances(
      tx.mintActivation,
      { compiled, state, activations },
      memory,
      record,
      (reported) => tx.act(Act.Reported(reported)),
    );

    const base: Incarnation = {
      ...minted,
      actor,
      state,
      activations,
      history: new Map(),
      instances,
      input: tx.env.admit(
        Origin.$match(origin, {
          Fresh: ({ input }) => input,
          Restored: () => inputOfName(compiled, actor.name),
        }),
      ),
      memory,
      props: tx.env.admit({
        ...compiled.props.defaults,
        ...Origin.$match(origin, { Fresh: (fresh) => fresh.props, Restored: () => ({}) }),
      }),
      schedules: new Map(),
      bookmarks: Option.match(record, {
        onNone: () => new Map(),
        onSome: (r) => r.bookmarks,
      }),
      issues: [],
      bound: bound.bound,
      context: bound.context,
      baselines: Option.match(record, {
        onNone: () => bound.baselines,
        onSome: (r) => parts.context.restoredBaselines(actor, r, bound.baselines),
      }),
    };

    return { base, outcomes: bound.outcomes };
  };

  // An actor's end is a drop: each instance applies the cancels its fragment lists for it, no
  // callback runs, and its handles read what it leaves: its instances ended with it.
  const dropped = (incarnation: Incarnation, ending: { readonly keepsRecord: boolean }) => {
    for (const instance of incarnation.instances.values())
      for (const operation of releasesOf(instance, true))
        parts.release(incarnation, instance, operation);

    if (ending.keepsRecord) parts.persistence.keepEnded(incarnation);
    tx.dropIncarnation(incarnation.actor);
    tx.put("ended", actorKey(incarnation.actor), {
      state: incarnation.state,
      memory: shownMemory(
        tx.machines.get(incarnation.actor.machine) ?? defect("an end of no machine"),
        incarnation.memory,
        new Map(),
      ),
      props: incarnation.props,
    });
    parts.entries.end(incarnation);
    parts.streams.end(incarnation);
  };

  return { begun, dropped };
};
