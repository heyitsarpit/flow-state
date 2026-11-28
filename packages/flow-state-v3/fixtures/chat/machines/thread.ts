import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { history } from "../operations/reads.ts";
import { ask, deleteMessage, send } from "../operations/writes.ts";
import { Message } from "../services.ts";
import { Account } from "./account.ts";
import { Composer } from "./composer.ts";
import { ChatMessages } from "../domain/messages-domain.ts";

/**
 * One chat thread, named by its id: its messages as last read, with the ones the user sent since
 * kept after them, each shown at once under its client id until the server's id replaces it, the undo links of deleted messages,
 * the assistant's last answer and a notice.
 */
export const Thread = definition({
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
    Reply: { to: Schema.String },
    Type: { text: Schema.String },
    Attach: { ref: Schema.String, chunks: Schema.Number },
    Detach: { ref: Schema.String },
    StopAll: {},
    RetryAll: {},
    Discard: {},
    View: {},
    Open: {},
    Older: {},
    Quote: { messageId: Schema.String },
    Edit: { messageId: Schema.String, text: Schema.String },
    RetryEdit: { messageId: Schema.String },
    LeaveEdit: { messageId: Schema.String },
  },
  internalEvents: {
    Joined: { messages: Schema.Array(Message) },
    JoinFailed: {},
    Sent: { clientId: Schema.String, id: Schema.String },
    SendUnsure: Flow.uncertain({}),
    Deleted: { messageId: Schema.String, undo: Schema.String },
    DeleteFailed: { messageId: Schema.String },
    DeleteUnsure: Flow.uncertain({}),
    Answered: { answer: Schema.String },
    AskRefused: { why: Schema.String },
    AskUnsure: Flow.uncertain({}),
    Quoted: { text: Schema.String },
    QuoteGone: {},
    Edited: { messageId: Schema.String },
    EditStale: { messageId: Schema.String },
    EditUnsure: Flow.uncertain({ messageId: Schema.String }),
    Read: {},
  },
  memory: {
    thread: Flow.input(Schema.String),
    messages: Flow.initial(Schema.Array(Message), []),
    pending: Flow.initial(Schema.Array(Schema.String), []),
    // Each sent message's client id and the server's id for it, so an echo read back is dropped.
    sent: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    undo: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    answer: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
    replyTo: Flow.initial(Schema.String, ""),
    drafts: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    // Whether the thread's messages view is shown, reading its pages from the messages domain.
    viewing: Flow.initial(Schema.Boolean, false),
    quote: Flow.initial(Schema.String, ""),
  },
  traits: { composer: Composer.resetOn(Schema.String) },
  context: { author: Flow.context(Account.M.who) },
  operations: ({ E }) => ({
    history: history.outcomes({
      success: E.Joined.from((v) => ({ messages: v.messages })),
      failure: { NoResponse: E.JoinFailed, Defect: E.JoinFailed, Interrupted: E.JoinFailed },
    }),
    send: send.outcomes(
      {
        success: E.Sent.from((v, { input }) => ({ clientId: input.clientId, id: v.id })),
        failure: {},
        unknown: E.SendUnsure,
      },
      {
        // The sent message joins the history of the thread the server names, and of the thread
        // it was sent from, which differ when the server moves it into another thread.
        writes: ({ value, input }) =>
          [value.thread, input.thread].map((thread) =>
            history.update({ thread }, (current) => ({
              messages: [
                ...current.messages.filter((m) => m.id !== value.id),
                { id: value.id, author: value.author, text: input.text },
              ],
            })),
          ),
      },
    ),
    deleteMessage: deleteMessage.outcomes({
      // The undo link is kept as its path; a link the server garbled throws, as `URL` does.
      success: E.Deleted.from((v) => ({
        messageId: v.messageId,
        undo: new URL(v.undo).pathname,
      })),
      failure: { Gone: E.DeleteFailed.from((_, { key }) => ({ messageId: key.messageId })) },
      unknown: E.DeleteUnsure,
    }),
    ask: ask.outcomes({
      success: E.Answered.from((v) => ({ answer: v.answer })),
      failure: { Busy: E.AskRefused.from(() => ({ why: "busy" })) },
      notSent: E.AskRefused.from((n) => ({ why: n.why })),
      unknown: E.AskUnsure,
    }),
    Chat: ChatMessages.outcomes({
      message: {
        value: E.Quoted.from((m) => ({ text: m.text })),
        failure: { Gone: E.QuoteGone, NoResponse: Flow.ignore },
      },
      editMessage: {
        success: E.Edited.from((m) => ({ messageId: m.id })),
        failure: { Stale: E.EditStale.from((_, { input }) => ({ messageId: input.messageId })) },
        unknown: E.EditUnsure.from((_, { input }) => ({ messageId: input.messageId })),
      },
      markRead: { success: E.Read, failure: {}, unknown: Flow.ignore },
    }),
  }),
});

const byThread = ({ memory }: { readonly memory: typeof Thread.Memory.Type }) => ({
  thread: memory.thread,
});

/**
 * Joining reads the thread's history, again on each join; once joined, a send shows the message
 * at once and posts it, a resend tries an unsure send again at most twice, a delete removes a
 * message the server confirms, letting go stops waiting on a delete, and a question goes to the
 * assistant. One composer writes the next message, for the message it replies to: replying elsewhere
 * starts another, and the one left hands its text back as that reply's draft.
 */
export const ThreadMachine = machine(Thread, ({ S, E, O }) => ({
  default: S.JOINING,
  traits: {
    composer: {
      input: ({ memory }) => ({
        replyTo: memory.replyTo,
        text: memory.drafts[memory.replyTo] ?? "",
      }),
      resetOn: ({ memory }) => memory.replyTo,
      callbacks: {
        onDraft: {
          updateMemory: ({ memory, payload }) => ({
            drafts: { ...memory.drafts, [payload.replyTo]: payload.text },
          }),
        },
      },
    },
  },
  on: {
    View: { updateMemory: () => ({ viewing: true }) },
    // Opening a thread marks it read: a machine body has no entry actions, so the view sends Open.
    Open: { actions: [O.Chat.markRead.commit(byThread)] },
    Older: { actions: [O.Chat.history.more(byThread)] },
    Quote: { actions: [O.Chat.message.lookup(({ event }) => ({ id: event.messageId }))] },
    Edit: {
      actions: [
        O.Chat.editMessage.commit(({ memory, event }) => ({
          thread: memory.thread,
          messageId: event.messageId,
          text: event.text,
        })),
      ],
    },
    RetryEdit: {
      actions: [
        O.Chat.editMessage.retry(({ memory, event }) => ({
          thread: memory.thread,
          messageId: event.messageId,
        })),
      ],
    },
    LeaveEdit: {
      actions: [
        O.Chat.editMessage.cancel(({ memory, event }) => ({
          thread: memory.thread,
          messageId: event.messageId,
        })),
      ],
    },
    Quoted: { updateMemory: ({ event }) => ({ quote: event.text }) },
    QuoteGone: { updateMemory: () => ({ notice: "that message was deleted" }) },
    Edited: { updateMemory: ({ event }) => ({ notice: `${event.messageId} edited` }) },
    // A refused edit reads the message again, so the view shows what the server holds now.
    EditStale: {
      updateMemory: ({ event }) => ({ notice: `${event.messageId} changed meanwhile` }),
      actions: [O.Chat.message.lookup(({ event }) => ({ id: event.messageId }))],
    },
    EditUnsure: { updateMemory: ({ event }) => ({ notice: `not sure ${event.messageId} saved` }) },
    Reply: { updateMemory: ({ event }) => ({ replyTo: event.to }) },
    Type: { raise: [E.composer.Type.from(({ event }) => ({ text: event.text }))] },
    Attach: {
      raise: [E.composer.Attach.from(({ event }) => ({ ref: event.ref, chunks: event.chunks }))],
    },
    Detach: { raise: [E.composer.Detach.from(({ event }) => ({ ref: event.ref }))] },
    StopAll: { raise: [E.composer.StopAll] },
    RetryAll: { raise: [E.composer.RetryAll] },
    Discard: { raise: [E.composer.Discard] },
    Join: { actions: [O.history.lookup(({ memory }) => ({ thread: memory.thread }))] },
    // The server's push that someone posted: the history is stale, read again by whoever waits.
    Posted: { actions: [O.history.invalidate(byThread)] },
    Refresh: { actions: [O.history.refetch] },
    Joined: {
      target: S.READY,
      updateMemory: ({ memory, event }) => {
        const read = event.messages.filter((m) => memory.sent[m.id] === undefined);

        return {
          messages: [...read, ...memory.messages.filter((m) => !read.some((s) => s.id === m.id))],
        };
      },
    },
    JoinFailed: { updateMemory: () => ({ notice: "offline" }) },
  },
  states: {
    JOINING: {
      activities: [
        // While the messages view is shown, its pages and the pushed messages come from the domain.
        O.Chat.history.subscribe(({ memory }) => ({ thread: memory.thread, before: null }), {
          when: ({ memory }) => memory.viewing,
        }),
        O.Chat.pushed.subscribe(byThread, { when: ({ memory }) => memory.viewing }),
      ],
    },
    READY: {
      activities: [
        // While the messages view is shown, its pages and the pushed messages come from the domain.
        O.Chat.history.subscribe(({ memory }) => ({ thread: memory.thread, before: null }), {
          when: ({ memory }) => memory.viewing,
        }),
        O.Chat.pushed.subscribe(byThread, { when: ({ memory }) => memory.viewing }),
      ],
      on: {
        Send: {
          guard: [({ context }) => (context.author ?? "") !== "" || deny("SignedOut")],
          updateMemory: ({ memory, event, context }) => ({
            messages: [
              ...memory.messages,
              { id: event.clientId, author: context.author ?? "", text: event.text },
            ],
            pending: [...memory.pending, event.clientId],
          }),
          actions: [
            O.send.commit(
              ({ memory, event }) => ({
                thread: memory.thread,
                clientId: event.clientId,
                text: event.text,
              }),
              {
                // The echo: the thread's history shows the message this turn added under its client
                // id at once.
                optimistic: ({ memory, event }) => [
                  history.update({ thread: memory.thread }, (current) => ({
                    messages: [
                      ...current.messages,
                      ...memory.messages.filter((m) => m.id === event.clientId),
                    ],
                  })),
                ],
              },
            ),
          ],
        },
        Sent: {
          updateMemory: ({ memory, event }) => ({
            messages: memory.messages.map((m) =>
              m.id === event.clientId ? { ...m, id: event.id } : m,
            ),
            pending: memory.pending.filter((c) => c !== event.clientId),
            sent: { ...memory.sent, [event.clientId]: event.id },
          }),
        },
        SendUnsure: { updateMemory: () => ({ notice: "not sure it sent" }) },
        Resend: [
          {
            guard: [O.send.retryable(byThread, { times: 2 })],
            updateMemory: () => ({ notice: "" }),
            actions: [O.send.retry(byThread)],
          },
          { updateMemory: () => ({ notice: "gave up resending" }) },
        ],
        // Leaving forgets the thread's history, so the next open reads it again.
        Leave: { target: S.JOINING, actions: [O.history.clear(byThread)] },
        Unsend: {
          updateMemory: ({ memory }) => ({
            messages: memory.messages.filter((m) => !memory.pending.includes(m.id)),
            pending: [],
          }),
          actions: [O.send.cancel(byThread)],
        },
        Delete: {
          actions: [
            O.deleteMessage.commit(({ memory, event }) => ({
              thread: memory.thread,
              messageId: event.messageId,
            })),
          ],
        },
        Deleted: {
          updateMemory: ({ memory, event }) => ({
            messages: memory.messages.filter((m) => m.id !== event.messageId),
            undo: { ...memory.undo, [event.messageId]: event.undo },
          }),
        },
        DeleteFailed: { updateMemory: ({ event }) => ({ notice: `${event.messageId} was gone` }) },
        DeleteUnsure: { updateMemory: () => ({ notice: "not sure it was deleted" }) },
        LetGo: {
          actions: [
            O.deleteMessage.cancel(({ memory, event }) => ({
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
