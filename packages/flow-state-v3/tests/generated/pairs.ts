import { expect, it } from "vite-plus/test";
import { manifests, type Reach } from "../../fixtures/index.ts";
import { Evidence, CellOutcome } from "../../src/host/internals.ts";
import {
  FAULTS,
  generate,
  PHASES,
  pairSweep,
  type Samples,
  type Sequences,
} from "../../src/host/testing/index.ts";
import { rules } from "../rules/rules.ts";
import { LIMITS } from "../limits.ts";

type PhaseTag = (typeof PHASES)[number];

const ON_WIRE = new Set<PhaseTag>(["OnWire", "Cancelling"]);

const PERSISTED_PHASES = new Set<PhaseTag>(["Acknowledging", "Recapturing", "Withdrawing"]);

type Cell = { readonly r: Reach; readonly phase: PhaseTag; readonly fault: string };

// The lifecycle rules that forbid a cell, each with why, in the order they are read.
const FORBIDDEN: ReadonlyArray<readonly [(c: Cell) => boolean, string]> = [
  [({ r }) => !r.writes, "the fixture has no write operation"],
  [
    ({ phase }) => phase === "Unsent" || phase === "Resending",
    "the turn's end invokes the head in the step that enters the phase (WriteLanes model, invoked)",
  ],
  [
    ({ phase }) => phase === "Cancelling",
    "a cancel's ending is queued when the call's fiber exits (WriteLanes R14), and a fake's interrupted call exits at once, before the cancelling Story step ends",
  ],
  [
    ({ r, phase }) => !r.persisted && PERSISTED_PHASES.has(phase),
    "a local identity is never acknowledged and has no lane record (WriteAhead R13, R15)",
  ],
  [
    ({ r, phase }) => phase === "Withdrawing" && !r.cancelsAcknowledging,
    "no cancel withdraws a head while it is Acknowledging (the fixture's machine; a release on leave lets it go, WriteLanes R16)",
  ],
  [
    ({ r, phase }) => phase === "Recapturing" && !r.resends,
    "no write of the samples is sent again, by a retry or a capture's resend",
  ],
  [
    ({ r, phase }) => phase === "Held" && !r.retainsUnknown,
    "an unknown ending keeps no Held lane (WriteLanes I5)",
  ],
  [
    ({ phase, fault }) => fault === "lost answer" && !ON_WIRE.has(phase),
    "no call is on the wire in this phase",
  ],
];

// Whether only the drive's seed decides if a cell's fault fires: a local identity writes nothing
// (WriteAhead R15), so a storage refusal meets its lane only when another identity happens to save
// while it is out, or when it refuses the Runtime disposal's own write, which ends the disposal and
// every lane with it (Actors I43). Such a cell may stay unreached; reached, the rules judge it.
const seedDecides = (r: Reach, fault: string) => fault === "storage refusal" && !r.persisted;

// Why a cell cannot be reached, from the lifecycle rules, or none when it can.
const whyUnreachable = (r: Reach, phase: PhaseTag, fault: string) =>
  FORBIDDEN.find(([forbids]) => forbids({ r, phase, fault }))?.[1] ?? "";

// The seeds a drive takes. The usual tier stops once every reachable phase is found, and a
// reachable phase still unfound at its cap fails the sweep. The stress tier drives every one of its
// seeds, past the reachable phases, to probe for a forbidden one: 200, which find every fixture's
// reachable phases (by seed 82 at most), but for the three that need more and keep 1,200: shop-store
// first reaches Recapturing at seed 362, shop-checkout-sends past seed 200, and auth-session
// Recapturing at 1,188, since a capture is issued behind held batches (Host I8).
const seedsUpTo = (count: number) => Array.from({ length: count }, (_, n) => n + 1);

const USUAL_SEEDS = seedsUpTo(1200);

const STRESS_SEEDS = seedsUpTo(200);

const STRESS_SEEDS_OF = new Map([
  ["shop-store", USUAL_SEEDS],
  ["shop-checkout-sends", USUAL_SEEDS],
  ["auth-session", USUAL_SEEDS],
]);

// How deep the usual tier crosses a persisted fixture's lifecycle words: depth 3 where the
// sequences to depth 3 took at most 3 s alone (bench tooling.sequences.<id>.depth-3, so the test
// stays within LIMITS.pairSweep with its cells), else depth 2. Measured: transfers 2.6 s,
// auth-session 2.7 s, cells 2.3 s; chat-composer 4.3 s, session 58.6 s stay at depth 2.
const USUAL_DEPTH_THREE: ReadonlySet<string> = new Set([
  "cells",
  "palette",
  "draft-document",
  "draft-sections",
  "home-trips",
  "number-input",
  "shop",
  "search-filters",
  "auth-session",
  "auth-devices",
  "auth-idle",
  "sign-in-reauth",
  "transfers",
  "bank-form",
  "bank-orders",
  "bank-reminders",
  "transfers-deposits",
  "transfers-step-up",
  "wizard-booking",
  "wizard-quotes",
]);

const usualDepth = (id: string) => (USUAL_DEPTH_THREE.has(id) ? 3 : 2);

// The phases a write of the fixture can stand in: those some fault is not forbidden in.
const reachablePhases = (reachable: Reach) =>
  PHASES.filter((phase) => FAULTS.some((fault) => whyUnreachable(reachable, phase, fault) === ""));

/**
 * The pair sweep's check for one samples set: every reached cell keeps every run rule, and the
 * cells left unreached are exactly those the lifecycle rules forbid, each named with why. The usual
 * tier drives seeds until every reachable phase is found; the stress tier drives all of its seeds,
 * so a forbidden phase a late seed would open is probed too.
 */
export const sweepChecks = (samples: Samples, reachable: Reach, tier: "usual" | "stress") => () => {
  const { cells, sequences } = pairSweep(samples, {
    properties: rules,
    seeds: tier === "usual" ? USUAL_SEEDS : (STRESS_SEEDS_OF.get(samples.id) ?? STRESS_SEEDS),
    stopAt: tier === "usual" ? reachablePhases(reachable) : PHASES,
    depth: tier === "usual" && reachable.persisted ? usualDepth(samples.id) : 0,
  });

  const expected = PHASES.flatMap((phase) =>
    FAULTS.flatMap((fault) => {
      const why = whyUnreachable(reachable, phase, fault);

      return why === "" ? [] : [`${phase} × ${fault}: ${why}`];
    }),
  );

  const unreached = cells.flatMap((c) =>
    CellOutcome.$is("Unreached")(c.outcome) &&
    !(seedDecides(reachable, c.fault) && whyUnreachable(reachable, c.phase, c.fault) === "")
      ? [`${c.phase} × ${c.fault}: ${whyUnreachable(reachable, c.phase, c.fault) || c.outcome.why}`]
      : [],
  );

  const broken = cells.flatMap((c) =>
    CellOutcome.$is("Reached")(c.outcome) && c.outcome.breaches.length > 0
      ? [`${c.phase} × ${c.fault}:\n${c.outcome.breaches.join("\n")}\n${c.outcome.story}`]
      : [],
  );

  const drive = generate(samples, { drawing: "drive", seed: 1 });

  expect(drive.run.evidence.some((e) => Evidence.$is("Turn")(e))).toBe(true);
  expect(cells).toHaveLength(PHASES.length * FAULTS.length);
  expect(broken).toEqual([]);
  expect(unreached).toEqual(expected);
  expect(sequenceFindings(sequences)).toEqual([]);
};

/**
 * What a sweep's sequences found wrong: each sequence that broke a rule, printed as a Story with
 * its breaches, each two paths to one summary that one more word tells apart, and each restore
 * that brought back no committed cut.
 */
export const sequenceFindings = (sequences: Sequences) => [
  ...sequences.failures.map((f) => `${f.breaches.join("\n")}\n${f.story}`),
  ...sequences.mismatches,
  ...sequences.restores,
];

const sweeps = (samples: Samples, reachable: Reach, tier: "usual" | "stress") =>
  it(
    `${samples.id}: every reachable (phase, fault) cell keeps every run rule, and the unreachable ones are named`,
    sweepChecks(samples, reachable, tier),
    LIMITS.pairSweep,
  );

/**
 * The pair sweeps of every manifest, split into `of` shards by position so each shard's file runs
 * beside the others; declares the sweeps of shard `shard` in a tier.
 */
export const sweepShard = (tier: "usual" | "stress", shard: number, of: number) => {
  for (const [n, { samples, reach }] of manifests.flatMap((m) => m.pairs).entries())
    if (n % of === shard) sweeps(samples, reach, tier);
};
