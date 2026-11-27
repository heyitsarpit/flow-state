import { Deferred, Effect, Exit, Option } from "effect";
import { storeStreamOperationOf } from "../compiled-parts.ts";
import { Operation, type Values } from "../core/compiled.ts";
import { defect } from "../core/defect.ts";
import { admitted } from "../core/intake.ts";
import { Input } from "../core/step.ts";
import type { StreamTarget } from "../core/stream-world.ts";
import type { CallId, Command, World } from "../core/world.ts";
import { flowError, raise } from "../error.ts";
import { sourceEndOf } from "./call-result.ts";
import { streamCatchUpEffect, streamPullEffect, type StoreListenerCallbacks } from "./streams.ts";

type CommandOf<T extends Command["_tag"]> = Extract<Command, { readonly _tag: T }>;

/**
 * The driver's stream work: it runs the core's stream commands (a subscription's pulls, a
 * catch-up, a pull's ack, an entity store listener's batches and gaps) and keeps what they hold
 * between steps: the stream calls in flight, the acks owed at the slice end and the listeners.
 */
export const makeStreamDriver = (deps: {
  readonly world: () => World;
  readonly operationAt: (machine: string, operation: string) => Operation;
  // FLOW_STATE_ALLOW_UNKNOWN: a call's value, error and services are the contract's own.
  readonly call: (id: CallId, effect: () => Effect.Effect<unknown, unknown, unknown>) => void;
  readonly input: (next: Input) => void;
  readonly offer: (next: Input, what: string) => void;
  readonly runs: (next: Input) => boolean;
}) => {
  const streamCalls = new Set<CallId>();
  const acks: Array<Deferred.Deferred<void>> = [];
  const listeners = new Map<string, StoreListenerCallbacks>();

  const operationOf = (
    machine: Option.Option<string>,
    store: Option.Option<string>,
    operation: string,
  ) => {
    if (Option.isSome(machine))
      return Operation.$match(deps.operationAt(machine.value, operation), {
        Stream: (op) => op,
        Write: () => defect(`${machine.value}.${operation} is not a stream`),
        Read: () => defect(`${machine.value}.${operation} is not a stream`),
      });

    if (Option.isSome(store))
      return (
        deps.world().storeOperations.get(store.value) ??
        defect(`no store listener ${store.value} for ${operation}`)
      );

    return defect(`stream command ${operation} has neither machine nor store target`);
  };

  const resolveAcks = () => {
    for (const ack of acks.splice(0)) Deferred.doneUnsafe(ack, Exit.void);
  };

  const open = ({
    session,
    generation,
    call: id,
    attempt,
    machine,
    store,
    operation,
    input: given,
    from,
  }: CommandOf<"OpenStream">) => {
    const op = operationOf(machine, store, operation);
    streamCalls.add(id);
    deps.call(id, () =>
      streamPullEffect(
        op,
        given,
        from,
        attempt,
        (items, ack) =>
          deps.input(Input.StreamBatch({ session, generation, call: id, items, ack })),
        (exit) =>
          Option.match(sourceEndOf(exit), {
            onNone: () => false,
            onSome: (result) => {
              deps.input(Input.StreamEnded({ session, generation, call: id, result }));

              return true;
            },
          }),
      ),
    );
  };

  const catchUp = ({
    call: id,
    machine,
    store,
    operation,
    input: given,
    from,
    next,
  }: CommandOf<"RunCatchUp">) => {
    const op = operationOf(machine, store, operation);
    streamCalls.add(id);
    deps.call(id, () => streamCatchUpEffect(op, given, from, next));
  };

  const openStoreListen = (req: {
    readonly target: Extract<StreamTarget, { readonly _tag: "StoreListen" }>;
    // FLOW_STATE_ALLOW_UNKNOWN: store listener takes a validated StreamContract object.
    readonly stream: unknown;
    readonly input: Values;
    readonly callbacks: StoreListenerCallbacks;
  }) => {
    const compiled = storeStreamOperationOf(req.stream);
    const parsed = admitted(compiled.walk.input, compiled.inputFields, req.input);

    if (Option.isNone(parsed))
      return raise(
        flowError([
          {
            code: "InvalidUsage",
            path: ["openStoreListen", compiled.contract],
            details: { reason: "Arguments", name: "input" },
          },
        ]),
      );

    listeners.set(req.target.listenerId, req.callbacks);
    deps.offer(
      Input.OpenStoreListen({ target: req.target, compiled, input: parsed.value }),
      `openStoreListen ${req.target.listenerId}`,
    );

    const close = Input.CloseStoreListen({ listenerId: req.target.listenerId });

    return {
      stop: () =>
        Effect.sync(() => {
          if (deps.runs(close)) deps.input(close);
          listeners.delete(req.target.listenerId);
        }),
    };
  };

  return {
    open,
    catchUp,
    ack: ({ ack }: CommandOf<"AckStreamPull">) => void acks.push(ack),
    deliverStore: ({ listenerId, items }: CommandOf<"DeliverStoreBatch">) =>
      listeners.get(listenerId)?.onBatch(items),
    storeGap: ({ listenerId, reason }: CommandOf<"NotifyStoreGap">) =>
      listeners.get(listenerId)?.onGap(reason),
    isStreamCall: (id: CallId) => streamCalls.has(id),
    ended: (id: CallId) => void streamCalls.delete(id),
    resolveAcks,
    stop: () => {
      resolveAcks();
      listeners.clear();
    },
    openStoreListen,
  };
};
