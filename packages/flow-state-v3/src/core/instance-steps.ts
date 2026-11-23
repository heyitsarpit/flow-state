import { Option, Result } from "effect";
import type { Compiled, Values } from "./compiled.ts";
import { StepShown } from "./evidence.ts";
import {
  type AddressKey,
  addressKey,
  addressOf,
  type Instance,
  type Instances,
  InstanceStep,
  releases,
  ROOT,
  reconcile,
  scopeAt,
} from "./instances.ts";
import { historyAfter, type Move } from "./tree.ts";
import type { ActivationId, ActorId, ActorRecord } from "./world.ts";
import { Act } from "./evidence-of.ts";
import { keyText, RecordKey } from "./record-key.ts";
import { PartCause, type Turn } from "./walk-types.ts";
import type { Reported } from "./evidence.ts";

/**
 * A scope's control as the applier writes it: its machine, its active leaf and the activations of
 * its chain.
 */
export type Control = {
  readonly compiled: Compiled;
  readonly state: string;
  readonly activations: ReadonlyArray<ActivationId>;
};

/**
 * Each state of a scope's chain with its activation.
 */
export const linksOf = (control: Control) =>
  (control.compiled.states.get(control.state)?.chain ?? []).map((path, i) => ({
    path,
    activation: Option.fromUndefinedOr(control.activations[i]),
  }));

// The activation of the state a slot sits on, in its host's chain; none for a scope's root.
const placeIn = (control: Control, at: string) =>
  at === ""
    ? Option.none<ActivationId>()
    : Option.flatMap(
        Option.fromUndefinedOr(linksOf(control).find((l) => l.path === at)),
        (l) => l.activation,
      );

/**
 * The instances after a change's steps, as the applier writes them: each subroutine's own move,
 * then each step in order (a start minted an id, its node's activation as its place, and a
 * subroutine its chain's activations; an end removed; a freeze or thaw re-statused), then each
 * written or started instance's memory.
 */
export const applySteps = (
  mint: () => ActivationId,
  stored: Instances,
  root: Control,
  change: {
    readonly steps: ReadonlyArray<InstanceStep>;
    readonly memories: ReadonlyMap<AddressKey, Values>;
    readonly moves: ReadonlyMap<AddressKey, Move>;
  },
) => {
  const next = new Map(stored);

  for (const [key, move] of change.moves) {
    const instance = next.get(key);

    if (key === ROOT || instance === undefined) continue;

    const compiled = instance.slot.fragment;

    next.set(key, {
      ...instance,
      state: move.leaf,
      activations: [
        ...instance.activations.slice(0, instance.activations.length - move.exits.length),
        ...move.enters.map(() => mint()),
      ],
      history: historyAfter(compiled, instance.history, instance.state, move),
    });
  }

  const controlOf = (host: AddressKey) =>
    host === ROOT
      ? Option.some(root)
      : Option.map(Option.fromUndefinedOr(next.get(host)), (i) => ({
          compiled: i.slot.fragment,
          state: i.state,
          activations: i.activations,
        }));

  for (const step of change.steps)
    InstanceStep.$match(step, {
      End: ({ at }) => void next.delete(at),
      Freeze: ({ at }) => {
        const instance = next.get(at);

        if (instance !== undefined) next.set(at, { ...instance, status: "Frozen" });
      },
      Thaw: ({ at }) => {
        const instance = next.get(at);

        if (instance !== undefined) next.set(at, { ...instance, status: "Live" });
      },
      Start: ({ at, address, slot, host, reset, first }) => {
        const fragment = slot.fragment;

        const instance: Instance = {
          id: mint(),
          address,
          at,
          slot,
          place: Option.flatMap(controlOf(host), (c) => placeIn(c, slot.at)),
          reset,
          status: "Live",
          memory: first,
          state: fragment.initial,
          activations: (fragment.states.get(fragment.initial)?.chain ?? []).map(() => mint()),
          history: new Map(),
          schedules: new Map(),
        };

        next.set(at, instance);
      },
    });

  for (const [key, memory] of change.memories) {
    const instance = next.get(key);

    if (instance !== undefined && instance.memory !== memory)
      next.set(key, { ...instance, memory });
  }

  return next;
};

/**
 * The instances an incarnation starts with: those saved in its record (each with a new id, a node
 * trait or slice its node's restored activation as its place), reconciled once against its facts
 * with no callback. A read that throws keeps what the record gave.
 */
export const begunInstances = (
  mint: () => ActivationId,
  root: Control,
  memory: Values,
  record: Option.Option<ActorRecord>,
  report: (reported: Reported) => void,
) => {
  const saved = Option.match(record, {
    onNone: () => new Map<AddressKey, Instance>(),
    onSome: (r) => r.instances,
  });

  const placed = new Map(
    [...saved].map(([key, instance]) => {
      const host = instance.address.length === 1 ? Option.some(root) : Option.none<Control>();

      return [
        key,
        {
          ...instance,
          id: mint(),
          place: Option.flatMap(host, (c) => placeIn(c, instance.slot.at)),
          activations: (instance.slot.fragment.states.get(instance.state)?.chain ?? []).map(() =>
            mint(),
          ),
        },
      ] as const;
    }),
  );

  const facts = {
    chainOf: (key: AddressKey) => {
      if (key === ROOT) return linksOf(root);

      const instance = placed.get(key);

      return instance === undefined
        ? []
        : linksOf({
            compiled: instance.slot.fragment,
            state: instance.state,
            activations: instance.activations,
          });
    },
    memoryOf: (key: AddressKey) =>
      key === ROOT
        ? Option.some(memory)
        : Option.map(Option.fromUndefinedOr(placed.get(key)), (i) => i.memory),
    exited: Option.none<AddressKey>(),
  };

  const reconciled = Result.getOrElse(reconcile(root.compiled, placed, facts), () => ({
    steps: [],
    repairs: [],
  }));

  // A reset found at the boot runs no callback; each instance it resets is reported.
  for (const r of Option.toArray(record))
    for (const step of reconciled.steps)
      if (InstanceStep.$is("End")(step) && step.cause === "Reset")
        report({
          code: "InstanceReset",
          record: Option.some(keyText(RecordKey.Actor({ owner: r.actor }))),
          reason: step.at,
        });

  return applySteps(mint, placed, root, {
    steps: reconciled.steps,
    memories: new Map(),
    moves: new Map(),
  });
};

/**
 * An incarnation's instances after an accepted turn: unchanged when the turn changed none.
 */
export const turnedInstances = (
  mint: () => ActivationId,
  incarnation: { readonly instances: Instances },
  root: Control,
  turn: Parameters<typeof applySteps>[3],
) =>
  turn.steps.length === 0 &&
  turn.memories.size === 0 &&
  [...turn.moves.keys()].every((key) => key === ROOT)
    ? incarnation.instances
    : applySteps(mint, incarnation.instances, root, turn);

/**
 * A change's steps as evidence names them.
 */
export const stepsShown = (steps: ReadonlyArray<InstanceStep>) =>
  steps.map((step) =>
    InstanceStep.$match(step, {
      Start: ({ at }) => StepShown.Start({ address: at }),
      End: ({ at, cause }) => StepShown.End({ address: at, cause }),
      Freeze: ({ at }) => StepShown.Freeze({ address: at }),
      Thaw: ({ at }) => StepShown.Thaw({ address: at }),
    }),
  );

/**
 * A fresh incarnation's instances as the starts that made them, for the schedules they arm.
 */
export const startsOf = (incarnation: { readonly instances: Instances }) =>
  [...incarnation.instances.values()].map((i) =>
    InstanceStep.Start({
      address: i.address,
      at: i.at,
      slot: i.slot,
      host: addressKeyOf(i),
      reset: i.reset,
      first: i.memory,
    }),
  );

const addressKeyOf = (instance: Instance) => addressKey(instance.address.slice(0, -1));

// The id of the fragment whose instance is at an address text.
const fragmentAt = (compiled: Compiled, text: string) =>
  Option.getOrElse(
    Option.map(
      Option.flatMap(addressOf(text), (address) => scopeAt(compiled, address)),
      (c) => c.id,
    ),
    () => text,
  );

/**
 * The ports a turn's parts used, as evidence acts: each exit taken and each callback notified or
 * told on abandonment, at the instance whose port it is, named by its fragment.
 */
export const portsOf = (compiled: Compiled, actor: ActorId, turn: Turn) =>
  turn.parts.flatMap((part) =>
    Option.toArray(
      PartCause.$match(part.cause, {
        Source: () => Option.none<Act>(),
        Raise: () => Option.none<Act>(),
        Exit: ({ from }) => {
          const address = turn.parts[from]?.address ?? "";

          return Option.some(
            Act.Exited({
              actor,
              address,
              fragment: fragmentAt(compiled, address),
              exit: part.event.tag,
            }),
          );
        },
        Notify: ({ from }) => {
          const address = turn.parts[from]?.address ?? "";

          return Option.some(
            Act.Called({
              actor,
              address,
              fragment: fragmentAt(compiled, address),
              callback: part.event.tag,
            }),
          );
        },
        Abandoned: ({ of }) =>
          Option.some(
            Act.Called({
              actor,
              address: of,
              fragment: fragmentAt(compiled, of),
              callback: part.event.tag,
            }),
          ),
      }),
    ),
  );

/**
 * The cancels an ended instance's `whenAbandoned` lists that its end applies: every end but an
 * exit or a dropped slot releases; an actor's disposal applies only the cancels kept for it.
 */
export const releasesOf = (instance: Instance, disposal: boolean) =>
  Option.toArray(instance.slot.fragment.fragment)
    .flatMap((f) => f.abandoned)
    .flatMap((a) => (a._tag === "Cancel" && (!disposal || a.onDispose) ? [a.operation] : []));

/**
 * Each instance a turn ended with each cancel its `whenAbandoned` lists that the end applies: not
 * on its own exit or a dropped slot.
 */
export const endedReleases = (
  before: Option.Option<{ readonly instances: Instances }>,
  turn: Turn,
) =>
  turn.steps.flatMap((step) =>
    InstanceStep.$is("End")(step) && releases(step.cause)
      ? Option.toArray(
          Option.flatMap(before, (b) => Option.fromUndefinedOr(b.instances.get(step.at))),
        ).flatMap((ended) =>
          releasesOf(ended, false).map((operation) => [ended, operation] as const),
        )
      : [],
  );
