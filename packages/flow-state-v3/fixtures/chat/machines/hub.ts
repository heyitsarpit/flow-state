import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { ChatMessages } from "../domain/messages-domain.ts";
import { ChatPresenceTrait } from "../streams/presence.ts";
import { Account } from "./account.ts";

/**
 * The sidebar: the thread the user has open, its latest message as a preview, read from the newest
 * page of the messages domain's history the thread itself shows, and who is typing in it while it
 * is open.
 */
export const Hub = definition({
  id: "Chat/Hub",
  states: ["IDLE", { OPEN: Flow.state({}, { traits: { presence: ChatPresenceTrait } }) }],
  events: { Open: { thread: Schema.String }, Close: {} },
  internalEvents: { Previewed: { last: Schema.String }, PreviewFailed: {} },
  memory: {
    thread: Flow.initial(Schema.String, ""),
    preview: Flow.initial(Schema.String, ""),
  },
  context: { who: Flow.context(Account.M.who) },
  operations: ({ E }) => ({
    Chat: ChatMessages.outcomes({
      history: {
        value: E.Previewed.from((page) => ({ last: page.messages.at(-1)?.text ?? "" })),
        failure: {
          NoResponse: E.PreviewFailed,
          Defect: E.PreviewFailed,
          Interrupted: E.PreviewFailed,
        },
      },
    }),
  }),
});

/**
 * Opening a thread, once signed in, reads its history for the preview; a newer open replaces the
 * older one's read. While a thread is open its presence is heard; closing it stops that.
 */
export const HubMachine = machine(Hub, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Open: {
      target: S.OPEN,
      guard: [({ context }) => (context.who ?? "") !== "" || deny("SignedOut")],
      updateMemory: ({ event }) => ({ thread: event.thread, preview: "" }),
      actions: [O.Chat.history.lookup(({ event }) => ({ thread: event.thread, before: null }))],
    },
    Previewed: { updateMemory: ({ event }) => ({ preview: event.last }) },
    PreviewFailed: { updateMemory: () => ({ preview: "offline" }) },
  },
  states: {
    IDLE: {},
    OPEN: {
      traits: { presence: { input: ({ memory }) => ({ thread: memory.thread }) } },
      on: { Close: { target: S.IDLE, updateMemory: () => ({ thread: "" }) } },
    },
  },
}));
