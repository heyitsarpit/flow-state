import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../../fixtures/index.ts";
import { HOST_EVENTS, pairSweep } from "../../../src/host/testing/index.ts";
import { rules } from "../../rules/rules.ts";

// The pair sweep goes deeper (Records R13, I4 across sequences; the committed prefix, Records I20):
// one sweep, whose depth 2 is today's pairs, crossing lifecycle verbs breadth first from each
// fixture's start, extending only sequences that reached a new whole-state summary, until a depth
// reaches none (at least 5). Red until the sequence sweep is built: `pairSweep` returns today's
// cells only, so `sequences` is absent.

// The cells of depth 2 are the pair sweep's own checks (`tests/generated/pairs.ts`); these rows read the
// sequences only, so they drive no seed for the cells: `stopAt` is empty.
const seeds = Array.from({ length: 20 }, (_, n) => n + 1);

const persistedPairs = manifests.flatMap((m) => m.pairs).filter((p) => p.reach.persisted);

const pairOf = (id: string) => persistedPairs.find((p) => p.samples.id === id);

// The sweep of one samples set at the least depth the Task names.
const swept = (id: string, depth = 5) => {
  const pair = pairOf(id);

  return pair === undefined
    ? undefined
    : pairSweep(pair.samples, { properties: rules, seeds, stopAt: [], depth });
};

// The lifecycle verbs the sweep crosses (the Task's Approach), each as the step tag or world word
// a printed sequence shows: boot is the run's start and every reload's boot.
const VERBS = [
  "ensure",
  "send",
  "capture",
  "dispose",
  "forget",
  "reload",
  "newer release's write",
] as const;

describe("the pair sweep runs lifecycle sequences until no new summary is reached (Records R13, I4, I20)", () => {
  for (const { samples } of persistedPairs)
    it(`Records R13, I4: ${samples.id}'s sweep reports depths 2 to at least 5, each with its distinct summaries, and saturates or names the depth it reached`, () => {
      const result = swept(samples.id);

      expect(result?.sequences).toBeDefined();
      const depths = result?.sequences?.depths ?? [];

      expect(depths.map((d: { readonly depth: number }) => d.depth).slice(0, 4)).toEqual([
        2, 3, 4, 5,
      ]);
      expect(depths.every((d: { readonly summaries: number }) => d.summaries > 0)).toBe(true);
      expect(
        Option.isSome(result?.sequences?.saturated ?? Option.none()) ||
          (result?.sequences?.bounded ?? 0) >= 5,
      ).toBe(true);
    });

  it("Records R13: transfers' sweep crosses every lifecycle verb: ensure, send, capture, dispose, forget, reload and a newer release's write", () => {
    const verbs: ReadonlyArray<string> = swept("transfers")?.sequences?.verbs ?? [];

    expect(VERBS.filter((v) => !verbs.includes(v))).toEqual([]);
  });

  it("Records R13 (one host-event alphabet): every host word the sweep draws is a word of HOST_EVENTS, and every honest store, page and clock word of one tab is drawn", () => {
    const drawn: ReadonlyArray<string> = swept("transfers")?.sequences?.hostWords ?? [];
    const known = new Set(HOST_EVENTS.map((e) => e.word));
    const oneTab = HOST_EVENTS.filter(
      (e) =>
        e.honest &&
        (e.resource === "store" || e.resource === "page" || e.resource === "clock") &&
        e.word !== "freeze" &&
        e.word !== "resume",
    ).map((e) => e.word);

    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.filter((w) => !known.has(w))).toEqual([]);
    expect(oneTab.filter((w) => !drawn.includes(w))).toEqual([]);
  });

  it("Records R13 (whole-state summary): the summary is the whole state; a second path to a known summary is extended one step beside the first, and no field of the two differs", () => {
    const result = swept("transfers");

    expect(result?.sequences?.witnessed ?? 0).toBeGreaterThan(0);
    expect(result?.sequences?.mismatches ?? ["not built"]).toEqual([]);
  });

  it("Records R13 (key bound): the report states its key bound, at most two keys per operation, as an assumed small scope", () => {
    const report: string = swept("transfers")?.sequences?.report ?? "";

    expect(report).toMatch(
      /(saturated at depth \d+|bounded to depth \d+) over \d+ words with [12] keys? per operation/u,
    );
  });

  it("Records I20 (restore): after a reload under any fault, the summary reached is one the sweep also reaches by a clean reload over an honest store", () => {
    expect(swept("transfers")?.sequences?.restores ?? ["not built"]).toEqual([]);
  });

  it("Stories R8: a sequence that breaks a rule prints as a Story of the fixture, with the rule's breaches", () => {
    const pair = pairOf("transfers");
    // A property that breaks once a run holds three steps of the sweep's own: the sweep must name
    // and print the sequence, never only count it.
    const deep = {
      rule: "Probe R1",
      breaches: (run: { readonly steps: ReadonlyArray<unknown> }) =>
        run.steps.length >= 3 ? ["Probe R1: three steps"] : [],
    };
    const result =
      pair === undefined
        ? undefined
        : pairSweep(pair.samples, { properties: [deep], seeds, stopAt: [], depth: 3 });
    const failures: ReadonlyArray<{
      readonly story: string;
      readonly breaches: ReadonlyArray<string>;
    }> = result?.sequences?.failures ?? [];

    expect(failures.length).toBeGreaterThan(0);
    expect(failures[0]?.story).toContain("transfers");
    expect(failures[0]?.breaches).toContain("Probe R1: three steps");
  });

  it("Stories R8: every sequence the sweep extends is judged after each step, and ends with the closing that delivers every owed ending", () => {
    const pair = pairOf("transfers");
    const lengths = new Set<number>();
    const seen = {
      rule: "Probe R2",
      breaches: (run: { readonly steps: ReadonlyArray<unknown> }) => {
        lengths.add(run.steps.length);

        return [];
      },
    };
    const result =
      pair === undefined
        ? undefined
        : pairSweep(pair.samples, { properties: [seen], seeds, stopAt: [], depth: 3 });

    expect(result?.sequences?.depths?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(result?.sequences?.closed ?? false).toBe(true);
  });

  it("Actors R21, Runtime life L5 and S6: transfers' sweep reaches a forget while a hold is out, both orders of a child's and its parent's disposal, and two sends while the first's answer is held", () => {
    const reached: ReadonlyArray<string> = swept("transfers")?.sequences?.patterns ?? [];

    expect(reached).toEqual(
      expect.arrayContaining([
        "forget with a hold out",
        "child first",
        "parent first",
        "send while held",
      ]),
    );
  });

  it("UI rules over kanban: the toaster joins kanban's pairs, and the sweep reaches two cards archived at once and a toast archived again after it was closed", () => {
    const kanban = manifests
      .flatMap((m) => m.pairs)
      .filter((p) => p.samples.id.startsWith("kanban"));

    expect(kanban.map((p) => p.samples.id)).toContain("kanban-toaster");
    const toaster = kanban.find((p) => p.samples.id === "kanban-toaster");
    const reached: ReadonlyArray<string> =
      toaster === undefined
        ? []
        : (pairSweep(toaster.samples, { properties: rules, seeds, stopAt: [], depth: 5 })?.sequences
            ?.patterns ?? []);

    expect(reached).toEqual(expect.arrayContaining(["two archives out", "archive after close"]));
  });

  it("Changes I1 (the instances table): wizard's sweep reaches a step that starts a host with its children in one step", () => {
    const reached: ReadonlyArray<string> = swept("wizard-booking")?.sequences?.patterns ?? [];

    expect(reached).toContain("host starts with children");
  });
});
