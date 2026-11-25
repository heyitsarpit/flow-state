import { Formatter, Option } from "effect";
import { expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { pairSweep, type Samples, type StoryRun } from "../../src/host/testing/index.ts";
import { LIMITS } from "../limits.ts";
import { rules } from "../rules/rules.ts";
import { sequenceFindings } from "./pairs.ts";
import {
  archiveAfterClose,
  disposedInOrder,
  forgetWithHoldOut,
  hostStartsWithChildren,
  seeds,
  sendsWhileHeld,
  twoArchivesOut,
} from "./sweep-probes.ts";

// The stress tier's depth per fixture and its shard. Depth 5 where the sequences to depth 3 took at
// most 3 s alone (bench tooling.sequences.<id>.depth-3; each depth costs about 7 to 10 times the
// last, so depth 5 stays under the 10-minute cap); depth 4 where they took longer; session, 58.6 s
// at depth 3, is bounded to depth 3. The shards hold about the same time each.
const DEEP: ReadonlyArray<readonly [id: string, depth: number, shard: number]> = [
  ["auth-session", 5, 0],
  ["draft-document", 5, 0],
  ["session", 3, 0],
  ["transfers", 5, 1],
  ["number-input", 5, 1],
  ["lanes", 4, 1],
  ["search-filters", 5, 1],
  ["cells", 5, 2],
  ["home-rooms", 4, 2],
  ["kanban-toaster", 4, 2],
  ["bank-reminders", 5, 2],
  ["auth-devices", 5, 3],
  ["shop-checkout-sends", 4, 3],
  ["home-probes", 4, 3],
  ["kanban-board", 4, 3],
  ["home-trips", 5, 4],
  ["draft-sections", 5, 4],
  ["wizard-quotes", 5, 4],
  ["chat-composer", 4, 4],
  ["shop", 5, 5],
  ["shop-store", 4, 5],
  ["palette", 5, 5],
  ["home-hub", 4, 5],
  ["bank-orders", 5, 6],
  ["transfers-step-up", 5, 6],
  ["auth-idle", 5, 6],
  ["transfers-deposits", 5, 6],
  ["bank-form", 5, 7],
  ["chat", 4, 7],
  ["shop-fragments", 4, 7],
  ["sign-in-reauth", 5, 7],
  ["wizard-booking", 5, 7],
];

const pairOf = (id: string) => manifests.flatMap((m) => m.pairs).find((p) => p.samples.id === id);

const PROBES: ReadonlyArray<
  readonly [name: string, probe: (samples: Samples) => (run: StoryRun) => boolean]
> = [
  ["forget with a hold out", () => forgetWithHoldOut],
  ["sends while held", () => sendsWhileHeld],
  ["child first", (samples) => disposedInOrder(samples, "child first")],
  ["parent first", (samples) => disposedInOrder(samples, "parent first")],
  ["two archives out", () => twoArchivesOut],
  ["archive after close", () => archiveAfterClose],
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
    breaches: (run: StoryRun) => {
      for (const [name, test] of probes) if (!matched.has(name) && test(run)) matched.add(name);

      for (const e of run.evidence)
        if (e._tag === "Minted")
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
      [
        "Runtime life S6: transfers' sweep reaches a consumer and its provider disposed child first",
        "child first",
      ],
      [
        "Runtime life S6: transfers' sweep reaches a consumer and its provider disposed parent first",
        "parent first",
      ],
    ],
  ],
  [
    "kanban-toaster",
    [
      [
        "UI rules over kanban: the toaster joins kanban's pairs, and the sweep reaches two cards archived while the first archive is held",
        "two archives out",
      ],
      [
        "UI rules over kanban: the sweep reaches a toast archived again after it was closed",
        "archive after close",
      ],
    ],
  ],
  [
    "wizard-booking",
    [
      [
        "Changes I1 (the instances table): wizard's sweep reaches a host whose first publication already shows its children",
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
      breaches: (run: StoryRun) => (run.steps.length >= 3 ? ["Probe R1: three steps"] : []),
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
export const deepShard = (shard: number) => {
  it(`Records R13: every fixture of shard ${String(shard)} is a pairs entry of its manifest`, () => {
    expect(DEEP.filter(([id, , s]) => s === shard && pairOf(id) === undefined)).toEqual([]);
  });

  for (const [id, depth] of DEEP.filter(([, , s]) => s === shard))
    for (const { samples } of Option.toArray(Option.fromUndefinedOr(pairOf(id)))) {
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
          const reached = sequences.depths.map((d) => d.depth);

          expect(reached).toEqual(Array.from({ length: reached.length }, (_, n) => n + 2));
          expect(sequences.depths.every((d) => d.summaries > 0)).toBe(true);
          expect(Option.isSome(sequences.saturated) || sequences.bounded === depth).toBe(true);
          expect(sequenceFindings(sequences)).toEqual([]);
        },
        LIMITS.sequenceSweep,
      );

      if (id === "transfers") transfersRows(deep);

      for (const [title, probe] of PROBE_ROWS.get(id) ?? [])
        it(title, () => {
          expect(deep().reached.matched.has(probe)).toBe(true);
        });
    }
};
