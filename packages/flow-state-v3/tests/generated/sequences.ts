import { Formatter, Option } from "effect";
import { expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { pairSweep, type Samples, type StoryRun } from "../../src/host/testing/index.ts";
import { LIMITS } from "../limits.ts";
import { rules } from "../rules/rules.ts";
import { sequenceFindings } from "./pairs.ts";
import {
  disposedInOrder,
  forgetWithHoldOut,
  hostStartsWithChildren,
  seeds,
  sendsWhileHeld,
} from "./sweep-probes.ts";

// The stress tier's depth per fixture, each fixture its own shard under the 10-minute proof cap:
// depth 5 where it fits, palette 6 (34.8 s at depth 5, about 5x a depth); where it does not, depth
// 4, the depth its shard reached under the cap (a
// stress run with four shards at once took 688 to 1,479 s at depth 5 for these; session is held
// at depth 3, 58.6 s alone at depth 3).
export const DEEP: ReadonlyArray<readonly [id: string, depth: number]> = [
  ["auth-session", 5],
  ["draft-document", 5],
  ["session", 3],
  ["transfers", 5],
  ["number-input", 5],
  ["lanes", 4],
  ["search-filters", 5],
  ["cells", 5],
  ["home-rooms", 4],
  ["kanban-toaster", 5],
  ["bank-reminders", 5],
  ["auth-devices", 5],
  ["shop-checkout-sends", 4],
  ["home-probes", 4],
  ["kanban-board", 5],
  ["home-trips", 5],
  ["draft-sections", 5],
  ["wizard-quotes", 5],
  ["chat-composer", 5],
  ["shop", 5],
  ["shop-store", 4],
  ["palette", 6],
  ["home-hub", 5],
  ["bank-orders", 5],
  ["transfers-step-up", 5],
  ["auth-idle", 5],
  ["transfers-deposits", 5],
  ["bank-form", 5],
  ["chat", 4],
  ["shop-fragments", 4],
  ["sign-in-reauth", 5],
  ["wizard-booking", 5],
];

const pairOf = (id: string) => manifests.flatMap((m) => m.pairs).find((p) => p.samples.id === id);

const PROBES: ReadonlyArray<
  readonly [name: string, probe: (samples: Samples) => (run: StoryRun) => boolean]
> = [
  ["forget with a hold out", () => forgetWithHoldOut],
  ["sends while held", () => sendsWhileHeld],
  ["child first", (samples) => disposedInOrder(samples, "child first")],
  ["parent first", (samples) => disposedInOrder(samples, "parent first")],
  ["host starts with children", () => hostStartsWithChildren],
];

// One property that breaks nothing and notes, for every run the sweep judges, which probes match
// and the keys minted per operation.
const reaching = (samples: Samples) => {
  const matched = new Set<string>();
  const minted = new Map<string, Set<string>>();
  const probes = PROBES.map(([name, probe]) => [name, probe(samples)] as const);

  const property = {
    rule: "Probe R0",
    broken: (run: StoryRun) => {
      for (const [name, test] of probes) if (!matched.has(name) && test(run)) matched.add(name);

      for (const e of run.evidence)
        if (Evidence.$is("Minted")(e))
          minted.set(
            e.operation,
            (minted.get(e.operation) ?? new Set()).add(Formatter.formatJson(e.key)),
          );

      return [];
    },
  };

  const reached = () => ({
    matched,
    keys: Math.max(0, ...[...minted.values()].map((k) => k.size)),
  });

  return { property, reached };
};

/**
 * Whether a sweep's depths are whole: it reached depth 2 at least, reports every depth from 2 in
 * turn, each with new summaries, and either saturated (its last depth found none) or ran to `depth`.
 */
export const depthsHold = (
  sequences: Pick<Deep["sequences"], "depths" | "saturated" | "bounded">,
  depth: number,
) => {
  const reached = sequences.depths.map((d) => d.depth);
  const last = sequences.depths.at(-1)?.summaries ?? 0;

  return (
    reached.length > 0 &&
    reached.every((d, n) => d === n + 2) &&
    sequences.depths.slice(0, -1).every((d) => d.summaries > 0) &&
    (Option.isSome(sequences.saturated) ? last === 0 : sequences.bounded === depth && last > 0)
  );
};

// The deep sweep of one fixture, run once for every row of its shard.
const deepOf = (samples: Samples, depth: number) => {
  const { property, reached } = reaching(samples);
  const swept = pairSweep(samples, { properties: [...rules, property], seeds, stopAt: [], depth });

  return { sequences: swept.sequences, reached: reached() };
};

type Deep = ReturnType<typeof deepOf>;

// The rows a fixture's probes add, by fixture.
const PROBE_ROWS: ReadonlyMap<
  string,
  ReadonlyArray<readonly [title: string, probe: string]>
> = new Map([
  [
    "transfers",
    [
      [
        "Actors R21: transfers' sweep reaches an actor forgotten while a call or a batch is held",
        "forget with a hold out",
      ],
      [
        "Runtime life L5: transfers' sweep reaches two sends to one actor while the first's answer is held",
        "sends while held",
      ],
    ],
  ],
  [
    "session",
    [
      [
        "Runtime life S6: session's sweep reaches a consumer and its provider disposed child first, from its samples' wiring",
        "child first",
      ],
      [
        "Runtime life S6: session's sweep reaches a consumer and its provider disposed parent first, from its samples' wiring",
        "parent first",
      ],
    ],
  ],
  [
    "wizard-quotes",
    [
      [
        "Changes I1 (the instances table): the wizard's quote sweep reaches a host whose first publication already shows its children",
        "host starts with children",
      ],
    ],
  ],
]);

const VERBS = [
  "ensure",
  "send",
  "capture",
  "dispose",
  "forget",
  "reload",
  "newer release's write",
] as const;

// Transfers' own rows: every verb crossed, the two-witness check run, the key bound, and the
// restores.
const transfersRows = (deep: () => Deep) => {
  it("Records R13: transfers' sweep crosses every lifecycle verb: ensure, send, capture, dispose, forget, reload and a newer release's write", () => {
    expect(VERBS.filter((v) => !deep().sequences.verbs.includes(v))).toEqual([]);
  });

  it("Records R13 (whole-state summary): a second path to a known summary is extended one step beside the first, and no field of the two differs", () => {
    expect(deep().sequences.witnessed).toBeGreaterThan(0);
    expect(deep().sequences.mismatches).toEqual([]);
  });

  it("Records R13 (key bound): the report's keys per operation equal the most keys the sweep minted Attempts under for one operation, at most two", () => {
    const stated = /with (\d+) keys? per operation/u.exec(deep().sequences.report)?.[1];

    expect(
      /(saturated at depth \d+|bounded to depth \d+) over \d+ words/u.test(deep().sequences.report),
    ).toBe(true);
    expect(Number(stated)).toBe(deep().reached.keys);
    expect(deep().reached.keys <= 2).toBe(true);
  });

  it("Records I20 (restore): after a reload under any fault, the boot restores a committed cut", () => {
    expect(deep().sequences.restores).toEqual([]);
  });

  it("Stories R16: a sequence that breaks a rule prints as a Story of the fixture's own setup, its steps written out, with the rule's breaches", () => {
    const pair = pairOf("transfers");

    const deepRule = {
      rule: "Probe R1",
      broken: (run: StoryRun) =>
        run.steps.length >= 3
          ? [
              {
                rule: "Probe R1",
                step: 0,
                tab: { name: "main", open: 1 },
                at: "run",
                evidence: [],
                summary: "Probe R1: three steps",
              },
            ]
          : [],
    };

    const failures =
      pair === undefined
        ? []
        : pairSweep(pair.samples, { properties: [deepRule], seeds, stopAt: [], depth: 3 }).sequences
            .failures;

    const story = failures[0]?.story ?? "";

    expect(story).toContain(pair?.samples.setup ?? "no setup");
    expect(
      story.split("\n").filter((line) => /^\s+\.\w+\(/u.test(line)).length,
    ).toBeGreaterThanOrEqual(3);
    expect(failures[0]?.breaches).toContain("Probe R1: three steps");
  });
};

/**
 * Declares the stress tier's sequence rows of shard `shard`: each of its fixtures swept to its
 * depth once, every sequence judged by the run rules, and the probe rows its fixture holds.
 */
export const deepShard = (fixture: string) => {
  it(`Records R13: ${fixture} is a pairs entry of its manifest with a stress depth`, () => {
    expect(DEEP.filter(([id]) => id === fixture && pairOf(id) !== undefined)).toHaveLength(1);
  });

  for (const [id, depth] of DEEP.filter(([d]) => d === fixture)) {
    const pair = pairOf(id);

    if (pair !== undefined) {
      const { samples } = pair;
      let memo = Option.none<Deep>();

      const deep = () =>
        Option.getOrElse(memo, () => {
          const made = deepOf(samples, depth);
          memo = Option.some(made);

          return made;
        });

      it(
        `Records R13, I4, I20: ${id}'s sweep reports each depth from 2 to ${String(depth)} with its distinct summaries, saturates or is bounded to depth ${String(depth)}, and no sequence breaks a rule`,
        () => {
          const { sequences } = deep();

          expect(depthsHold(sequences, depth)).toBe(true);
          expect(sequenceFindings(sequences)).toEqual([]);
        },
        LIMITS.sequenceCap,
      );

      if (id === "transfers") transfersRows(deep);

      for (const [title, probe] of PROBE_ROWS.get(id) ?? [])
        it(title, () => {
          expect(deep().reached.matched.has(probe)).toBe(true);
        });
    }
  }
};

/**
 * Declares each pairs entry's depth-2 row: its sweep to depth 2 reports that depth with its
 * distinct summaries (Records R13).
 */
export const depthTwoRows = (pairs: ReadonlyArray<{ readonly samples: Samples }>) => {
  for (const { samples } of pairs)
    it(
      `Records R13: ${samples.id}'s default sweep reports depth 2 with its distinct summaries`,
      () => {
        const result = pairSweep(samples, { properties: rules, seeds, stopAt: [], depth: 2 });

        const depths: ReadonlyArray<{ readonly depth: number; readonly summaries: number }> =
          result.sequences.depths;

        expect(depths.map((d) => d.depth)).toEqual([2]);
        expect(depths[0]?.summaries ?? 0).toBeGreaterThan(0);
      },
      LIMITS.pairSweep,
    );
};
