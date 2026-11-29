import { Redacted, type Result } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import {
  attachInspector,
  type InspectorAttachment,
  type InspectorBuffer,
  type InspectorRecord,
  inspect,
  Model,
  render,
  type RuntimeCut,
  trace,
  type TraceComparison,
  type TraceCoverage,
  type TraceFilters,
  type TraceSections,
  type TraceSummary,
  type DigestedEvidence,
} from "../../src/host/inspect.ts";
import type { Trace } from "../../src/host/trace.ts";
import type { JsonValue } from "../../src/host/testing/index.ts";
import type { FlowError } from "../../src/index.ts";
import { workspace, workspaceSetup } from "../../fixtures/session/app.ts";

// The inspection words (Inspection R2, R8, R11, R12, R13; public types PT4, PT7). Each
// `@ts-expect-error` names the rule its line breaks; beside it the correct use of the same
// parameter is asserted exactly, so a wrong line cannot fail because the type became `never`.

const runtime = workspaceSetup.construct();

describe("Inspection R1, R2: inspect(app) is a Promise of the exported Model Schema's type", () => {
  it("inspect(app) returns Promise<Model>, and Model is the Schema's Type", () => {
    expectTypeOf(inspect(workspace)).toEqualTypeOf<Promise<Model>>();
    expectTypeOf<Model>().toEqualTypeOf<typeof Model.Type>();

    // @ts-expect-error Inspection R1: inspect reads an app or a Runtime, not a setup
    void inspect(workspaceSetup);
  });

  it("PT4: the Model's ids are string, a stated widening; the user snippet types with no annotation", async () => {
    const ids = (await inspect(workspace)).machines.map((machine) => machine.id);

    expectTypeOf(await inspect(workspace)).toEqualTypeOf<Model>();

    expectTypeOf(ids).toEqualTypeOf<Array<string>>();
    expectTypeOf<Model["machines"]>().toEqualTypeOf<ReadonlyArray<Model["machines"][number]>>();
    expectTypeOf<Model["appId"]>().toEqualTypeOf<string>();
    expectTypeOf<Model["appFingerprint"]>().toEqualTypeOf<string>();

    // @ts-expect-error Inspection R2: a Model member is read by its name, `machines`
    void (await inspect(workspace)).machine;
  });

  it("Inspection R1: an entry's loading is eager or lazy, nothing else", () => {
    expectTypeOf<Model["entries"][number]["loading"]>().toEqualTypeOf<"eager" | "lazy">();
    expectTypeOf<Model["entries"][number]>().toEqualTypeOf<{
      readonly name: string;
      readonly id: string;
      readonly loading: "eager" | "lazy";
    }>();

    const loading = (value: Model["entries"][number]["loading"]) => value;

    expectTypeOf(loading("lazy")).toEqualTypeOf<"eager" | "lazy">();

    // @ts-expect-error Inspection R1: a loading other than eager or lazy is refused
    void loading("deferred");
  });

  it("Inspection R2: a schedule lists its send, arming, key, restartOn and pause reasons; a guard its deny codes", () => {
    type Machine = Model["machines"][number];

    expectTypeOf<Machine["schedules"][number]>().toEqualTypeOf<{
      readonly name: string;
      readonly state: string;
      readonly send: string;
      readonly onEntry: boolean;
      readonly armOn: ReadonlyArray<string>;
      readonly disarmOn: ReadonlyArray<string>;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- pins the Model Schema's NullOr: plain JSON for tools
      readonly key: ReadonlyArray<{ readonly name: string; readonly sensitive: boolean }> | null;
      readonly restartOn: boolean;
      readonly pauseReasons: ReadonlyArray<string>;
    }>();
    expectTypeOf<Machine["transitions"][number]["guards"][number]["denyCodes"]>().toEqualTypeOf<
      ReadonlyArray<string>
    >();
    expectTypeOf<Machine["emits"][number]["fields"][number]>().toEqualTypeOf<{
      readonly name: string;
      readonly sensitive: boolean;
    }>();
  });
});

describe("Inspection R5: inspect(runtime) stays the synchronous cut", () => {
  it("inspect(runtime) returns the RuntimeCut of the app's definitions, not a Promise", () => {
    expectTypeOf(inspect(runtime)).toEqualTypeOf<
      ReturnType<typeof inspect<never, typeof workspace>>
    >();
    expectTypeOf(inspect(runtime).lifecycle).toEqualTypeOf<RuntimeCut["lifecycle"]>();

    // @ts-expect-error Inspection R5: the cut is not a Promise
    void inspect(runtime).then;
  });
});

describe("Inspection R8: attachInspector's buffered form", () => {
  it("attachInspector(runtime, { capacity }) returns an InspectorBuffer", () => {
    expectTypeOf(attachInspector(runtime, { capacity: 8 })).toEqualTypeOf<InspectorBuffer>();
    expectTypeOf(attachInspector(runtime, {})).toEqualTypeOf<InspectorBuffer>();
    expectTypeOf<ReturnType<InspectorBuffer["snapshot"]>>().toEqualTypeOf<{
      readonly records: ReadonlyArray<InspectorRecord>;
    }>();
    expectTypeOf<InspectorBuffer["drain"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<InspectorBuffer["dispose"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<InspectorBuffer["clear"]>().toEqualTypeOf<() => void>();

    // @ts-expect-error Inspection R8: the option is named capacity
    void attachInspector(runtime, { size: 8 });

    // @ts-expect-error Inspection R8: a capacity is a number
    void attachInspector(runtime, { capacity: "8" });
  });

  it("InspectorRecord's tags are Evidence, Missed, Snapshot and SinkFailed", () => {
    expectTypeOf<InspectorRecord["_tag"]>().toEqualTypeOf<
      "Evidence" | "Missed" | "Snapshot" | "SinkFailed"
    >();
    expectTypeOf<
      Extract<InspectorRecord, { readonly _tag: "Missed" }>["through"]
    >().toEqualTypeOf<number>();
  });

  it("Inspection R10: a record's evidence is its digested form, not the raw Evidence", () => {
    type Carried = Extract<InspectorRecord, { readonly _tag: "Evidence" }>["evidence"];

    expectTypeOf<Carried>().toEqualTypeOf<DigestedEvidence>();
    expectTypeOf<Carried["holder"]>().toEqualTypeOf<JsonValue>();

    const card = (record: Carried) => record["cardNumber"];

    const read = (record: Carried) => {
      expectTypeOf(card(record)).toEqualTypeOf<JsonValue | undefined>();
      expectTypeOf(Redacted.value(Redacted.make("4242"))).toEqualTypeOf<string>();

      // @ts-expect-error Inspection R10: a digested field is JSON, so Redacted.value cannot read it
      void Redacted.value(card(record));
    };

    void read;
  });
});

describe("Inspection R11, R13: trace.export, trace.import and the projections", () => {
  it("export returns bytes; import returns the Trace and refuses by throwing, as the Plan says", () => {
    expectTypeOf(trace.export).toEqualTypeOf<(run: Trace) => Uint8Array>();
    expectTypeOf(trace.import).toEqualTypeOf<(bytes: Uint8Array) => Trace>();

    // @ts-expect-error Inspection R11: import reads bytes, not text
    void trace.import("{}");
  });

  it("sections takes a Trace and optional data filters and returns the closed section list", () => {
    expectTypeOf(trace.sections).parameter(1).toEqualTypeOf<TraceFilters | undefined>();
    expectTypeOf(trace.sections).returns.toEqualTypeOf<TraceSections>();
    expectTypeOf<keyof TraceSections>().toEqualTypeOf<
      | "transitions"
      | "sends"
      | "emits"
      | "schedules"
      | "lifecycle"
      | "resources"
      | "lanes"
      | "endings"
      | "repairs"
      | "restore"
      | "hydration"
      | "adoption"
      | "diagnostics"
    >();

    const project = (run: Trace) => {
      expectTypeOf(trace.sections(run, { issuesOnly: true })).toEqualTypeOf<TraceSections>();

      // @ts-expect-error Inspection R13: the issues filter is named issuesOnly
      void trace.sections(run, { issues: true });
    };

    void project;
  });

  it("compare answers a TraceComparison or a FlowError; coverage and summary are plain data", () => {
    expectTypeOf(trace.compare).returns.toEqualTypeOf<Result.Result<TraceComparison, FlowError>>();
    expectTypeOf<TraceComparison["_tag"]>().toEqualTypeOf<"Equal" | "Different">();
    expectTypeOf(trace.coverage).returns.toEqualTypeOf<TraceCoverage>();
    expectTypeOf<TraceSummary["outcome"]>().toEqualTypeOf<"completed" | "failed">();
  });
});

describe("Inspection R12: render prints a Model in one of three formats", () => {
  it("render(model, format) returns text", async () => {
    const model = await inspect(workspace);

    expectTypeOf(render(model, "mermaid")).toEqualTypeOf<string>();
    expectTypeOf(render).parameter(1).toEqualTypeOf<"text" | "json" | "mermaid">();

    // @ts-expect-error Inspection R12: the formats are text, json and mermaid
    void render(model, "svg");
  });
});

describe("Inspection R5, R8, R11: the cut's members, a callback's attachment and the Trace header (Q9)", () => {
  it("Inspection R5: the cut carries its sequence, clock, version, releasing calls and persistence", () => {
    expectTypeOf<RuntimeCut["sequence"]>().toEqualTypeOf<number>();
    expectTypeOf<RuntimeCut["now"]>().toEqualTypeOf<number>();
    expectTypeOf<RuntimeCut["version"]>().toEqualTypeOf<number>();
    expectTypeOf<RuntimeCut["persistence"]>().toEqualTypeOf<
      "Persisted" | "NoPersistence" | "SecondTabNoPersistence"
    >();
    expectTypeOf<RuntimeCut["releasing"][number]>().toEqualTypeOf<{
      readonly operation: string;
      readonly key: string;
      readonly age: number;
      readonly overdue: boolean;
    }>();
    expectTypeOf<RuntimeCut["actors"][number]["schedules"][number]["status"]>().toEqualTypeOf<
      "running" | "paused"
    >();
    expectTypeOf<RuntimeCut["streams"][number]["flags"]>().toEqualTypeOf<ReadonlyArray<string>>();

    expectTypeOf(inspect(runtime).now).toEqualTypeOf<number>();

    // @ts-expect-error Inspection R5: the cut names its clock `now`
    void inspect(runtime).clock;
  });

  it("Inspection R8: a callback's attachment drains and disposes with Promises", () => {
    expectTypeOf(attachInspector(runtime, () => undefined)).toEqualTypeOf<InspectorAttachment>();
    expectTypeOf<InspectorAttachment["drain"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<InspectorAttachment["dispose"]>().toEqualTypeOf<() => Promise<void>>();

    // @ts-expect-error Inspection R8: a callback hears one record, nothing more
    void attachInspector(runtime, (record: InspectorRecord, at: number) => [record, at]);
  });

  it("Inspection R11: a Trace's header names its app, fingerprint, outcome, end and cleanup", () => {
    expectTypeOf<Trace["appId"]>().toEqualTypeOf<string>();
    expectTypeOf<Trace["appFingerprint"]>().toEqualTypeOf<string>();
    expectTypeOf<Trace["outcome"]>().toEqualTypeOf<"completed" | "failed">();
    expectTypeOf<Trace["cleanup"]>().toEqualTypeOf<"done" | "failed">();

    const outcome = (value: Trace["outcome"]) => value;

    expectTypeOf(outcome("failed")).toEqualTypeOf<"completed" | "failed">();

    // @ts-expect-error Inspection R11: an outcome is completed or failed
    void outcome("maybe");
  });
});

describe("Hydration R18: hydration provenance in the cut", () => {
  it("Hydration R18: the cut lists each applied payload, what it inserted and holds, and staged pieces", () => {
    type Name = RuntimeCut["actors"][number]["actor"];

    // Today's limit, which T116's build flips: the cut has no hydration member.
    expectTypeOf<"hydration" extends keyof RuntimeCut ? true : false>().toEqualTypeOf<false>();
    // @ts-expect-error T116 builds hydration provenance (Hydration R18); delete this line when it types
    expectTypeOf<RuntimeCut["hydration"]>().toEqualTypeOf<{
      readonly payloads: ReadonlyArray<{
        readonly id: string;
        readonly capturedAt: number;
        readonly inserted: ReadonlyArray<Name>;
        readonly held: ReadonlyArray<Name>;
      }>;
      readonly staged: ReadonlyArray<{ readonly key: string; readonly capturedAt: number }>;
    }>();

    type Uses = "story" | "host" | "component" | "context" | "hydrate";

    // Today's limit, which T116's build flips: no use is a hydrate's.
    expectTypeOf<RuntimeCut["actors"][number]["uses"][number]>().toEqualTypeOf<
      Exclude<Uses, "hydrate">
    >();
    // @ts-expect-error T116 builds the hydrate use (Hydration R17); delete this line when it types
    expectTypeOf<RuntimeCut["actors"][number]["uses"][number]>().toEqualTypeOf<Uses>();
  });
});
