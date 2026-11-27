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
import { cli } from "./run.ts";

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

      expect(printed).toEqual({ code: 0, stdout: render(direct.trace, "text"), stderr: "" });
    });
});

describe("flow story run", () => {
  const plural = (count: number, word: string) => (count === 1 ? word : `${word}s`);

  for (const story of every)
    it(`CommandLine O2: story run ${story.id} prints the direct run's checkpoints`, async () => {
      const direct = await story.run();
      const view = testing.traceView(direct);

      const names = story.steps.flatMap((s) => (s._tag === "checkpoint" ? [s.name] : []));
      expect(view.checkpoints.map((cp) => cp.name)).toEqual(names);

      const s = view.summary;
      const summary = `story ${story.id}  ok  (${s.steps} ${plural(s.steps, "step")}, ${s.turns} ${plural(s.turns, "turn")}, ${s.denials} ${plural(s.denials, "denial")}, ${s.issues} ${plural(s.issues, "issue")})`;
      const width = view.checkpoints.reduce((max, cp) => Math.max(max, cp.name.length), 0);

      const lines = view.checkpoints.map((cp) => {
        const actors = Object.entries(cp.actors)
          .map(([actor, snap]) => `${actor}=${snap.state}`)
          .join(", ");

        const unsettled = direct.checkpoints[cp.name]?.unsettled.length ?? 0;
        const suffix = unsettled === 0 ? "" : ` (${unsettled} unsettled)`;

        return `  checkpoint ${cp.name.padEnd(width)}  #${String(cp.seq).padEnd(3)}  @${cp.now}ms   ${actors}${suffix}`;
      });

      const printed = await cli(["story", "run", story.id, ...at]);

      expect(printed).toEqual({
        code: 0,
        stdout: [summary, ...lines, ""].join("\n"),
        stderr: "",
      });
    });
});

describe("flow story list", () => {
  it("CommandLine O1: story list names every Story the fixtures export, once, with its app", async () => {
    const printed = await cli(["story", "list", ...at]);
    const expected = fixtures.flatMap(({ app, stories }) => stories.map((s) => `${s.id} ${app}`));

    expect(printed.code).toBe(0);
    expect(printed.stderr).toBe("");
    expect(printed.stdout.endsWith("\n")).toBe(true);
    expect(printed.stdout.split("\n").toSorted()).toEqual(["", ...expected].toSorted());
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
    expect(printed.stderr).toContain("flow.config.ts");
  });
});

const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));

describe("configuration discovery (CommandLine O6)", () => {
  it("CommandLine O6: a lookalike with only the brand is not a config: ConfigLoadFailed, exit 2, no defect", async () => {
    const printed = await cli(["check", "--project-root", project("brand-only")]);

    expect(printed.code).toBe(2);
    expect(printed.stdout).toBe("");
    expect(printed.stderr).toContain("NotAConfig");
    expect(printed.stderr).not.toContain("Defect");
  });

  it("CommandLine O6: a root with no package.json is not a project, though it holds flow.config.ts", async () => {
    const printed = await cli(["check", "--project-root", project("unmarked")]);

    expect(printed.code).toBe(2);
    expect(printed.stderr).toContain("ConfigLoadFailed");
    expect(printed.stderr).toContain("package.json");
    expect(printed.stderr).not.toContain("no flow.config.ts");
    expect(printed.stdout).not.toContain("Errors/Lamp");
  });

  it("CommandLine O6: two Stories with one id fail the command before any runs", async () => {
    const printed = await cli(["story", "list", "--project-root", project("duplicate")]);

    expect(printed.code).toBe(2);
    expect(printed.stdout).toBe("");
    expect(printed.stderr).toContain("DuplicateStory");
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

      const printed = await cli(["story", "list", "--project-root", root]);

      expect(printed.code).toBe(2);
      expect(printed.stderr).toContain("OutsideRoot");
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

      const printed = await cli(["story", "list", "--project-root", root]);

      expect(printed.code).toBe(2);
      expect([
        printed.stderr.includes("GlobUnreadable"),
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
