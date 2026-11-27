import { Option } from "effect";
import { Operation } from "./compiled.ts";
import { type Address, type AddressKey, withinAddress } from "./instances.ts";
import type { EveryStreamRow, StreamRow } from "./rows.ts";
import { localOpName } from "./stream-bookmarks.ts";
import type { Machines } from "./tx.ts";
import { actorKey, type Incarnation, type World } from "./world.ts";
import { StreamPhase, type StreamSession, StreamTarget } from "./stream-world.ts";

const connectionOf = (phase: StreamPhase) =>
  StreamPhase.$match(phase, {
    Waiting: () => "Waiting" as const,
    Connecting: () => "Connecting" as const,
    Live: () => "Live" as const,
    Repairing: () => "Repairing" as const,
    Reconnecting: () => "Reconnecting" as const,
    Flapping: () => "Flapping" as const,
    Down: () => "Down" as const,
  });

const persistedLastOf = (
  incarnation: Incarnation,
  subject: Option.Option<AddressKey>,
  operation: string,
  keyText: string,
) => {
  const localOp = localOpName(incarnation, subject, operation);

  return Option.match(subject, {
    onNone: () => incarnation.bookmarks.get(localOp)?.get(keyText)?.last ?? Option.none(),
    onSome: (at) =>
      incarnation.instances.get(at)?.bookmarks.get(localOp)?.get(keyText)?.last ?? Option.none(),
  });
};

// FLOW_STATE_ALLOW_UNKNOWN: core stream rows hold erased failure payloads until projected.
const failureOfSession = (
  // FLOW_STATE_ALLOW_UNKNOWN: erased session failure stored in core StreamSession.
  raw: Option.Option<unknown>,
) =>
  // SAFETY: EveryStreamRow/LatestStreamRow on snapshots accepts erased runtime failures matching StreamRow.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- core snapshots store erased failures typed cleanly at contract tokens
  Option.getOrUndefined(raw) as EveryStreamRow["failure"];

// RETURN_TYPE: projects active StreamSession into EveryStreamRow or LatestStreamRow cleanly.
const rowOfSession = (
  op: Extract<Operation, { readonly _tag: "Stream" }>,
  incarnation: Incarnation,
  subject: Option.Option<AddressKey>,
  session: StreamSession,
): StreamRow => {
  const connection = connectionOf(session.phase);
  const drop = Option.getOrUndefined(session.drop);
  const failure = failureOfSession(session.failure);

  if (op.delivers === "every")
    return {
      kind: "stream",
      key: session.key,
      connection,
      drop,
      failure,
      catchingUp: StreamPhase.$is("Repairing")(session.phase),
    };

  const last = Option.orElse(session.latestValue, () =>
    persistedLastOf(incarnation, subject, session.operation, session.keyText),
  );

  return {
    kind: "stream",
    key: session.key,
    connection,
    drop,
    failure,
    value: Option.getOrUndefined(session.currentValue),
    last: Option.getOrUndefined(last),
  };
};

const putStreamRow = (
  rows: Map<string, Map<string, StreamRow>>,
  operation: string,
  op: Operation,
  incarnation: Incarnation,
  session: StreamSession,
  subject: Option.Option<AddressKey>,
) => {
  if (!Operation.$is("Stream")(op)) return;

  const byKey = rows.get(operation) ?? new Map<string, StreamRow>();
  byKey.set(session.keyText, rowOfSession(op, incarnation, subject, session));
  rows.set(operation, byKey);
};

/**
 * The live actor incarnation's stream rows, keyed by operation name then canonical key text.
 */
export const streamRowsOf = (world: World, machines: Machines, incarnation: Incarnation) => {
  const rows = new Map<string, Map<string, StreamRow>>();

  if (world.streams.size === 0) return rows;

  const compiled = machines.get(incarnation.actor.machine);

  if (compiled === undefined) return rows;

  const targetKey = actorKey(incarnation.actor);

  for (const session of world.streams.values()) {
    if (!StreamTarget.$is("ActorHolder")(session.target)) continue;

    if (actorKey(session.target.actor) !== targetKey) continue;

    const op = compiled.operations.get(session.operation);

    if (op !== undefined)
      putStreamRow(rows, session.operation, op, incarnation, session, session.target.subject);
  }

  return rows;
};

/**
 * The stream rows held within one fragment instance scope, keyed by unprefixed operation name.
 */
export const streamRowsForScope = (
  world: World,
  machines: Machines,
  incarnation: Incarnation,
  prefix: string,
  scopeAddress: Address,
) => {
  const rows = new Map<string, Map<string, StreamRow>>();

  if (world.streams.size === 0) return rows;

  const compiled = machines.get(incarnation.actor.machine);

  if (compiled === undefined) return rows;

  const targetKey = actorKey(incarnation.actor);

  for (const session of world.streams.values()) {
    if (!StreamTarget.$is("ActorHolder")(session.target)) continue;

    if (actorKey(session.target.actor) !== targetKey) continue;

    if (
      !session.operation.startsWith(prefix) ||
      !Option.exists(session.target.subject, (at) => withinAddress(scopeAddress, at))
    )
      continue;

    const op = compiled.operations.get(session.operation);

    if (op !== undefined)
      putStreamRow(
        rows,
        session.operation.slice(prefix.length),
        op,
        incarnation,
        session,
        session.target.subject,
      );
  }

  return rows;
};
