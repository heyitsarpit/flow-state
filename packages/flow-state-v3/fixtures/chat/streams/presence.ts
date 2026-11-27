import { Schema } from "effect";
import { definition, Flow, machine, trait } from "../../../src/index.ts";
import { Account } from "../machines/account.ts";
import { chatPresenceStream } from "./adapters.ts";

/**
 * Presence trait placed inside `HubWithStreams` subscribing to live typing snapshots per active thread.
 */
export const ChatPresenceTrait = trait(
  {
    id: "Chat/Presence",
    hostEvents: {},
    internalEvents: {
      Updated: { typing: Schema.Array(Schema.String) },
      Failed: { why: Schema.String },
    },
    memory: {
      thread: Flow.input(Schema.String),
      typing: Flow.initial(Schema.Array(Schema.String), []),
      notice: Flow.initial(Schema.String, ""),
    },
    operations: ({ E }) => ({
      presence: chatPresenceStream.outcomes({
        value: E.Updated.from((p) => ({ typing: p.typing })),
        failure: {
          ChatStreamError: E.Failed.from((e) => ({ why: e.message })),
          Closed: E.Failed.from(() => ({ why: "Closed" })),
          Silent: Flow.ignore,
          Flapping: Flow.ignore,
          Defect: Flow.ignore,
          Interrupted: Flow.ignore,
        },
      }),
    }),
  },
  ({ O }) => ({
    activities: [
      O.presence.subscribe(({ memory }) => ({ thread: memory.thread }), {
        when: ({ memory }) => memory.thread !== "",
      }),
    ],
    on: {
      Updated: { updateMemory: ({ event }) => ({ typing: event.typing }) },
      Failed: { updateMemory: ({ event }) => ({ typing: [], notice: event.why }) },
    },
  }),
);

/**
 * Sidebar hub with placed `Presence` trait and active thread selection.
 */
export const HubWithStreams = definition({
  id: "Chat/HubWithStreams",
  states: [
    "IDLE",
    {
      OPEN: Flow.state(
        {},
        {
          traits: { presence: ChatPresenceTrait },
        },
      ),
    },
  ],
  events: { Open: { thread: Schema.String }, Close: {} },
  memory: { thread: Flow.initial(Schema.String, "") },
  context: { who: Flow.context(Account.M.who) },
});

/**
 * Hub machine placing `ChatPresenceTrait` once a thread is open (`IDLE` keeps `presence` unplaced).
 */
export const HubWithStreamsMachine = machine(HubWithStreams, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: { Open: { target: S.OPEN, updateMemory: ({ event }) => ({ thread: event.thread }) } },
    },
    OPEN: {
      traits: { presence: { input: ({ memory }) => ({ thread: memory.thread }) } },
      on: {
        Open: { updateMemory: ({ event }) => ({ thread: event.thread }) },
        Close: { target: S.IDLE, updateMemory: () => ({ thread: "" }) },
      },
    },
  },
}));

/**
 * Standalone thread presence monitor exposing `LatestStreamRow` `drop.at` directly via `O.presence.get`.
 */
export const PresenceMonitor = definition({
  id: "Chat/PresenceMonitor",
  states: ["WATCHING"],
  events: { Watch: { thread: Schema.String } },
  internalEvents: { Seen: { typing: Schema.Array(Schema.String) }, Dropped: {} },
  memory: {
    thread: Flow.initial(Schema.String, "dm-1"),
    typing: Flow.initial(Schema.Array(Schema.String), []),
  },
  operations: ({ E }) => ({
    presence: chatPresenceStream.outcomes({
      value: E.Seen.from((p) => ({ typing: p.typing })),
      failure: {
        ChatStreamError: E.Dropped,
        Closed: E.Dropped,
        Silent: E.Dropped,
        Flapping: E.Dropped,
        Defect: E.Dropped,
        Interrupted: E.Dropped,
      },
    }),
  }),
});

/**
 * Monitor machine subscribing directly to `chatPresenceStream` for `drop.at` inspection.
 */
export const PresenceMonitorMachine = machine(PresenceMonitor, ({ S, O }) => ({
  default: S.WATCHING,
  states: {
    WATCHING: { activities: [O.presence.subscribe(({ memory }) => ({ thread: memory.thread }))] },
  },
  on: {
    Watch: { updateMemory: ({ event }) => ({ thread: event.thread }) },
    Seen: { updateMemory: ({ event }) => ({ typing: event.typing }) },
    Dropped: {},
  },
}));
