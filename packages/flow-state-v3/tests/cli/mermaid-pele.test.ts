import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Option, Result, Schema } from "effect";
import { PeleError, render as peleRender } from "pele";
import { describe, expect, it } from "vite-plus/test";
import { Model, render as renderModel } from "../../src/host/inspect.ts";
import { diagramsOf, documentOf } from "./output.ts";
import { cli } from "./run.ts";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const walkRoot = fileURLToPath(new URL("./projects/walk", import.meta.url));
const lazyRoot = fileURLToPath(new URL("./projects/lazy-clean", import.meta.url));
const at = (root: string) => ["--project-root", root];

// Splits render(model, "mermaid") into its individual diagram blocks: each starts at
// `stateDiagram-v2` or `flowchart ...`.
const modelDiagramsOf = (rendered: string) =>
  rendered
    .split(/(?=^(?:stateDiagram-v2|flowchart\b))/mu)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

const peleCheck = (label: string, source: string) =>
  Result.try({
    try: () => {
      const rendered = peleRender(source);

      if (!rendered.svg.includes("<svg")) return `${label}: empty svg`;

      return "";
    },
    catch: (error) =>
      `${label}: ${error instanceof PeleError ? `${error.code}: ${error.message}` : String(error)}`,
  });

describe("Mermaid output renders cleanly with pele (Inspection O6)", () => {
  it("renders every flow graph --format mermaid block across the fixture apps and walk project without PeleError", async () => {
    const [fixturesOut, walkOut, lazyOut] = await Promise.all([
      cli(["graph", "--format", "mermaid", ...at(projectRoot)]),
      cli(["graph", "--format", "mermaid", ...at(walkRoot)]),
      cli(["graph", "--format", "mermaid", ...at(lazyRoot)]),
    ]);

    expect([fixturesOut.code, walkOut.code, lazyOut.code]).toEqual([0, 0, 0]);

    const blocks = [
      ...diagramsOf(fixturesOut.stdout),
      ...diagramsOf(walkOut.stdout),
      ...diagramsOf(lazyOut.stdout),
    ];

    expect(blocks.length).toBeGreaterThan(20);

    const errors = blocks
      .map((block) =>
        Result.match(peleCheck(block.heading, block.body), {
          onSuccess: (msg) => msg,
          onFailure: (err) => err,
        }),
      )
      .filter((msg) => msg !== "");

    expect(errors).toEqual([]);
  }, 30_000);

  it("renders every machine diagram and app flowchart produced by render(model, 'mermaid') without PeleError", async () => {
    const graphJson = await cli(["graph", "--format", "json", ...at(projectRoot)]);

    expect(graphJson.code).toBe(0);

    const doc = Option.getOrThrow(documentOf(graphJson.stdout));

    const models = Schema.decodeUnknownSync(Schema.Struct({ models: Schema.Array(Model) }))(
      doc.data,
    ).models;

    const blocks = models.flatMap((model) =>
      modelDiagramsOf(renderModel(model, "mermaid")).map((body, index) => ({
        label: `${model.appId}#${String(index)}`,
        body,
      })),
    );

    expect(blocks.length).toBeGreaterThan(20);

    const errors = blocks
      .map(({ label, body }) =>
        Result.match(peleCheck(label, body), {
          onSuccess: (msg) => msg,
          onFailure: (err) => err,
        }),
      )
      .filter((msg) => msg !== "");

    expect(errors).toEqual([]);
  }, 30_000);
});

describe("Mermaid guard polarity, fragment wording, and app send edges (Inspection O6)", () => {
  it("draws guarded transitions as 'unless ... denies' rather than inverted 'denied by' polarity", async () => {
    const out = await cli([
      "graph",
      "Shop/CheckoutFlow",
      "--app",
      "shop",
      "--format",
      "mermaid",
      ...at(projectRoot),
    ]);

    expect(out.code).toBe(0);
    expect(out.stdout).not.toContain("denied by");
    expect(out.stdout).toContain("Begin, unless EmptyCart or CartBusy denies");
    expect(out.stdout).toContain("PaymentChanged, unless NotPaid denies");
    expect(out.stdout).toContain("CartChanged, unless CartNotEmpty denies");
    expect(out.stdout).toContain("AddressTyped passes Typed to form");
    expect(out.stdout).toContain("PayByCard passes Submit to card");
    expect(out.stdout).not.toContain("raises form.Typed");
    expect(out.stdout).not.toContain("raises card.Submit");
  });

  it("draws no send edges on the app flowchart and tags lazy entries in both CLI text and Mermaid", async () => {
    const [shopMermaid, lazyMermaid, lazyText] = await Promise.all([
      cli(["graph", "--app", "shop", "--format", "mermaid", ...at(projectRoot)]),
      cli(["graph", "--format", "mermaid", ...at(lazyRoot)]),
      cli(["graph", ...at(lazyRoot)]),
    ]);

    expect([shopMermaid.code, lazyMermaid.code, lazyText.code]).toEqual([0, 0, 0]);
    expect(shopMermaid.stdout).not.toContain("==>");
    expect(shopMermaid.stdout).not.toContain("sends PayRequested");
    expect(shopMermaid.stdout).toContain("Legend:");
    expect(shopMermaid.stdout).toContain("GUEST, SIGNED_IN");
    expect(shopMermaid.stdout).toContain("BROWSING");
    expect(lazyMermaid.stdout).toContain("lazy");
    expect(lazyText.stdout).toContain("lazy");
  });

  it("renders compound-state subroutines and root transitions targeting nested substates cleanly with pele", async () => {
    const root = mkdtempSync(join(tmpdir(), "flow-compound-sub-mermaid-"));

    try {
      const testingUrl = new URL("../../src/host/testing/index.ts", import.meta.url).href;
      const rootUrl = new URL("../../src/index.ts", import.meta.url).href;

      writeFileSync(join(root, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(root, "app.ts"),
        [
          `import { app, definition, Flow, machine, subroutine } from "${rootUrl}";`,
          `export const InnerSub = subroutine(`,
          `  { id: "CompSub/InnerSub", states: [{ INNER: ["S1", "S2"] }], hostEvents: {}, exits: { Done: Flow.exit({}) } },`,
          `  ({ S }) => ({ default: S.INNER, states: { INNER: { default: S.INNER.S1 } } }),`,
          `);`,
          `export const Host = definition({`,
          `  id: "CompSub/Host",`,
          `  states: ["IDLE", { WORK: [{ SUB: InnerSub }, "LEAF"] }],`,
          `  events: { Begin: {}, JumpA: {} },`,
          `});`,
          `export const HostMachine = machine(Host, ({ S }) => ({`,
          `  default: S.IDLE,`,
          `  on: { JumpA: S.WORK.LEAF },`,
          `  states: {`,
          `    IDLE: { on: { Begin: S.WORK } },`,
          `    WORK: { default: S.WORK.LEAF, states: { SUB: { exits: { Done: S.IDLE } } } },`,
          `  },`,
          `}));`,
          `export const compApp = app({ id: "comp-sub", machines: { host: HostMachine } });`,
        ].join("\n"),
      );
      writeFileSync(
        join(root, "flow.config.ts"),
        `import { defineConfig } from "${testingUrl}";\nimport { compApp } from "./app.ts";\nexport default defineConfig({ apps: [{ app: compApp, stories: [] }] });`,
      );

      const [hostOut, subOut] = await Promise.all([
        cli(["graph", "CompSub/Host", "--format", "mermaid", ...at(root)]),
        cli(["graph", "CompSub/InnerSub", "--format", "mermaid", ...at(root)]),
      ]);

      expect([hostOut.code, subOut.code]).toEqual([0, 0]);
      const blocks = [...diagramsOf(hostOut.stdout), ...diagramsOf(subOut.stdout)];
      expect(blocks.length).toBe(2);
      expect(hostOut.stdout).toContain('state "CompSub/InnerSub"');
      expect(hostOut.stdout).not.toContain("WORK --> WORK_LEAF");

      for (const block of blocks) {
        expect(Result.getOrThrow(peleCheck(block.heading, block.body))).toBe("");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
