import { Schema } from "effect";
import { actorRef, definition, Flow, machine } from "../../../src/index.ts";
import { ChatMessages } from "../domain/messages-domain.ts";
import { Account } from "./account.ts";

/**
 * The account's inbox: its threads ranked by the server.
 */
export const Inbox = definition({
  id: "Chat/Inbox",
  states: ["SHOWN"],
  events: { Refresh: {} },
  memory: { account: Flow.input(Schema.String) },
  operations: () => ({ Chat: ChatMessages }),
  context: { who: Flow.context(Account.M.who) },
});

/**
 * The inbox view: while shown it reads the ranked inbox.
 */
export const InboxMachine = machine(Inbox, ({ S, O }) => ({
  default: S.SHOWN,
  states: {
    SHOWN: {
      activities: [O.Chat.inbox.subscribe(({ memory }) => ({ account: memory.account }))],
      on: { Refresh: { actions: [O.Chat.inbox.refetch] } },
    },
  },
}));

/**
 * The inbox of this device's account.
 */
export const myInbox = actorRef(InboxMachine, { account: "me" });
