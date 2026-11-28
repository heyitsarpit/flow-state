import { Effect, Schema } from "effect";
import { definition, Flow, machine, Outcome, transaction } from "../../../src/index.ts";
import { remoteHead } from "../../services/git/operations/reads.ts";
import { GitApi } from "../../services/git/services.ts";

/**
 * One push of a repository, queued behind the pushes before it: a lost answer is unknown.
 */
export const push = transaction({
  id: "Lanes/push",
  input: { repo: Schema.String },
  key: ["repo"],
  concurrency: "serialize",
  services: [GitApi],
  commit: (input, { attempt }) =>
    GitApi.use((api) => api.sync(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * A tag of a repository's remote head: a newer tag replaces one still out.
 */
export const tag = transaction({
  id: "Lanes/tag",
  input: { repo: Schema.String },
  key: ["repo"],
  concurrency: "cancel",
  services: [GitApi],
  commit: (input, { attempt }) =>
    GitApi.use((api) => api.sync(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

// A busy answer's retry hint; a negative hint is one the client cannot read, so mapping it throws,
// as a parser does.
const retryHintOf = (retryAfterMs: number) => {
  if (retryAfterMs < 0) throw new Error(`unreadable retry hint ${String(retryAfterMs)}`);

  return retryAfterMs;
};

/**
 * A Git client's push queue: pushes of one repository go out in order, each showing the remote
 * head it will leave until the host answers. A push whose answer was lost shows a notice that
 * names it; giving up from that notice cancels that push only, so a notice read after its push
 * ended, or after a reload, never stops the push behind it. A tag marks the head shown, and a
 * newer tag replaces one still out.
 */
export const Pushes = definition({
  id: "Lanes/pushes",
  persist: true,
  states: [{ OPEN: ["IDLE", "UNSURE"] }],
  events: {
    Push: { repo: Schema.String, head: Schema.String },
    Again: { repo: Schema.String },
    GiveUp: { repo: Schema.String },
    Stop: { repo: Schema.String },
    Tag: { repo: Schema.String },
    Dismiss: {},
  },
  internalEvents: {
    Pushed: {},
    Limited: { retryAfterMs: Schema.Number },
    Tagged: {},
    TagUnsure: Flow.uncertain({ ending: Flow.Unknown }),
    NotSent: { ending: Flow.NotSent },
    Unsure: Flow.uncertain({ attempt: push.Attempt }),
    HeadRead: { head: Schema.String },
    HeadUnread: {},
  },
  memory: {
    repo: Flow.initial(Schema.String, "flow"),
    unsure: Flow.initial(Schema.NullOr(push.Attempt), null),
    pushed: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    push: push.outcomes({
      success: E.Pushed,
      failure: {
        RateLimited: E.Limited.from((e) => ({ retryAfterMs: retryHintOf(e.retryAfterMs) })),
      },
      notSent: E.NotSent.from((ending) => ({ ending })),
      unknown: E.Unsure.from((_, { attempt }) => ({ attempt })),
    }),
    tag: tag.outcomes({
      success: E.Tagged,
      failure: {
        RateLimited: E.Limited.from((e) => ({ retryAfterMs: retryHintOf(e.retryAfterMs) })),
      },
      unknown: E.TagUnsure.from((ending) => ({ ending })),
    }),
    head: remoteHead.outcomes({
      value: E.HeadRead.from((v) => ({ head: v.head })),
      failure: { NoResponse: E.HeadUnread, Defect: E.HeadUnread, Interrupted: E.HeadUnread },
    }),
  }),
});

/**
 * The push queue: the remote head is shown while the client runs, each push lays its head over it
 * until answered, and a give-up names the push its notice showed.
 */
export const PushesMachine = machine(Pushes, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Push: {
      actions: [
        O.push.commit(({ event }) => ({ repo: event.repo }), {
          optimistic: ({ event }) => [remoteHead.set({ repo: event.repo }, { head: event.head })],
        }),
      ],
    },
    Again: { actions: [O.push.retry(({ event }) => ({ repo: event.repo }))] },
    GiveUp: {
      actions: [
        O.push.cancel(({ event }) => ({ repo: event.repo }), {
          attempt: ({ memory }) => memory.unsure,
        }),
      ],
    },
    Stop: { actions: [O.push.cancel(({ event }) => ({ repo: event.repo }))] },
    Tag: {
      actions: [
        O.tag.commit(({ event }) => ({ repo: event.repo }), {
          optimistic: ({ event }) => [
            remoteHead.update({ repo: event.repo }, (current) => ({ head: `${current.head}+` })),
          ],
        }),
      ],
    },
    Tagged: {},
    TagUnsure: {},
    Dismiss: { target: S.OPEN.IDLE, guard: [S.OPEN.UNSURE] },
    Pushed: {
      target: S.OPEN.IDLE,
      updateMemory: ({ memory }) => ({ pushed: memory.pushed + 1 }),
    },
    Unsure: { target: S.OPEN.UNSURE, updateMemory: ({ event }) => ({ unsure: event.attempt }) },
    Limited: {},
    NotSent: {},
    HeadRead: {},
    HeadUnread: {},
  },
  states: {
    OPEN: {
      default: S.OPEN.IDLE,
      activities: [O.head.subscribe(({ memory }) => ({ repo: memory.repo }))],
      states: { IDLE: {}, UNSURE: {} },
    },
  },
}));
