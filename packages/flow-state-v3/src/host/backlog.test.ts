import { Context, Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, definition, Flow, machine, send } from "../index.ts";
import { Host } from "./host.ts";
import { app, buildRuntime } from "./runtime.ts";

// A local props actor behind a backlog: a step serves at most `drainYield` mail items and owes the
// rest, so host calls run while mail waits. A props patch waits in its mailbox there, and an emit
// told in a slice that owes mail waits for that slice's publication (Changes R20, R21, Props;
// Host R3).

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

const ECHOES = 350;

const Echo = definition({ id: "Backlog/Echo", states: ["ON"], events: { Hit: {} } });

const EchoMachine = machine(Echo, ({ S }) => ({ default: S.ON, on: { Hit: {} } }));

const echoOf = (n: number) => actorRef(EchoMachine, `echo-${String(n)}`);

const zero = Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)));

// A watch the view makes: Ping tells the view and hits every echo; a change of `a` is seen with
// the `b` the watch holds when its reaction runs.
const Watch = definition({
  id: "Backlog/Watch",
  states: ["ON"],
  events: { Ping: {} },
  internalEvents: { Saw: {} },
  memory: { seen: Flow.initial(Schema.Number, -1) },
  props: { a: zero, b: zero },
  emits: { Pinged: {} },
});

const WatchMachine = machine(Watch, ({ S, E, P, emits }) => ({
  default: S.ON,
  onProps: [P.a.change({ event: E.Saw })],
  on: {
    Ping: {
      emit: [emits.Pinged()],
      actions: Array.from({ length: ECHOES }, (_, n) => send(() => echoOf(n), Echo.E.Hit())),
    },
    Saw: { updateMemory: ({ props }) => ({ seen: props.b }) },
  },
}));

const started = () => {
  const { runtime } = buildRuntime(
    { app: app({ id: "backlog", machines: { echo: EchoMachine, watch: WatchMachine } }) },
    page,
    () => undefined,
    Option.none(),
  );

  Effect.runSync(runtime.ready());

  for (let n = 0; n < ECHOES; n += 1) runtime.ensureActor(echoOf(n));

  return runtime;
};

// Lets the Runtime serve its owed mail, a bounded number of yields.
const drained = async (runtime: ReturnType<typeof started>) => {
  for (let tries = 0; tries < 50; tries += 1)
    // oxlint-disable-next-line no-await-in-loop -- each yield lets the owed mail's next step run
    await runtime.runPromise(Effect.yieldNow);
};

describe("a local props actor behind owed mail (Changes R20, R21, Props; Host R3)", () => {
  it("Changes R20, Props: two patches sent while mail is owed wait in the mailbox, each merged when served, in order, and the first's reaction runs before the second is served", async () => {
    const runtime = started();
    const watch = runtime.createActor(WatchMachine, { input: {} });

    watch.send(Watch.E.Ping());
    watch.setProps({ a: 1 });

    expect(Option.map(watch.getSnapshot(), (s) => s.props.a)).toEqual(Option.some(0));

    watch.setProps({ b: 2 });
    await drained(runtime);

    expect(Option.map(watch.getSnapshot(), (s) => [s.props, s.memory.seen])).toEqual(
      Option.some([{ a: 1, b: 2 }, 0]),
    );
  });

  it("Changes Mail: a patch still waiting when its actor is disposed is dropped with its mailbox; the last snapshot keeps the old props", async () => {
    const runtime = started();
    const watch = runtime.createActor(WatchMachine, { input: {} });

    watch.send(Watch.E.Ping());
    watch.setProps({ a: 1 });
    runtime.disposeActor(watch);
    await drained(runtime);

    expect(Option.map(watch.getSnapshot(), (s) => [s.lifecycle, s.props.a])).toEqual(
      Option.some(["disposed", 0]),
    );
  });

  it("Host R3: an emit told in a slice that owes mail is delivered at that slice's publication, though its local actor is disposed before it", async () => {
    const runtime = started();
    const watch = runtime.createActor(WatchMachine, { input: {} });
    const heard: Array<string> = [];

    watch.onEmit({ Pinged: () => void heard.push("Pinged") });
    watch.send(Watch.E.Ping());

    expect(heard).toEqual([]);

    runtime.disposeActor(watch);
    await drained(runtime);

    expect(heard).toEqual(["Pinged"]);
  });
});
