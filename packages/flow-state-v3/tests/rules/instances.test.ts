import { Brand, Data } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { EvidenceOf } from "../../src/host/inspect.ts";
import { Evidence } from "../../src/host/internals.ts";
import { instanceBreaches, type Oracle } from "./instances.ts";

// The instance rules can fail: each breach the Changes Spec names (its T13 faults) is caught on a
// hand-written run, and the same run without the breach passes.

const actor = { machine: "Test/Host", name: "h" };

const keysIn = (memory: EvidenceOf<"Published">["memory"]) => {
  const keys = memory["keys"];

  return Array.isArray(keys) ? keys.map(String) : [];
};

const oracle: Oracle = {
  wanted: (state, memory) => ({
    live: state === "OPEN" ? keysIn(memory).map((k) => `items[${k}]`) : [],
    frozen: state === "OPEN" ? [] : keysIn(memory).map((k) => `items[${k}]`),
  }),
  callbacks: (address) => (address.startsWith("items[") ? 1 : 0),
};

const breaches = (evidence: ReadonlyArray<Evidence>) =>
  instanceBreaches({ "Test/Host": oracle }, evidence);

const published = (
  state: string,
  keys: ReadonlyArray<string>,
  ids: ReadonlyArray<string>,
  status: "Live" | "Frozen" = "Live",
) =>
  Evidence.Published({
    actor,
    incarnation: "i1",
    why: "Turn",
    state,
    memory: { keys },
    instances: keys.map((k, n) => ({ address: `items[${k}]`, id: ids[n] ?? "", status })),
  });

type Step = EvidenceOf<"Turn">["steps"][number];

const StepEnum = Data.taggedEnum<Step>();

type Cause = EvidenceOf<"Turn">["parts"][number]["cause"];

const CauseEnum = Data.taggedEnum<Cause>();

const addressOf = Brand.nominal<Extract<Cause, { readonly _tag: "Abandoned" }>["of"]>();

const part = (cause: Cause) => ({
  at: "",
  node: "root",
  target: "self",
  address: "",
  cause,
  emits: [],
});

const turn = (steps: ReadonlyArray<Step>, abandoned: ReadonlyArray<string>) =>
  Evidence.Turn({
    actor,
    event: "Go",
    from: "OPEN",
    to: "OPEN",
    steps,
    skipped: [],
    members: [],
    parts: [
      part(CauseEnum.Source()),
      ...abandoned.map((of) => part(CauseEnum.Abandoned({ of: addressOf(of) }))),
    ],
  });

// RETURN_TYPE: a step of any kind, as a turn's steps list holds it.
const end = (address: string, cause: Extract<Step, { readonly _tag: "End" }>["cause"]): Step =>
  StepEnum.End({ address, cause });

describe("the instance rules catch the Spec's faults (Changes T4, T13)", () => {
  it("a key that leaves, told once, passes", () => {
    expect(
      breaches([
        published("OPEN", ["a", "b"], ["1", "2"]),
        turn([end("items[a]", "KeyGone")], ["items[a]"]),
        published("OPEN", ["b"], ["2"]),
      ]),
    ).toEqual([]);
  });

  it("Changes I8: a whenAbandoned run twice is caught", () => {
    expect(breaches([turn([end("items[a]", "KeyGone")], ["items[a]", "items[a]"])])).not.toEqual(
      [],
    );
  });

  it("Changes I8, fault r0-ends-untold: an end owed a callback that runs none is caught", () => {
    expect(breaches([turn([end("items[a]", "Left")], [])])).not.toEqual([]);
  });

  it("Changes I8, faults abandoned-at-actor-end and abandoned-with-host: a callback at ActorEnded, HostEnded, Dropped or Exit is caught", () => {
    for (const cause of ["ActorEnded", "HostEnded", "Dropped", "Exit"] as const)
      expect(breaches([turn([end("items[a]", cause)], ["items[a]"])])).not.toEqual([]);
  });

  it("Changes I3, fault id-kept-on-reset: an id kept across an End and a Start at one place is caught", () => {
    expect(
      breaches([
        published("OPEN", ["a"], ["1"]),
        turn([end("items[a]", "Reset"), StepEnum.Start({ address: "items[a]" })], ["items[a]"]),
        published("OPEN", ["a"], ["1"]),
      ]),
    ).not.toEqual([]);
  });

  it("Changes I1: a published Live set other than the wanted one is caught", () => {
    const none = Evidence.Published({ ...published("OPEN", ["a"], ["1"]), instances: [] });

    expect(breaches([published("OPEN", ["a"], ["1"]), none])).not.toEqual([]);
  });

  it("Changes I2: a Live instance under a Frozen host is caught", () => {
    expect(
      breaches([
        Evidence.Published({
          actor: { machine: "Other/M", name: "m" },
          incarnation: "i1",
          why: "Turn",
          state: "X",
          memory: {},
          instances: [
            { address: "a", id: "1", status: "Frozen" },
            { address: "a/b", id: "2", status: "Live" },
          ],
        }),
      ]),
    ).not.toEqual([]);
  });
});
