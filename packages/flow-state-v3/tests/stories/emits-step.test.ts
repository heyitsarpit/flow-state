import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../src/host/testing/index.ts";
import { runRules } from "../../fixtures/rules.ts";

// The `emits` Story step's own wrong endings (Testing O1, the user's exact ordered match): a step
// lists, for one actor, every emit since that actor's previous `emits` step, in order; an omitted
// `address` means the root; a reload emits nothing and moves no step's starting point. Each wrong
// expectation fails the run.

const palette = async () => {
  const { paletteToldSetup, told } = await import("../../fixtures/command-palette/told-app.ts");
  const { Palette } = await import("../../fixtures/command-palette/machines/palette.ts");
  const { CommandsFake } = await import("../../fixtures/command-palette/server/layer.ts");
  const { commands, configure } = await import("../../fixtures/command-palette/stories/usual.ts");

  const ran = Story.app(paletteToldSetup, {
    id: "palette/emits-step",
    fixtures: [CommandsFake],
    runRules,
  })
    .ensure(told)
    .send(told, configure(commands))
    .send(told, Palette.E.Run({ key: "calendar" }))
    .send(told, Palette.E.Run({ key: "profile" }));

  return { ran, told };
};

const command = (name: string) => ({ name: "CommandRan", payload: { command: name } }) as const;

describe("the emits step (Testing O1)", () => {
  it("passes the exact emits, in order, and runs", async () => {
    const { ran, told } = await palette();

    const run = await ran.emits(told, [command("calendar"), command("profile")]).run();

    expect(run.steps.at(-1)?._tag).toBe("emits");
  });

  it("fails on a missing emit, an extra one, a reordered pair and a wrong payload", async () => {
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

  it("compares only since that actor's previous step, and a reload between moves nothing", async () => {
    const { ran, told } = await palette();
    const stepped = ran.emits(told, [command("calendar"), command("profile")]).reload();

    expect((await stepped.emits(told, []).run()).steps.at(-1)?._tag).toBe("emits");
    await expect(stepped.emits(told, [command("profile")]).run()).rejects.toThrow(/emits/u);
  });

  it("fails on a fragment emit listed under another address, or with none (the root)", async () => {
    const { toldStories } = await import("../../fixtures/kanban/stories/told.ts");
    const { roadmap } = await import("../../fixtures/kanban/told-app.ts");
    const { Board } = await import("../../fixtures/kanban/machines/board.ts");
    const base = toldStories.toldChecked.send(roadmap, Board.E.CheckAll({ card: "c3" }));
    const bisect = { name: "Checked", payload: { text: "Bisect" } } as const;

    const right = await base
      .emits(roadmap, [{ ...bisect, address: "lanes[doing]/stack[c3]/checklist[i1]" }])
      .run();

    expect(right.steps.at(-1)?._tag).toBe("emits");
    await expect(
      base.emits(roadmap, [{ ...bisect, address: "lanes[todo]/stack[c1]/checklist[i1]" }]).run(),
    ).rejects.toThrow(/emits/u);
    // @ts-expect-error Testing O1: a fragment's emit lists its address
    await expect(base.emits(roadmap, [bisect]).run()).rejects.toThrow(/emits/u);
  });
});
