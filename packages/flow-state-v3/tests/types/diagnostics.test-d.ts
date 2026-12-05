import type { Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import type { Evidence, ReportCode } from "../../src/host/inspect.ts";
import { StorageFailure } from "../../src/host/persistence.ts";
import * as Root from "../../src/index.ts";
import { Diagnostic, type Code, type FlowError } from "../../src/index.ts";

// The Errors slice's public words (Diagnostics O1, O4; Operations R13, I18), two-sided under
// @convention.public-types. Each limit pin is the exact positive under the build's directive; the
// build deletes the directive once the word types.

declare const error: FlowError;

// StorageFailure's closed reasons (Operations, Catalog): a store's four, and why a forget called no
// store.
type StorageFailureReason =
  | "quota"
  | "closed"
  | "aborted"
  | "failed"
  | "fenced"
  | "unbooted"
  | "unloaded"
  | "unsaved"
  | "overdue"
  | "late"
  | "stopped";

// SchemaValidation's closed reasons (Diagnostics O1; Changes R20).
type SchemaValidationReason = "InputRefused" | "InputUnencodable" | "PropsRefused";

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
      expectTypeOf(first.details.reason).toEqualTypeOf<StorageFailureReason>();
  });

  it("SchemaValidation narrows details.reason to its closed union with PropsRefused (Diagnostics O1; Changes R20)", () => {
    const first = error.diagnostics[0];

    if (first.code === "SchemaValidation") {
      expectTypeOf(first.details.reason).toEqualTypeOf<SchemaValidationReason>();
      // @ts-expect-error Diagnostics O1: a misspelt SchemaValidation reason is a type error
      void (first.details.reason === "PropsRefusd");
      // @ts-expect-error Diagnostics O1: an unaccepted props reason is refused by SchemaValidation
      void (first.details.reason === "BadProps");
    }

    expectTypeOf(
      new Diagnostic({
        classification: "Failure",
        code: "SchemaValidation",
        path: ["Search/Pager", "props"],
        details: {
          reason: "PropsRefused",
          name: "size",
          other: "setProps",
        },
      }),
    ).toEqualTypeOf<Diagnostic>();

    void new Diagnostic({
      classification: "Failure",
      code: "SchemaValidation",
      path: ["Search/Pager", "props"],
      details: {
        // @ts-expect-error Diagnostics O1: BadProps is not a SchemaValidation reason
        reason: "BadProps",
        name: "size",
        other: "setProps",
      },
    });

    const validationReason = (d: Diagnostic) =>
      d.code === "SchemaValidation" ? d.details.reason : undefined;

    expectTypeOf(validationReason).returns.toEqualTypeOf<SchemaValidationReason | undefined>();
  });

  it("a Diagnostic is made from its data alone: summary and help come from the message table", () => {
    expectTypeOf<Diagnostic["summary"]>().toEqualTypeOf<string>();
    expectTypeOf<Diagnostic["help"]>().toEqualTypeOf<string>();
    expectTypeOf(
      new Diagnostic({
        classification: "Failure",
        code: "StorageFailure",
        path: ["dispose", "forget"],
        details: { reason: "closed" },
      }),
    ).toEqualTypeOf<Diagnostic>();

    void new Diagnostic({
      classification: "Failure",
      code: "StorageFailure",
      path: ["dispose", "forget"],
      details: { reason: "closed" },
      // @ts-expect-error Diagnostics O1: a Diagnostic stores no sentence; its summary is the message table's
      summary: "the store did not answer",
    });
  });

  it("a store raises only a store's own five reasons, never a forget's", () => {
    const refused = new StorageFailure({ reason: "quota" });

    expectTypeOf(refused.reason).toEqualTypeOf<
      "quota" | "closed" | "aborted" | "failed" | "fenced"
    >();

    // @ts-expect-error Operations, Catalog: unbooted is a forget's reason, which no store raises
    void new StorageFailure({ reason: "unbooted" });
  });

  it("FlowError carries typed evidence, not unknown", () => {
    expectTypeOf(error.evidence).toEqualTypeOf<Option.Option<ReadonlyArray<Evidence>>>();
  });

  it("every code union is a subset of Code (Operations I18)", () => {
    /* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
    expectTypeOf<ReportCode>().toExtend<Code>();
  });

  it("Diagnostics O2; Package O1: ServerOnlyImport is in Code and pins named details", () => {
    expectTypeOf(
      new Diagnostic({
        classification: "Defect",
        code: "ServerOnlyImport",
        path: ["flow-state/server"],
        details: { name: "flow-state/server" },
      }),
    ).toEqualTypeOf<Diagnostic>();

    void new Diagnostic({
      classification: "Defect",
      code: "ServerOnlyImport",
      path: ["flow-state/server"],
      details: {
        // @ts-expect-error Diagnostics O2: ServerOnlyImport carries no reason field
        reason: "NotServer",
      },
    });

    // @ts-expect-error Diagnostics O2: misspelt ServerOnlyImport is refused by Code
    void ("ServerOnlyImports" satisfies Code);
  });
});

type Format = "text" | "terse" | "json";

describe("render and renderAll (Diagnostics O4)", () => {
  it("render takes a Diagnostic and renderAll a FlowError, each with an optional format, and both return text", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: each exact positive is its own line, which the build makes compile */
    expectTypeOf(Root.render).parameters.toEqualTypeOf<[Diagnostic, (Format | undefined)?]>();
    expectTypeOf(Root.render).returns.toEqualTypeOf<string>();
    expectTypeOf(Root.renderAll).parameters.toEqualTypeOf<[FlowError, (Format | undefined)?]>();
    expectTypeOf(Root.renderAll).returns.toEqualTypeOf<string>();
  });

  it("a user's report line types with no annotation", () => {
    /* oxlint-disable flow-state/paired-refusals, import/namespace -- limit pins: each exact positive is its own line, which the build makes compile */
    const lines = (e: FlowError) => e.diagnostics.map((d) => `${d.code}: ${Root.render(d)}`);

    expectTypeOf(lines).returns.toEqualTypeOf<Array<string>>();
  });
});
