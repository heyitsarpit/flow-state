import { Formatter } from "effect";
import { Evidence, PartCause, StepShown } from "../../src/host/internals.ts";
import type { EvidenceOf } from "../../src/host/inspect.ts";
import type { Rule } from "../../src/host/testing/index.ts";
import { makeRule } from "./broken.ts";

// The instance run rules (Changes T4, the oracle apart from any model), checked after every step of
// every fragment Story. They read a `Published` record's `instances` (each instance's address, id
// and status) and a `Turn` record's `steps` (Start, End with its cause, Freeze, Thaw, in the order
// applied), with each part's `cause` and `address`. An address is the slots from the root,
// `/`-joined, a copy's key in brackets: `probes[t1]`, `composer/uploads[photo]`, `CHALLENGE`.

/**
 * What a fixture's declarations want of one actor, written from the Changes wanted table, never
 * from the runtime: the addresses that must be Live and those that may be Frozen, for a published
 * state and memory; and how many callbacks each address's `whenAbandoned` lists.
 */
export type Oracle = {
  readonly wanted: (
    state: string,
    memory: EvidenceOf<"Published">["memory"],
  ) => { readonly live: ReadonlyArray<string>; readonly frozen: ReadonlyArray<string> };
  readonly callbacks: (address: string) => number;
};

type Published = EvidenceOf<"Published">;

type Turn = EvidenceOf<"Turn">;

type Records = ReadonlyArray<Evidence>;

const published = (evidence: Records) =>
  evidence.flatMap((e) => (Evidence.$is("Published")(e) ? [e] : []));

const turns = (evidence: Records) => evidence.flatMap((e) => (Evidence.$is("Turn")(e) ? [e] : []));

const hostOf = (address: string) => address.split("/").slice(0, -1).join("/");

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((x, n) => x === b[n]);

const actorText = (e: Published | Turn) => `${e.actor.machine}/${e.actor.name}`;

const TOLD = new Set(["Left", "KeyGone", "Reset"]);

const liveOf = (p: Published) =>
  p.instances.filter((i) => i.status === "Live").map((i) => i.address);

// Changes I1: the published instances are the Live ones the oracle wants.
const wantedBreaches = (oracles: Readonly<Record<string, Oracle>>) => (evidence: Records) =>
  published(evidence).flatMap((p) => {
    const oracle = oracles[p.actor.machine];

    if (oracle === undefined) return [];

    const want = oracle.wanted(p.state, p.memory);
    const live = liveOf(p).toSorted();
    const frozen = p.instances.filter((i) => i.status === "Frozen").map((i) => i.address);
    const extra = frozen.filter((a) => !want.frozen.includes(a));

    if (sameList(live, [...want.live].toSorted()) && extra.length === 0) return [];

    return [
      `Changes I1: ${p.actor.name} at ${p.state} shows ${Formatter.format({ live, frozen })}`,
    ];
  });

// Changes I2: every instance's host is present, and a Live one's host is Live.
const hostBreaches = (evidence: Records) =>
  published(evidence).flatMap((p) => {
    const at = new Map(p.instances.map((i) => [i.address, i.status]));

    return p.instances.flatMap((i) => {
      const host = hostOf(i.address);
      const hostStatus = host === "" ? "Live" : at.get(host);

      if (hostStatus !== undefined && !(i.status === "Live" && hostStatus === "Frozen")) return [];

      return [
        `Changes I2: ${p.actor.name}'s ${i.address} is ${i.status} under ${host || "the root"} (${String(hostStatus)})`,
      ];
    });
  });

// Changes I3: an id is shown at one place and not kept across an End and a Start, within one
// incarnation (ids are minted per world, so a reload mints them again).
const idBreaches = (evidence: Records) => {
  const placeOf = new Map<string, string>();
  const idAt = new Map<string, string>();
  const ended = new Set<string>();

  return evidence.flatMap((e) => {
    if (Evidence.$is("Turn")(e)) {
      for (const s of e.steps)
        if (StepShown.$is("End")(s)) ended.add(`${actorText(e)}@${s.address}`);

      return [];
    }

    if (!Evidence.$is("Published")(e)) return [];

    return e.instances.flatMap((i) => {
      const actor = actorText(e);
      const who = `${actor}#${e.incarnation}`;
      const place = placeOf.get(`${who}:${i.id}`);
      const before = idAt.get(`${who}@${i.address}`);
      const kept = ended.has(`${actor}@${i.address}`) && before === i.id;

      placeOf.set(`${who}:${i.id}`, i.address);
      idAt.set(`${who}@${i.address}`, i.id);
      ended.delete(`${actor}@${i.address}`);

      return (place !== undefined && place !== i.address) || kept
        ? [`Changes I3: id ${i.id} of ${e.actor.name} at ${i.address} reused`]
        : [];
    });
  });
};

// Changes I8: an End by Left, KeyGone or Reset runs one Abandoned part per listed callback.
const abandonedBreaches = (oracles: Readonly<Record<string, Oracle>>) => (evidence: Records) =>
  turns(evidence).flatMap((t) => {
    const oracle = oracles[t.actor.machine];

    const abandoned = t.parts.flatMap((p) =>
      PartCause.$is("Abandoned")(p.cause) ? [p.cause.of] : [],
    );

    const ends = t.steps.flatMap((s) => (StepShown.$is("End")(s) ? [s] : []));

    const owed = ends.flatMap((s) =>
      TOLD.has(s.cause)
        ? Array.from({ length: oracle?.callbacks(s.address) ?? 0 }, () => s.address)
        : [],
    );

    if (sameList(abandoned.toSorted(), owed.toSorted())) return [];

    return [
      `Changes I8: ${t.actor.name}'s turn ends ${Formatter.format(ends)} with Abandoned parts for ${Formatter.format(abandoned)}`,
    ];
  });

// Changes I10: every part but an Abandoned one runs at the root or a scope live before its turn or
// started in it.
const scopeBreaches = (evidence: Records) => {
  const lastLive = new Map<string, ReadonlyArray<string>>();

  return evidence.flatMap((e) => {
    if (Evidence.$is("Published")(e)) {
      lastLive.set(actorText(e), liveOf(e));

      return [];
    }

    if (!Evidence.$is("Turn")(e)) return [];

    const live = lastLive.get(actorText(e)) ?? [];
    const started = e.steps.flatMap((s) => (StepShown.$is("Start")(s) ? [s.address] : []));

    return e.parts.flatMap((p) =>
      PartCause.$is("Abandoned")(p.cause) ||
      p.address === "" ||
      live.includes(p.address) ||
      started.includes(p.address)
        ? []
        : [`Changes I10: ${e.actor.name}'s part at ${p.address} runs on no live scope`],
    );
  });
};

// Changes I11: no End after the turn's stable round began.
const roundBreaches = (evidence: Records) =>
  turns(evidence).flatMap((t) => {
    const stable = t.steps.findIndex((s) => StepShown.$is("Freeze")(s) || StepShown.$is("Thaw")(s));

    const lateEnd = stable >= 0 && t.steps.slice(stable).some((s) => StepShown.$is("End")(s));

    return lateEnd
      ? [`Changes I11: ${t.actor.name}'s turn ends an instance after its stable round`]
      : [];
  });

const checks = (oracles: Readonly<Record<string, Oracle>>) => [
  {
    rule: "Changes I1: the published instances are exactly the Live ones the facts want; a Frozen one only where wanted",
    breaches: wantedBreaches(oracles),
  },
  {
    rule: "Changes I2: every instance's host is present; a Live instance's host is Live; a Frozen one's descendants are Frozen",
    breaches: hostBreaches,
  },
  {
    rule: "Changes I3: an instance id is minted once: never shown at two places, never kept across an End and a Start",
    breaches: idBreaches,
  },
  {
    rule: "Changes I8: an End by Left, KeyGone or Reset runs one Abandoned part per listed callback, in its turn; no other End and no other change runs one",
    breaches: abandonedBreaches(oracles),
  },
  {
    rule: "Changes I10: every part but an Abandoned one runs at the root or an instance Live before its turn or started at its W0",
    breaches: scopeBreaches,
  },
  {
    rule: "Changes I11: a turn's steps end in one stable round: no End after its Starts, Freezes and Thaws",
    breaches: roundBreaches,
  },
];

/**
 * Every instance rule's breaches in a run's evidence, for actors whose machine the oracles name.
 */
export const instanceBreaches = (oracles: Readonly<Record<string, Oracle>>, evidence: Records) =>
  checks(oracles).flatMap((c) => c.breaches(evidence));

/**
 * The instance rules as run rules, for actors whose machine the oracles name.
 */
// RETURN_TYPE: the run rules' contract, which `played` and the sweeps read.
export const instanceRules = (oracles: Readonly<Record<string, Oracle>>): ReadonlyArray<Rule> =>
  checks(oracles).map((c) => makeRule(c.rule, (run) => c.breaches(run.evidence)));
