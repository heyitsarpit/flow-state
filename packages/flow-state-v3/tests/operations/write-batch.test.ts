import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../fixtures/rules.ts";
import { SearchLive } from "../../fixtures/search/adapters/search.ts";
import { saveSearch } from "../../fixtures/search/operations/writes.ts";
import { Catalog } from "../../fixtures/search/server/catalog.ts";
import { SearchFake } from "../../fixtures/search/server/layer.ts";
import { SearchApi } from "../../fixtures/search/services.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  type ReadWrite,
  resource,
  runtimeSetup,
} from "../../src/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { Story } from "../../src/host/testing/index.ts";
import { loose } from "../../src/test/loose.ts";
import { endings } from "../checkout.ts";

// InvalidKey and InvalidUpdate (Operations R18, I30): a write batch applies all its changes or
// none. A change whose key has no form is InvalidKey, a value the read's Schema refuses is
// InvalidUpdate; either way no entry changes and the commit still succeeds. A shopper's pinned
// searches, page by page, are written from the save's answer.

const pinned = resource({
  id: "checks/pinned",
  input: { shopper: Schema.String, page: Schema.Number },
  key: ["shopper", "page"],
  output: Schema.Struct({ searches: Schema.Array(Schema.String.check(Schema.isNonEmpty())) }),
  services: [SearchApi],
  staleTime: "1 minute",
  gcTime: "1 minute",
  lookup: (input) => SearchApi.use((api) => api.saved({ shopper: input.shopper })),
});

const events = {
  Listed: { searches: Schema.Array(Schema.String) },
  ListFailed: {},
  SavedOk: {},
  SaveUnsure: Flow.uncertain({}),
  SaveRefused: {},
};

// A pins bar whose save also writes a page its answer cannot name: its batch has no valid form.
const SpreadPins = definition({
  id: "checks/SpreadPins",
  states: ["READY"],
  events: { Save: { q: Schema.String } },
  internalEvents: events,
  memory: { searches: Flow.initial(Schema.Array(Schema.String), []) },
  operations: ({ E }) => ({
    pinned: pinned.outcomes({
      value: E.Listed.from((v) => ({ searches: v.searches })),
      failure: { NoResponse: E.ListFailed, Defect: E.ListFailed, Interrupted: E.ListFailed },
    }),
    save: saveSearch.outcomes(
      { success: E.SavedOk, failure: {}, notSent: E.SaveRefused, unknown: E.SaveUnsure },
      {
        writes: ({ value, input }) => [
          pinned.set({ shopper: input.shopper, page: 1 }, value),
          pinned.set({ shopper: input.shopper, page: value.searches.length / 0 - Infinity }, value),
        ],
      },
    ),
  }),
});

// What a broken writer answers in place of a list, as an untyped writer would.
const noList: ReadonlyArray<ReadWrite> = loose({ pins: [] });

// The pins a save writes, by its query: a broken writer throws or answers no list, a "skip" writes
// nothing, and any other is the save's answer as it came.
const pinsOf = (
  value: { readonly searches: ReadonlyArray<string> },
  input: { readonly shopper: string; readonly q: string },
) => {
  if (input.q === "boom") throw new Error("the pins writer broke");

  if (input.q === "none") return noList;

  return input.q === "skip" ? [] : [pinned.set({ shopper: input.shopper, page: 1 }, value)];
};

// A pins bar that writes the save's answer as it came, though the read refuses an empty search.
const Pins = definition({
  id: "checks/Pins",
  states: ["READY"],
  events: { Save: { q: Schema.String } },
  internalEvents: events,
  memory: { searches: Flow.initial(Schema.Array(Schema.String), []) },
  operations: ({ E }) => ({
    pinned: pinned.outcomes({
      value: E.Listed.from((v) => ({ searches: v.searches })),
      failure: { NoResponse: E.ListFailed, Defect: E.ListFailed, Interrupted: E.ListFailed },
    }),
    save: saveSearch.outcomes(
      { success: E.SavedOk, failure: {}, notSent: E.SaveRefused, unknown: E.SaveUnsure },
      { writes: ({ value, input }) => pinsOf(value, input) },
    ),
  }),
});

const SpreadMachine = machine(SpreadPins, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      activities: [O.pinned.subscribe(() => ({ shopper: "ada", page: 1 }))],
      on: {
        Save: { actions: [O.save.commit(({ event }) => ({ shopper: "ada", q: event.q }))] },
        Listed: { updateMemory: ({ event }) => ({ searches: event.searches }) },
        ListFailed: {},
        SavedOk: {},
        SaveUnsure: {},
        SaveRefused: {},
      },
    },
  },
}));

const PinsMachine = machine(Pins, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      activities: [O.pinned.subscribe(() => ({ shopper: "ada", page: 1 }))],
      on: {
        Save: { actions: [O.save.commit(({ event }) => ({ shopper: "ada", q: event.q }))] },
        Listed: { updateMemory: ({ event }) => ({ searches: event.searches }) },
        ListFailed: {},
        SavedOk: {},
        SaveUnsure: {},
        SaveRefused: {},
      },
    },
  },
}));

// A pins bar that shows the pin at once, and also on a page it cannot name: its optimistic batch
// has no valid form.
const Hopeful = definition({
  id: "checks/HopefulPins",
  states: ["READY"],
  events: { Save: { q: Schema.String } },
  internalEvents: events,
  memory: { searches: Flow.initial(Schema.Array(Schema.String), []) },
  operations: ({ E }) => ({
    pinned: pinned.outcomes({
      value: E.Listed.from((v) => ({ searches: v.searches })),
      failure: { NoResponse: E.ListFailed, Defect: E.ListFailed, Interrupted: E.ListFailed },
    }),
    save: saveSearch.outcomes({
      success: E.SavedOk,
      failure: {},
      notSent: E.SaveRefused,
      unknown: E.SaveUnsure,
    }),
  }),
});

const HopefulMachine = machine(Hopeful, ({ S, O }) => ({
  default: S.READY,
  states: {
    READY: {
      activities: [O.pinned.subscribe(() => ({ shopper: "ada", page: 1 }))],
      on: {
        Save: {
          actions: [
            O.save.commit(({ event }) => ({ shopper: "ada", q: event.q }), {
              optimistic: ({ event }) => [
                pinned.set({ shopper: "ada", page: 1 }, { searches: [event.q] }),
                pinned.set({ shopper: "ada", page: Number.NaN }, { searches: [event.q] }),
              ],
            }),
          ],
        },
        Listed: { updateMemory: ({ event }) => ({ searches: event.searches }) },
        ListFailed: {},
        SavedOk: {},
        SaveUnsure: {},
        SaveRefused: {},
      },
    },
  },
}));

const spread = actorRef(SpreadMachine, "spread");

const pins = actorRef(PinsMachine, "pins");

const hopeful = actorRef(HopefulMachine, "hopeful");

const setup = runtimeSetup({
  app: app({
    id: "pins",
    machines: { spread: SpreadMachine, pins: PinsMachine, hopeful: HopefulMachine },
  }),
  services: SearchLive("https://search.example"),
});

const tags = (run: { readonly evidence: ReadonlyArray<{ readonly _tag: string }> }) =>
  run.evidence.map((e) => e._tag);

// Where each InvalidKey points: the read whose change named the key, and its key field.
const keyPaths = (run: { readonly evidence: ReadonlyArray<Evidence> }) =>
  run.evidence.flatMap((e) => (Evidence.$is("InvalidKey")(e) ? [[e.contract, e.field]] : []));

describe("a write batch applies all or nothing (Operations R18, I30)", () => {
  it("Operations R18: a batch with one key of no form is InvalidKey, writes neither change, and the save still succeeds", async () => {
    const run = await Story.app(setup, {
      id: "checks/pins-invalid-key",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(spread)
      .advance("1 second")
      .send(spread, SpreadPins.E.Save({ q: "shoes" }))
      .advance("1 second")
      .checkpoint("saved")
      .run();

    const row = Option.flatMap(Option.fromUndefinedOr(run.checkpoints.saved.read(spread)), (s) =>
      SpreadPins.O.pinned.get(s.operations, { shopper: "ada", page: 1 }),
    );

    expect(endings(run.evidence, "save").map((e) => e.channel)).toEqual(["success"]);
    expect(Option.map(row, (r) => r.data)).toEqual(Option.some({ searches: [] }));
    expect(keyPaths(run)).toEqual([["checks/pinned", "page"]]);
    expect(tags(run)).not.toContain("InvalidUpdate");
  });

  it("Operations R18: a value the read's Schema refuses is InvalidUpdate, writes nothing, and the save still succeeds", async () => {
    const run = await Story.app(setup, {
      id: "checks/pins-invalid-update",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(pins)
      .advance("1 second")
      .send(pins, Pins.E.Save({ q: "" }))
      .advance("1 second")
      .checkpoint("saved")
      .run();

    const row = Option.flatMap(Option.fromUndefinedOr(run.checkpoints.saved.read(pins)), (s) =>
      Pins.O.pinned.get(s.operations, { shopper: "ada", page: 1 }),
    );

    expect(endings(run.evidence, "save").map((e) => e.channel)).toEqual(["success"]);
    expect(Option.map(row, (r) => r.data)).toEqual(Option.some({ searches: [] }));
    expect(tags(run)).toContain("InvalidUpdate");
  });

  it("Operations R18 (must-not): a valid batch writes its change and reports neither code", async () => {
    const run = await Story.app(setup, {
      id: "checks/pins-valid",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(pins)
      .advance("1 second")
      .send(pins, Pins.E.Save({ q: "shoes" }))
      .advance("1 second")
      .checkpoint("saved")
      .run();

    const row = Option.flatMap(Option.fromUndefinedOr(run.checkpoints.saved.read(pins)), (s) =>
      Pins.O.pinned.get(s.operations, { shopper: "ada", page: 1 }),
    );

    expect(Option.map(row, (r) => r.data)).toEqual(Option.some({ searches: ["shoes"] }));
    expect(tags(run).filter((t) => t === "InvalidKey" || t === "InvalidUpdate")).toEqual([]);
  });

  for (const [q, code] of [
    ["boom", "InvalidUpdate"],
    ["none", "InvalidUpdate"],
  ] as const)
    it(`Operations R18: a writes that ${q === "boom" ? "throws" : "returns no list"} is InvalidUpdate, writes nothing, and the save still succeeds`, async () => {
      const run = await Story.app(setup, {
        id: `checks/pins-${q}`,
        fixtures: [SearchFake],
        runRules,
      })
        .ensure(pins)
        .advance("1 second")
        .send(pins, Pins.E.Save({ q }))
        .advance("1 second")
        .checkpoint("saved")
        .run();

      const row = Option.flatMap(Option.fromUndefinedOr(run.checkpoints.saved.read(pins)), (s) =>
        Pins.O.pinned.get(s.operations, { shopper: "ada", page: 1 }),
      );

      expect(endings(run.evidence, "save").map((e) => e.channel)).toEqual(["success"]);
      expect(Option.map(row, (r) => r.data)).toEqual(Option.some({ searches: [] }));
      expect(tags(run)).toContain(code);
    });

  it("Operations R18 (must-not): an empty list writes nothing and reports neither code", async () => {
    const run = await Story.app(setup, { id: "checks/pins-skip", fixtures: [SearchFake], runRules })
      .ensure(pins)
      .advance("1 second")
      .send(pins, Pins.E.Save({ q: "skip" }))
      .advance("1 second")
      .checkpoint("saved")
      .run();

    const row = Option.flatMap(Option.fromUndefinedOr(run.checkpoints.saved.read(pins)), (s) =>
      Pins.O.pinned.get(s.operations, { shopper: "ada", page: 1 }),
    );

    expect(Option.map(row, (r) => r.data)).toEqual(Option.some({ searches: [] }));
    expect(tags(run).filter((t) => t === "InvalidKey" || t === "InvalidUpdate")).toEqual([]);
  });

  it("Operations R18, I30: an optimistic batch with one key of no form is InvalidKey and lays neither change", async () => {
    const run = await Story.app(setup, {
      id: "checks/pins-optimistic-invalid-key",
      fixtures: [SearchFake],
      runRules,
    })
      .ensure(hopeful)
      .advance("1 second")
      .world(Catalog.save.hold())
      .send(hopeful, Hopeful.E.Save({ q: "shoes" }))
      .checkpoint("saving")
      .run();

    const row = Option.flatMap(Option.fromUndefinedOr(run.checkpoints.saving.read(hopeful)), (s) =>
      Hopeful.O.pinned.get(s.operations, { shopper: "ada", page: 1 }),
    );

    expect(Option.map(row, (r) => [r.data, r.predicted])).toEqual(
      Option.some([{ searches: [] }, false]),
    );
    expect(keyPaths(run)).toEqual([["checks/pinned", "page"]]);
  });
});
