import { Hash, Option } from "effect";
import { ReconnectSchedule } from "./compiled.ts";
import type { Tx } from "./tx.ts";
import type { StreamSession } from "./stream-world.ts";

type ReconnectSeriesType =
  StreamSession["reconnectSeries"] extends Option.Option<infer S> ? S : never;

type DelayStep = {
  readonly dueAt: number;
  readonly series: Option.Option<ReconnectSeriesType>;
};

const stepBackoffDelay = (
  tx: Tx,
  session: StreamSession,
  baseMs: number,
  factor: number,
  maxMs: number,
  attempts: Option.Option<number>,
) => {
  if (Option.isSome(attempts) && session.reconnectAttempt >= attempts.value)
    return Option.none<DelayStep>();

  const raw = Math.min(maxMs, baseMs * factor ** session.reconnectAttempt);

  const h =
    (Hash.string(`${tx.env.seed}:${session.id}:${session.reconnectAttempt}`) >>> 0) / 0x1_0000_0000;

  const ms = Math.round(raw * (0.8 + 0.2 * h));

  return Option.some<DelayStep>({ dueAt: tx.env.now + Math.max(0, ms), series: Option.none() });
};

/**
 * The delay a session waits before it reconnects: a backoff step jittered by the run's seed, or
 * the next step of its Effect Schedule; none once its attempts are spent.
 */
export const nextReconnectDelay = (tx: Tx, session: StreamSession, schedule: ReconnectSchedule) =>
  ReconnectSchedule.$match(schedule, {
    Backoff: ({ baseMs, factor, maxMs, attempts }) =>
      stepBackoffDelay(tx, session, baseMs, factor, maxMs, attempts),
    Series: ({ series }) => {
      const activeSeries = Option.getOrElse(session.reconnectSeries, () => series);

      const stepped = tx.env.step({
        id: session.id,
        series: activeSeries,
        attempt: session.reconnectAttempt + 1,
        armedAt: tx.env.now,
        now: tx.env.now,
      });

      return Option.map(stepped, ({ ms }) => ({
        dueAt: tx.env.now + Math.max(0, ms),
        series: Option.some(activeSeries),
      }));
    },
  });
