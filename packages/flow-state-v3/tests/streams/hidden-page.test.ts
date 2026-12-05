import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { buildRuntime, Host, PageResume, tabClock } from "../../src/host/internals.ts";
import { app, definition, Feed, Flow, machine, stream } from "../../src/index.ts";

const RowItem = Schema.Struct({ seq: Schema.Number, text: Schema.String });

class FeedPort extends Context.Service<
  FeedPort,
  { readonly open: () => Stream.Stream<typeof RowItem.Type | ReturnType<typeof Feed.live<never>>> }
>()("test/Streams/HiddenPage/FeedPort") {}

const contract = stream({
  id: "HiddenPage/Feed",
  input: { room: Schema.String },
  output: RowItem,
  key: ["room"],
  services: [FeedPort],
  delivers: "every",
  position: "seq",
  reconnect: {
    schedule: { base: Duration.millis(50), factor: 1, max: Duration.millis(50), attempts: 2 },
  },
  idleTime: Duration.seconds(2),
  subscribe: () => Stream.unwrap(Effect.map(FeedPort, (p) => p.open())),
});

const Def = definition({
  id: "HiddenPage/Room",
  states: ["READY"],
  events: { Ping: {} },
  internalEvents: { Got: {}, Gap: {}, Interrupted: {}, Other: {} },
  memory: { sawInterrupted: Flow.initial(Schema.Boolean, false) },
  operations: ({ E }) => ({
    feed: contract.outcomes({
      fills: false,
      value: E.Got,
      missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
      failure: {
        Closed: E.Other,
        Silent: E.Other,
        Flapping: E.Other,
        Defect: E.Other,
        Interrupted: E.Interrupted,
      },
    }),
  }),
});

const M = machine(Def, ({ S, O }) => ({
  default: S.READY,
  states: { READY: { activities: [O.feed.subscribe(() => ({ room: "bf" }))] } },
  on: {
    Ping: {},
    Got: {},
    Gap: {},
    Other: {},
    Interrupted: { updateMemory: () => ({ sawInterrupted: true }) },
  },
}));

// A tab whose page a test hides and shows, over a feed that counts its connections.
const hiddenPage = () => {
  const opens = { count: 0 };
  const hideListeners = new Set<(why: "hidden" | "pagehide") => void>();
  const resumeListeners = new Set<() => void>();

  const tab = tabClock(
    Host.of({
      hidden: () => false,
      onHidden: (listener) => {
        hideListeners.add(listener);

        return () => void hideListeners.delete(listener);
      },
      sessionSeed: "7".padStart(32, "0"),
      digestKey: new Uint8Array(32),
      freezeValues: true,
      workClock: Option.none(),
      report: () => undefined,
    }),
    0,
    () => {
      throw new Error("hidden page loop did not settle");
    },
  );

  const platform = Context.add(tab.platform, PageResume, (listener) => {
    resumeListeners.add(listener);

    return () => void resumeListeners.delete(listener);
  });

  const layer = Layer.succeed(FeedPort, {
    open: () =>
      Stream.sync(() => {
        opens.count += 1;

        return Feed.live({ proof: "ok" });
      }).pipe(Stream.concat(Stream.never)),
  });

  const { runtime } = buildRuntime(
    { app: app({ id: "hidden-page", machines: { m: M } }), services: layer },
    platform,
    () => undefined,
    Option.none(),
  );

  tab.perform(runtime.ready());
  const actor = runtime.createActor(M, { input: {} });
  tab.settle();

  return {
    opens,
    actor,
    tab,
    pagehide: () => {
      for (const listener of Array.from(hideListeners)) listener("pagehide");
      tab.settle();
    },
    pageshow: () => {
      for (const listener of Array.from(resumeListeners)) listener();
      tab.settle();
    },
    connection: () =>
      Option.flatMap(actor.getSnapshot(), (s) =>
        Option.map(Def.O.feed.get(s.operations, { room: "bf" }), (row) => row.connection),
      ),
    sawInterrupted: () => Option.getOrThrow(actor.getSnapshot()).memory.sawInterrupted,
    dispose: () => tab.perform(runtime.dispose()),
  };
};

describe("Streams R7, I4: a public call while the page is hidden", () => {
  it("Streams R7, I4: a send between pagehide and pageshow resumes the stream once, never ending it Interrupted", () => {
    const page = hiddenPage();

    try {
      expect(page.opens.count).toBe(1);

      page.pagehide();
      page.actor.send(Def.E.Ping());
      page.pageshow();

      expect(page.sawInterrupted()).toBe(false);
      expect(page.opens.count).toBe(2);
      expect(page.connection()).toEqual(Option.some("Live"));
    } finally {
      page.dispose();
    }
  });

  it("Streams R7, I4: a send after a pagehide with no pageshow reopens the stream, since the page runs again", () => {
    const page = hiddenPage();

    try {
      page.pagehide();
      page.actor.send(Def.E.Ping());

      expect(page.sawInterrupted()).toBe(false);
      expect(page.opens.count).toBe(2);
      expect(page.connection()).toEqual(Option.some("Live"));
    } finally {
      page.dispose();
    }
  });
});
