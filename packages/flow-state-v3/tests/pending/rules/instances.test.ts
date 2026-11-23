import { describe, expect, it } from "vite-plus/test";
import type { StoryRun } from "../../../src/host/testing/index.ts";
import { instanceRules, type Oracle } from "./instances.ts";

// The instance rules can fail: each breach the Changes Spec names (its T13 faults) is caught on a
// hand-written run, and the same run without the breach passes.

const actor = { machine: "Test/Host", name: "h" };

const oracle: Oracle = {
  wanted: (state, memory) => ({
    live:
      state === "OPEN" ? (memory["keys"] as ReadonlyArray<string>).map((k) => `items[${k}]`) : [],
    frozen:
      state === "OPEN" ? [] : (memory["keys"] as ReadonlyArray<string>).map((k) => `items[${k}]`),
  }),
  callbacks: (address) => (address.startsWith("items[") ? 1 : 0),
};

const runOf = (evidence: ReadonlyArray<object>) => ({ evidence }) as unknown as StoryRun;

const breaches = (evidence: ReadonlyArray<object>) =>
  instanceRules({ "Test/Host": oracle }).flatMap((r) => r.breaches(runOf(evidence)));

const published = (
  state: string,
  keys: ReadonlyArray<string>,
  ids: ReadonlyArray<string>,
  status = "Live",
) => ({
  _tag: "Published",
  actor,
  state,
  memory: { keys },
  instances: keys.map((k, n) => ({ address: `items[${k}]`, id: ids[n], status })),
});

const turn = (steps: ReadonlyArray<object>, abandoned: ReadonlyArray<string>) => ({
  _tag: "Turn",
  actor,
  steps,
  parts: [
    { address: "", cause: { _tag: "Source" } },
    ...abandoned.map((of) => ({ address: "", cause: { _tag: "Abandoned", of } })),
  ],
});

const end = (address: string, cause: string) => ({ _tag: "End", address, cause });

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
    for (const cause of ["ActorEnded", "HostEnded", "Dropped", "Exit"])
      expect(breaches([turn([end("items[a]", cause)], ["items[a]"])])).not.toEqual([]);
  });

  it("Changes I3, fault id-kept-on-reset: an id kept across an End and a Start at one place is caught", () => {
    expect(
      breaches([
        published("OPEN", ["a"], ["1"]),
        turn([end("items[a]", "Reset"), { _tag: "Start", address: "items[a]" }], ["items[a]"]),
        published("OPEN", ["a"], ["1"]),
      ]),
    ).not.toEqual([]);
  });

  it("Changes I1: a published Live set other than the wanted one is caught", () => {
    expect(
      breaches([
        published("OPEN", ["a"], ["1"]),
        { ...published("OPEN", ["a"], []), instances: [] },
      ]),
    ).not.toEqual([]);
  });

  it("Changes I2: a Live instance under a Frozen host is caught", () => {
    expect(
      breaches([
        {
          _tag: "Published",
          actor: { machine: "Other/M", name: "m" },
          state: "X",
          memory: {},
          instances: [
            { address: "a", id: "1", status: "Frozen" },
            { address: "a/b", id: "2", status: "Live" },
          ],
        },
      ]),
    ).not.toEqual([]);
  });
});
