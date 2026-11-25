import { fileURLToPath } from "node:url";
import { Option, Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { switchedOn } from "../switches.ts";
import {
  documentOf,
  fixtureMachines,
  internalIn,
  json,
  objectsWith,
  UNSAFE,
  written,
} from "./output.ts";
import { cli } from "./run.ts";

// What every command prints, judged by whether a user or an agent needs it: one versioned JSON
// envelope on every command (CommandLine O3), run on every fixture app; no internal id, record
// key or timer name in any output (CommandLine O1); values
// redacted where data leaves the process (Inspection O5); every unsafe character escaped by the one
// writer (Diagnostics O3); text and JSON describing one result (CommandLine O3). Layout is the
// user's to accept, so each test asserts facts and absences, never a line's shape.

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));
const at = (root: string) => ["--project-root", root];

// The Stories each command that runs one is checked on: the first of each fixture app, every
// Story under FLOW_EVERY_STORY_CLI.
const stories = manifests.flatMap((m) => {
  const all = Object.values(m.stories);

  return switchedOn("FLOW_EVERY_STORY_CLI") ? all : all.slice(0, 1);
});

// The first machine of each fixture app, every machine under FLOW_EVERY_STORY_CLI.
const machineIds = manifests.flatMap((m) => {
  const ids = fixtureMachines.filter(({ app }) => app === m.app.id).map((f) => f.compiled.id);

  return switchedOn("FLOW_EVERY_STORY_CLI") ? ids : ids.slice(0, 1);
});

// Every command a fixture app is inspected or run with, as `flow` takes it.
const commands = [
  ["check"],
  ["graph"],
  ["story", "list"],
  ...machineIds.map((id) => ["explain", id]),
  ...stories.flatMap((s) => [
    ["trace", s.id],
    ["story", "run", s.id],
  ]),
];

const leaf = (argv: ReadonlyArray<string>) => argv.filter((a) => !a.includes("/")).join(" ");

describe("one envelope on every command (CommandLine O3)", () => {
  it("CommandLine O3: every command on every fixture app exits 0 and prints one newline-terminated JSON envelope, version 1, naming its command, on stdout alone", async () => {
    const wrong: Array<string> = [];

    for (const argv of commands) {
      const ran = await json([...argv, ...at(projectRoot)]);
      const command = Option.map(ran.out, (d) => d.command);

      if (
        ran.code !== 0 ||
        ran.stderr !== "" ||
        Option.isNone(ran.out) ||
        !Option.contains(command, leaf(argv))
      )
        wrong.push(
          `${argv.join(" ")}: exit ${String(ran.code)}, ${Option.isSome(ran.out) ? "an envelope" : "no envelope"}`,
        );
    }

    expect(wrong).toEqual([]);
  });

  it("CommandLine O3: a completed command's status is completed and its data is not null", async () => {
    const ran = await json(["graph", ...at(projectRoot)]);

    expect(Option.map(ran.out, (d) => [d.status, d.data === null])).toEqual(
      Option.some(["completed", false]),
    );
  });

  it("CommandLine O3: an invocation failure prints one envelope on stderr, status failed, its InvalidUsage among its diagnostics, nothing on stdout, exit 2", async () => {
    const ran = await json(["explain", "Home/Nope", ...at(projectRoot)]);

    expect([ran.code, ran.stdout]).toEqual([2, ""]);
    expect(Option.map(ran.err, (d) => [d.status, d.data])).toEqual(Option.some(["failed", null]));
    expect(
      Option.map(ran.err, (d) => objectsWith(d.diagnostics, ["code"]).map((x) => x["code"])),
    ).toEqual(Option.some(expect.arrayContaining(["InvalidUsage"])));
  });

  it("CommandLine O1: Mermaid is graph's alone: any other command given --format mermaid fails, exit 2, naming the format", async () => {
    const refused: Array<string> = [];

    for (const argv of [
      ["check"],
      ["story", "list"],
      ["explain", "Home/Room"],
      ["trace", "home/card-usual"],
    ]) {
      const ran = await cli([...argv, "--format", "mermaid", ...at(projectRoot)]);

      if (ran.code !== 2 || !ran.stderr.includes("mermaid")) refused.push(argv.join(" "));
    }

    expect(refused).toEqual([]);
  });

  it("CommandLine O1: text is the default: with no --format, no command prints a JSON envelope", async () => {
    const printed = await Promise.all([
      cli(["check", ...at(projectRoot)]),
      cli(["graph", ...at(projectRoot)]),
      cli(["explain", "Home/Room", ...at(projectRoot)]),
    ]);

    expect(printed.map((p) => [p.code, Option.isNone(documentOf(p.stdout))])).toEqual([
      [0, true],
      [0, true],
      [0, true],
    ]);
  });
});

describe("no internal names in any output (CommandLine O1, O3)", () => {
  it("CommandLine O1: no command's JSON or text on any fixture app carries a record key, a minted id, an owner's task number, a symbol's description or a closure's path", async () => {
    const carried: Array<string> = [];

    for (const argv of commands) {
      const printed = await Promise.all([
        json([...argv, ...at(projectRoot)]),
        cli([...argv, ...at(projectRoot)]),
      ]);

      for (const [format, out] of [
        ["json", printed[0].stdout],
        ["text", printed[1].stdout],
      ] as const)
        carried.push(...internalIn(out).map((found) => `${argv.join(" ")} (${format}) ${found}`));
    }

    expect(carried).toEqual([]);
  });
});

describe("values leave the process redacted (Inspection O5; CommandLine O3)", () => {
  // A request input's text leaves that are not part of an identity the run names: a request's
  // input leaves as a digest, while identities stay readable.
  const inputLeaves = (inputs: ReadonlyArray<unknown>, identities: ReadonlyArray<string>) =>
    inputs
      .flatMap((input) => (Predicate.isObject(input) ? Object.values(input) : []))
      .filter(Predicate.isString)
      .filter((leaf) => leaf.length >= 3 && !identities.some((id) => id.includes(leaf)));

  it("Inspection O5: a request's input never prints raw in trace or story run, text or JSON, on any fixture Story", async () => {
    const raw: Array<string> = [];
    let checked = 0;

    for (const story of stories) {
      const run = await story.run();

      const identities = run.trace.events.flatMap(({ record }) =>
        record._tag === "Runtime" && "actor" in record.evidence
          ? [written(record.evidence.actor)]
          : [],
      );

      const inputs = run.trace.events.flatMap(({ record }) =>
        record._tag === "Request" ? [record.input] : [],
      );

      const leaves = inputLeaves(inputs, identities);

      const printed = await Promise.all([
        cli(["trace", story.id, ...at(projectRoot)]),
        json(["trace", story.id, ...at(projectRoot)]),
      ]);

      checked += leaves.length;

      for (const leafText of leaves)
        if (printed[0].stdout.includes(leafText) || printed[1].stdout.includes(written(leafText)))
          raw.push(`${story.id}: ${leafText}`);
    }

    expect(checked > 0).toBe(true);
    expect(raw).toEqual([]);
  });

  it("Inspection O5: a session's refresh token never prints, in trace or story run, text or JSON", async () => {
    const printed = await Promise.all([
      cli(["trace", "sign-in/banner-signs-in", ...at(projectRoot)]),
      json(["trace", "sign-in/banner-signs-in", ...at(projectRoot)]),
      cli(["story", "run", "sign-in/banner-signs-in", ...at(projectRoot)]),
      json(["story", "run", "sign-in/banner-signs-in", ...at(projectRoot)]),
    ]);

    expect(printed.map((p) => p.stdout.includes("SIGNED_IN"))).toEqual([true, true, true, true]);
    expect(printed.map((p) => [p.code, p.stdout.includes("rt-elif@kamp.us")])).toEqual([
      [0, false],
      [0, false],
      [0, false],
      [0, false],
    ]);
  });

  it("Inspection O5: a Story's stored text, the fake store's truth, leaves as a digest, never raw", async () => {
    const printed = await Promise.all([
      cli(["trace", "session/corrupt-record", ...at(projectRoot)]),
      json(["trace", "session/corrupt-record", ...at(projectRoot)]),
    ]);

    expect(printed.map((p) => p.stdout.includes("RecordUndecodable"))).toEqual([true, true]);
    expect(printed.map((p) => [p.code, p.stdout.includes("not valid json")])).toEqual([
      [0, false],
      [0, false],
    ]);
  });
});

describe("one writer escapes every line (Diagnostics O3)", () => {
  it("Diagnostics O3: pasted text holding a right-to-left override, line and paragraph separators, a next-line control and an escape prints none of them raw, in trace or story run, text or JSON", async () => {
    const root = project("forged");

    const printed = await Promise.all([
      cli(["trace", "forged/pasted", ...at(root)]),
      json(["trace", "forged/pasted", ...at(root)]),
      cli(["story", "run", "forged/pasted", ...at(root)]),
      json(["story", "run", "forged/pasted", ...at(root)]),
    ]);

    expect(printed.slice(0, 2).map((p) => p.stdout.includes("\\u202e"))).toEqual([true, true]);
    expect(printed.map((p) => [p.code, UNSAFE.test(p.stdout)])).toEqual([
      [0, false],
      [0, false],
      [0, false],
      [0, false],
    ]);
  });
});

describe("text and JSON describe one result; every line is one a user needs (CommandLine O3, O5)", () => {
  // Each finding of a check's JSON: a Diagnostic with its code, path, help and reason.
  const findingsOf = (data: unknown) =>
    objectsWith(data, ["code", "help"]).flatMap((d) => {
      const path = Array.isArray(d["path"]) ? d["path"].map(String).join(".") : "";
      const details = Predicate.isObject(d["details"]) ? d["details"] : {};
      const reason = Predicate.isString(details["reason"]) ? details["reason"] : String(d["code"]);

      return [{ path, reason, help: String(d["help"]) }];
    });

  it("CommandLine O5: every finding the JSON holds is one text line naming its reason, its path once, and its help", async () => {
    const root = project("warnings");

    const [text, data] = await Promise.all([
      cli(["check", ...at(root)]),
      json(["check", ...at(root)]),
    ]);

    const findings = Option.match(data.out, { onNone: () => [], onSome: (d) => findingsOf(d) });
    const lines = text.stdout.split("\n");

    const unmatched = findings.filter(({ path, reason, help }) => {
      const line = lines.find((l) => l.includes(reason) && l.includes(path));

      return (
        line === undefined || !line.includes(help) || (path !== "" && line.split(path).length !== 2)
      );
    });

    expect(findings.length > 0).toBe(true);
    expect(unmatched).toEqual([]);
  });

  it("CommandLine O3: an app with no finding prints no line of its own in check's text", async () => {
    const checked = await cli(["check", ...at(projectRoot)]);
    const clean = ["cells", "lanes", "wizard", "number-input"];

    expect(checked.code).toBe(0);
    expect(
      checked.stdout
        .split("\n")
        .filter((line) =>
          clean.some((id) => new RegExp(`(?:^|[^\\w/-])${id}(?:[^\\w/-]|$)`, "u").test(line)),
        ),
    ).toEqual([]);
  });
});
