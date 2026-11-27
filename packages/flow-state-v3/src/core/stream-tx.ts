import { Option } from "effect";
import type { Operation } from "./compiled.ts";
import { actorKey, type CallId, type World } from "./world.ts";
import {
  type StreamHolder,
  StreamPhase,
  type StreamSession,
  type StreamSessionId,
  type StreamSessionKey,
  StreamTarget,
} from "./stream-world.ts";

type StreamField =
  | "streams"
  | "streamByKey"
  | "streamCallOwner"
  | "streamHolders"
  | "streamsOfActor"
  | "flappingSessions"
  | "streamsByContractKey"
  | "storeOperations";

type Drafted<F extends StreamField> = Map<
  World[F] extends ReadonlyMap<infer K, infer _V> ? K : never,
  World[F] extends ReadonlyMap<infer _K, infer V> ? V : never
>;

const EMPTY_STREAM_CALLS: ReadonlyArray<CallId> = [];

const sessionCallIds = (phase: StreamPhase) =>
  StreamPhase.$match(phase, {
    Waiting: () => EMPTY_STREAM_CALLS,
    Connecting: ({ call }) => [call],
    Live: ({ call }) => [call],
    Repairing: ({ call, catchUpCall }) =>
      Option.isSome(catchUpCall) ? [call, catchUpCall.value] : [call],
    Reconnecting: () => EMPTY_STREAM_CALLS,
    Flapping: () => EMPTY_STREAM_CALLS,
    Down: () => EMPTY_STREAM_CALLS,
  });

const contractScopeKey = (session: StreamSession) =>
  StreamTarget.$match(session.target, {
    ActorHolder: ({ actor, subject }) =>
      `${actorKey(actor)}\u0000${Option.getOrElse(subject, () => "")}\u0000${session.contract}\u0000${session.keyText}`,
    StoreListen: ({ scopeKey }) =>
      `store\u0000${scopeKey}\u0000${session.contract}\u0000${session.keyText}`,
  });

/**
 * A step's writes to the stream maps: each session with the indexes its phase and target imply
 * (its calls' owner, flapping, by actor, by contract and key), its holders and the store
 * listeners' operations.
 */
export const makeTxStreams = (deps: {
  readonly world: () => World;
  readonly draft: <F extends StreamField>(field: F) => Drafted<F>;
  readonly own: (field: StreamField) => void;
  readonly addTo: (
    field: "streamsOfActor" | "streamsByContractKey",
    key: string,
    member: string,
  ) => void;
  readonly removeFrom: (
    field: "streamsOfActor" | "streamsByContractKey",
    key: string,
    member: string,
  ) => void;
  readonly touchActor: (key: string) => void;
}) => {
  const { draft, addTo, removeFrom } = deps;

  const syncStreamCalls = (
    id: StreamSessionId,
    before: Option.Option<StreamSession>,
    next: StreamPhase,
  ) => {
    const prevCalls = Option.match(before, {
      onNone: () => [],
      onSome: (s) => sessionCallIds(s.phase),
    });

    const nextCalls = sessionCallIds(next);

    if (prevCalls.length === 0 && nextCalls.length === 0) return;
    const owners = draft("streamCallOwner");

    for (const c of prevCalls) if (!nextCalls.includes(c)) owners.delete(c);

    for (const c of nextCalls) owners.set(c, id);
  };

  const syncStreamFlapping = (
    id: StreamSessionId,
    before: Option.Option<StreamSession>,
    next: StreamPhase,
  ) => {
    if (StreamPhase.$is("Flapping")(next)) draft("flappingSessions").set(id, id);
    else if (Option.exists(before, (s) => StreamPhase.$is("Flapping")(s.phase)))
      draft("flappingSessions").delete(id);
  };

  const putStream = (session: StreamSession) => {
    const before = Option.fromUndefinedOr(deps.world().streams.get(session.id));
    draft("streams").set(session.id, session);
    draft("streamByKey").set(session.keyTextKey, session.id);

    syncStreamCalls(session.id, before, session.phase);
    syncStreamFlapping(session.id, before, session.phase);

    if (Option.isNone(before)) {
      if (StreamTarget.$is("ActorHolder")(session.target))
        addTo("streamsOfActor", actorKey(session.target.actor), session.id);
      addTo("streamsByContractKey", contractScopeKey(session), session.id);
    }

    if (StreamTarget.$is("ActorHolder")(session.target))
      deps.touchActor(actorKey(session.target.actor));
  };

  const dropStream = (id: StreamSessionId) => {
    const before = deps.world().streams.get(id);

    if (before === undefined) return;
    draft("streams").delete(id);
    draft("streamByKey").delete(before.keyTextKey);

    const prevCalls = sessionCallIds(before.phase);

    if (prevCalls.length > 0) {
      const owners = draft("streamCallOwner");

      for (const c of prevCalls) owners.delete(c);
    }

    if (StreamPhase.$is("Flapping")(before.phase)) draft("flappingSessions").delete(id);

    if (StreamTarget.$is("ActorHolder")(before.target)) {
      const key = actorKey(before.target.actor);
      removeFrom("streamsOfActor", key, id);
      deps.touchActor(key);
    }

    removeFrom("streamsByContractKey", contractScopeKey(before), id);
  };

  const setStreamHolders = (key: StreamSessionKey, holders: ReadonlyMap<string, StreamHolder>) => {
    if (holders.size === 0) draft("streamHolders").delete(key);
    else draft("streamHolders").set(key, holders);
  };

  const clearStreams = () => {
    for (const field of [
      "streams",
      "streamByKey",
      "streamCallOwner",
      "streamHolders",
      "streamsOfActor",
      "flappingSessions",
      "streamsByContractKey",
    ] as const)
      deps.own(field);
  };

  const putStoreOperation = (
    listenerId: string,
    compiled: Extract<Operation, { readonly _tag: "Stream" }>,
  ) => void draft("storeOperations").set(listenerId, compiled);

  const dropStoreOperation = (listenerId: string) =>
    void draft("storeOperations").delete(listenerId);

  return {
    putStream,
    dropStream,
    setStreamHolders,
    clearStreams,
    putStoreOperation,
    dropStoreOperation,
  };
};
