import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { cli } from "../cli/run.ts";

const CheckFinding = Schema.Struct({ reason: Schema.String, severity: Schema.String });

const BadCheckJson = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      summary: Schema.Struct({ errors: Schema.Number }),
      apps: Schema.Array(Schema.Struct({ findings: Schema.Array(CheckFinding) })),
    }),
  }),
);

const AppsCheckJson = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      apps: Schema.Array(Schema.Struct({ findings: Schema.Array(CheckFinding) })),
    }),
  }),
);

const LintJson = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(Schema.Struct({ code: Schema.String, filename: Schema.String })),
  }),
);

const packageRoot = fileURLToPath(new URL("../..", import.meta.url));

describe("Rules V5, V6, O8: flow check terminals, RuleSubjectUnreachable, RulesBypassed, unknown keys, JSON format and flow explain", () => {
  it("reports TerminalLeft for ancestor, schedule, late operation ending, and subroutine exit; allows resetOn, self-transitions and state-guarded branches; proves RuleSubjectUnreachable", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-check-rules-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Effect, Schema } from "effect";`,
          `import { app, definition, deny, Flow, machine, subroutine, trait, transaction } from "${rootUrl}";`,
          `const writeOp = transaction({ id: "CheckRules/write", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.succeed({}) });`,
          `const Sub = subroutine({ id: "CheckRules/Sub", states: ["ASKING", "DONE"], default: "ASKING", hostEvents: { Finish: {} }, exits: { Done: Flow.exit({}) } }, ({ S, exits }) => ({ states: { ASKING: { on: { Finish: exits.Done } }, DONE: {} } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `const Slot = trait({ id: "CheckRules/Slot", hostEvents: {}, memory: {} }, () => ({}));`,
          `const SubCb = trait({ id: "CheckRules/SubCb", hostEvents: { Done: {} }, callbacks: { ping: Flow.callback({}) } }, ({ callbacks }) => ({ on: { Done: { notify: [callbacks.ping] } } }));`,
          `export const AncestorDef = definition({ id: "CheckRules/Ancestor", states: ["READY", "DONE", { SUB: Sub }], events: { LeaveAncestor: {} } });`,
          `export const SchedDef = definition({ id: "CheckRules/Sched", states: ["READY", "DONE"], events: {}, internalEvents: { Tick: {} }, schedules: { alarm: {} } });`,
          `export const SchedRootDef = definition({ id: "CheckRules/SchedRoot", states: ["READY", "DONE"], events: {}, internalEvents: { Tick: {} }, schedules: { alarm: {} } });`,
          `export const SubCbHostDef = definition({ id: "CheckRules/SubCbHost", states: ["READY", "DONE"], events: { Start: {} }, traits: { cb: SubCb } });`,
          `export const SubExitHostDef = definition({ id: "CheckRules/SubExitHost", states: ["READY", { DONE: Sub }], events: { Start: {}, FinishSub: {} } });`,
          `export const LateDef = definition({ id: "CheckRules/Late", states: ["READY", "DONE", "RECOVERED"], events: { Start: {} }, internalEvents: { Late: Flow.uncertain({}), Unk: Flow.uncertain({}) }, operations: ({ E }) => ({ writeOp: writeOp.outcomes({ success: E.Late, failure: {}, unknown: E.Unk }) }) });`,
          `export const GuardDef = definition({ id: "CheckRules/Guard", states: ["READY", { DONE: ["SAVED", "ARCHIVED"] }, { EXITHOST: Sub }, "AFTER_EXIT", "GHOST"], events: { Start: {}, LeaveAncestor: {}, DeadEv: {}, GuardedEv: {}, UnheardDeclaredEv: {} }, memory: { key: Flow.initial(Schema.String, "k") }, traits: { slot: Slot.resetOn(Schema.String) } });`,
          `export const AncestorLeak = machine(AncestorDef, ({ S }) => ({ default: S.READY, on: { LeaveAncestor: S.READY }, states: { READY: {}, DONE: {}, SUB: { exits: { Done: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const ScheduleLeak = machine(SchedDef, ({ S, E }) => ({ default: S.READY, states: { READY: {}, DONE: { schedules: { alarm: { schedule: "1 second", send: E.Tick } }, on: { Tick: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const ScheduleRootLeak = machine(SchedRootDef, ({ S, E }) => ({ default: S.READY, on: { Tick: S.READY }, states: { READY: {}, DONE: { schedules: { alarm: { schedule: "1 second", send: E.Tick } } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const CallbackLeak = machine(SubCbHostDef, ({ S, E }) => ({ default: S.READY, traits: { cb: { callbacks: { ping: { target: S.READY } } } }, states: { READY: { on: { Start: { target: S.DONE, raise: [E.cb.Done] } } }, DONE: {} } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const SubExitLeak = machine(SubExitHostDef, ({ S, E }) => ({ default: S.READY, states: { READY: { on: { Start: S.DONE } }, DONE: { on: { FinishSub: { raise: [E.DONE.Finish] } }, exits: { Done: S.READY } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const LateEndingLeak = machine(LateDef, ({ S, O }) => ({ default: S.READY, on: { Late: S.READY }, states: { READY: { on: { Start: { target: S.DONE, actions: [O.writeOp.commit(() => ({ id: "1" }))] } } }, DONE: { on: { Unk: { target: S.RECOVERED, actions: [O.writeOp.cancel] } } }, RECOVERED: {} } })).rules(({ S }) => ({ invariants: { RecInv: { in: S.RECOVERED, check: () => true } }, terminals: [S.DONE] }));`,
          `export const GuardExcluded = machine(GuardDef, ({ S, E }) => ({ default: S.READY, traits: { slot: { resetOn: ({ memory }) => memory.key } }, on: { LeaveAncestor: [{ guard: [S.READY], target: S.READY }, {}] }, states: { READY: { on: { Start: S.EXITHOST, GuardedEv: { guard: [() => false || deny("Never")], target: S.READY } } }, EXITHOST: { on: { Start: { raise: [E.EXITHOST.Finish] } }, exits: { Done: S.AFTER_EXIT } }, AFTER_EXIT: {}, DONE: { default: S.DONE.SAVED, states: { SAVED: { on: { Start: S.DONE.ARCHIVED } }, ARCHIVED: {} } }, GHOST: { on: { DeadEv: S.READY } } } })).rules(({ S, E, turn }) => ({ invariants: { ReachableInv: { in: S.READY, check: () => true }, AfterExitInv: { in: S.AFTER_EXIT, check: () => true }, GhostOnly: { in: S.GHOST, check: () => true } }, turns: { GhostEv: turn({ on: E.DeadEv, check: () => true }), GuardedOk: turn({ on: E.GuardedEv, check: () => true }), UnheardTurn: turn({ on: E.UnheardDeclaredEv, check: () => true }) }, terminals: [S.DONE] }));`,
          `export const badApp = app({ id: "bad-terminals", machines: { ancestor: AncestorLeak, sched: ScheduleLeak, schedRoot: ScheduleRootLeak, cb: CallbackLeak, exit: SubExitLeak, late: LateEndingLeak } });`,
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
      expect(badChecked.stdout).toContain("Unk");
      expect(badChecked.stdout).toContain("CheckRules/Sub");
      expect(badChecked.stdout).toContain("CheckRules/SubCb");

      expect(badJson.code).toBe(1);
      const parsedBad = Schema.decodeUnknownSync(BadCheckJson)(badJson.stdout);
      expect(parsedBad.data.summary.errors).toBeGreaterThanOrEqual(7);

      // The walk's warnings (a state no path enters) report beside them; every error is TerminalLeft.
      const badErrors = (parsedBad.data.apps[0]?.findings ?? []).filter(
        (f) => f.severity === "error",
      );

      expect(badErrors.length > 0 && badErrors.every((f) => f.reason === "TerminalLeft")).toBe(
        true,
      );

      expect(safeChecked.code).toBe(0);
      expect(safeChecked.stdout).not.toContain("TerminalLeft");
      expect(safeChecked.stdout).toContain("RuleSubjectUnreachable");
      expect(safeChecked.stdout).toContain("GhostOnly");
      expect(safeChecked.stdout).toContain("GhostEv");
      expect(safeChecked.stdout).toContain("UnheardTurn");
      expect(safeChecked.stdout).not.toContain("ReachableInv");
      expect(safeChecked.stdout).not.toContain("AfterExitInv");
      expect(safeChecked.stdout).not.toContain("GuardedOk");
      expect(safeChecked.stdout).not.toContain("LikelyStuck");

      expect(safeJson.code).toBe(0);
      const parsedSafe = Schema.decodeUnknownSync(AppsCheckJson)(safeJson.stdout);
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

  it("B7 & B8: proves TerminalLeft on nested subroutine exit taking parent exit and on abandoned .each trait callback; avoids false RuleSubjectUnreachable on whenAbandoned paths", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-check-b7-b8-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { Schema } from "effect";`,
          `import { app, definition, Flow, machine, subroutine, trait } from "${rootUrl}";`,
          `const InnerSub = subroutine({ id: "CheckRules/B7Inner", states: ["ASKING"], default: "ASKING", hostEvents: { Done: {} }, exits: { Out: Flow.exit({}) } }, ({ exits }) => ({ states: { ASKING: { on: { Done: exits.Out } } } }));`,
          `export const OuterLeakSub = subroutine({ id: "CheckRules/B7Outer", states: ["WORK", { DONE: InnerSub }], default: "WORK", hostEvents: { EnterDone: {}, TriggerInner: {} }, exits: { OuterOut: Flow.exit({}) } }, ({ S, E, exits }) => ({ states: { WORK: { on: { EnterDone: S.DONE } }, DONE: { on: { TriggerInner: { raise: [E.DONE.Done] } }, exits: { Out: exits.OuterOut } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const OuterHost = machine(definition({ id: "CheckRules/B7Host", states: ["READY", { RUN: OuterLeakSub }, "LEFT"], events: { Start: {}, Go: {}, Fire: {} } }), ({ S, E }) => ({ default: S.READY, states: { READY: { on: { Start: S.RUN } }, RUN: { on: { Go: { raise: [E.RUN.EnterDone] }, Fire: { raise: [E.RUN.TriggerInner] } }, exits: { OuterOut: S.LEFT } }, LEFT: {} } }));`,
          `export const OuterSafeSub = subroutine({ id: "CheckRules/B7OuterSafe", states: ["WORK", { DONE: InnerSub }], default: "WORK", hostEvents: { EnterDone: {}, TriggerInner: {} }, exits: { OuterOut: Flow.exit({}) } }, ({ S, E, exits }) => ({ states: { WORK: { on: { EnterDone: S.DONE } }, DONE: { on: { TriggerInner: { raise: [E.DONE.Done] } }, exits: { Out: [{ guard: [S.WORK], target: exits.OuterOut }, {}] } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const OuterSafeHost = machine(definition({ id: "CheckRules/B7SafeHost", states: ["READY", { RUN: OuterSafeSub }, "LEFT"], events: { Start: {}, Go: {}, Fire: {} } }), ({ S, E }) => ({ default: S.READY, states: { READY: { on: { Start: S.RUN } }, RUN: { on: { Go: { raise: [E.RUN.EnterDone] }, Fire: { raise: [E.RUN.TriggerInner] } }, exits: { OuterOut: S.LEFT } }, LEFT: {} } }));`,
          `const AbandonTrait = trait({ id: "CheckRules/B8Trait", hostEvents: {}, memory: { id: Flow.input(Schema.String) }, callbacks: { dropped: Flow.callback({}) } }, ({ callbacks }) => ({ whenAbandoned: [callbacks.dropped] }));`,
          `export const EachAbandonLeak = machine(definition({ id: "CheckRules/B8EachLeak", states: ["READY", "DONE"], events: { EnterDone: {}, DropItem: {} }, memory: { items: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), [{ id: "1" }]) }, traits: { watchers: AbandonTrait.each({ of: "items", by: "id", max: 5 }) } }), ({ S }) => ({ default: S.READY, traits: { watchers: { callbacks: { dropped: { target: S.READY } } } }, states: { READY: { on: { EnterDone: S.DONE } }, DONE: { on: { DropItem: { updateMemory: () => ({ items: [] }) } } } } })).rules(({ S }) => ({ terminals: [S.DONE] }));`,
          `export const EachAbandonReach = machine(definition({ id: "CheckRules/B8EachReach", states: ["READY", "RECOVERED"], events: { DropItem: {} }, memory: { items: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), [{ id: "1" }]) }, traits: { watchers: AbandonTrait.each({ of: "items", by: "id", max: 5 }) } }), ({ S }) => ({ default: S.READY, traits: { watchers: { callbacks: { dropped: { target: S.RECOVERED } } } }, states: { READY: { on: { DropItem: { updateMemory: () => ({ items: [] }) } } }, RECOVERED: {} } })).rules(({ S }) => ({ invariants: { RecInv: { in: S.RECOVERED, check: () => true } } }));`,
          `export const b7App = app({ id: "b7-leak", machines: { host: OuterHost } });`,
          `export const b8LeakApp = app({ id: "b8-leak", machines: { leak: EachAbandonLeak } });`,
          `export const b7b8SafeApp = app({ id: "b7-b8-safe", machines: { safeExit: OuterSafeHost, safeAbandon: EachAbandonReach } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { b7App, b8LeakApp, b7b8SafeApp } from "./app.ts";`,
          `export default defineConfig({ apps: [{ app: b7App, stories: [] }, { app: b8LeakApp, stories: [] }, { app: b7b8SafeApp, stories: [] }] });`,
        ].join("\n"),
      );

      const [b7Checked, b8Checked, safeChecked] = await Promise.all([
        cli(["check", "--app", "b7-leak", "--project-root", root]),
        cli(["check", "--app", "b8-leak", "--project-root", root]),
        cli(["check", "--app", "b7-b8-safe", "--project-root", root]),
      ]);

      expect(b7Checked.code).toBe(1);
      expect(b7Checked.stdout).toContain("TerminalLeft");
      expect(b7Checked.stdout).toContain("CheckRules/B7Inner");

      expect(b8Checked.code).toBe(1);
      expect(b8Checked.stdout).toContain("TerminalLeft");
      expect(b8Checked.stdout).toContain("CheckRules/B8Trait");

      expect(safeChecked.code).toBe(0);
      expect(safeChecked.stdout).not.toContain("TerminalLeft");
      expect(safeChecked.stdout).not.toContain("RuleSubjectUnreachable");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses unknown rules keys, empty terminals, and duplicate terminals in flow check (Types R9, Rules V5)", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-check-refusals-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;
      const looseUrl = new URL("../../src/test/loose.ts", import.meta.url).href;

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
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "shared.ts"),
        [
          `import { app, definition, machine, trait } from "${rootUrl}";`,
          `export const Box = definition({ id: "CheckRules/Box", states: ["OPEN"], events: {} });`,
          `export const BareOnly = definition({ id: "CheckRules/BareOnly", states: ["OPEN"], events: {} });`,
          `const Sub = trait({ id: "CheckRules/SharedTrait", hostEvents: {}, memory: {} }, () => ({}));`,
          `const RuledSub = Sub.rules(() => ({ invariants: { Ok: () => true } }));`,
          `const HostBare = machine(definition({ id: "CheckRules/HostBare", states: ["OPEN"], events: {}, traits: { sub: Sub } }), ({ S }) => ({ default: S.OPEN }));`,
          `const HostRuled = machine(definition({ id: "CheckRules/HostRuled", states: ["OPEN"], events: {}, traits: { sub: RuledSub } }), ({ S }) => ({ default: S.OPEN }));`,
          `export const BareBox = machine(Box, ({ S }) => ({ default: S.OPEN }));`,
          `export const RuledBox = BareBox.rules(() => ({ invariants: { Positive: () => true } }));`,
          `export const BareOnlyMachine = machine(BareOnly, ({ S }) => ({ default: S.OPEN }));`,
          `export const bareApp = app({ id: "bare-box", machines: { box: BareBox, solo: BareOnlyMachine } });`,
          `export const sameApp = app({ id: "mixed-box", machines: { bare: HostBare, ruled: HostRuled } });`,
          `export const ruledApp = app({ id: "ruled-box", machines: { box: RuledBox } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        [
          `import { defineConfig } from "${testingUrl}";`,
          `import { bareApp, ruledApp, sameApp } from "./shared.ts";`,
          `export default defineConfig({ apps: [{ app: bareApp, stories: [] }, { app: sameApp, stories: [] }, { app: ruledApp, stories: [] }] });`,
        ].join("\n"),
      );

      const [checked, checkedJson, explainedBare, explainedRuled] = await Promise.all([
        cli(["check", "--project-root", root]),
        cli(["check", "--format", "json", "--project-root", root]),
        cli(["explain", "CheckRules/BareOnly", "--project-root", root]),
        cli(["explain", "CheckRules/Box", "--app", "ruled-box", "--project-root", root]),
      ]);

      expect(checked.code).toBe(0);
      expect(checked.stdout).toContain("RulesBypassed");
      const parsedJson = Schema.decodeUnknownSync(AppsCheckJson)(checkedJson.stdout);

      const bypassApps = parsedJson.data.apps.filter((a) =>
        a.findings.some((f) => f.reason === "RulesBypassed" && f.severity === "warning"),
      );

      expect(bypassApps).toHaveLength(2);

      expect(explainedBare.code).toBe(0);
      expect(explainedBare.stdout).toContain("CheckRules/BareOnly · 0 rules");
      expect(explainedRuled.code).toBe(0);
      expect(/invariant +Positive/u.test(explainedRuled.stdout)).toBe(true);

      for (const badKey of ["TerminalLeft", "RuleSubjectUnreachable", "RulesBypassed"]) {
        const badSilenceDir = join(root, `silence-${badKey}`);
        mkdirSync(badSilenceDir, { recursive: true });
        writeFileSync(join(badSilenceDir, "package.json"), '{ "type": "module" }');
        writeFileSync(
          join(badSilenceDir, "flow.config.ts"),
          [
            `import { defineConfig } from "${testingUrl}";`,
            `const rawSilence = JSON.parse('{"${badKey}":["x"]}');`,
            `export default defineConfig({ apps: [], stories: [], silence: rawSilence });`,
          ].join("\n"),
        );

        const rejectedConfig = await cli(["check", "--project-root", badSilenceDir]);
        expect(rejectedConfig.code).toBe(2);
      }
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
          'import { definition, machine, rules as flowRules, subroutine, trait } from "../../src/index.ts";',
          "",
          'const Box = definition({ id: "Lint/Box", states: ["A"], events: {} });',
          "",
          "export const BareBox = machine(Box, ({ S }) => ({ default: S.A }));",
          "export const RuledBox = BareBox.rules(() => ({ invariants: { Ok: () => true } }));",
          "",
          "const NamedBare = machine(Box, ({ S }) => ({ default: S.A }));",
          "const AliasBare = NamedBare;",
          "export { AliasBare };",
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
          "export const AliasedCall = flowRules(Box, pick());",
        ].join("\n"),
      );

      writeFileSync(
        goodFile,
        [
          'import { definition, machine, rules as flowRules, subroutine, trait } from "../../src/index.ts";',
          "",
          'export const Good = definition({ id: "Lint/Good", states: ["A"], events: {} });',
          "const BareGood = machine(Good, ({ S }) => ({ default: S.A }));",
          "const shared = flowRules(Good, () => ({ invariants: { Ok: () => true } }));",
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

      const parsed = Schema.decodeUnknownSync(LintJson)(lint.stdout);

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
      ).toBeGreaterThanOrEqual(3);
      expect(goodCodes).not.toContain("flow-state(no-bare-export)");
      expect(goodCodes).not.toContain("flow-state(rules-argument)");
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  });
});
