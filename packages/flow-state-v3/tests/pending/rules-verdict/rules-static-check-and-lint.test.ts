import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { cli } from "../../cli/run.ts";

const packageRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("Rules V5, V6, O8: flow check terminals, RuleSubjectUnreachable, RulesBypassed, unknown keys and flow explain", () => {
  it("reports TerminalLeft for ancestor, schedule, late operation ending, and subroutine exit; allows resetOn, self-transitions and state-guarded branches", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-check-rules-"));

    try {
      const testingUrl = new URL("../../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Effect, Schema } from "effect";`,
          `import { app, definition, deny, Flow, machine, subroutine, trait, transaction } from "${rootUrl}";`,
          `const writeOp = transaction({ id: "CheckRules/write", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.succeed({}) });`,
          `const Sub = subroutine({ id: "CheckRules/Sub", states: ["ASKING", "DONE"], default: "ASKING", hostEvents: { Finish: {} }, exits: { Done: Flow.exit({}) } }, ({ S, exits }) => ({ on: { Finish: exits.Done }, states: { ASKING: {}, DONE: {} } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `const Slot = trait({ id: "CheckRules/Slot", hostEvents: {}, memory: {} }, () => ({}));`,
          `export const AncestorDef = definition({ id: "CheckRules/Ancestor", states: ["READY", "DONE", { SUB: Sub }], events: { LeaveAncestor: {} } });`,
          `export const SchedDef = definition({ id: "CheckRules/Sched", states: ["READY", "DONE"], events: {}, internalEvents: { Tick: {} }, schedules: { alarm: {} } });`,
          `export const LateDef = definition({ id: "CheckRules/Late", states: ["READY", "DONE"], events: { Start: {} }, internalEvents: { Late: Flow.uncertain({}) }, operations: ({ E }) => ({ writeOp: writeOp.outcomes({ success: E.Late, failure: {}, unknown: E.Late }) }) });`,
          `export const GuardDef = definition({ id: "CheckRules/Guard", states: ["READY", "DONE", "GHOST"], events: { Start: {}, LeaveAncestor: {}, DeadEv: {}, GuardedEv: {} }, memory: { key: Flow.initial(Schema.String, "k") }, traits: { slot: Slot.resetOn(Schema.String) } });`,
          `export const AncestorLeak = machine(AncestorDef, ({ S }) => ({ default: S.READY, on: { LeaveAncestor: S.READY }, states: { READY: {}, DONE: {}, SUB: { exits: { Done: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const ScheduleLeak = machine(SchedDef, ({ S, E }) => ({ default: S.READY, states: { READY: {}, DONE: { schedules: { alarm: { schedule: "1 second", send: E.Tick } }, on: { Tick: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const LateEndingLeak = machine(LateDef, ({ S, O }) => ({ default: S.READY, on: { Late: S.READY }, states: { READY: { on: { Start: { target: S.DONE, actions: [O.writeOp.commit(() => ({ id: "1" }))] } } }, DONE: {} } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const GuardExcluded = machine(GuardDef, ({ S }) => ({ default: S.READY, traits: { slot: { resetOn: ({ memory }) => memory.key } }, on: { LeaveAncestor: [{ guard: [S.READY], target: S.READY }, {}] }, states: { READY: { on: { GuardedEv: { guard: [() => false || deny("Never")], target: S.READY } } }, DONE: { on: { Start: S.DONE } }, GHOST: { on: { DeadEv: S.READY } } } })).rules(({ S, E, turn }) => ({ invariants: { GhostOnly: { in: S.GHOST, check: () => true } }, turns: { GhostEv: turn({ on: E.DeadEv, check: () => true }), GuardedOk: turn({ on: E.GuardedEv, check: () => true }) }, terminals: [S.DONE] }));`,
          `export const badApp = app({ id: "bad-terminals", machines: { ancestor: AncestorLeak, sched: ScheduleLeak, late: LateEndingLeak } });`,
          `export const goodApp = app({ id: "safe-terminals", machines: { safe: GuardExcluded } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { badApp, goodApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: badApp, stories: [] }, { app: goodApp, stories: [] }] });`,
        ].join("\n"),
      );

      const badChecked = await cli(["check", "--app", "bad-terminals", "--project-root", root]);
      expect(badChecked.code).toBe(1);
      expect(badChecked.stdout).toContain("TerminalLeft");
      expect(badChecked.stdout).toContain("LeaveAncestor");
      expect(badChecked.stdout).toContain("Tick");
      expect(badChecked.stdout).toContain("Late");
      expect(badChecked.stdout).toContain("CheckRules/Sub");

      const safeChecked = await cli(["check", "--app", "safe-terminals", "--project-root", root]);
      expect(safeChecked.code).toBe(0);
      expect(safeChecked.stdout).not.toContain("TerminalLeft");
      expect(safeChecked.stdout).toContain("RuleSubjectUnreachable");
      expect(safeChecked.stdout).toContain("GhostOnly");
      expect(safeChecked.stdout).toContain("GhostEv");
      expect(safeChecked.stdout).not.toContain("GuardedOk");
      expect(safeChecked.stdout).not.toContain("LikelyStuck");

      const explained = await cli(["explain", "CheckRules/Guard", "--project-root", root]);
      expect(explained.code).toBe(0);
      expect(explained.stdout).toContain("terminals");
      expect(explained.stdout).toContain("GhostOnly");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses unknown rules keys, empty terminals, and duplicate terminals in flow check (Types R9, Rules V5)", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-check-refusals-"));

    try {
      const testingUrl = new URL("../../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../../src/index.ts", import.meta.url).href;
      const looseUrl = new URL("../../../src/test/loose.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { app, definition, machine } from "${rootUrl}";`,
          `import { loose } from "${looseUrl}";`,
          `export const D1 = definition({ id: "CheckRef/UnknownKey", states: ["A"], events: {} });`,
          `export const D2 = definition({ id: "CheckRef/EmptyTerms", states: ["A"], events: {} });`,
          `export const D3 = definition({ id: "CheckRef/DupTerms", states: ["A"], events: {} });`,
          `export const UnknownKey = machine(D1, ({ S }) => ({ default: S.A })).rules(loose(() => ({ invariants: { Ok: () => true }, chek: true })));`,
          `export const EmptyTerms = machine(D2, ({ S }) => ({ default: S.A })).rules(loose(() => ({ terminals: [] })));`,
          `export const DupTerms = machine(D3, ({ S }) => ({ default: S.A })).rules(({ S }) => ({ terminals: [S.A, S.A] }));`,
          `export const refApp = app({ id: "refusals", machines: { a: UnknownKey, b: EmptyTerms, c: DupTerms } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { refApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: refApp, stories: [] }] });`,
        ].join("\n"),
      );

      const checked = await cli(["check", "--project-root", root]);
      expect(checked.code).toBe(1);
      expect(checked.stdout).toContain("UnknownField");
      expect(checked.stdout).toContain("EmptyTerms");
      expect(checked.stdout).toContain("DupTerms");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("warns RulesBypassed when a config runs a bare machine whose id is ruled in another loaded app, and flow explain prints 'no rules' for bare machines", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-bypass-rules-"));

    try {
      const testingUrl = new URL("../../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "shared.ts"),
        [
          `import { app, definition, machine } from "${rootUrl}";`,
          `export const Box = definition({ id: "CheckRules/Box", states: ["OPEN"], events: {} });`,
          `export const BareOnly = definition({ id: "CheckRules/BareOnly", states: ["OPEN"], events: {} });`,
          `export const BareBox = machine(Box, ({ S }) => ({ default: S.OPEN }));`,
          `export const RuledBox = BareBox.rules(() => ({ invariants: { Positive: () => true } }));`,
          `export const BareOnlyMachine = machine(BareOnly, ({ S }) => ({ default: S.OPEN }));`,
          `export const bareApp = app({ id: "bare-box", machines: { box: BareBox, solo: BareOnlyMachine } });`,
          `export const ruledApp = app({ id: "ruled-box", machines: { box: RuledBox } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { bareApp, ruledApp } from "./shared.ts";`,
          `export default defineConfig({ apps: [{ app: bareApp, stories: [] }, { app: ruledApp, stories: [] }] });`,
        ].join("\n"),
      );

      const checked = await cli(["check", "--project-root", root]);
      expect(checked.code).toBe(0);
      expect(checked.stdout).toContain("RulesBypassed");

      const explained = await cli(["explain", "CheckRules/BareOnly", "--project-root", root]);
      expect(explained.code).toBe(0);
      expect(explained.stdout).toContain("no rules");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Types.spec lint rules: flow-state/no-bare-export and flow-state/rules-argument", () => {
  it("flags bare export alongside .rules(...) and non-arrow/identifier .rules arguments, while keeping valid usage clean", () => {
    const scratchDir = join(
      packageRoot,
      "tests",
      `.tmp-lint-${String(process.pid)}-${String(Date.now())}`,
    );

    mkdirSync(scratchDir, { recursive: true });

    try {
      const badFile = join(scratchDir, "bad-rules.ts");
      const goodFile = join(scratchDir, "good-rules.ts");

      writeFileSync(
        badFile,
        [
          'import { definition, machine } from "../../src/index.ts";',
          "",
          'const Box = definition({ id: "Lint/Box", states: ["A"], events: {} });',
          "",
          "export const BareBox = machine(Box, ({ S }) => ({ default: S.A }));",
          "",
          "export const RuledBox = BareBox.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          "const pick = () => () => ({ invariants: { Ok: () => true } });",
          "",
          "const cond = true;",
          "",
          "export const CondBox = machine(Box, ({ S }) => ({ default: S.A })).rules(cond ? pick() : pick());",
          "",
          "export const CallBox = machine(Box, ({ S }) => ({ default: S.A })).rules(pick());",
        ].join("\n"),
      );

      writeFileSync(
        goodFile,
        [
          'import { definition, machine, rules } from "../../src/index.ts";',
          "",
          'export const Good = definition({ id: "Lint/Good", states: ["A"], events: {} });',
          "",
          "const BareGood = machine(Good, ({ S }) => ({ default: S.A }));",
          "",
          "const shared = rules(Good, () => ({ invariants: { Ok: () => true } }));",
          "",
          "export const RuledOne = BareGood.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          "export const RuledTwo = machine(Good, ({ S }) => ({ default: S.A })).rules(shared);",
        ].join("\n"),
      );

      const lint = spawnSync("nub", ["exec", "vp", "lint", "--format", "json", badFile, goodFile], {
        cwd: join(packageRoot, "..", ".."),
        encoding: "utf8",
        timeout: 60_000,
      });

      const parsed = JSON.parse(lint.stdout) as {
        readonly diagnostics: ReadonlyArray<{ readonly code: string; readonly filename: string }>;
      };

      const badCodes = parsed.diagnostics
        .filter((d) => d.filename.endsWith("bad-rules.ts"))
        .map((d) => d.code);
      const goodCodes = parsed.diagnostics
        .filter((d) => d.filename.endsWith("good-rules.ts"))
        .map((d) => d.code);

      expect(badCodes).toContain("flow-state(no-bare-export)");
      expect(badCodes).toContain("flow-state(rules-argument)");
      expect(goodCodes).not.toContain("flow-state(no-bare-export)");
      expect(goodCodes).not.toContain("flow-state(rules-argument)");
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  });
});
