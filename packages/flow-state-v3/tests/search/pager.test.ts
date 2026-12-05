import { Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { actorRef, definition, Flow, FlowError, runtimeSetup, trait } from "../../src/index.ts";
import { results } from "../../fixtures/search/operations/reads.ts";
import { played } from "../rules/played.ts";
import { sweptClean } from "../fragments.ts";
import { emitBreaches } from "../rules/emits.ts";
import { started } from "../refusals.ts";

// The results list's pager: the total and the page size are the view's props; the page is the
// pager's own. Expected results: Changes R8, R20, I16 and its applier row C6 (an Inputs change
// that differs publishes once); Machines O1 (props, one namespace, PropWithoutDefault), O7 (a
// reaction repairs memory against shrinking props); Runtime O3 (only local actors take props).

const stories = () => import("../../fixtures/search/stories/pager.ts");

describe("the pager (Changes R8, R20, I16; Machines O7)", () => {
  it("Machines O2: each move tells the view the page to read and its offset; past the end, no such page and the same page are refused and tell nothing", async () => {
    const run = await played((await stories()).pagerStories.pagerUsual);

    expect(run.checkpoints.last.memory.page).toBe(4);
    expect(run.checkpoints["past the end"].memory.page).toBe(4);
    expect(emitBreaches(run)).toEqual([]);
  });

  it("Machines O7, Changes R8, I16: results that shrink below the page move it to the last page by a reaction, after a props change published alone with no memory written; an equal total is silent; a growing one publishes and moves nothing. Wrong ending: page five of three", async () => {
    const run = await played((await stories()).pagerStories.pagerShrunk);

    expect(run.checkpoints.shrunk.memory.page).toBe(2);
    expect(run.checkpoints.shrunk.props).toEqual({ total: 41, size: 20 });
    expect(run.checkpoints.same.memory.page).toBe(2);
    expect(run.checkpoints.grown.memory.page).toBe(2);
    expect(run.checkpoints.emptied.memory.page).toBe(0);
    expect(emitBreaches(run)).toEqual([]);

    const published = run.evidence.flatMap((e) =>
      Evidence.$is("Published")(e) && e.actor.machine === "Search/Pager" ? [[e.why, e.memory]] : [],
    );

    const afterGo = published.slice(published.findIndex(([why]) => why === "Turn") + 1);

    expect(afterGo).toEqual([
      ["Other", { page: 4 }],
      ["Turn", { page: 2 }],
      ["Other", { page: 2 }],
      ["Other", { page: 2 }],
      ["Turn", { page: 0 }],
    ]);
  });

  it("Machines O1, O8 (E1): a pager made before the read lands shows the defaults, one page, and refuses every move, the one page included", async () => {
    const run = await played((await stories()).pagerStories.pagerDefaults);

    expect(run.checkpoints.made.props).toEqual({ total: 0, size: 20 });
    expect(run.checkpoints.refused.memory.page).toBe(0);
    expect(run.checkpoints["second page"].memory.page).toBe(1);
    expect(emitBreaches(run)).toEqual([]);
  });

  it("E6: one exact page, 2^53 results and a page size of one; the far page's offset is exact", async () => {
    const run = await played((await stories()).pagerStories.pagerEdges);
    const last = Math.ceil(2 ** 53 / 20) - 1;

    expect(run.checkpoints["one page"].memory.page).toBe(0);
    expect(run.checkpoints.far.memory.page).toBe(last);
    expect(run.checkpoints["size one"].memory.page).toBe(last + 1);
    expect(emitBreaches(run)).toEqual([]);
  });

  it("Changes R8, R20 (L5): 96 totals in a row move the page only when a total drops the shown page, one reaction and one emit each, in order", async () => {
    const run = await played((await stories()).pagerStories.pagerBurst);

    expect(run.checkpoints.emptied.memory.page).toBe(0);
    expect(run.evidence.filter(Evidence.$is("PropsChanged"))).toHaveLength(95);
  });

  it("Changes I14, Testing O1: a reload at sampled steps of the pager Stories breaks no run rule; the pager comes back from the Story's props as last set", async () => {
    await sweptClean(Object.values((await stories()).pagerStories));
  });

  it("Changes Props (E7): a total below zero or a page size of zero is refused SchemaValidation (PropsRefused) at setProps and at create, and the pager keeps its props", async () => {
    const { PagerMachine } = await import("../../fixtures/search/machines/pager.ts");
    const { searchPaged } = await import("../../fixtures/search/paged-app.ts");
    const { SearchLive } = await import("../../fixtures/search/adapters/search.ts");

    // The search app's production Layer, never called: a pager calls no service.
    const runtime = runtimeSetup({
      app: searchPaged,
      services: SearchLive("https://search.example"),
    }).construct();

    const refused = expect.objectContaining({
      code: "SchemaValidation",
      diagnostics: [
        expect.objectContaining({
          details: expect.objectContaining({ reason: "PropsRefused" }),
        }),
      ],
    });

    Effect.runSync(runtime.ready());
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 95 } });

    expect(() => pager.setProps({ size: 0 })).toThrow(refused);
    expect(() => pager.setProps({ total: -1 })).toThrow(refused);
    expect(Option.map(pager.getSnapshot(), (s) => s.props)).toEqual(
      Option.some({ total: 95, size: 20 }),
    );
    expect(() => runtime.createActor(PagerMachine, { input: {}, props: { size: 0 } })).toThrow(
      refused,
    );
  });
});

describe("refused props shapes (Machines O1; Runtime O3)", () => {
  const prop = Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)));
  const Bar = trait({ id: "Search/Bar", memory: {} }, () => ({}));

  // The refusal's code and each diagnostic's path, or "accepted".
  const refusal = (build: () => unknown) => {
    try {
      started(build);
    } catch (error) {
      if (error instanceof FlowError)
        return [error.code, ...error.diagnostics.map((d) => d.path.join("."))].join(" ");

      throw error;
    }

    return "accepted";
  };

  it("Machines O1: a prop named as a memory field, a state, a trait, an operation or an emit is InvalidConfiguration", () => {
    const base = { id: "Search/Refused", states: ["READY"], events: {} } as const;

    const refused = [
      () =>
        definition({
          ...base,
          memory: { page: Flow.initial(Schema.Number, 0) },
          props: { page: prop },
        }),
      () => definition({ ...base, props: { READY: prop } }),
      () => definition({ ...base, traits: { bar: Bar }, props: { bar: prop } }),
      () => definition({ ...base, emits: { Moved: {} }, props: { Moved: prop } }),
      () =>
        definition({
          ...base,
          internalEvents: { Shown: {}, Failed: {} },
          operations: ({ E }) => ({
            results: results.outcomes({
              success: E.Shown,
              failure: { NoResponse: E.Failed, Defect: E.Failed, Interrupted: E.Failed },
            }),
          }),
          props: { results: prop },
        }),
    ];

    expect(refused.map(refusal)).toEqual([
      "InvalidConfiguration props.page",
      "InvalidConfiguration props.READY",
      "InvalidConfiguration props.bar",
      "InvalidConfiguration props.Moved",
      "InvalidConfiguration props.results",
    ]);
    expect(
      refusal(() =>
        definition({ id: "Search/Fine", states: ["READY"], events: {}, props: { total: prop } }),
      ),
    ).toBe("accepted");
  });

  it("Machines O1: a prop whose Schema has no default is PropWithoutDefault", () => {
    expect(
      refusal(() =>
        definition({
          id: "Search/NoDefault",
          states: ["READY"],
          events: {},
          props: { total: Schema.Number },
        }),
      ),
    ).toBe("InvalidConfiguration props.total");
  });

  it("Runtime O3: a ref on a machine that declares props is refused InvalidConfiguration at construction", async () => {
    const { PagerMachine } = await import("../../fixtures/search/machines/pager.ts");

    // @ts-expect-error Runtime O3: a machine that declares props has no shared actors
    expect(refusal(() => actorRef(PagerMachine, "shared")).split(" ")[0]).toBe(
      "InvalidConfiguration",
    );
  });
});
