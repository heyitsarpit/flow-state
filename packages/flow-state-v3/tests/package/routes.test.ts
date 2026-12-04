import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";

// The package's routes and bin (Package O1; FlowState O1): an explicit ESM exports map, no
// wildcard or deep import, and the `flow` bin. The server route joins with the Task that builds
// it; the five whose modules exist are mapped now.

const TargetPath = Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]);

const Targets = Schema.Record(Schema.String, TargetPath);

const PackageJson = Schema.Struct({
  exports: Schema.optionalKey(Schema.Record(Schema.String, Targets)),
  bin: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

const pkg = Schema.decodeUnknownSync(PackageJson)(
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")),
);

describe("the package's routes (Package O1)", () => {
  it("Package O1; ServerRendering O1: exports maps the root, react, testing, inspect, persistence and server routes, each an ESM import, and nothing else", () => {
    const routes = pkg.exports ?? {};

    expect(Object.keys(routes).toSorted()).toEqual(
      [".", "./inspect", "./persistence", "./react", "./server", "./testing"].toSorted(),
    );

    for (const target of Object.values(routes)) expect(Object.keys(target)).toContain("import");
  });

  it("CommandLine O1: the package has the flow bin, built from the CLI's bin module", () => {
    expect(pkg.bin).toEqual({ flow: "./dist/host/cli/bin.mjs" });
  });

  it("Package O1: each route's import and types are the built module of its source", () => {
    expect(pkg.exports?.["."]).toEqual({ types: "./dist/index.d.mts", import: "./dist/index.mjs" });
    expect(pkg.exports?.["./react"]).toEqual({
      types: "./dist/react/index.d.mts",
      import: "./dist/react/index.mjs",
    });
    expect(pkg.exports?.["./testing"]).toEqual({
      types: "./dist/host/testing/index.d.mts",
      import: "./dist/host/testing/index.mjs",
    });
  });

  it("Package O1: the inspect route exports only its Plan names, no internals a test or the bench reached for", async () => {
    const route = await import("../../src/host/inspect.ts");

    const named = new Set(["attachInspector", "inspect", "Model", "render", "trace"]);

    expect(Object.keys(route).filter((name) => !named.has(name))).toEqual([]);
    expect(Object.keys(route)).toEqual(expect.arrayContaining(["attachInspector", "inspect"]));
  });
});
