import { Data } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { EvidenceOf } from "../../src/host/inspect.ts";
import { Evidence } from "../../src/host/internals.ts";
import { emitBreaches } from "./emits.ts";

// The emit run rule's own wrong endings (Changes R19, I5), on hand-written evidence: it must pass
// the right order and catch each wrong one, so a run it passes is not passed by an empty rule.

const palette = { machine: "Palette/Palette", name: "p" };

const menu = { machine: "Palette/Menu", name: "m" };

const PartCauseEnum = Data.taggedEnum<EvidenceOf<"Turn">["parts"][number]["cause"]>();

const part = (address: string, emits: ReadonlyArray<string>) => ({
  at: "",
  node: "root",
  target: "self",
  address,
  cause: PartCauseEnum.Source(),
  emits,
});

const turn = (actor: typeof palette, ...emits: ReadonlyArray<readonly [string, string]>) =>
  Evidence.Turn({
    actor,
    event: "Go",
    from: "OPEN",
    to: "OPEN",
    parts: [
      part(
        "",
        emits.filter(([a]) => a === "").map(([, n]) => n),
      ),
      ...[...new Set(emits.map(([a]) => a).filter((a) => a !== ""))].map((address) =>
        part(
          address,
          emits.filter(([a]) => a === address).map(([, n]) => n),
        ),
      ),
    ],
    steps: [],
    skipped: [],
    members: [],
  });

const published = (actor: typeof palette, why: EvidenceOf<"Published">["why"] = "Turn") =>
  Evidence.Published({ actor, incarnation: "i1", why, state: "OPEN", memory: {}, instances: [] });

const told = (actor: typeof palette, name: string, address = "") =>
  Evidence.Emitted({ actor, address, name, payload: {} });

describe("the emit run rule (Changes R19, I5)", () => {
  it("passes each turn's emits recorded after its publication, in walk order, actor by actor", () => {
    expect(
      emitBreaches({
        evidence: [
          turn(palette, ["", "A"], ["", "B"]),
          published(palette),
          told(palette, "A"),
          told(palette, "B"),
          turn(menu, ["c[1]", "C"]),
          published(menu),
          told(menu, "C", "c[1]"),
          published(palette, "Other"),
        ],
      }),
    ).toEqual([]);
  });

  it("breaks when a turn names an emit and nothing is recorded", () => {
    expect(emitBreaches({ evidence: [turn(palette, ["", "A"]), published(palette)] })).toEqual([
      "Palette/Palette/p lost :A",
    ]);
  });

  it("breaks on an emit no turn named: a refused turn's, or a replay", () => {
    expect(
      emitBreaches({ evidence: [published(palette, "Begin"), told(palette, "A")] }),
    ).toHaveLength(1);
  });

  it("breaks on an emit recorded before its turn's publication", () => {
    expect(
      emitBreaches({
        evidence: [turn(palette, ["", "A"]), told(palette, "A"), published(palette)],
      }),
    ).not.toEqual([]);
  });

  it("breaks on emits out of walk order, and on another address", () => {
    expect(
      emitBreaches({
        evidence: [
          turn(palette, ["", "A"], ["", "B"]),
          published(palette),
          told(palette, "B"),
          told(palette, "A"),
        ],
      }),
    ).not.toEqual([]);
    expect(
      emitBreaches({
        evidence: [turn(palette, ["c[1]", "A"]), published(palette), told(palette, "A", "c[2]")],
      }),
    ).not.toEqual([]);
  });

  it("breaks on an emit credited to an earlier turn across a later one", () => {
    expect(
      emitBreaches({
        evidence: [
          turn(palette, ["", "A"]),
          published(palette),
          told(palette, "A"),
          turn(palette),
          published(palette),
          told(palette, "A"),
        ],
      }),
    ).not.toEqual([]);
  });
});
