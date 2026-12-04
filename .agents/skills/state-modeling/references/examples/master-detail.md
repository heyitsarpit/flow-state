# Example 4: Master-Detail with a Record Store and Keyed Actors

General rule: the server's records and the statuses it owns live in a shared record store; the
list view stays thin; each item's actor owns only its client-side workflow.

Rules: [SKILL.md](../../SKILL.md). Flow mapping: [flow-state.md](../flow-state.md). The code is
complete (no `…`).

The server owns tickets and whether each is archived, so they live in an `entity` read and
written through a `domain`. `Inbox` is a thin 1-state container (filter, selection, archive).
`ReplyComposer` is keyed by `ticketId` and owns only the client workflow: draft, in flight,
uncertain, and ticket gone.

Notice:
- `archived` is an entity field. `Archive` commits a domain write whose `predicts` hides the
  ticket at once; the list read's `where` drops it, and `EntityView.uncertain` covers a lost
  answer, so `Inbox` maps every ending to `Flow.ignore` and keeps no `UNCERTAIN` state.
- `ReplyComposer` owns `UNCERTAIN` because it offers Retry and Discard. Replying to an archived
  ticket is the server's call (`TicketClosed`), not a guard on a mirrored flag.
- Machines receive records only as ending events (`TicketGone` → `GONE`). A view reads them
  from a snapshot: `SupportDesk.tickets.get(snapshot, { archived })` gives the ordered pages,
  `Ticket.get(snapshot, { id })` gives one `EntityView`.
- The list orders by `updatedAt`, a number: a string field may order a list only if it is part
  of the primary key.
- `TicketRemoved` sits on `OPEN`, so it fires from any leaf; with nothing in flight the cancel
  has nothing to act on. `GONE` sinks the late endings, including the cancel's own
  `unknown` (`Cancelled`) that would otherwise arrive as `ReplyUnsure`.

```ts
import { Context, Effect, Option, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  domain,
  entity,
  eq,
  Flow,
  machine,
  Outcome,
  read,
  resource,
  transaction,
  write,
} from "flow-state";

export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {}) {}
export class TicketGone extends Schema.TaggedError<TicketGone>()("TicketGone", {
  id: Schema.String,
}) {}
export class TicketClosed extends Schema.TaggedError<TicketClosed>()("TicketClosed", {}) {}

export const Ticket = entity({
  id: "Support/Ticket",
  fields: {
    id: Schema.String,
    subject: Schema.String,
    archived: Schema.Boolean,
    updatedAt: Schema.Number,
    revision: Schema.Number,
  },
  primaryKey: "id",
  version: "revision",
});

export const ticketOrder = Ticket.order((t, { asc, desc }) => [desc(t.updatedAt), asc(t.id)]);

type TicketRecord = typeof Ticket.Record.Type;

export class SupportApi extends Context.Service<
  SupportApi,
  {
    readonly list: (input: {
      readonly archived: boolean;
    }) => Effect.Effect<ReadonlyArray<TicketRecord>, NoResponse>;
    readonly get: (input: {
      readonly id: string;
    }) => Effect.Effect<TicketRecord, TicketGone | NoResponse>;
    readonly archive: (input: {
      readonly ticketId: string;
    }) => Effect.Effect<TicketRecord, NoResponse>;
    readonly reply: (
      input: { readonly ticketId: string; readonly body: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<TicketRecord, TicketClosed | NoResponse>;
  }
>()("Support/Api") {}

export const ticketsIn = resource({
  id: "Support/tickets",
  input: { archived: Schema.Boolean },
  output: Schema.Array(Ticket.Record),
  key: ["archived"],
  services: [SupportApi],
  staleTime: "10 seconds",
  gcTime: "1 minute",
  lookup: (input) => SupportApi.use((api) => api.list(input)),
});

export const ticketById = resource({
  id: "Support/ticket",
  input: { id: Schema.String },
  output: Ticket.Record,
  key: ["id"],
  services: [SupportApi],
  staleTime: "30 seconds",
  gcTime: "5 minutes",
  lookup: (input) => SupportApi.use((api) => api.get(input)),
});

export const archiveTicket = transaction({
  id: "Support/archive",
  input: { ticketId: Schema.String },
  output: Ticket.Record,
  key: ["ticketId"],
  concurrency: "latest",
  services: [SupportApi],
  commit: (input) =>
    SupportApi.use((api) => api.archive(input)).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

export const sendReply = transaction({
  id: "Support/reply",
  input: { ticketId: Schema.String, body: Schema.String },
  output: Ticket.Record,
  key: ["ticketId"],
  concurrency: "reject",
  services: [SupportApi],
  commit: (input, { attempt }) =>
    SupportApi.use((api) => api.reply(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

export const SupportDesk = domain("Support", {
  tickets: read(ticketsIn)
    .list(Ticket, ({ output }) => output)
    .where(({ record, input }) => eq(record.archived, input.archived))
    .orderBy(ticketOrder),
  ticket: read(ticketById)
    .one(Ticket)
    .byKey(({ input }) => ({ id: input.id }))
    .gone("TicketGone"),
  archive: write(archiveTicket)
    .one(Ticket)
    .predicts(({ input }) => Ticket.patch({ id: input.ticketId }, { archived: true })),
  reply: write(sendReply).one(Ticket),
});

export const Inbox = definition({
  id: "Support/Inbox",
  states: ["SHOWN"],
  events: {
    FilterChanged: { archived: Schema.Boolean },
    Select: { ticketId: Schema.String },
    Archive: { ticketId: Schema.String },
  },
  memory: {
    archived: Flow.initial(Schema.Boolean, false),
    selected: Flow.initial(Schema.Option(Schema.String), Option.none()),
  },
  operations: () => ({
    Desk: SupportDesk.outcomes({
      archive: { success: Flow.ignore, failure: {}, unknown: Flow.ignore },
    }),
  }),
});

export const InboxMachine = machine(Inbox, ({ S, O }) => ({
  default: S.SHOWN,
  states: {
    SHOWN: {
      activities: [O.Desk.tickets.subscribe(({ memory }) => ({ archived: memory.archived }))],
      on: {
        FilterChanged: {
          updateMemory: ({ event }) => ({ archived: event.archived, selected: Option.none() }),
        },
        Select: { updateMemory: ({ event }) => ({ selected: Option.some(event.ticketId) }) },
        Archive: {
          actions: [O.Desk.archive.commit(({ event }) => ({ ticketId: event.ticketId }))],
          updateMemory: ({ memory, event }) => ({
            selected: Option.filter(memory.selected, (id) => id !== event.ticketId),
          }),
        },
      },
    },
  },
}));

export const ReplyComposer = definition({
  id: "Support/ReplyComposer",
  persist: true,
  states: [{ OPEN: ["IDLE", "SENDING", "UNCERTAIN"] }, "GONE"],
  events: {
    DraftChanged: { body: Schema.String },
    Send: {},
    Retry: {},
    Discard: {},
  },
  internalEvents: {
    Replied: {},
    Refused: { reason: Schema.String },
    ReplyUnsure: Flow.uncertain({}),
    TicketRemoved: {},
  },
  emits: {
    ReplyFailed: { reason: Schema.String },
  },
  memory: {
    ticketId: Flow.input(Schema.String),
    draft: Flow.initial(Schema.String, ""),
    pending: Flow.initial(Schema.Option(Schema.String), Option.none()),
  },
  operations: ({ E }) => ({
    Desk: SupportDesk.outcomes({
      ticket: {
        value: Flow.ignore,
        failure: { TicketGone: E.TicketRemoved, NoResponse: Flow.ignore },
      },
      reply: {
        success: E.Replied,
        failure: { TicketClosed: E.Refused.from(() => ({ reason: "TicketClosed" })) },
        notSent: E.Refused.from((n) => ({ reason: n._tag })),
        unknown: E.ReplyUnsure,
      },
    }),
  }),
});

export const ReplyComposerMachine = machine(ReplyComposer, ({ S, O, emits }) => ({
  default: S.OPEN,
  states: {
    OPEN: {
      default: S.OPEN.IDLE,
      activities: [O.Desk.ticket.subscribe(({ memory }) => ({ id: memory.ticketId }))],
      on: {
        TicketRemoved: {
          target: S.GONE,
          actions: [O.Desk.reply.cancel(({ memory }) => ({ ticketId: memory.ticketId }))],
          updateMemory: () => ({ pending: Option.none() }),
        },
      },
      states: {
        IDLE: {
          on: {
            DraftChanged: { updateMemory: ({ event }) => ({ draft: event.body }) },
            Send: {
              guard: [({ memory }) => memory.draft.trim().length > 0 || deny("EmptyReply")],
              target: S.OPEN.SENDING,
              actions: [
                O.Desk.reply.commit(({ memory }) => ({
                  ticketId: memory.ticketId,
                  body: Option.getOrElse(memory.pending, () => ""),
                })),
              ],
              updateMemory: ({ memory }) => ({
                draft: "",
                pending: Option.some(memory.draft.trim()),
              }),
            },
          },
        },
        SENDING: {
          on: {
            Replied: { target: S.OPEN.IDLE, updateMemory: () => ({ pending: Option.none() }) },
            Refused: {
              target: S.OPEN.IDLE,
              updateMemory: ({ memory }) => ({
                draft: Option.getOrElse(memory.pending, () => ""),
                pending: Option.none(),
              }),
              emit: [emits.ReplyFailed.from(({ event }) => ({ reason: event.reason }))],
            },
            ReplyUnsure: S.OPEN.UNCERTAIN,
          },
        },
        UNCERTAIN: {
          on: {
            Retry: {
              guard: [
                O.Desk.reply.retryable(({ memory }) => ({ ticketId: memory.ticketId }), {
                  times: 3,
                }),
              ],
              target: S.OPEN.SENDING,
              actions: [O.Desk.reply.retry(({ memory }) => ({ ticketId: memory.ticketId }))],
            },
            Discard: {
              target: S.OPEN.IDLE,
              actions: [O.Desk.reply.cancel(({ memory }) => ({ ticketId: memory.ticketId }))],
              updateMemory: ({ memory }) => ({
                draft: Option.getOrElse(memory.pending, () => ""),
                pending: Option.none(),
              }),
            },
          },
        },
      },
    },
    GONE: { on: { Replied: {}, Refused: {}, ReplyUnsure: {} } },
  },
})).rules(({ S }) => ({
  invariants: {
    PendingOnlyWhileSending: ({ state, memory }) =>
      state === "OPEN.SENDING" || state === "OPEN.UNCERTAIN"
        ? Option.isSome(memory.pending)
        : Option.isNone(memory.pending),
    DraftEmptyWhileSending: { in: S.OPEN.SENDING, check: ({ memory }) => memory.draft === "" },
  },
}));

export const composerOf = (ticketId: string) => actorRef(ReplyComposerMachine, { ticketId });

export const supportApp = app({
  id: "support-desk",
  machines: { inbox: InboxMachine, composers: ReplyComposerMachine },
});
```
