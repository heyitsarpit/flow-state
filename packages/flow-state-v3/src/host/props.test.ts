import { Context, Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { definition, machine } from "../index.ts";
import { Host } from "./host.ts";
import { app, buildRuntime } from "./runtime.ts";

// A props patch is a host value like any other: admitted at the boundary, so a page that freezes
// values freezes it, and the caller's later edits never reach the actor (Changes Props).

const page = Context.make(
  Host,
  Host.of({
    hidden: () => false,
    onHidden: () => () => undefined,
    sessionSeed: "0".repeat(32),
    digestKey: new Uint8Array(32),
    freezeValues: true,
    workClock: Option.none(),
    report: () => undefined,
  }),
);

const List = definition({
  id: "Host/List",
  states: ["READY"],
  events: {},
  props: {
    items: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  },
});

const ListMachine = machine(List, ({ S }) => ({ default: S.READY }));

describe("a props patch at the boundary (Changes Props)", () => {
  it("Changes Props: a setProps patch is admitted: frozen on a page that freezes, so the caller's later edit cannot change the actor's props", () => {
    const { runtime } = buildRuntime(
      { app: app({ id: "lists", machines: { list: ListMachine } }) },
      page,
      () => undefined,
      Option.none(),
    );

    Effect.runSync(runtime.ready());
    const list = runtime.createActor(ListMachine, { input: {} });
    const items = ["a"];

    list.setProps({ items });

    expect(Option.map(list.getSnapshot(), (s) => s.props.items)).toEqual(Option.some(["a"]));
    expect(Object.isFrozen(Option.getOrThrow(list.getSnapshot()).props.items)).toBe(true);
  });
});
