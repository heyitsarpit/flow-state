import { Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { compiledOf } from "../compiled-of.ts";
import { definition, machine, resource } from "../index.ts";
import { type Entry, entryKeyOf, type Held, type ReadSlot, Request } from "./entry-view.ts";
import { makeFreezer } from "./frozen.ts";
import { Input } from "./input.ts";
import { addressKey } from "./instances.ts";
import { Life } from "./life.ts";
import { readRowsOf } from "./read-rows.ts";
import { step } from "./step.ts";
import { actorKey, emptyWorld, OwnedBy } from "./world.ts";

const emptyRows: ReadonlyArray<string> = [];

const searchResults = resource({
  id: "CoreReadRows/results",
  input: { q: Schema.String, page: Schema.Number },
  key: ["q", "page"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () => Effect.succeed({ rows: emptyRows, total: 0 }),
});

const Search = definition({
  id: "CoreReadRows/Search",
  states: ["READY"],
  events: {},
  internalEvents: { Loaded: {}, Failed: {} },
  operations: ({ E }) => ({
    results: searchResults.outcomes({
      value: E.Loaded,
      failure: { Defect: E.Failed, Interrupted: E.Failed },
    }),
  }),
});

const SearchMachine = machine(Search, ({ S }) => ({
  default: S.READY,
}));

describe("Operations R14, I25: readRowsOf retains all keys of a keyed read", () => {
  it("Operations R14, I25: keeps multiple slots for the same keyed operation instead of overwriting earlier keys", () => {
    const actor = { machine: Search.id, name: "search-cache" };
    const machines = new Map([[Search.id, { ...compiledOf(SearchMachine), wiring: new Map() }]]);

    const started = step(
      machines,
      { ...emptyWorld(false), life: Life.Open() },
      Input.Ensure({
        actor,
        use: Option.some("story"),
        start: "create",
        wiring: Option.none(),
      }),
      { now: 0, seed: "0", repairSlots: 4, admit: makeFreezer(), step: () => Option.none() },
    ).world;

    const inc = started.incarnations.get(actorKey(actor));

    expect(inc).toBeDefined();

    if (inc === undefined) return;

    const shoeKey = entryKeyOf("CoreReadRows/results", '{"page":0,"q":"shoe"}');
    const bootKey = entryKeyOf("CoreReadRows/results", '{"page":0,"q":"boot"}');

    const makeEntry = (q: string, rows: ReadonlyArray<string>, total: number) => ({
      contract: "CoreReadRows/results",
      key: { q, page: 0 },
      read: { machine: Search.id, operation: "results" },
      data: Option.some({ value: { rows, total }, at: 1, asked: Option.some(1) }),
      staleAt: 1000,
      request: Request.Idle(),
      last: Option.none(),
      unheldSince: Option.none(),
      layers: [],
    });

    const shoeHolder = {
      life: inc.id,
      operation: "results",
      subject: Option.some(addressKey([{ slot: "tab", key: Option.some("shoe") }])),
      key: Option.none(),
    };

    const bootHolder = {
      life: inc.id,
      operation: "results",
      subject: Option.some(addressKey([{ slot: "tab", key: Option.some("boot") }])),
      key: Option.none(),
    };

    const slotMap = new Map<string, Held<ReadSlot>>([
      [
        "slot-shoe",
        {
          holder: shoeHolder,
          value: {
            entry: shoeKey,
            actor,
            owner: OwnedBy.Root(),
            waiting: false,
          },
        },
      ],
      [
        "slot-boot",
        {
          holder: bootHolder,
          value: {
            entry: bootKey,
            actor,
            owner: OwnedBy.Root(),
            waiting: false,
          },
        },
      ],
    ]);

    const worldWithTwoKeys = {
      ...started,
      entries: new Map<string, Entry>([
        [shoeKey, makeEntry("shoe", ["shoe rack"], 3)],
        [bootKey, makeEntry("boot", [], 0)],
      ]),
      slots: new Map([[inc.id, slotMap]]),
    };

    const rows = readRowsOf(worldWithTwoKeys, machines, inc);

    expect(rows.get("results")?.size).toBe(2);
  });
});
