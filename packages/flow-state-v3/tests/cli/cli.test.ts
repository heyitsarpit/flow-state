import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import * as testing from "../../src/host/testing/index.ts";
import type { Step, StoryRun } from "../../src/host/testing/index.ts";
import { render } from "../../src/host/trace.ts";

import * as root from "../../src/index.ts";
import { switchedOn } from "../switches.ts";
import { json } from "./output.ts";
import { cli, withoutKeyWarning } from "./run.ts";

const ESCAPE_RE = /[.*+?^${}()|[\]\\]/gu;
const DIGEST_RE = /hmac:[0-9a-f]{64}/u;

const escapeRegex = (s: string) => s.replaceAll(ESCAPE_RE, "\\$&");

const escapeTail = (s: string) =>
  s.split(DIGEST_RE).map(escapeRegex).join("(?:#[0-9a-f]{4}|[^,\\]]+)");

const actorMatchesLine = (text: string, actorKey: string, state: string) => {
  const firstSlash = actorKey.indexOf("/");
  const secondSlash = firstSlash < 0 ? -1 : actorKey.indexOf("/", firstSlash + 1);

  if (secondSlash < 0) return text.includes(`${actorKey} ${state}`);

  const machine = actorKey.slice(0, secondSlash);
  const tail = actorKey.slice(secondSlash + 1);

  const labelPattern =
    tail.startsWith("{") && tail.endsWith("}")
      ? escapeTail(tail.slice(1, -1).replaceAll('":"', "=").replaceAll('"', ""))
      : escapeTail(tail);

  return new RegExp(`${escapeRegex(machine)}\\[${labelPattern}\\] ${escapeRegex(state)}`, "u").test(
    text,
  );
};

type Listed = {
  readonly id: string;
  readonly steps: ReadonlyArray<Step>;
  readonly run: () => Promise<StoryRun>;
};

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));

const fixtures = manifests.map((m) => ({
  app: m.app.id,
  stories: Object.values(m.stories) satisfies ReadonlyArray<Listed>,
}));

// The Stories `trace` and `story run` are checked on: the first of each fixture, since the CLI
// prints whatever run it is given and one per app covers its every path; FLOW_EVERY_STORY_CLI=true
// checks every Story of every fixture again.
const every = fixtures.flatMap(({ stories }) =>
  switchedOn("FLOW_EVERY_STORY_CLI") ? stories : stories.slice(0, 1),
);

const at = ["--project-root", projectRoot];

describe("flow trace", () => {
  for (const story of every)
    it(`CommandLine O2: trace ${story.id} prints the run's trace as render prints it`, async () => {
      const direct = await story.run();
      const printed = await cli(["trace", story.id, ...at]);

      expect({ ...printed, stderr: withoutKeyWarning(printed.stderr) }).toEqual({
        code: 0,
        stdout: render(direct.trace, "text"),
        stderr: "",
      });
    });
});

describe("flow story run", () => {
  const counted = (count: number, word: string) => `${count} ${count === 1 ? word : `${word}s`}`;

  for (const story of every)
    it(`CommandLine O2: story run ${story.id} prints the direct run's checkpoints`, async () => {
      const direct = await story.run();
      const view = testing.traceView(direct);

      const names = story.steps.flatMap((s) => (testing.Step.$is("checkpoint")(s) ? [s.name] : []));
      expect(view.checkpoints.map((cp) => cp.name)).toEqual(names);

      const s = view.summary;
      const issuePart: Array<string> = [];

      if (s.issues > 0 || s.unknowns === 0) issuePart.push(counted(s.issues, "issue"));

      if (s.unknowns > 0) issuePart.push(counted(s.unknowns, "unknown ending"));

      const totals = [
        counted(s.steps, "step"),
        counted(s.turns, "turn"),
        counted(s.denials, "denial"),
        ...issuePart,
        counted(view.checkpoints.length, "checkpoint"),
      ].join(" · ");

      const printed = await cli(["story", "run", story.id, ...at]);

      const [head = "", ...checkpoints] =
        view.checkpoints.length === 0
          ? [printed.stdout]
          : printed.stdout.split(/\n(?= {2}(?:│|╰─) [^ ].*@\d+ms)/u);

      // Each checkpoint's printed text, its wrapped lines joined: its name, time and every readable
      // actor's state (with terminal #xxxx digests).
      const shown = checkpoints.map((text) => text.replace(/\s+/gu, " "));

      const missing = view.checkpoints.filter((cp, index) => {
        const text = shown[index] ?? "";

        const actorsMissing = Object.entries(cp.actors).some(
          ([actor, snap]) => !actorMatchesLine(text, actor, snap.state),
        );

        return !text.includes(`${cp.name} `) || !text.includes(`@${cp.now}ms`) || actorsMissing;
      });

      expect([printed.code, withoutKeyWarning(printed.stderr)]).toEqual([0, ""]);
      expect(/hmac:[0-9a-f]{64}/u.test(printed.stdout)).toBe(false);
      expect(head.split("\n")[0]).toBe(`story ${story.id}`);
      expect(shown).toHaveLength(view.checkpoints.length);
      expect(missing).toEqual([]);
      expect(printed.stdout).toContain(`✓ passed · ${totals}`);
    });
});

describe("flow story list", () => {
  it("CommandLine O1: story list names every Story the fixtures export, once, with its app", async () => {
    const printed = await cli(["story", "list", ...at]);
    const expected = fixtures.flatMap(({ app, stories }) => stories.map((s) => `${s.id} ${app}`));

    expect(printed.code).toBe(0);
    expect(printed.stderr).toBe("");
    expect(printed.stdout.endsWith("\n")).toBe(true);

    // Each listed id with the app its section's header names.
    const listed = printed.stdout.split("\n").reduce<{
      readonly app: string;
      readonly pairs: ReadonlyArray<string>;
    }>(
      ({ app, pairs }, line) => {
        const header = /^(\S+) · \d+ stor(?:y|ies)$/u.exec(line);
        const item = /^ {2}(?:│|╰─) (\S+)$/u.exec(line);

        if (header?.[1] !== undefined) return { app: header[1], pairs };

        return item?.[1] === undefined
          ? { app, pairs }
          : { app, pairs: [...pairs, `${item[1]} ${app}`] };
      },
      { app: "", pairs: [] },
    ).pairs;

    expect(listed.toSorted()).toEqual(expected.toSorted());
  });
});

describe("unknown operands", () => {
  for (const argv of [
    ["story", "run", "shop/nope"],
    ["trace", "shop/nope"],
  ])
    it(`CommandLine O1, O3: ${argv.join(" ")} exits 2 naming the Story`, async () => {
      const printed = await cli([...argv, ...at]);

      expect(printed.code).toBe(2);
      expect(printed.stdout).toBe("");
      expect(printed.stderr).toContain("shop/nope");
    });

  it("CommandLine O3: a command flow does not have exits 2", async () => {
    const printed = await cli(["stroy", "list", ...at]);

    expect(printed.code).toBe(2);
    expect(printed.stderr).toContain("stroy");
  });

  it("CommandLine O1: a command named without its subcommand prints help and exits 0", async () => {
    const printed = await cli(["story"]);

    expect(printed.code).toBe(0);
    expect(printed.stdout).toContain("list");
    expect(printed.stdout).toContain("run");
    expect(printed.stderr).toBe("");
  });

  it("CommandLine O6: a project root without flow.config.ts exits 2", async () => {
    const printed = await cli([
      "story",
      "list",
      "--project-root",
      fileURLToPath(new URL(".", import.meta.url)),
    ]);

    expect(printed.code).toBe(2);
    expect(printed.stdout).toBe("");
    expect(printed.stderr).toContain("package.json");
  });
});

const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));

describe("configuration discovery (CommandLine O6)", () => {
  it("CommandLine O6: a lookalike with only the brand is not a config: NotAConfig in JSON, plain explanation in text, exit 2, no defect", async () => {
    const [printed, printedJson] = await Promise.all([
      cli(["check", "--project-root", project("brand-only")]),
      json(["check", "--project-root", project("brand-only")]),
    ]);

    expect([printed.code, printedJson.code]).toEqual([2, 2]);
    expect(printed.stdout).toBe("");
    expect(printed.stderr).toContain("does not export a defineConfig result");
    expect(printedJson.stderr).toContain("NotAConfig");
    expect(printed.stderr + printedJson.stderr).not.toContain("Defect");
  });

  it("CommandLine O6: a root with no package.json is not a project, though it holds flow.config.ts", async () => {
    const [printed, printedJson] = await Promise.all([
      cli(["check", "--project-root", project("unmarked")]),
      json(["check", "--project-root", project("unmarked")]),
    ]);

    expect([printed.code, printedJson.code]).toEqual([2, 2]);
    expect(printedJson.stderr).toContain("ConfigLoadFailed");
    expect(printed.stderr).toContain("package.json");
    expect(printed.stderr).not.toContain("no flow.config.ts");
    expect(printed.stdout).not.toContain("Errors/Lamp");
  });

  it("CommandLine O6: two Stories with one id fail the command before any runs", async () => {
    const [printed, printedJson] = await Promise.all([
      cli(["story", "list", "--project-root", project("duplicate")]),
      json(["story", "list", "--project-root", project("duplicate")]),
    ]);

    expect([printed.code, printedJson.code]).toEqual([2, 2]);
    expect(printed.stdout).toBe("");
    expect(printedJson.stderr).toContain("DuplicateStory");
    expect(printed.stderr).toContain("errors/twice");
  });

  it("CommandLine O6: a Story file linked from outside the root is refused, though its link is inside", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-linked-"));

    try {
      const source = (file: string) => new URL(file, import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${source("../../src/host/testing/index.ts")}";`,
          `import { errors } from "${source("./projects/errors/app.ts")}";`,
          'export default defineConfig({ apps: [{ app: errors, stories: ["linked.ts"] }] });',
        ].join("\n"),
      );
      symlinkSync(project("errors/stories.ts"), join(root, "linked.ts"));

      const [printed, printedJson] = await Promise.all([
        cli(["story", "list", "--project-root", root]),
        json(["story", "list", "--project-root", root]),
      ]);

      expect([printed.code, printedJson.code]).toEqual([2, 2]);
      expect(printed.stderr).toContain("outside the project root");
      expect(printedJson.stderr).toContain("OutsideRoot");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("Diagnostics O2: a matched file that cannot be read is named as that file, with the glob that matched it", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-dangling-"));

    try {
      const source = (file: string) => new URL(file, import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${source("../../src/host/testing/index.ts")}";`,
          `import { errors } from "${source("./projects/errors/app.ts")}";`,
          'export default defineConfig({ apps: [{ app: errors, stories: ["*.stories.ts"] }] });',
        ].join("\n"),
      );
      symlinkSync(join(root, "nowhere.ts"), join(root, "gone.stories.ts"));

      const [printed, printedJson] = await Promise.all([
        cli(["story", "list", "--project-root", root]),
        json(["story", "list", "--project-root", root]),
      ]);

      expect([printed.code, printedJson.code]).toEqual([2, 2]);
      expect([
        printedJson.stderr.includes("GlobUnreadable"),
        printed.stderr.includes("gone.stories.ts could not be read"),
        printed.stderr.includes("the glob gone.stories.ts"),
      ]).toEqual([true, true, false]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("public routes", () => {
  // The bin and the exports map are tests/package/routes.test.ts's; no route exports main itself.
  it("exports no CLI from the package's routes", () => {
    expect(Object.keys(root)).not.toContain("main");
    expect(Object.keys(testing)).not.toContain("main");
  });
});
