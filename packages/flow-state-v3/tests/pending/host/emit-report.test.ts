import { type Cause, Context, Effect, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Host } from "../../../src/host/host.ts";
import { buildRuntime } from "../../../src/host/runtime.ts";
import { AppCommands } from "../../../fixtures/command-palette/adapters/commands.ts";

// A listener that throws is one host report, as a page reports an unhandled error (Host R3 and its
// `throw` rule). The page is a hand-made `Host`, as `src/host/runtime.test.ts` makes one; the build
// moves this file beside it, since only a source test builds a Runtime on its own page.

const page = (reports: Array<Cause.Cause<unknown>>) =>
  Context.make(
    Host,
    Host.of({
      hidden: () => false,
      onHidden: () => () => undefined,
      sessionSeed: "0".repeat(32),
      freezeValues: true,
      workClock: Option.none(),
      report: (cause) => void reports.push(cause),
    }),
  );

describe("a throwing emit listener (Host R3)", () => {
  it.fails("Host R3: each throw is one report on the page, the next listener still runs, and nothing else is reported", async () => {
    const { paletteTold } = await import("../../../fixtures/command-palette/pending/app.ts");
    const { Menu, MenuMachine } = await import("../../../fixtures/command-palette/pending/menu.ts");
    const { menuCommands } = await import("../../../fixtures/command-palette/pending/stories.ts");
    const reports: Array<Cause.Cause<unknown>> = [];
    const { runtime } = buildRuntime(
      { app: paletteTold, services: AppCommands },
      page(reports),
      () => undefined,
      Option.none(),
    );
    Effect.runSync(runtime.ready());
    const menu = runtime.createActor(MenuMachine, { input: {}, props: { commands: menuCommands } });
    const next: Array<string> = [];

    menu.onEmit({
      Chose: () => {
        throw new Error("the view's element is gone");
      },
    });
    menu.onEmit({ Chose: ({ command }) => void next.push(command) });
    menu.send(Menu.E.Enter());

    expect(reports).toHaveLength(1);
    expect(next).toEqual(["cut"]);

    menu.send(Menu.E.Typed({ text: "copy" }));
    menu.send(Menu.E.Enter());

    expect(reports).toHaveLength(2);
    expect(next).toEqual(["cut", "copy"]);
  });
});
