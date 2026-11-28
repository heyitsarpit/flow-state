import { Layer, Schema } from "effect";
import { CardsLive } from "../domain/cards-adapter.ts";
import { Cards, CardsFake } from "../domain/cards-server.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Boards, BoardsFake } from "../server/boards.ts";
import { BoardsLive } from "../adapters/boards.ts";
import { kanbanApp, workspace } from "../app.ts";
import { moveCard } from "../domain/cards-domain.ts";
import { Column, Listed } from "../machines/column.ts";
import { FilterBar } from "../machines/filter-bar.ts";
import { Presence } from "../machines/presence.ts";
import { Workspace } from "../machines/workspace.ts";
import {
  BoardEvent,
  BoardSocketLost,
  BoardSocket,
  BoardSocketLive,
  boardEvents,
} from "./board-socket.ts";

/**
 * Board definition extended with `boardEvents` subscribed only in `BOARD` (never `TABLE`, testing `UnplacedStream`).
 */
export const BoardWithEvents = definition({
  id: "Kanban/BoardWithEvents",
  persist: true,
  states: [
    {
      BOARD: Flow.state(
        {},
        {
          traits: {
            filter: FilterBar,
            lanes: Column.each({ of: "columns", by: "id", max: 20 }).resumable(),
          },
        },
      ),
    },
    "TABLE",
  ],
  events: {
    AddColumn: Listed.fields,
    ShowTable: {},
    ShowBoard: {},
    ToggleAudit: {},
    MoveCard: {
      card: Schema.String,
      from: Schema.String,
      to: Schema.String,
      title: Schema.String,
      position: Schema.Number,
    },
  },
  internalEvents: {
    Moved: { card: Schema.String, column: Schema.String },
    MoveRefused: { column: Schema.String },
    MoveUnsure: Flow.uncertain({}),
    RemoteCardMoved: { seq: Schema.Number, cardId: Schema.String, column: Schema.String },
    BoardGap: { kind: Schema.String },
    BoardFeedFailed: { why: Schema.String },
  },
  memory: {
    board: Flow.input(Schema.String),
    columns: Flow.initial(Schema.Array(Listed), []),
    cardLocations: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
    remoteLog: Flow.initial(Schema.Array(BoardEvent), []),
    auditCount: Flow.initial(Schema.Number, 0),
    auditActive: Flow.initial(Schema.Boolean, false),
    notice: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    moveCard: moveCard.outcomes({
      success: E.Moved.from((v, { input }) => ({ card: input.card, column: v.column })),
      failure: {
        Locked: E.MoveRefused.from((e) => ({ column: e.column })),
        Conflict: E.MoveRefused.from((_, { input }) => ({ column: input.to })),
      },
      unknown: E.MoveUnsure,
    }),
    boardEvents: boardEvents.outcomes({
      fills: "remoteLog",
      value: E.RemoteCardMoved.from((ev) => ev),
      missed: {
        Unproven: E.BoardGap.from(() => ({ kind: "Unproven" })),
        Lost: E.BoardGap.from(() => ({ kind: "Lost" })),
        Reset: E.BoardGap.from(() => ({ kind: "Reset" })),
      },
      failure: {
        BoardSocketLost: E.BoardFeedFailed.from((e) => ({ why: `ws:${String(e.code)}` })),
        Closed: E.BoardFeedFailed.from(() => ({ why: "Closed" })),
        Silent: E.BoardFeedFailed.from(() => ({ why: "Silent" })),
        Flapping: E.BoardFeedFailed.from(() => ({ why: "Flapping" })),
        Defect: E.BoardFeedFailed.from(() => ({ why: "Defect" })),
        Interrupted: E.BoardFeedFailed.from(() => ({ why: "Interrupted" })),
      },
    }),
    auditEvents: boardEvents.outcomes({
      fills: false,
      value: E.RemoteCardMoved.from((ev) => ev),
      missed: {
        Unproven: E.BoardGap.from(() => ({ kind: "audit-Unproven" })),
        Lost: E.BoardGap.from(() => ({ kind: "audit-Lost" })),
        Reset: E.BoardGap.from(() => ({ kind: "audit-Reset" })),
      },
      failure: {
        BoardSocketLost: E.BoardFeedFailed.from((e) => ({ why: `audit:${String(e.code)}` })),
        Closed: E.BoardFeedFailed.from(() => ({ why: "audit-Closed" })),
        Silent: E.BoardFeedFailed.from(() => ({ why: "audit-Silent" })),
        Flapping: E.BoardFeedFailed.from(() => ({ why: "audit-Flapping" })),
        Defect: E.BoardFeedFailed.from(() => ({ why: "audit-Defect" })),
        Interrupted: E.BoardFeedFailed.from(() => ({ why: "audit-Interrupted" })),
      },
    }),
  }),
  traits: { presence: Presence },
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * Board machine subscribing to `boardEvents` in `BOARD` (and optional shadow `auditEvents` for `DuplicateSession`), keeping staggered remote events ordered with local `MoveCard`, and unplacing in `TABLE`.
 */
export const BoardWithEventsMachine = machine(BoardWithEvents, ({ S, O }) => ({
  default: S.BOARD,
  states: {
    BOARD: {
      traits: { lanes: { input: ({ item }) => ({ id: item.id, title: item.title }) } },
      activities: [
        O.boardEvents.subscribe(({ memory }) => ({ board: memory.board })),
        O.auditEvents.subscribe(({ memory }) => ({ board: memory.board }), {
          when: ({ memory }) => memory.auditActive,
        }),
      ],
      on: { ShowTable: S.TABLE },
    },
    TABLE: {
      on: { ShowBoard: S.BOARD },
    },
  },
  on: {
    AddColumn: {
      updateMemory: ({ event, memory }) => ({
        columns: [...memory.columns, { id: event.id, title: event.title }],
      }),
    },
    ToggleAudit: { updateMemory: ({ memory }) => ({ auditActive: !memory.auditActive }) },
    MoveCard: {
      actions: [
        O.moveCard.commit(({ event, memory }) => ({
          board: memory.board,
          card: event.card,
          to: event.to,
          position: event.position,
        })),
      ],
    },
    Moved: {
      updateMemory: ({ event, memory }) => ({
        cardLocations: { ...memory.cardLocations, [event.card]: event.column },
      }),
    },
    MoveRefused: { updateMemory: ({ event }) => ({ notice: `locked:${event.column}` }) },
    MoveUnsure: {},
    RemoteCardMoved: {
      updateMemory: ({ event, memory }) => ({
        remoteLog: [
          ...memory.remoteLog,
          { seq: event.seq, cardId: event.cardId, column: event.column },
        ],
        cardLocations: { ...memory.cardLocations, [event.cardId]: event.column },
        auditCount: memory.auditActive ? memory.auditCount + 1 : memory.auditCount,
      }),
    },
    BoardGap: { updateMemory: ({ event }) => ({ notice: event.kind }) },
    BoardFeedFailed: { updateMemory: ({ event }) => ({ notice: event.why }) },
  },
}));

/**
 * Kanban workspace actor ref.
 */
export const eventsWorkspace = workspace;

/**
 * Kanban board actor ref helper.
 */
export const eventsBoard = (id: string) => actorRef(BoardWithEventsMachine, { board: id });

/**
 * Kanban app extended with multiplexed `boardEvents` under the kanban app id.
 */
export const kanbanEventsApp = app({
  id: "kanban",
  machines: {
    ...kanbanApp.machines,
    eventBoards: { machine: BoardWithEventsMachine, context: { member: workspace } },
  },
});

/**
 * Runtime setup for the multiplexed kanban app.
 */
export const kanbanEventsSetup = runtimeSetup({
  app: kanbanEventsApp,
  services: Layer.mergeAll(
    BoardsLive("https://boards.example"),
    CardsLive("https://cards.example"),
    BoardSocketLive("wss://boards.example/ws"),
    layerIndexedDb(),
  ),
  scope: "kanban",
  persistence: { captureMs: 0 },
});

/**
 * Deterministic `Fake.stream` handle for `boardEvents`.
 */
export const fakeBoardEvents = Fake.stream(boardEvents);

/**
 * Story: two boards share the multiplexed stream factory with key isolation and receive staggered remote changes while local moves run.
 */
export const boardMultiplexAndMoveStory = Story.app(kanbanEventsSetup, {
  id: "kanban/board-events-multiplex",
  fixtures: [BoardsFake, CardsFake, fakeBoardEvents.layer(BoardSocket)],
  runRules,
})
  .ensure(eventsBoard("roadmap"))
  .ensure(eventsBoard("bugs"))
  .world(fakeBoardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .world(fakeBoardEvents.live({ board: "bugs" }, { proof: "ok" }))
  .send(
    eventsBoard("roadmap"),
    BoardWithEvents.E.MoveCard({
      card: "c1",
      from: "todo",
      to: "doing",
      title: "Spec",
      position: 0,
    }),
  )
  .world(fakeBoardEvents.emit({ board: "roadmap" }, { seq: 1, cardId: "c2", column: "done" }))
  .world(fakeBoardEvents.emit({ board: "bugs" }, { seq: 1, cardId: "b1", column: "triage" }));

/**
 * Story of wrong ending: switching to `TABLE` leaves `boardEvents` unplaced (`O.boardEvents.get` -> `Option.none()`).
 */
export const boardUnplacedInTableStory = Story.app(kanbanEventsSetup, {
  id: "kanban/board-unplaced-table",
  fixtures: [BoardsFake, CardsFake, fakeBoardEvents.layer(BoardSocket)],
  runRules,
})
  .ensure(eventsBoard("roadmap"))
  .send(eventsBoard("roadmap"), BoardWithEvents.E.ShowTable())
  .checkpoint("in-table")
  .send(eventsBoard("roadmap"), BoardWithEvents.E.ShowBoard())
  .world(fakeBoardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .checkpoint("back-in-board");

/**
 * Story of wrong ending: enabling a second operation on the same `(contract, key)` emits `DuplicateSession` while each session runs independently.
 */
export const boardDuplicateSessionStory = Story.app(kanbanEventsSetup, {
  id: "kanban/board-duplicate-session",
  fixtures: [BoardsFake, CardsFake, fakeBoardEvents.layer(BoardSocket)],
  runRules,
})
  .ensure(eventsBoard("roadmap"))
  .world(fakeBoardEvents.live({ board: "roadmap" }, { proof: "ok" }))
  .send(eventsBoard("roadmap"), BoardWithEvents.E.ToggleAudit())
  .world(fakeBoardEvents.emit({ board: "roadmap" }, { seq: 1, cardId: "c1", column: "doing" }))
  .checkpoint("duplicate-session");

/**
 * Sample event moving a card to the locked done column.
 */
export const moveLockedCardEvent = BoardWithEvents.E.MoveCard({
  card: "c1",
  from: "todo",
  to: "done",
  title: "Spec",
  position: 0,
});

/**
 * Sample event toggling the audit stream for duplicate-session testing.
 */
export const toggleBoardAuditEvent = BoardWithEvents.E.ToggleAudit();

/**
 * Generated sample seed for `boardEvents` multiplexing, `TABLE` unplacement, and `DuplicateSession`.
 */
export const kanbanEventsSamples = samplesOf({
  id: "kanban-board-events",
  story: Story.app(kanbanEventsSetup, {
    id: "kanban-board-events/samples",
    fixtures: [BoardsFake, CardsFake, fakeBoardEvents.layer(BoardSocket)],
    runRules,
  }),
  names: {
    setup: "kanbanEventsSetup",
    fixtures: ["BoardsFake", "CardsFake", "fakeBoardEvents.layer(BoardSocket)"],
  },
  actors: { roadmap: eventsBoard("roadmap") },
  servers: { Boards },
  failures: [
    Cards.lock({ column: "done" }),
    fakeBoardEvents.down({ board: "roadmap" }, "ws-drop"),
    fakeBoardEvents.fail({ board: "roadmap" }, new BoardSocketLost({ code: 1006 })),
  ],
  landedFailures: [],
  values: { moveLockedCardEvent, toggleBoardAuditEvent },
  controls: [
    fakeBoardEvents.live({ board: "roadmap" }, { proof: "ok" }),
    fakeBoardEvents.emit({ board: "roadmap" }, { seq: 1, cardId: "c2", column: "done" }),
  ],
  steps: (story) =>
    story
      .ensure(eventsBoard("roadmap"))
      .send(eventsBoard("roadmap"), moveLockedCardEvent)
      .send(eventsBoard("roadmap"), toggleBoardAuditEvent)
      .send(eventsBoard("roadmap"), BoardWithEvents.E.ShowTable())
      .send(eventsBoard("roadmap"), BoardWithEvents.E.ShowBoard()),
});
