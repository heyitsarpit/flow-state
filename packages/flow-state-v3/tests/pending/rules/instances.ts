import type { StoryRun } from "../../../src/host/testing/index.ts";
import type { Rule } from "../../rules/rules.ts";

// The instance run rules (Changes T4, the oracle apart from any model), checked after every step of
// every fragment Story. They read two evidence fields the build adds: a `Published` record's
// `instances` (each instance's address, id and status) and a `Turn` record's `steps` (Start, End
// with its cause, Freeze, Thaw, in the order applied), with each part's `cause` and `address`. An
// address is the slots from the root, `/`-joined, a copy's key in brackets: `probes[t1]`,
// `composer/uploads[photo]`, `CHALLENGE`.

/**
 * One published instance.
 */
export type Placed = {
  readonly address: string;
  readonly id: string;
  readonly status: "Live" | "Frozen";
};

/**
 * One instance step of a turn.
 */
export type Step = {
  readonly _tag: "Start" | "End" | "Freeze" | "Thaw";
  readonly address: string;
  readonly cause?: string;
};

/**
 * One part of a turn, as the build records it.
 */
export type PartOf = {
  readonly address: string;
  readonly cause: { readonly _tag: string; readonly of?: string };
};

/**
 * What a fixture's declarations want of one actor, written from the Changes wanted table, never
 * from the runtime: the addresses that must be Live and those that may be Frozen, for a published
 * state and memory; and how many callbacks each address's `whenAbandoned` lists.
 */
export type Oracle = {
  readonly wanted: (
    state: string,
    memory: Readonly<Record<string, unknown>>,
  ) => { readonly live: ReadonlyArray<string>; readonly frozen: ReadonlyArray<string> };
  readonly callbacks: (address: string) => number;
};

type Published = {
  readonly _tag: "Published";
  readonly incarnation: string;
  readonly actor: { readonly machine: string; readonly name: string };
  readonly state: string;
  readonly memory: Readonly<Record<string, unknown>>;
  readonly instances: ReadonlyArray<Placed>;
};

type TurnRecord = {
  readonly _tag: "Turn";
  readonly actor: { readonly machine: string; readonly name: string };
  readonly parts: ReadonlyArray<PartOf>;
  readonly steps: ReadonlyArray<Step>;
};

const published = (run: StoryRun) =>
  run.evidence.flatMap((e) => (e._tag === "Published" ? [e as unknown as Published] : []));

const turns = (run: StoryRun) =>
  run.evidence.flatMap((e) => (e._tag === "Turn" ? [e as unknown as TurnRecord] : []));

const hostOf = (address: string) => address.split("/").slice(0, -1).join("/");

const TOLD = new Set(["Left", "KeyGone", "Reset"]);

/**
 * The instance rules for actors whose machine the oracles name.
 */
export const instanceRules = (oracles: Readonly<Record<string, Oracle>>): ReadonlyArray<Rule> => [
  {
    rule: "Changes I1: the published instances are exactly the Live ones the facts want; a Frozen one only where wanted",
    breaches: (run) =>
      published(run).flatMap((p) => {
        const oracle = oracles[p.actor.machine];

        if (oracle === undefined) return [];
        const want = oracle.wanted(p.state, p.memory);
        const live = p.instances
          .filter((i) => i.status === "Live")
          .map((i) => i.address)
          .toSorted();
        const frozen = p.instances.filter((i) => i.status === "Frozen").map((i) => i.address);
        const extra = frozen.filter((a) => !want.frozen.includes(a));

        return JSON.stringify(live) === JSON.stringify([...want.live].toSorted()) &&
          extra.length === 0
          ? []
          : [`Changes I1: ${p.actor.name} at ${p.state} shows ${JSON.stringify({ live, frozen })}`];
      }),
  },
  {
    rule: "Changes I2: every instance's host is present; a Live instance's host is Live; a Frozen one's descendants are Frozen",
    breaches: (run) =>
      published(run).flatMap((p) => {
        const at = new Map(p.instances.map((i) => [i.address, i.status]));

        return p.instances.flatMap((i) => {
          const host = hostOf(i.address);
          const hostStatus = host === "" ? "Live" : at.get(host);

          return hostStatus === undefined || (i.status === "Live" && hostStatus === "Frozen")
            ? [
                `Changes I2: ${p.actor.name}'s ${i.address} is ${i.status} under ${host || "the root"} (${String(hostStatus)})`,
              ]
            : [];
        });
      }),
  },
  {
    rule: "Changes I3: an instance id is minted once: never shown at two places, never kept across an End and a Start",
    breaches: (run) => {
      const placeOf = new Map<string, string>();
      const idAt = new Map<string, string>();
      const ended = new Set<string>();

      return run.evidence.flatMap((e) => {
        if (e._tag === "Turn") {
          const t = e as unknown as TurnRecord;

          for (const s of t.steps)
            if (s._tag === "End") ended.add(`${t.actor.machine}/${t.actor.name}@${s.address}`);

          return [];
        }
        if (e._tag !== "Published") return [];
        const p = e as unknown as Published;

        return p.instances.flatMap((i) => {
          // Ids are minted per world: a reload mints them again, so one incarnation is judged.
          const actor = `${p.actor.machine}/${p.actor.name}`;
          const who = `${actor}#${p.incarnation}`;
          const place = placeOf.get(`${who}:${i.id}`);
          const before = idAt.get(`${who}@${i.address}`);
          const kept = ended.has(`${actor}@${i.address}`) && before === i.id;

          placeOf.set(`${who}:${i.id}`, i.address);
          idAt.set(`${who}@${i.address}`, i.id);
          ended.delete(`${actor}@${i.address}`);

          return (place !== undefined && place !== i.address) || kept
            ? [`Changes I3: id ${i.id} of ${p.actor.name} at ${i.address} reused`]
            : [];
        });
      });
    },
  },
  {
    rule: "Changes I8: an End by Left, KeyGone or Reset runs one Abandoned part per listed callback, in its turn; no other End and no other change runs one",
    breaches: (run) =>
      turns(run).flatMap((t) => {
        const oracle = oracles[t.actor.machine];
        const abandoned = t.parts
          .filter((p) => p.cause._tag === "Abandoned")
          .map((p) => p.cause.of ?? "");
        const ends = t.steps.filter((s) => s._tag === "End");
        const owed = ends.flatMap((s) =>
          TOLD.has(s.cause ?? "")
            ? Array.from({ length: oracle?.callbacks(s.address) ?? 0 }, () => s.address)
            : [],
        );

        return JSON.stringify(abandoned.toSorted()) === JSON.stringify(owed.toSorted())
          ? []
          : [
              `Changes I8: ${t.actor.name}'s turn ends ${JSON.stringify(ends)} with Abandoned parts for ${JSON.stringify(abandoned)}`,
            ];
      }),
  },
  {
    rule: "Changes I10: every part but an Abandoned one runs at the root or an instance Live before its turn or started at its W0",
    breaches: (run) => {
      const lastLive = new Map<string, ReadonlyArray<string>>();

      return run.evidence.flatMap((e) => {
        if (e._tag === "Published") {
          const p = e as unknown as Published;

          lastLive.set(
            `${p.actor.machine}/${p.actor.name}`,
            p.instances.filter((i) => i.status === "Live").map((i) => i.address),
          );

          return [];
        }
        if (e._tag !== "Turn") return [];
        const t = e as unknown as TurnRecord;
        const live = lastLive.get(`${t.actor.machine}/${t.actor.name}`) ?? [];
        const started = t.steps.filter((s) => s._tag === "Start").map((s) => s.address);

        return t.parts.flatMap((p) =>
          p.cause._tag === "Abandoned" ||
          p.address === "" ||
          live.includes(p.address) ||
          started.includes(p.address)
            ? []
            : [`Changes I10: ${t.actor.name}'s part at ${p.address} runs on no live scope`],
        );
      });
    },
  },
  {
    rule: "Changes I11: a turn's steps end in one stable round: no End after its Starts, Freezes and Thaws",
    breaches: (run) =>
      turns(run).flatMap((t) => {
        const stable = t.steps.findIndex((s) => s._tag === "Freeze" || s._tag === "Thaw");
        const lateEnd = stable >= 0 && t.steps.slice(stable).some((s) => s._tag === "End");

        return lateEnd
          ? [`Changes I11: ${t.actor.name}'s turn ends an instance after its stable round`]
          : [];
      }),
  },
];
