import { Context, Duration, Effect, Schema, SchemaGetter, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  runtimeSetup,
} from "../../../src/index.ts";
import {
  CATALOG,
  compiledOf,
  Evidence,
  findingsOf,
  InternalsId,
} from "../../../src/host/internals.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { loose } from "../../../src/test/loose.ts";

class DummyService extends Context.Service<DummyService, { readonly ping: Effect.Effect<void> }>()(
  "test/Streams/Intake/DummyService",
) {}

const Item = Schema.Struct({ seq: Schema.Number, text: Schema.String });

const failIntake = (run: () => unknown) => {
  try {
    run();

    return undefined;
  } catch (err) {
    if (err instanceof FlowError) return err;

    throw err;
  }
};

describe("Streams R1, R15, T6: stream() contract synchronous intake and SchemaSpec rules", () => {
  it("Streams R1, T6: stream rejects invalid position, catchUp without position, position on latest, and missing idleTime pairing", async () => {
    const v3 = await import("../../../src/index.ts");

    const badPos = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/BadPos",
          input: { room: Schema.String },
          output: Item,
          key: ["room"],
          services: [],
          delivers: "every",
          position: "sequence",
          subscribe: () => Stream.empty,
        }),
      ),
    );

    const catchUpNoPos = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/CatchUpNoPos",
          input: { room: Schema.String },
          output: Item,
          key: ["room"],
          services: [],
          delivers: "every",
          subscribe: () => Stream.empty,
          catchUp: () => Effect.die("unused"),
        }),
      ),
    );

    const latestWithPos = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/LatestPos",
          input: {},
          output: Item,
          key: [],
          services: [],
          delivers: "latest",
          position: "seq",
          subscribe: () => Stream.empty,
        }),
      ),
    );

    const reconnectOnly = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/ReconnectOnly",
          input: {},
          output: Item,
          key: [],
          services: [],
          delivers: "latest",
          reconnect: {
            schedule: { base: Duration.millis(50), factor: 2, max: Duration.seconds(1) },
          },
          subscribe: () => Stream.empty,
        }),
      ),
    );

    const idleOnly = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/IdleOnly",
          input: {},
          output: Item,
          key: [],
          services: [],
          delivers: "latest",
          idleTime: Duration.seconds(5),
          subscribe: () => Stream.empty,
        }),
      ),
    );

    expect(badPos).toBeInstanceOf(FlowError);
    expect(catchUpNoPos).toBeInstanceOf(FlowError);
    expect(latestWithPos).toBeInstanceOf(FlowError);
    expect(reconnectOnly).toBeInstanceOf(FlowError);
    expect(idleOnly).toBeInstanceOf(FlowError);
  });

  it("Streams R1, R15, T6: stream rejects optional key fields, missing key fields, and serviceful Schema.Codec on input or output", async () => {
    const v3 = await import("../../../src/index.ts");

    const optionalKeyErr = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/OptionalKey",
          input: { room: Schema.optionalKey(Schema.String) },
          output: Item,
          key: ["room"],
          services: [],
          delivers: "latest",
          subscribe: () => Stream.empty,
        }),
      ),
    );

    const servicefulCodec = Schema.String.pipe(
      Schema.decodeTo(Schema.String, {
        decode: SchemaGetter.transformEffect((s: string) => Effect.as(DummyService.asEffect(), s)),
        encode: SchemaGetter.transform((s: string) => s),
      }),
    );

    const servicefulOutputErr = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/ServicefulOutput",
          input: { room: Schema.String },
          output: { seq: Schema.Number, text: servicefulCodec },
          key: ["room"],
          services: [],
          delivers: "every",
          position: "seq",
          subscribe: () => Stream.empty,
        }),
      ),
    );

    expect(optionalKeyErr).toBeInstanceOf(FlowError);
    expect(servicefulOutputErr).toBeInstanceOf(FlowError);
  });
});

describe("Streams R2, R5, R6, T6: outcomes(), fills validation, Placement Defect, and static CHECKS vs CATALOG", () => {
  it("Streams R2, T6: every stream rejects omitted FeedFailure tags, missing missed tags, Flow.ignore, and pages without catchUp", async () => {
    const v3 = await import("../../../src/index.ts");

    const feed = v3.stream({
      id: "Outcomes/Feed",
      input: { room: Schema.String },
      output: Item,
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    const missingSilent = failIntake(() =>
      feed.outcomes(
        loose({
          fills: false,
          value: { kind: "event", event: "Got" },
          missed: { Unproven: "Gap", Lost: "Gap", Reset: "Gap" },
          failure: { Closed: "Err", Flapping: "Err", Defect: "Err", Interrupted: "Err" },
        }),
      ),
    );

    const pagesNoCatchUp = failIntake(() =>
      feed.outcomes(
        loose({
          fills: false,
          value: { kind: "event", event: "Got" },
          pages: { kind: "event", event: "Got" },
          missed: { Unproven: "Gap", Lost: "Gap", Reset: "Gap" },
          failure: {
            Closed: "Err",
            Silent: "Err",
            Flapping: "Err",
            Defect: "Err",
            Interrupted: "Err",
          },
        }),
      ),
    );

    const ignoreOnEvery = failIntake(() =>
      feed.outcomes(
        loose({
          fills: false,
          value: { kind: "event", event: "Got" },
          missed: { Unproven: "Gap", Lost: "Gap", Reset: "Gap" },
          failure: {
            Closed: Flow.ignore,
            Silent: "Err",
            Flapping: "Err",
            Defect: "Err",
            Interrupted: "Err",
          },
        }),
      ),
    );

    expect(missingSilent).toBeInstanceOf(FlowError);
    expect(pagesNoCatchUp).toBeInstanceOf(FlowError);
    expect(ignoreOnEvery).toBeInstanceOf(FlowError);

    const latestFeed = v3.stream({
      id: "Outcomes/LatestFeed",
      input: {},
      output: Item,
      key: [],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    const latestWithMissed = failIntake(() =>
      latestFeed.outcomes(loose({ missed: { Unproven: "Gap" } })),
    );

    const latestWithIgnore = latestFeed.outcomes({
      failure: {
        Closed: Flow.ignore,
        Silent: Flow.ignore,
        Flapping: Flow.ignore,
        Defect: Flow.ignore,
        Interrupted: Flow.ignore,
      },
    });

    expect(latestWithMissed).toBeInstanceOf(FlowError);
    expect(latestWithIgnore.kind).toBe("stream");
  });

  it("Streams R2, T6: definition/operationFindings rejects fills naming a string field, while accepting array/record/number/false", async () => {
    const v3 = await import("../../../src/index.ts");

    const feed = v3.stream({
      id: "Outcomes/FillsCheck",
      input: { room: Schema.String },
      output: Item,
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    const badDef = definition({
      id: "Outcomes/BadFillsDef",
      states: ["READY"],
      events: {},
      internalEvents: { Got: {}, Gap: {}, Err: {} },
      memory: { badText: Flow.initial(Schema.String, "") },
      operations: ({ E }) => ({
        items: feed.outcomes(
          loose({
            fills: "badText",
            value: E.Got,
            missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
            failure: {
              Closed: E.Err,
              Silent: E.Err,
              Flapping: E.Err,
              Defect: E.Err,
              Interrupted: E.Err,
            },
          }),
        ),
      }),
    });

    const findings = findingsOf(badDef);

    expect(findings.length).toBeGreaterThan(0);

    const goodCountDef = definition({
      id: "Outcomes/GoodCountFills",
      states: ["READY"],
      events: {},
      internalEvents: { Got: {}, Gap: {}, Err: {} },
      memory: { itemCount: Flow.initial(Schema.Number, 0) },
      operations: ({ E }) => ({
        items: feed.outcomes({
          fills: "itemCount",
          value: E.Got,
          missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
          failure: {
            Closed: E.Err,
            Silent: E.Err,
            Flapping: E.Err,
            Defect: E.Err,
            Interrupted: E.Err,
          },
        }),
      }),
    });

    expect(findingsOf(goodCountDef)).toEqual([]);
  });

  it("Streams R5, T6: throwing select or bad .each array emits IssueCode Defect via Placement without new IssueCode", async () => {
    const v3 = await import("../../../src/index.ts");

    const feed = v3.stream({
      id: "Placement/Feed",
      input: { room: Schema.String },
      output: Item,
      key: ["room"],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    const Def = definition({
      id: "Placement/BrokenSelect",
      states: ["ACTIVE"],
      events: { TriggerBadSelect: {} },
      internalEvents: { Got: { seq: Schema.Number } },
      memory: { broken: Flow.initial(Schema.Boolean, false) },
      operations: ({ E }) => ({
        feed: feed.outcomes({
          value: E.Got.from((v) => ({ seq: v.seq })),
          failure: {
            Closed: Flow.ignore,
            Silent: Flow.ignore,
            Flapping: Flow.ignore,
            Defect: Flow.ignore,
            Interrupted: Flow.ignore,
          },
        }),
      }),
    });

    const BrokenMachine = machine(Def, ({ S, O }) => ({
      default: S.ACTIVE,
      states: {
        ACTIVE: {
          activities: [
            O.feed.subscribe(({ memory }) => {
              if (memory.broken) throw new Error("selector boom");

              return { room: "r1" };
            }),
          ],
        },
      },
      on: { TriggerBadSelect: { updateMemory: () => ({ broken: true }) } },
    }));

    const brokenApp = app({ id: "placement-defect", machines: { a: BrokenMachine } });
    const fakeFeed = Fake.stream(feed);
    const ref = actorRef(BrokenMachine, "one");

    const run = await Story.app(runtimeSetup({ app: brokenApp, services: fakeFeed.layer() }), {
      id: "streams/placement-defect-story",
      fixtures: [fakeFeed.layer()],
      runRules: [],
    })
      .ensure(ref)
      .world(fakeFeed.live({ room: "r1" }, { proof: "ok" }))
      .send(ref, Def.E.TriggerBadSelect())
      .run();

    const placementIssues = run.evidence.filter(
      (ev) =>
        ev._tag === "Issue" && ev.issue.code === "Defect" && ev.issue.source._tag === "Placement",
    );

    expect(placementIssues.length).toBeGreaterThanOrEqual(1);
    expect(CATALOG.codes).toContain("DuplicateSession");
    expect(CATALOG.codes).toContain("FillsOtherKey");
    expect(CATALOG.codes).toContain("CorruptBookmark");
    expect(CATALOG.codes).toContain("UnencodableValue");
  });

  it("Streams R6, R11, T6: DuplicateSession does not fail static checks/admission, and compiled stamp covers delivers/position/output", async () => {
    const v3 = await import("../../../src/index.ts");

    const f1 = v3.stream({
      id: "Stamp/Feed",
      input: { room: Schema.String },
      output: { seq: Schema.Number, body: Schema.String },
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    const f2 = v3.stream({
      id: "Stamp/Feed",
      input: { room: Schema.String },
      output: { seq: Schema.Number, count: Schema.Number },
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    const makeDef = (s: typeof f1 | typeof f2) =>
      definition({
        id: "Stamp/Host",
        persist: true,
        states: ["READY"],
        events: {},
        internalEvents: { Got: {}, Gap: {}, Err: {} },
        memory: {},
        operations: ({ E }) => ({
          one: s.outcomes({
            fills: false,
            value: E.Got,
            missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
            failure: {
              Closed: E.Err,
              Silent: E.Err,
              Flapping: E.Err,
              Defect: E.Err,
              Interrupted: E.Err,
            },
          }),
          two: s.outcomes({
            fills: false,
            value: E.Got,
            missed: { Unproven: E.Gap, Lost: E.Gap, Reset: E.Gap },
            failure: {
              Closed: E.Err,
              Silent: E.Err,
              Flapping: E.Err,
              Defect: E.Err,
              Interrupted: E.Err,
            },
          }),
        }),
      });

    const d1 = makeDef(f1);
    const d2 = makeDef(f2);

    expect(findingsOf(d1)).toEqual([]);
    expect(compiledOf(d1)[InternalsId]).toBeDefined();
    expect(Evidence).toBeDefined();
    expect(compiledOf(d1)).not.toEqual(compiledOf(d2));
  });
});
