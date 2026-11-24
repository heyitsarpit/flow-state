import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../../src/host/testing/index.ts";

// The `emits` Story step's own wrong endings (Testing O1, the user's exact ordered match): a step
// lists, for one actor, every emit since that actor's previous `emits` step, in order; an omitted
// `address` means the root; a reload emits nothing and moves no step's starting point. Each wrong
// expectation fails the run.

const palette = async () => {
  const { paletteToldSetup, told } =
    await import("../../../fixtures/command-palette/pending/app.ts");
  const { Palette } = await import("../../../fixtures/command-palette/pending/palette.ts");
  const { CommandsFake } = await import("../../../fixtures/command-palette/server/layer.ts");
  const { commands, configure } =
    await import("../../../fixtures/command-palette/stories/usual.ts");
  const ran = Story.app(paletteToldSetup, { id: "palette/emits-step", fixtures: [CommandsFake] })
    .ensure(told)
    .send(told, configure(commands))
    .send(told, Palette.E.Run({ key: "calendar" }))
    .send(told, Palette.E.Run({ key: "profile" }));

  return { ran, told };
};

const command = (name: string) => ({ name: "CommandRan", payload: { command: name } });

describe("the emits step (Testing O1)", () => {
  it.fails("passes the exact emits, in order, and runs", async () => {
    const { ran, told } = await palette();

    await expect(
      ran.emits(told, [command("calendar"), command("profile")]).run(),
    ).resolves.toBeDefined();
  });

  it.fails("fails on a missing emit, an extra one, a reordered pair and a wrong payload", async () => {
    const { ran, told } = await palette();

    for (const wrong of [
      [command("calendar")],
      [command("calendar"), command("profile"), command("theme")],
      [command("profile"), command("calendar")],
      [command("calendar"), command("settings")],
    ])
      // oxlint-disable-next-line no-await-in-loop -- one run at a time: each is its own world
      await expect(ran.emits(told, wrong).run()).rejects.toThrow(/emits/u);
  });

  it.fails("compares only since that actor's previous step, and a reload between moves nothing", async () => {
    const { ran, told } = await palette();
    const stepped = ran.emits(told, [command("calendar"), command("profile")]).reload();

    await expect(stepped.emits(told, []).run()).resolves.toBeDefined();
    await expect(stepped.emits(told, [command("profile")]).run()).rejects.toThrow(/emits/u);
  });

  it.fails("fails on a fragment emit listed under another address, or with none (the root)", async () => {
    const { toldStories } = await import("../../../fixtures/kanban/pending/stories.ts");
    const { roadmap } = await import("../../../fixtures/kanban/pending/app.ts");
    const { Board } = await import("../../../fixtures/kanban/pending/board.ts");
    const base = toldStories.toldChecked.send(roadmap, Board.E.CheckAll({ card: "c3" }));
    const bisect = { name: "Checked", payload: { text: "Bisect" } };

    await expect(
      base.emits(roadmap, [{ ...bisect, address: "lanes[doing]/stack[c3]/checklist[i1]" }]).run(),
    ).resolves.toBeDefined();
    await expect(
      base.emits(roadmap, [{ ...bisect, address: "lanes[todo]/stack[c1]/checklist[i1]" }]).run(),
    ).rejects.toThrow(/emits/u);
    await expect(base.emits(roadmap, [bisect]).run()).rejects.toThrow(/emits/u);
  });
});
