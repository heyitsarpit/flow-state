import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { MenuAction } from "../../fixtures/kanban/machines/menu-action.ts";
import { Workspaces, WorkspaceFake } from "../../fixtures/kanban/server/workspace.ts";
import { runRules } from "../../fixtures/rules.ts";
import { definition, Flow, machine } from "../../src/index.ts";
import { Story } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";

// An archive whose MenuAction ended before its answer: the answer waits for that place and is
// heard by no one else. Expected result: Changes R17 (a fragment's write ending reaches only an
// instance of its own subject, never its host). The host here hears an event of the same name, so
// an ending handed to it would show.

const Host = definition({
  id: "Probe/ArchiveHost",
  states: ["IDLE", { BUSY: MenuAction }],
  events: { Start: {}, Stop: {} },
  internalEvents: { Archived: {} },
  memory: { card: Flow.input(Schema.String), heard: Flow.initial(Schema.Number, 0) },
});

const HostMachine = machine(Host, ({ S, E }) => ({
  default: S.IDLE,
  on: { Archived: { updateMemory: ({ memory }) => ({ heard: memory.heard + 1 }) } },
  states: {
    IDLE: { on: { Start: { target: S.BUSY, raise: [E.BUSY.Go] } } },
    BUSY: {
      input: ({ memory }) => ({ card: memory.card }),
      on: { Stop: S.IDLE },
      exits: { Done: S.IDLE, Failed: S.IDLE },
    },
  },
}));

describe("an ended subroutine's write (Changes R17)", () => {
  it("Changes R17: the archive goes out, and its answer after the subroutine ended reaches neither a later place nor its host. Wrong ending: the host hears the archive", async () => {
    const run = await played(
      Story.machine(HostMachine, {
        id: "kanban/archive-left",
        input: { card: "c1" },
        fixtures: [WorkspaceFake],
        runRules,
      })
        .world(Workspaces.archive.hold())
        .send(Host.E.Start())
        .send(Host.E.Stop())
        .world(Workspaces.archive.release())
        .checkpoint("answered"),
    );

    expect(run.checkpoints.answered.read(Workspaces).archived).toEqual(["c1"]);
    expect(run.checkpoints.answered.memory.heard).toBe(0);
  });
});
