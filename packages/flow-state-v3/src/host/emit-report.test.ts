import { type Cause, Context, Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { definition, machine } from "../index.ts";
import { Host } from "./host.ts";
import { app, buildRuntime } from "./runtime.ts";

// A listener that throws is one host report, as a page reports an unhandled error (Host R3 and its
// `throw` rule); the next listener still runs and the thrower stays for the next emit. The page is
// a hand-made `Host`, as `runtime.test.ts` makes one: only a source test builds a Runtime on its
// own page.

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

// A menu that tells its view which command was chosen.
const Menu = definition({
  id: "Host/Menu",
  states: ["READY"],
  events: { Choose: { command: Schema.String } },
  emits: { Chose: { command: Schema.String } },
});

const MenuMachine = machine(Menu, ({ S, emits }) => ({
  default: S.READY,
  on: { Choose: { emit: [emits.Chose.from(({ event }) => ({ command: event.command }))] } },
}));

describe("a throwing emit listener (Host R3)", () => {
  it("Host R3: each throw is one report on the page, the next listener still runs, and nothing else is reported", () => {
    const reports: Array<Cause.Cause<unknown>> = [];

    const { runtime } = buildRuntime(
      { app: app({ id: "menus", machines: { menu: MenuMachine } }) },
      page(reports),
      () => undefined,
      Option.none(),
    );

    Effect.runSync(runtime.ready());
    const menu = runtime.createActor(MenuMachine, { input: {} });
    const thrown: Array<string> = [];
    const next: Array<string> = [];

    menu.onEmit({
      Chose: ({ command }) => {
        thrown.push(command);
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the listener under test throws, as a view's code may
        throw new Error("the view's element is gone");
      },
    });
    menu.onEmit({ Chose: ({ command }) => void next.push(command) });
    menu.send(Menu.E.Choose({ command: "cut" }));

    expect(reports).toHaveLength(1);
    expect(next).toEqual(["cut"]);

    menu.send(Menu.E.Choose({ command: "copy" }));

    expect(reports).toHaveLength(2);
    expect(thrown).toEqual(["cut", "copy"]);
    expect(next).toEqual(["cut", "copy"]);
  });
});
