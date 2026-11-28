import { Layer, Schema } from "effect";
import { ReplyStreamHttpLive } from "../streams/reply-stream.ts";
import { ChatStreamsLive } from "../streams/adapters.ts";
import { MessagesLive } from "../domain/messages-adapter.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
} from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { ChatLive } from "../adapters/chat.ts";
import { me } from "../app.ts";
import { ChatMessages } from "../domain/messages-domain.ts";
import { AccountMachine } from "../machines/account.ts";
import { HubMachine } from "../machines/hub.ts";
import { ask } from "../operations/writes.ts";
import { Account } from "../machines/account.ts";

// A message the user sent that the server has not answered yet.
const Pending = Schema.Struct({
  clientId: Schema.String,
  author: Schema.String,
  text: Schema.String,
});

/**
 * The chat thread of the release before the composer, as it was, named by its id: its history is
 * the messages domain's; the messages the user sent that the server has not answered yet, shown
 * apart from it; the undo links of deleted messages, the assistant's last answer and a notice.
 */
export const ThreadBeforeComposer = definition({
  id: "Chat/Thread",
  persist: true,
  states: ["JOINING", "READY"],
  events: {
    Join: {},
    Refresh: {},
    Posted: {},
    Leave: {},
    Send: { clientId: Schema.String, text: Schema.String },
    Resend: {},
    Unsend: {},
    Delete: { messageId: Schema.String },
    LetGo: { messageId: Schema.String },
    Ask: { question: Schema.String },
  },
  internalEvents: {
    Joined: {},
    JoinFailed: {},
    Sent: { clientId: Schema.String },
    SendUnsure: Flow.uncertain({}),
    Deleted: { messageId: Schema.String, undo: Schema.String },
    DeleteFailed: { messageId: Schema.String },
    DeleteUnsure: Flow.uncertain({}),
    Answered: { answer: Schema.String },
    AskRefused: { why: Schema.String },
    AskUnsure: Flow.uncertain({}),
  },
  memory: {
    thread: Flow.input(Schema.String),
    pending: Flow.initial(Schema.Array(Pending), []),
    undo: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    answer: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
  },
  context: { author: Flow.context(Account.M.who) },
  operations: ({ E }) => ({
    Chat: ChatMessages.outcomes({
      history: {
        value: E.Joined,
        failure: { NoResponse: E.JoinFailed, Defect: E.JoinFailed, Interrupted: E.JoinFailed },
      },
      send: {
        success: E.Sent.from((_, { input }) => ({ clientId: input.clientId })),
        failure: {},
        unknown: E.SendUnsure,
      },
      deleteMessage: {
        // The undo link is kept as its path; a link the server garbled throws, as `URL` does.
        success: E.Deleted.from((v) => ({
          messageId: v.messageId,
          undo: new URL(v.undo).pathname,
        })),
        failure: { Gone: E.DeleteFailed.from((_, { key }) => ({ messageId: key.messageId })) },
        unknown: E.DeleteUnsure,
      },
    }),
    ask: ask.outcomes({
      success: E.Answered.from((v) => ({ answer: v.answer })),
      failure: { Busy: E.AskRefused.from(() => ({ why: "busy" })) },
      notSent: E.AskRefused.from((n) => ({ why: n._tag })),
      unknown: E.AskUnsure,
    }),
  }),
});

const byThread = ({ memory }: { readonly memory: typeof ThreadBeforeComposer.Memory.Type }) => ({
  thread: memory.thread,
});

const newest = ({ memory }: { readonly memory: typeof ThreadBeforeComposer.Memory.Type }) => ({
  thread: memory.thread,
  before: null,
});

/**
 * Joining reads the thread's newest history page, again on each join; once joined, a send keeps
 * the message as pending and posts it until the server answers, a resend tries an unsure send
 * again at most twice, a delete is confirmed by the message's tombstone, letting go stops waiting
 * on a delete, and a question goes to the assistant.
 */
export const ThreadBeforeComposerMachine = machine(ThreadBeforeComposer, ({ S, O }) => ({
  default: S.JOINING,
  on: {
    Join: { actions: [O.Chat.history.lookup(newest)] },
    // The server's push that someone posted: the history is stale, read again by whoever waits.
    Posted: { actions: [O.Chat.history.invalidate(newest)] },
    Refresh: { actions: [O.Chat.history.refetch] },
    JoinFailed: { updateMemory: () => ({ notice: "offline" }) },
  },
  states: {
    JOINING: { on: { Joined: S.READY } },
    READY: {
      activities: [O.Chat.history.subscribe(newest)],
      on: {
        // Each later landing of the history page, a repair's included, changes nothing here.
        Joined: {},
        Send: {
          guard: [({ context }) => (context.author ?? "") !== "" || deny("SignedOut")],
          updateMemory: ({ memory, event, context }) => ({
            pending: [
              ...memory.pending,
              { clientId: event.clientId, author: context.author ?? "", text: event.text },
            ],
          }),
          actions: [
            O.Chat.send.commit(({ memory, event }) => ({
              thread: memory.thread,
              clientId: event.clientId,
              text: event.text,
            })),
          ],
        },
        Sent: {
          updateMemory: ({ memory, event }) => ({
            pending: memory.pending.filter((p) => p.clientId !== event.clientId),
          }),
        },
        SendUnsure: { updateMemory: () => ({ notice: "not sure it sent" }) },
        Resend: [
          {
            guard: [O.Chat.send.retryable(byThread, { times: 2 })],
            updateMemory: () => ({ notice: "" }),
            actions: [O.Chat.send.retry(byThread)],
          },
          { updateMemory: () => ({ notice: "gave up resending" }) },
        ],
        // Leaving forgets the thread's history, so the next open reads it again.
        Leave: { target: S.JOINING, actions: [O.Chat.history.clear(newest)] },
        Unsend: {
          updateMemory: () => ({ pending: [] }),
          actions: [O.Chat.send.cancel(byThread)],
        },
        Delete: {
          actions: [
            O.Chat.deleteMessage.commit(({ memory, event }) => ({
              thread: memory.thread,
              messageId: event.messageId,
            })),
          ],
        },
        Deleted: {
          updateMemory: ({ memory, event }) => ({
            undo: { ...memory.undo, [event.messageId]: event.undo },
          }),
        },
        DeleteFailed: { updateMemory: ({ event }) => ({ notice: `${event.messageId} was gone` }) },
        DeleteUnsure: { updateMemory: () => ({ notice: "not sure it was deleted" }) },
        LetGo: {
          actions: [
            O.Chat.deleteMessage.cancel(({ memory, event }) => ({
              thread: memory.thread,
              messageId: event.messageId,
            })),
          ],
        },
        Ask: {
          actions: [
            O.ask.commit(({ memory, event }) => ({
              thread: memory.thread,
              question: event.question,
            })),
          ],
        },
        Answered: { updateMemory: ({ event }) => ({ answer: event.answer }) },
        AskRefused: { updateMemory: ({ event }) => ({ notice: `assistant ${event.why}` }) },
        AskUnsure: { updateMemory: () => ({ notice: "the assistant may have answered" }) },
      },
    },
  },
}));

/**
 * The thread most Stories use, under the release before the composer.
 */
export const generalBeforeComposer = actorRef(ThreadBeforeComposerMachine, { thread: "general" });

/**
 * The chat app's setup in the release before the composer, under the chat's app id and scope.
 */
export const beforeComposerSetup = runtimeSetup({
  app: app({
    id: "chat",
    machines: {
      account: AccountMachine,
      hub: { machine: HubMachine, context: { who: me } },
      thread: { machine: ThreadBeforeComposerMachine, context: { author: me } },
    },
  }),
  services: Layer.mergeAll(
    ChatLive("https://chat.example"),
    MessagesLive("https://chat.example"),
    ChatStreamsLive,
    ReplyStreamHttpLive("https://ai.example"),
    layerIndexedDb(),
  ),
  scope: "chat",
  persistence: { captureMs: 0 },
});
