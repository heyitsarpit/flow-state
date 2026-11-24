import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";

// The package's routes and bin (Package O1; FlowState O1): an explicit ESM exports map, no
// wildcard or deep import, and the `flow` bin. The react and server routes join with the Tasks
// that build them; the four whose modules exist are mapped now.

const Targets = Schema.Record(Schema.String, Schema.String);

const PackageJson = Schema.Struct({
  exports: Schema.optionalKey(Schema.Record(Schema.String, Targets)),
  bin: Schema.optionalKey(Targets),
});

const pkg = Schema.decodeUnknownSync(PackageJson)(
  JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")),
);

describe("the package's routes (Package O1)", () => {
  it("Package O1: exports maps the root, testing, inspect and persistence routes, each an ESM import, and nothing else", () => {
    const routes = pkg.exports ?? {};

    expect(Object.keys(routes).toSorted()).toEqual(
      [".", "./inspect", "./persistence", "./testing"].toSorted(),
    );

    for (const target of Object.values(routes)) expect(Object.keys(target)).toContain("import");
  });

  it("CommandLine O1: the package has the flow bin", () => {
    expect(Object.keys(pkg.bin ?? {})).toEqual(["flow"]);
  });

  it("Package O1: the inspect route exports only its Plan names, no internals a test or the bench reached for", async () => {
    const route = await import("../../src/host/inspect.ts");

    const named = new Set(["attachInspector", "inspect", "render", "trace"]);

    expect(Object.keys(route).filter((name) => !named.has(name))).toEqual([]);
  });
});
