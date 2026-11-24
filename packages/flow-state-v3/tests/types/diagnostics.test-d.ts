import type { Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type { Evidence, ReportCode } from "../../src/host/inspect.ts";
import * as Root from "../../src/index.ts";
import { Diagnostic, type Code, type FlowError } from "../../src/index.ts";

// The Errors slice's public words (Diagnostics O1, O4; Operations R13, I18), two-sided under
// @convention.public-types. Each limit pin is the exact positive under the build's directive; the
// build deletes the directive once the word types.

declare const error: FlowError;

// StorageFailure's closed reasons (Operations, Catalog).
type StorageReason = "quota" | "closed" | "aborted" | "failed" | "silent";

describe("Diagnostic and FlowError (Diagnostics O1)", () => {
  it("code is the catalog's literal union, and a misspelt code is a type error", () => {
    const first = error.diagnostics[0];

    expectTypeOf(first.code).toEqualTypeOf<Code>();
    expectTypeOf(error.code).toEqualTypeOf<Code>();
    // @ts-expect-error Diagnostics O1: a misspelt code is a type error
    void (first.code === "StorageFailur");
  });

  it("details.reason is each code's closed reason union, narrowed by code", () => {
    const first = error.diagnostics[0];

    /* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
    if (first.code === "StorageFailure")
      // @ts-expect-error T100 builds details per code (Diagnostics O1); delete this line when it types
      expectTypeOf(first.details.reason).toEqualTypeOf<StorageReason>();
  });

  it("a Diagnostic is made from its data alone: summary and help come from the message table", () => {
    expectTypeOf<Diagnostic["summary"]>().toEqualTypeOf<string>();
    expectTypeOf<Diagnostic["help"]>().toEqualTypeOf<string>();

    // @ts-expect-error T100 builds the message table (Diagnostics O1); delete this line when it types
    void new Diagnostic({
      classification: "Failure",
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "closed" },
    });
  });

  it("FlowError carries typed evidence, not unknown", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
    // @ts-expect-error T114 builds evidence (Diagnostics O1; moved by the user 2026-11-25); delete this line when it types
    expectTypeOf(error.evidence).toEqualTypeOf<Option.Option<ReadonlyArray<Evidence>>>();
  });

  it("every code union is a subset of Code (Operations I18)", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
    // @ts-expect-error T100 builds the catalog (Operations R13, I18); delete this line when it types
    expectTypeOf<ReportCode>().toExtend<Code>();
  });
});

type Format = "text" | "terse" | "json";

describe("render and renderAll (Diagnostics O4)", () => {
  it("render takes a Diagnostic and renderAll a FlowError, each with an optional format, and both return text", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: each exact positive is its own line, which the build makes compile */
    // @ts-expect-error T100 builds render (Diagnostics O4); delete this line when it types
    expectTypeOf(Root.render).parameters.toEqualTypeOf<[Diagnostic, (Format | undefined)?]>();
    // @ts-expect-error T100 builds render (Diagnostics O4); delete this line when it types
    expectTypeOf(Root.render).returns.toEqualTypeOf<string>();
    // @ts-expect-error T100 builds renderAll (Diagnostics O4); delete this line when it types
    expectTypeOf(Root.renderAll).parameters.toEqualTypeOf<[FlowError, (Format | undefined)?]>();
    // @ts-expect-error T100 builds renderAll (Diagnostics O4); delete this line when it types
    expectTypeOf(Root.renderAll).returns.toEqualTypeOf<string>();
  });

  it("a user's report line types with no annotation", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: each exact positive is its own line, which the build makes compile */
    // @ts-expect-error T100 builds render (Diagnostics O4); delete this line when it types
    const lines = (e: FlowError) => e.diagnostics.map((d) => `${d.code}: ${Root.render(d)}`);

    expectTypeOf(lines).returns.toEqualTypeOf<Array<string>>();
  });
});
