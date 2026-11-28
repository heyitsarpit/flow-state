import { fileURLToPath } from "node:url";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { manifests } from "../../fixtures/index.ts";
import { switchedOn } from "../switches.ts";
import {
  alternativesOf,
  diagramsOf,
  edgesOf,
  factsOf,
  fixtureMachines,
  json,
  marked,
  mermaidOf,
  objectsWith,
  machinesOf,
  named,
  written,
} from "./output.ts";
import { walk } from "./projects/walk/app.ts";
import { cli } from "./run.ts";

// `flow graph` (CommandLine O1, Inspection O6): one edge per alternative, named by
// its place in the source so an edge and a turn's evidence share one name; every state, schedule
// and placement; markers the reachability and producer walk derives; Mermaid that a reader can
// render. Edges are read from the JSON document's objects by their fields, one by one, never as
// substrings of the whole output. Expected edges come from the definitions (each Compiled's
// alternatives) and from what Stories did (each turn part's place), never from graph's output.

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const walkRoot = fileURLToPath(new URL("./projects/walk", import.meta.url));
const at = (root: string) => ["--project-root", root];

const walkMachines = machinesOf(walk);

const graphData = async (root: string, operand: ReadonlyArray<string> = []) => {
  const ran = await json(["graph", ...operand, ...at(root)]);

  return Option.getOrElse(
    Option.map(ran.out, (d) => d.data),
    () => null,
  );
};

const key = (machine: unknown, place: unknown) => `${String(machine)} ${String(place)}`;

describe("one edge per alternative (CommandLine O1)", () => {
  it("CommandLine O1: every alternative and filling of every fixture machine is exactly one edge under its machine and place; a handler's edge names its state and event", async () => {
    const edges = edgesOf(await graphData(projectRoot));
    const ids = new Set(fixtureMachines.map(({ compiled }) => compiled.id));
    const ours = edges.filter((e) => ids.has(String(e["machine"])));

    const handlers = fixtureMachines.flatMap(({ compiled }) =>
      alternativesOf(compiled).map(({ event, from, alternative }) => ({
        place: key(compiled.id, alternative.at),
        line: `from ${from === "" ? "root" : from} on ${event}`,
      })),
    );

    const fillings = fixtureMachines.flatMap(({ compiled }) =>
      compiled.slots.flatMap((slot) =>
        [...slot.exits.values(), ...slot.callbacks.values()]
          .flat()
          .map((alternative) => key(compiled.id, alternative.at)),
      ),
    );

    const byPlace = new Map(ours.map((e) => [key(e["machine"], e["at"]), e]));

    expect(handlers.length > 0 && fillings.length > 0).toBe(true);
    expect(ours.map((e) => key(e["machine"], e["at"])).toSorted()).toEqual(
      [...handlers.map((h) => h.place), ...fillings].toSorted(),
    );
    expect(
      handlers.filter(({ place, line }) => {
        const edge = byPlace.get(place);

        return `from ${String(edge?.["from"])} on ${String(edge?.["event"])}` !== line;
      }),
    ).toEqual([]);
  });

  it("CommandLine O1: every alternative a fixture's Story took is an edge of the actor's machine or a fragment it places, and every emit it made is named on that edge", async () => {
    const edges = edgesOf(await graphData(projectRoot));
    const byPlace = new Map(edges.map((e) => [key(e["machine"], e["at"]), e]));

    const placed = new Map(
      fixtureMachines.map(({ compiled }) => [
        compiled.id,
        [compiled.id, ...compiled.slots.map((s) => s.fragment.id)],
      ]),
    );

    const runs = await Promise.all(
      manifests
        .flatMap((m) => {
          const stories = Object.values(m.stories);

          return switchedOn("FLOW_EVERY_STORY_CLI") ? stories : stories.slice(0, 1);
        })
        .map((story) => story.run()),
    );

    const missing = runs.flatMap((run) =>
      run.evidence.flatMap((e) =>
        Evidence.$is("Turn")(e)
          ? e.parts.flatMap((part) => {
              const owners = placed.get(e.actor.machine) ?? [e.actor.machine];

              const edge = owners
                .map((o) => byPlace.get(key(o, part.at)))
                .find((x) => x !== undefined);

              if (edge === undefined) return [`${e.actor.machine} ${part.at}`];

              return part.emits
                .filter((name) => !written(edge["emits"] ?? null).includes(name))
                .map((name) => `${e.actor.machine} ${part.at} emits ${name}`);
            })
          : [],
      ),
    );

    expect(
      runs.some((run) => run.evidence.some((e) => Evidence.$is("Turn")(e) && e.parts.length > 0)),
    ).toBe(true);
    expect([...new Set(missing)]).toEqual([]);
  });

  it("CommandLine O1: text puts each edge on its own line, under its machine, naming its place, its source state and its event, and no other edge's place", async () => {
    const [text, data] = await Promise.all([
      cli(["graph", ...at(projectRoot)]),
      graphData(projectRoot),
    ]);

    const lines = text.stdout.split("\n");
    const ids = [...new Set(fixtureMachines.map(({ compiled }) => compiled.id))];
    const edges = edgesOf(data);

    const placesOf = new Map(
      ids.map((id) => [id, edges.filter((e) => e["machine"] === id).map((e) => String(e["at"]))]),
    );

    // The machine a line belongs to: the one it names, else the last one a line above it names.
    const machineAt = (index: number) =>
      lines
        .slice(0, index + 1)
        .toReversed()
        .map((line) => ids.find((id) => named(line, id)))
        .find((id) => id !== undefined);

    const unmatched = edges.filter((e) => {
      const index = lines.findIndex(
        (l, i) =>
          named(l, String(e["at"])) &&
          l.includes(String(e["event"])) &&
          (e["from"] === "root" || named(l, String(e["from"]))) &&
          machineAt(i) === e["machine"],
      );

      const others = (placesOf.get(String(e["machine"])) ?? []).filter(
        (place) => place !== e["at"],
      );

      return index < 0 || others.some((place) => named(lines[index] ?? "", place));
    });

    expect(text.code).toBe(0);
    expect(edges.length > 0).toBe(true);
    expect(unmatched.map((e) => key(e["machine"], e["at"]))).toEqual([]);
  });

  it("CommandLine O1: every line of the text names a fact of a fixture machine (its id, a state, an event, a schedule, an operation or an edge's place): nothing else is printed", async () => {
    const text = await cli(["graph", ...at(projectRoot)]);

    const facts = fixtureMachines.flatMap(({ compiled }) => factsOf(compiled));

    expect(text.code).toBe(0);
    expect(
      text.stdout
        .split("\n")
        .filter((line) => line.trim() !== "")
        .filter((line) => !facts.some((fact) => named(line, fact))),
    ).toEqual([]);
  });
});

describe("what decides an edge, by hand from the fixtures (CommandLine O1)", () => {
  const edge = async (machine: string, place: string) =>
    edgesOf(await graphData(projectRoot, [machine])).find((e) => e["at"] === place);

  it("CommandLine O1: Search/ResultList: Load at the root runs the lookup and goes nowhere; Shown goes to SHOWN; LOADING's mount schedule sends Load, armed on entry", async () => {
    const data = await graphData(projectRoot, ["Search/ResultList"]);

    const edges = edgesOf(data).map((e) => [
      e["event"],
      e["at"],
      e["target"] === null || e["target"] === undefined,
      written(e["target"] ?? null).includes("SHOWN"),
    ]);

    const mount = objectsWith(data, ["machine", "name", "send"]).find((s) => s["name"] === "mount");

    expect(edges).toEqual([
      ["Load", "on.Load[0]", true, false],
      ["Shown", "on.Shown[0]", false, true],
    ]);
    expect([
      /entry/iu.test(written(mount?.["armOn"] ?? mount?.["onEntry"] ?? null)),
      written(mount ?? {}).includes("LOADING"),
    ]).toEqual([true, true]);
    expect([mount?.["send"], written(mount ?? {}).includes("LOADING")]).toEqual(["Load", true]);
  });

  it("CommandLine O1: Checkout/Pay's PayRequested keeps its order: the first alternative is decided by the state token PAYING, the second goes to PAYING; both commit pay", async () => {
    const edges = edgesOf(await graphData(projectRoot)).filter(
      (e) => e["machine"] === "Checkout/Pay",
    );

    const first = edges.find((e) => e["at"] === "on.PayRequested[0]");
    const second = edges.find((e) => e["at"] === "on.PayRequested[1]");

    expect([first !== undefined, second !== undefined]).toEqual([true, true]);
    expect([
      written(first?.["guards"] ?? null).includes("PAYING"),
      written(first ?? {}).includes("pay"),
      written(second?.["target"] ?? null).includes("PAYING"),
      written(second?.["guards"] ?? []),
    ]).toEqual([true, true, true, "[]"]);
  });

  it("CommandLine O1: an idle guard names its operation: Git/Sync's SyncRepo in READY is decided by sync being idle, and its second alternative by nothing", async () => {
    const first = await edge("Git/Sync", "states.READY.on.SyncRepo[0]");
    const second = await edge("Git/Sync", "states.READY.on.SyncRepo[1]");
    const guards = written(first?.["guards"] ?? null);

    expect([
      /idle/iu.test(guards),
      guards.includes("sync"),
      written(second?.["guards"] ?? null),
    ]).toEqual([true, true, "[]"]);
  });

  it("CommandLine O1: Music/Player's Resume from OFF goes to ON by history, not to ON's default", async () => {
    const resume = await edge("Music/Player", "states.OFF.on.Resume[0]");
    const target = written(resume?.["target"] ?? null);

    expect([
      target.includes('"ON"'),
      /"history"\s*:\s*true/u.test(target),
      /"history"\s*:\s*false/u.test(target),
    ]).toEqual([true, true, false]);
  });

  it("CommandLine O1: a send names its event, and its target, computed when the turn runs, is listed unseen, never left out: Music/Household's PlayGroup", async () => {
    const playGroup = await edge("Music/Household", "on.PlayGroup[0]");
    const text = written(playGroup ?? {});

    expect([
      playGroup?.["event"],
      text.includes("send"),
      text.includes('"Next"'),
      text.includes("unseen"),
    ]).toEqual(["PlayGroup", true, true, true]);
  });

  it("CommandLine O1: Home/Room's schedules list their pause reasons by name and the events that arm and disarm them; Home/Thermometer places readings while SHOWN", async () => {
    const room = objectsWith(await graphData(projectRoot, ["Home/Room"]), [
      "machine",
      "name",
      "send",
    ]);

    const poll = written(room.find((s) => s["name"] === "poll") ?? {});
    const ping = written(room.find((s) => s["name"] === "ping") ?? {});

    const events = (name: string, field: string) => {
      const list = room.find((s) => s["name"] === name)?.[field];

      return Array.isArray(list) ? list.map(String) : [];
    };

    const placements = objectsWith(await graphData(projectRoot, ["Home/Thermometer"]), [
      "machine",
      "operation",
    ]);

    expect([poll.includes("Vacation"), poll.includes("Saving"), ping.includes("Away")]).toEqual([
      true,
      true,
      true,
    ]);
    expect([
      events("boost", "armOn"),
      events("boost", "disarmOn"),
      events("ping", "disarmOn"),
      events("check", "disarmOn"),
    ]).toEqual([["Boost"], ["CancelBoost"], ["Quiet"], ["WindowOpened"]]);
    expect(placements.map((p) => [p["operation"], written(p).includes("SHOWN")])).toEqual([
      ["readings", true],
    ]);
  });

  it("CommandLine O1: a raise into a placed fragment names each of its states, handled or skipped: Wizard/Quote's Licence into MAIN_DRIVER is handled in LICENCE, skipped in CLAIMS", async () => {
    const quote = fixtureMachines.find(({ compiled }) => compiled.id === "Wizard/Quote")?.compiled;

    const place =
      quote === undefined
        ? undefined
        : alternativesOf(quote).find(({ alternative }) =>
            // oxlint-disable-next-line flow-state/no-event-name-filter -- a compiled raise holds its event by name; the test finds the source's one raise of Licence
            alternative.raises.some((r) => r.slot === "MAIN_DRIVER" && r.event === "Licence"),
          )?.alternative.at;

    const raise = edgesOf(await graphData(projectRoot, ["Wizard/Quote"])).find(
      (e) => e["at"] === place,
    );

    const copy = (state: string) =>
      written(objectsWith(raise ?? {}, ["state"]).find((c) => c["state"] === state) ?? null);

    expect(place).toBeDefined();
    expect([
      /\bhandled\b/u.test(copy("LICENCE")) && !/\bskipped\b/u.test(copy("LICENCE")),
      /\bskipped\b/u.test(copy("CLAIMS")) && !/\bhandled\b/u.test(copy("CLAIMS")),
    ]).toEqual([true, true]);
  });

  it("CommandLine O1: an operand selects one machine: graph Search/ResultList prints that machine's edges alone; an unknown machine fails InvalidUsage, exit 2", async () => {
    const one = edgesOf(await graphData(projectRoot, ["Search/ResultList"]));
    const unknown = await cli(["graph", "Nope/Nope", ...at(projectRoot)]);

    expect([...new Set(one.map((e) => e["machine"]))]).toEqual(["Search/ResultList"]);
    expect([unknown.code, unknown.stdout, unknown.stderr.includes("Nope/Nope")]).toEqual([
      2,
      "",
      true,
    ]);
  });
});

describe("an operand two apps share (CommandLine O1)", () => {
  it("CommandLine O1: a machine id two apps hold, Checkout/Pay in cells and shop, is ambiguous: graph and explain fail InvalidUsage, exit 2, naming both apps", async () => {
    const printed = await Promise.all([
      cli(["graph", "Checkout/Pay", ...at(projectRoot)]),
      cli(["explain", "Checkout/Pay", ...at(projectRoot)]),
    ]);

    expect(
      printed.map((p) => [
        p.code,
        p.stdout,
        p.stderr.includes("cells") && p.stderr.includes("shop"),
      ]),
    ).toEqual([
      [2, "", true],
      [2, "", true],
    ]);
  });
});

describe("markers from the one walk (CommandLine O1; the walk check and explain share)", () => {
  it("CommandLine O1: an alternative behind an unguarded one at the same event is marked shadowed; one behind a guarded one is not", async () => {
    const edges = edgesOf(await graphData(walkRoot, ["Walk/Door"]));
    const of = (place: string) => edges.find((e) => e["at"] === place);

    expect(
      [of("on.Open[1]"), of("on.Open[0]"), of("on.Close[1]")].map((e) => e !== undefined),
    ).toEqual([true, true, true]);
    expect([
      marked(of("on.Open[1]") ?? {}, "shadowed"),
      marked(of("on.Open[0]") ?? {}, "shadowed"),
      marked(of("on.Close[1]") ?? {}, "shadowed"),
    ]).toEqual([true, false, false]);
  });

  it("CommandLine O1: a state no path enters is marked unreached; its sibling, the default, is not", async () => {
    const states = objectsWith(await graphData(walkRoot, ["Walk/Toaster"]), ["machine", "path"]);
    const of = (path: string) => states.find((s) => s["path"] === path) ?? {};

    expect(["TOASTING.DARK", "TOASTING.LIGHT"].filter((path) => of(path)["path"] !== path)).toEqual(
      [],
    );

    expect([
      marked(of("TOASTING.DARK"), "unreached"),
      marked(of("TOASTING.LIGHT"), "unreached"),
    ]).toEqual([true, false]);
  });

  it("CommandLine O1: a handler of an internal event nothing sends is marked unsourced; one a schedule sends is not", async () => {
    const edges = edgesOf(await graphData(walkRoot, ["Walk/Cart"]));
    const of = (place: string) => edges.find((e) => e["at"] === place) ?? {};

    expect(["on.Loaded[0]", "on.Tick[0]"].filter((place) => of(place)["at"] !== place)).toEqual([]);

    expect([
      marked(of("on.Loaded[0]"), "unsourced"),
      marked(of("on.Tick[0]"), "unsourced"),
    ]).toEqual([true, false]);
  });
});

describe("Mermaid (Inspection O6; CommandLine O1)", () => {
  const mermaid = async (root: string, operand: ReadonlyArray<string> = []) =>
    cli(["graph", ...operand, "--format", "mermaid", ...at(root)]);

  it("Inspection O6: every diagram keeps to the grammar it declares: ids are plain and never a Mermaid keyword, labels quoted or plain", async () => {
    const printed = await Promise.all([mermaid(projectRoot), mermaid(walkRoot)]);
    const diagrams = printed.flatMap((p) => diagramsOf(p.stdout));

    expect(printed.map((p) => p.code)).toEqual([0, 0]);
    expect(diagrams.length > 0).toBe(true);
    expect(
      diagrams.flatMap((d) => mermaidOf(d.body).broken.map((line) => `${d.heading}: ${line}`)),
    ).toEqual([]);
  });

  it("Inspection O6: one state diagram per machine, under a heading naming it, declaring every state once by its path with an id no other state has, and every targeted alternative as an arrow from its state to its target labelled with its event", async () => {
    const printed = await Promise.all([mermaid(projectRoot), mermaid(walkRoot)]);
    const diagrams = printed.flatMap((p) => diagramsOf(p.stdout));

    const wrong = [...fixtureMachines.map((f) => f.compiled), ...walkMachines].flatMap(
      (compiled) => {
        const diagram = diagrams.find(
          (d) => d.heading.includes(compiled.id) && mermaidOf(d.body).kind === "state",
        );

        if (diagram === undefined) return [`${compiled.id}: no state diagram`];

        const { nodes, arrows } = mermaidOf(diagram.body);
        const idOf = (path: string) => nodes.find((n) => n.label === path)?.id;
        const paths = [...compiled.states.keys()];

        const arrowFor = ({
          event,
          from,
          alternative,
        }: ReturnType<typeof alternativesOf>[number]) =>
          Option.match(alternative.target, {
            onNone: () => true,
            onSome: (target) =>
              arrows.some(
                (arrow) =>
                  arrow.to === idOf(target.path) &&
                  (from === "" || arrow.from === idOf(from)) &&
                  named(arrow.label, event),
              ),
          });

        return [
          ...paths
            .filter((path) => nodes.filter((n) => n.label === path).length !== 1)
            .map((path) => `${compiled.id}: ${path} is not one node`),
          ...[`${compiled.id}: two states share an id`].filter(
            () => new Set(paths.map(idOf)).size !== paths.length,
          ),
          ...alternativesOf(compiled)
            .filter((alternative) => !arrowFor(alternative))
            .map(({ alternative }) => `${compiled.id}: no arrow for ${alternative.at}`),
        ];
      },
    );

    expect(wrong).toEqual([]);
  });

  it("Inspection O6 (id derivation): Walk/Collide's five states get five ids, though A_B and A.B read alike once a dot becomes an underscore, and A.B and C.B share their last name", async () => {
    const diagram = diagramsOf((await mermaid(walkRoot, ["Walk/Collide"])).stdout).find((d) =>
      d.heading.includes("Walk/Collide"),
    );

    const { nodes } = mermaidOf(diagram?.body ?? "");
    const paths = ["A_B", "A", "A.B", "C", "C.B"];

    expect(paths.map((path) => nodes.filter((n) => n.label === path).length)).toEqual([
      1, 1, 1, 1, 1,
    ]);
    expect(new Set(paths.map((path) => nodes.find((n) => n.label === path)?.id)).size).toBe(5);
  });

  it("Inspection O6: each app's flowchart has an arrow joining every context reader and the machine that provides the slot, each node labelled with its machine id", async () => {
    const diagrams = diagramsOf((await mermaid(projectRoot)).stdout).filter(
      (d) => mermaidOf(d.body).kind === "flow",
    );

    const reads = fixtureMachines.flatMap(({ app, compiled }) =>
      [...compiled.context.values()].map((slot) => ({
        app,
        reader: compiled.id,
        provider: slot.provider,
      })),
    );

    const missing = reads.filter(({ app, reader, provider }) => {
      const { nodes, arrows } = mermaidOf(
        diagrams.find((d) => d.heading.includes(app))?.body ?? "",
      );

      const from = nodes.find((n) => n.label === reader)?.id;
      const to = nodes.find((n) => n.label === provider)?.id;

      return (
        from === undefined ||
        to === undefined ||
        !arrows.some((a) => (a.from === from && a.to === to) || (a.from === to && a.to === from))
      );
    });

    expect(reads.length > 0).toBe(true);
    expect(missing).toEqual([]);
  });
});

describe("graph is deterministic (Inspection O6)", () => {
  it("Inspection O6: two runs print the same bytes in text, JSON and Mermaid", async () => {
    const twice = async (format: string) =>
      Promise.all([0, 1].map(() => cli(["graph", "--format", format, ...at(projectRoot)])));

    for (const format of ["text", "json", "mermaid"]) {
      const [a, b] = await twice(format);

      expect([format, a?.code, a?.stdout === b?.stdout]).toEqual([format, 0, true]);
    }
  });
});
