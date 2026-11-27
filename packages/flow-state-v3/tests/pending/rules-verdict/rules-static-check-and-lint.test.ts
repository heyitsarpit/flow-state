import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { cli } from "../../cli/run.ts";

const packageRoot = fileURLToPath(new URL("../../..", import.meta.url));

describe("Rules V5, V6, O8: flow check terminals, RuleSubjectUnreachable, RulesBypassed, unknown keys, JSON format and flow explain", () => {
  it("reports TerminalLeft for ancestor, schedule, late operation ending, and subroutine exit; allows resetOn, self-transitions and state-guarded branches; proves RuleSubjectUnreachable", async () => {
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
          `export const GuardDef = definition({ id: "CheckRules/Guard", states: ["READY", { DONE: ["SAVED", "ARCHIVED"] }, "GHOST"], events: { Start: {}, LeaveAncestor: {}, DeadEv: {}, GuardedEv: {}, UnheardDeclaredEv: {} }, memory: { key: Flow.initial(Schema.String, "k") }, traits: { slot: Slot.resetOn(Schema.String) } });`,
          `export const AncestorLeak = machine(AncestorDef, ({ S }) => ({ default: S.READY, on: { LeaveAncestor: S.READY }, states: { READY: {}, DONE: {}, SUB: { exits: { Done: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const ScheduleLeak = machine(SchedDef, ({ S, E }) => ({ default: S.READY, states: { READY: {}, DONE: { schedules: { alarm: { schedule: "1 second", send: E.Tick } }, on: { Tick: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const LateEndingLeak = machine(LateDef, ({ S, O }) => ({ default: S.READY, on: { Late: S.READY }, states: { READY: { on: { Start: { target: S.DONE, actions: [O.writeOp.commit(() => ({ id: "1" }))] } } }, DONE: {} } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const GuardExcluded = machine(GuardDef, ({ S }) => ({ default: S.READY, traits: { slot: { resetOn: ({ memory }) => memory.key } }, on: { LeaveAncestor: [{ guard: [S.READY], target: S.READY }, {}] }, states: { READY: { on: { GuardedEv: { guard: [() => false || deny("Never")], target: S.READY } } }, DONE: { default: S.DONE.SAVED, states: { SAVED: { on: { Start: S.DONE.ARCHIVED } }, ARCHIVED: {} } }, GHOST: { on: { DeadEv: S.READY } } } })).rules(({ S, E, turn }) => ({ invariants: { ReachableInv: { in: S.READY, check: () => true }, GhostOnly: { in: S.GHOST, check: () => true } }, turns: { GhostEv: turn({ on: E.DeadEv, check: () => true }), GuardedOk: turn({ on: E.GuardedEv, check: () => true }), UnheardTurn: turn({ on: E.UnheardDeclaredEv, check: () => true }) }, terminals: [S.DONE] }));`,
          `export const badApp = app({ id: "bad-terminals", machines: { ancestor: AncestorLeak, sched: ScheduleLeak, late: LateEndingLeak } });`,
          `export const safeApp = app({ id: "safe-terminals", machines: { safe: GuardExcluded } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { badApp, safeApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: badApp, stories: [] }, { app: safeApp, stories: [] }] });`,
        ].join("\n"),
      );

      const [badChecked, badJson, safeChecked, safeJson, explained] = await Promise.all([
        cli(["check", "--app", "bad-terminals", "--project-root", root]),
        cli(["check", "--app", "bad-terminals", "--format", "json", "--project-root", root]),
        cli(["check", "--app", "safe-terminals", "--project-root", root]),
        cli(["check", "--app", "safe-terminals", "--format", "json", "--project-root", root]),
        cli(["explain", "CheckRules/Guard", "--project-root", root]),
      ]);

      expect(badChecked.code).toBe(1);
      expect(badChecked.stdout).toContain("TerminalLeft");
      expect(badChecked.stdout).toContain("LeaveAncestor");
      expect(badChecked.stdout).toContain("Tick");
      expect(badChecked.stdout).toContain("Late");
      expect(badChecked.stdout).toContain("CheckRules/Sub");

      expect(badJson.code).toBe(1);
      const parsedBad = JSON.parse(badJson.stdout) as {
        readonly data: {
          readonly summary: { readonly errors: number };
          readonly apps: ReadonlyArray<{
            readonly findings: ReadonlyArray<{
              readonly reason: string;
              readonly severity: string;
            }>;
          }>;
        };
      };
      expect(parsedBad.data.summary.errors).toBeGreaterThanOrEqual(4);
      expect(
        parsedBad.data.apps[0]?.findings.every(
          (f) => f.reason === "TerminalLeft" && f.severity === "error",
        ),
      ).toBe(true);

      expect(safeChecked.code).toBe(0);
      expect(safeChecked.stdout).not.toContain("TerminalLeft");
      expect(safeChecked.stdout).toContain("RuleSubjectUnreachable");
      expect(safeChecked.stdout).toContain("GhostOnly");
      expect(safeChecked.stdout).toContain("GhostEv");
      expect(safeChecked.stdout).toContain("UnheardTurn");
      expect(safeChecked.stdout).not.toContain("ReachableInv");
      expect(safeChecked.stdout).not.toContain("GuardedOk");
      expect(safeChecked.stdout).not.toContain("LikelyStuck");

      expect(safeJson.code).toBe(0);
      const parsedSafe = JSON.parse(safeJson.stdout) as {
        readonly data: {
          readonly apps: ReadonlyArray<{
            readonly findings: ReadonlyArray<{
              readonly reason: string;
              readonly severity: string;
            }>;
          }>;
        };
      };
      expect(
        parsedSafe.data.apps[0]?.findings.some(
          (f) => f.reason === "RuleSubjectUnreachable" && f.severity === "warning",
        ),
      ).toBe(true);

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

      const [checked, checkedJson, explained] = await Promise.all([
        cli(["check", "--project-root", root]),
        cli(["check", "--format", "json", "--project-root", root]),
        cli(["explain", "CheckRules/BareOnly", "--project-root", root]),
      ]);
      expect(checked.code).toBe(0);
      expect(checked.stdout).toContain("RulesBypassed");
      const parsedJson = JSON.parse(checkedJson.stdout) as {
        readonly data: {
          readonly apps: ReadonlyArray<{
            readonly findings: ReadonlyArray<{
              readonly reason: string;
              readonly severity: string;
            }>;
          }>;
        };
      };
      expect(
        parsedJson.data.apps.some((a) =>
          a.findings.some((f) => f.reason === "RulesBypassed" && f.severity === "warning"),
        ),
      ).toBe(true);

      expect(explained.code).toBe(0);
      expect(explained.stdout).toContain("no rules");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("Types.spec lint rules: flow-state/no-bare-export and flow-state/rules-argument", () => {
  it("flags bare export on machine, trait, subroutine and named export { X } alongside .rules(...), and non-arrow/identifier .rules arguments, while keeping valid usage clean", () => {
    const scratchDir = join(packageRoot, "tests", `.tmp-lint-${String(process.pid)}`);

    mkdirSync(scratchDir, { recursive: true });

    try {
      const badFile = join(scratchDir, "bad-rules.ts");
      const goodFile = join(scratchDir, "good-rules.ts");

      writeFileSync(
        badFile,
        [
          'import { definition, machine, subroutine, trait } from "../../src/index.ts";',
          "",
          'const Box = definition({ id: "Lint/Box", states: ["A"], events: {} });',
          "",
          "export const BareBox = machine(Box, ({ S }) => ({ default: S.A }));",
          "export const RuledBox = BareBox.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          "const NamedBare = machine(Box, ({ S }) => ({ default: S.A }));",
          "export { NamedBare };",
          "export const RuledNamed = NamedBare.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          'export const BareTrait = trait({ id: "Lint/Trait", hostEvents: {}, memory: {} }, () => ({}));',
          "export const RuledTrait = BareTrait.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          'export const BareSub = subroutine({ id: "Lint/Sub", states: ["A"], default: "A", hostEvents: {} }, () => ({ states: { A: {} } }));',
          "export const RuledSub = BareSub.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          "const pick = () => () => ({ invariants: { Ok: () => true } });",
          "const cond = true;",
          "export const CondBox = machine(Box, ({ S }) => ({ default: S.A })).rules(cond ? pick() : pick());",
          "export const CallBox = machine(Box, ({ S }) => ({ default: S.A })).rules(pick());",
        ].join("\n"),
      );

      writeFileSync(
        goodFile,
        [
          'import { definition, machine, rules, subroutine, trait } from "../../src/index.ts";',
          "",
          'export const Good = definition({ id: "Lint/Good", states: ["A"], events: {} });',
          "const BareGood = machine(Good, ({ S }) => ({ default: S.A }));",
          "const shared = rules(Good, () => ({ invariants: { Ok: () => true } }));",
          "export const RuledOne = BareGood.rules(() => ({ invariants: { Ok: () => true } }));",
          "export const RuledTwo = machine(Good, ({ S }) => ({ default: S.A })).rules(shared);",
          "",
          'const BareGoodTrait = trait({ id: "Lint/GoodTrait", hostEvents: {}, memory: {} }, () => ({}));',
          "export const RuledGoodTrait = BareGoodTrait.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          'const BareGoodSub = subroutine({ id: "Lint/GoodSub", states: ["A"], default: "A", hostEvents: {} }, () => ({ states: { A: {} } }));',
          "export const RuledGoodSub = BareGoodSub.rules(() => ({ invariants: { Ok: () => true } }));",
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

      expect(
        badCodes.filter((c) => c === "flow-state(no-bare-export)").length,
      ).toBeGreaterThanOrEqual(4);
      expect(
        badCodes.filter((c) => c === "flow-state(rules-argument)").length,
      ).toBeGreaterThanOrEqual(2);
      expect(goodCodes).not.toContain("flow-state(no-bare-export)");
      expect(goodCodes).not.toContain("flow-state(rules-argument)");
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  });
});
