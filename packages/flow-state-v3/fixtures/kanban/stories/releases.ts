import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
  trait,
} from "../../../src/index.ts";
import { Workspace, WorkspaceMachine } from "../machines/workspace.ts";
import { workspace } from "../app.ts";
import { BoardsLive } from "../adapters/boards.ts";
import { Board } from "../machines/board.ts";
import { BoardsFake } from "../server/boards.ts";
import { Column, Listed } from "../machines/column.ts";
import { FilterBar } from "../machines/filter-bar.ts";
import { filled, roadmap } from "./usual.ts";

/**
 * The second release's banner: a notice the board shows above its columns.
 */
export const Banner = trait(
  {
    id: "Kanban/Banner",
    hostEvents: { Announce: { text: Schema.String } },
    memory: { text: Flow.initial(Schema.String, "") },
  },
  () => ({ on: { Announce: { updateMemory: ({ event }) => ({ text: event.text }) } } }),
);

/**
 * The board in its second release: the columns' slot is renamed, the filter bar is placed after
 * it, the presence list is gone and a banner is new.
 */
export const EditedBoard = definition({
  id: "Kanban/Board",
  persist: true,
  states: [
    {
      BOARD: Flow.state(
        {},
        {
          traits: {
            columnViews: Column.each({ of: "columns", by: "id", max: 20 }).resumable(),
            filter: FilterBar,
          },
        },
      ),
    },
    "TABLE",
  ],
  events: {
    AddColumn: Listed.fields,
    RemoveColumn: { id: Schema.String },
    AddCard: { column: Schema.String, ...Listed.fields },
    Filter: { text: Schema.String },
    Announce: { text: Schema.String },
    ShowTable: {},
    ShowBoard: {},
  },
  memory: {
    board: Flow.input(Schema.String),
    columns: Flow.initial(Schema.Array(Listed), []),
  },
  traits: { banner: Banner },
  context: { member: Flow.context(Workspace.M.member) },
});

/**
 * The second release's board: columns, cards, the filter and the views as in the first, with
 * announcements for the banner; checklists and presence are not in this release.
 */
export const EditedBoardMachine = machine(EditedBoard, ({ S, E }) => ({
  default: S.BOARD,
  on: {
    AddColumn: {
      updateMemory: ({ event, memory }) => ({
        columns: [...memory.columns, { id: event.id, title: event.title }],
      }),
    },
    RemoveColumn: {
      updateMemory: ({ event, memory }) => ({
        columns: memory.columns.filter((c) => c.id !== event.id),
      }),
    },
    Announce: { raise: [E.banner.Announce.from(({ event }) => ({ text: event.text }))] },
  },
  states: {
    BOARD: {
      traits: { columnViews: { input: ({ item }) => ({ id: item.id, title: item.title }) } },
      on: {
        AddCard: {
          guard: [({ context }) => (context.member ?? "") !== "" || deny("SignedOut")],
          raise: [
            E.columnViews.AddCard.from(({ event }) => ({
              column: event.column,
              id: event.id,
              title: event.title,
            })),
          ],
        },
        Filter: { raise: [E.filter.Filter.from(({ event }) => ({ text: event.text }))] },
        ShowTable: S.TABLE,
      },
    },
    TABLE: { on: { ShowBoard: S.BOARD } },
  },
}));

/**
 * The roadmap under the second release.
 */
export const editedRoadmap = actorRef(EditedBoardMachine, { board: "roadmap" });

/**
 * The second release's setup, under the tracker's app id and scope.
 */
export const kanbanEditedSetup = runtimeSetup({
  app: app({
    id: "kanban",
    machines: {
      workspace: WorkspaceMachine,
      boards: { machine: EditedBoardMachine, context: { member: workspace } },
    },
  }),
  services: Layer.merge(BoardsLive("https://boards.example"), layerIndexedDb()),
  scope: "kanban",
  persistence: { captureMs: 0 },
});

/**
 * The first release saves a filled board with a filter and someone else seen.
 */
export const savedBoard = filled("kanban/release-saved")
  .send(roadmap, Board.E.Filter({ text: "spec" }))
  .send(roadmap, Board.E.Seen({ member: "grace" }))
  .checkpoint("saved");

/**
 * The second release over the store the first left: the board as it restores, then one card
 * added under the renamed slot.
 */
export const editedOver = (stored: ReadonlyMap<string, string>) =>
  Story.app(kanbanEditedSetup, { id: "kanban/release-edited", fixtures: [BoardsFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false })
    .ensure(workspace)
    .ensure(editedRoadmap)
    .checkpoint("restored")
    .send(editedRoadmap, EditedBoard.E.AddCard({ column: "todo", id: "c9", title: "Again" }))
    .checkpoint("added")
    .send(editedRoadmap, EditedBoard.E.Announce({ text: "Planning on Friday" }))
    .checkpoint("announced");
