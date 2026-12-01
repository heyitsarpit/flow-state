import { fileURLToPath } from "node:url";
import { Option, Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { TraceRecord } from "../../src/host/trace.ts";
import { manifests } from "../../fixtures/index.ts";
import { switchedOn } from "../switches.ts";
import {
  documentOf,
  entriesOf,
  fixtureMachines,
  internalIn,
  json,
  objectsWith,
  UNSAFE,
  written,
} from "./output.ts";
import { cli, withoutKeyWarning } from "./run.ts";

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

// The first machine of each fixture app, every machine under FLOW_EVERY_STORY_CLI, each with its
// app: two apps may hold different definitions under one id, so explain names the app.
const machineIds = manifests.flatMap((m) => {
  const ids = fixtureMachines
    .filter(({ app }) => app === m.app.id)
    .map((f) => ({ id: f.compiled.id, app: m.app.id }));

  return switchedOn("FLOW_EVERY_STORY_CLI") ? ids : ids.slice(0, 1);
});

// A loop over every command runs some sixty CLI calls in one test, graph's reading the project's
// type facts among them, and a loop over every fixture Story runs each to its end drain, so each
// gets more than one call's time.
const LOOP_TIMEOUT = 20_000;

// Every command a fixture app is inspected or run with, as `flow` takes it.
const commands = [
  ["check"],
  ["graph"],
  ["story", "list"],
  ...machineIds.map(({ id, app }) => ["explain", id, "--app", app]),
  ...stories.flatMap((s) => [
    ["trace", s.id],
    ["story", "run", s.id],
  ]),
];

// A command's leaf: its words before its first flag, without its operand.
const leaf = (argv: ReadonlyArray<string>) =>
  argv
    .slice(
      0,
      argv.findIndex((a) => a.startsWith("--")) === -1
        ? argv.length
        : argv.findIndex((a) => a.startsWith("--")),
    )
    .filter((a) => !a.includes("/"))
    .join(" ");

describe("one envelope on every command (CommandLine O3)", () => {
  it(
    "CommandLine O3: every command on every fixture app exits 0 and prints one newline-terminated JSON envelope, version 1, naming its command, status completed and data not null, on stdout alone",
    async () => {
      const wrong: Array<string> = [];

      for (const argv of commands) {
        const ran = await json([...argv, ...at(projectRoot)]);

        const facts = Option.map(
          ran.out,
          (d) => `${d.command} ${d.status} ${String(d.data === null)}`,
        );

        if (
          ran.code !== 0 ||
          withoutKeyWarning(ran.stderr) !== "" ||
          !Option.contains(facts, `${leaf(argv)} completed false`)
        )
          wrong.push(
            `${argv.join(" ")}: exit ${String(ran.code)}, ${Option.isSome(ran.out) ? "an envelope" : "no envelope"}`,
          );
      }

      expect(wrong).toEqual([]);
    },
    LOOP_TIMEOUT,
  );

  it("CommandLine O3: an invocation failure prints one envelope on stderr, status failed, its InvalidUsage among its diagnostics, nothing on stdout, exit 2", async () => {
    const ran = await json(["explain", "Home/Nope", ...at(projectRoot)]);

    expect([ran.code, ran.stdout]).toEqual([2, ""]);
    expect(Option.map(ran.err, (d) => [d.status, d.data])).toEqual(Option.some(["failed", null]));
    expect(
      Option.map(ran.err, (d) => objectsWith(d.diagnostics, ["code"]).map((x) => x["code"])),
    ).toEqual(Option.some(expect.arrayContaining(["InvalidUsage"])));
  });

  it("CommandLine O1: text is the default: with no --format, a command prints text, not a JSON envelope", async () => {
    const printed = await Promise.all([
      cli(["check", ...at(projectRoot)]),
      cli(["graph", ...at(projectRoot)]),
      cli(["explain", "Home/Room", ...at(projectRoot)]),
    ]);

    expect(
      printed.map((p) => [p.code, p.stdout.trim() !== "", Option.isNone(documentOf(p.stdout))]),
    ).toEqual([
      [0, true, true],
      [0, true, true],
      [0, true, true],
    ]);
  });
});

describe("no internal names in any output (CommandLine O1, O3)", () => {
  it(
    "CommandLine O1: no command's JSON or text on any fixture app carries a record key, a minted id, an owner's task number, a symbol's description or a closure's path",
    async () => {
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
    },
    LOOP_TIMEOUT,
  );
});

describe("values leave the process redacted (Inspection O5; CommandLine O3)", () => {
  // The text values of a request's input: each leaves the process as a digest wherever the
  // request is printed, though memory holding the same value stays readable.
  const leavesOf = (input: unknown) =>
    (Predicate.isObject(input) ? Object.values(input) : [])
      .filter(Predicate.isString)
      .filter((leaf) => leaf.length >= 3);

  // Each request leaf printed raw: on a text line naming its endpoint, or inside a JSON request.
  const leaked = (
    id: string,
    requests: ReadonlyArray<{ readonly endpoint: string; readonly leaves: ReadonlyArray<string> }>,
    text: string,
    printed: ReadonlyArray<string>,
  ) =>
    requests.flatMap(({ endpoint, leaves }) => {
      const lines = text.split("\n").filter((line) => line.includes(endpoint));

      return leaves
        .filter(
          (leaf) =>
            lines.some((line) => line.includes(leaf)) ||
            printed.some((request) => request.includes(written(leaf).slice(1, -1))),
        )
        .map((leaf) => `${id}: ${endpoint} ${leaf}`);
    });

  it(
    "Inspection O5: a request's input never prints raw where the request prints, in trace text or JSON, on any fixture Story",
    async () => {
      const raw: Array<string> = [];
      let checked = 0;

      for (const story of stories) {
        const run = await story.run();

        const requests = run.trace.events.flatMap(({ record }) =>
          TraceRecord.$is("Request")(record)
            ? [{ endpoint: `${record.server}.${record.endpoint}`, leaves: leavesOf(record.input) }]
            : [],
        );

        const [text, data] = await Promise.all([
          cli(["trace", story.id, ...at(projectRoot)]),
          json(["trace", story.id, ...at(projectRoot)]),
        ]);

        const printed = Option.match(data.out, {
          onNone: () => [],
          // A request's input, not its tab or server: a tab named `main` is the Story's own word.
          onSome: (d) =>
            objectsWith(d.data, ["endpoint"]).map((request) => written(request["input"] ?? null)),
        });

        checked += requests.flatMap((r) => r.leaves).length;
        raw.push(...leaked(story.id, requests, text.stdout, printed));

        if (requests.length > 0 && printed.length === 0)
          raw.push(`${story.id}: no request in the JSON`);
      }

      expect(checked > 0).toBe(true);
      expect(raw).toEqual([]);
    },
    LOOP_TIMEOUT,
  );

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

  it("Inspection O5: a repository's access token, sent in an event and kept in a private field, never prints, in trace or story run, text or JSON", async () => {
    const printed = await Promise.all([
      cli(["trace", "sync/open-repo", ...at(projectRoot)]),
      json(["trace", "sync/open-repo", ...at(projectRoot)]),
      cli(["story", "run", "sync/open-repo", ...at(projectRoot)]),
      json(["story", "run", "sync/open-repo", ...at(projectRoot)]),
    ]);

    expect(printed.map((p) => p.stdout.includes("Git/Repo"))).toEqual([true, true, true, true]);
    expect(printed.map((p) => [p.code, p.stdout.includes("tok-docs")])).toEqual([
      [0, false],
      [0, false],
      [0, false],
      [0, false],
    ]);
  });

  it("Inspection O5: a Story's stored text, the fake store's truth, prints plain in CLI text while JSON leaves redacted", async () => {
    const printed = await Promise.all([
      cli(["trace", "session/corrupt-record", ...at(projectRoot)]),
      json(["trace", "session/corrupt-record", ...at(projectRoot)]),
    ]);

    expect(printed.map((p) => p.stdout.includes("RecordUndecodable"))).toEqual([true, true]);
    expect(printed.map((p) => [p.code, p.stdout.includes("not valid json")])).toEqual([
      [0, true],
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
  // Each finding of a check's JSON: a Diagnostic with its code and path, its reason and its help
  // (empty when the JSON leaves it out, which no finding may).
  const findingsOf = (data: unknown) =>
    objectsWith(data, ["code"])
      .filter((d) => Array.isArray(d["path"]))
      .map((d) => {
        const path = Array.isArray(d["path"]) ? d["path"].map(String).join(".") : "";
        const details = Predicate.isObject(d["details"]) ? d["details"] : {};

        const reason = Predicate.isString(details["reason"])
          ? details["reason"]
          : String(d["code"]);

        return { path, reason, help: Predicate.isString(d["help"]) ? d["help"] : "" };
      });

  it("CommandLine O5: every finding the JSON holds is one text entry naming its reason, its path, and its help", async () => {
    const root = project("warnings");

    const [text, data] = await Promise.all([
      cli(["check", ...at(root)]),
      json(["check", ...at(root)]),
    ]);

    const findings = Option.match(data.out, { onNone: () => [], onSome: (d) => findingsOf(d) });
    const lines = entriesOf(text.stdout);

    const unmatched = findings.filter(({ path, reason, help }) => {
      const subject = path.split(".")[0] ?? "";

      const line = lines.find(
        (l) => l.includes(reason) && (l.includes(path) || (subject !== "" && l.includes(subject))),
      );

      return help === "" || line === undefined || !line.includes(help);
    });

    expect(findings.length > 0).toBe(true);
    expect(unmatched).toEqual([]);
  });

  it("CommandLine O5: every text entry of check is one finding of its JSON, but for its app headers and its footer: an extra entry, or one holding two findings, fails", async () => {
    const extra: Array<string> = [];

    for (const root of [project("warnings"), project("errors"), projectRoot]) {
      const [text, data] = await Promise.all([
        cli(["check", ...at(root)]),
        json(["check", ...at(root)]),
      ]);

      const findings = Option.match(data.out, { onNone: () => [], onSome: (d) => findingsOf(d) });

      const ownerOf = (line: string) =>
        findings.filter(({ path, reason }) => {
          const parts = path.split(".");
          const subject = parts[0] ?? "";
          const member = parts[2];

          return (
            line.includes(reason) &&
            (path === "" ||
              line.includes(path) ||
              (subject !== "" && line.includes(subject)) ||
              (reason === "SavedNeverKept" && member !== undefined && line.includes(member)))
          );
        });

      // An app's header, the config-wide NoDigestKey warning, and the footer own no app finding.
      const frame = (line: string) =>
        /^[\w-]+ · |^[\w-]+ [×!✓] \d+ errors?,|^─+$|^[×!✓] (?!error |warn )|! warn NoDigestKey flow\.config\.ts\b/u.test(
          line,
        );

      const lines = entriesOf(text.stdout).filter((line) => !frame(line));
      const shared = lines.filter((line) => ownerOf(line).length > 1);
      const unowned = lines.filter((line) => ownerOf(line).length === 0);

      if (Option.isNone(data.out) || lines.length === 0) extra.push(`${root}: no result`);

      extra.push(...[...shared, ...unowned].map((line) => `${root}: ${line}`));
    }

    expect(extra).toEqual([]);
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
