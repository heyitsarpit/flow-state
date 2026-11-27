import {
  Context,
  Duration,
  Effect,
  Option,
  Predicate,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runRules } from "../../../fixtures/rules.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { actorKey, CATALOG, Evidence, findingsOf } from "../../../src/host/internals.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  runtimeSetup,
} from "../../../src/index.ts";
import { loose } from "../../../src/test/loose.ts";

class DummyService extends Context.Service<DummyService, { readonly ping: Effect.Effect<void> }>()(
  "test/Streams/Intake/DummyService",
) {}

const Item = Schema.Struct({ seq: Schema.Number, text: Schema.String });

const StoredEnvelopeCodec = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Number,
    shape: Schema.optionalKey(Schema.String),
  }),
);

const decodeEnvelope = Schema.decodeUnknownSync(StoredEnvelopeCodec);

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

    const missingKeyErr = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/MissingKey",
          input: { room: Schema.String },
          output: Item,
          key: ["absent"],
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

    const servicefulInputErr = failIntake(() =>
      v3.stream(
        loose({
          id: "Intake/ServicefulInput",
          input: { room: servicefulCodec },
          output: Item,
          key: ["room"],
          services: [],
          delivers: "latest",
          subscribe: () => Stream.empty,
        }),
      ),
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
    expect(missingKeyErr).toBeInstanceOf(FlowError);
    expect(servicefulInputErr).toBeInstanceOf(FlowError);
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

  it("Streams R5, T6: throwing select or malformed .each key/array emits IssueCode Defect via Placement without new IssueCode", async () => {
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
      events: { TriggerBadSelect: {}, TriggerBadEach: {} },
      internalEvents: { Got: { seq: Schema.Number } },
      memory: {
        broken: Flow.initial(Schema.Boolean, false),
        badEach: Flow.initial(Schema.Boolean, false),
      },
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
        eachFeed: feed.outcomes({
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
            O.eachFeed.subscribe.each(({ memory }) =>
              memory.badEach ? loose("not-an-array") : [{ room: "r2" }],
            ),
          ],
        },
      },
      on: {
        TriggerBadSelect: { updateMemory: () => ({ broken: true }) },
        TriggerBadEach: { updateMemory: () => ({ badEach: true }) },
      },
    }));

    const brokenApp = app({ id: "placement-defect", machines: { a: BrokenMachine } });
    const fakeFeed = Fake.stream(feed);
    const refOne = actorRef(BrokenMachine, "one");
    const refTwo = actorRef(BrokenMachine, "two");

    const run = await Story.app(runtimeSetup({ app: brokenApp }), {
      id: "streams/placement-defect-story",
      fixtures: [fakeFeed.layer()],
      runRules,
    })
      .ensure(refOne)
      .ensure(refTwo)
      .world(fakeFeed.live({ room: "r1" }, { proof: "ok" }))
      .world(fakeFeed.live({ room: "r2" }, { proof: "ok" }))
      .send(refOne, Def.E.TriggerBadSelect())
      .send(refTwo, Def.E.TriggerBadEach())
      .run();

    const evidenceIssues = run.evidence.filter(
      (ev) => ev._tag === "Issue" && ev.code === "Defect" && Option.isSome(ev.ending),
    );

    const issuesOne = run.end.read(refOne)?.issues ?? [];
    const issuesTwo = run.end.read(refTwo)?.issues ?? [];

    expect(evidenceIssues.length).toBeGreaterThanOrEqual(2);
    expect(
      issuesOne.some(
        (i) =>
          i.code === "Defect" && i.source._tag === "Placement" && i.source.operation === "feed",
      ),
    ).toBe(true);
    expect(
      issuesTwo.some(
        (i) =>
          i.code === "Defect" && i.source._tag === "Placement" && i.source.operation === "eachFeed",
      ),
    ).toBe(true);

    expect("DuplicateSession" in CATALOG && CATALOG.DuplicateSession.report).toBe(true);
    expect("FillsOtherKey" in CATALOG && CATALOG.FillsOtherKey.report).toBe(true);
    expect("CorruptBookmark" in CATALOG && CATALOG.CorruptBookmark.report).toBe(true);
    expect("UnencodableValue" in CATALOG && CATALOG.UnencodableValue.report).toBe(true);
    expect("ReleaseOverdue" in CATALOG).toBe(true);
    expect(Predicate.isFunction(Evidence.InvalidUpdate)).toBe(true);
  });

  it("Streams R6, R11, T6: DuplicateSession passes admission, and persisted signature/stamp changes when stream delivers/position/output changes", async () => {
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

    const f3 = v3.stream({
      id: "Stamp/Feed",
      input: { room: Schema.String },
      output: { seq: Schema.Number, body: Schema.String },
      key: ["room"],
      services: [],
      delivers: "latest",
      subscribe: () => Stream.empty,
    });

    const fPosRev = v3.stream({
      id: "Stamp/Feed",
      input: { room: Schema.String },
      output: { seq: Schema.Number, rev: Schema.Number },
      key: ["room"],
      services: [],
      delivers: "every",
      position: "rev",
      subscribe: () => Stream.empty,
    });

    const fPosSeq = v3.stream({
      id: "Stamp/Feed",
      input: { room: Schema.String },
      output: { seq: Schema.Number, rev: Schema.Number },
      key: ["room"],
      services: [],
      delivers: "every",
      position: "seq",
      subscribe: () => Stream.empty,
    });

    const makeEveryMachine = (s: typeof f1 | typeof f2 | typeof fPosRev | typeof fPosSeq) => {
      const D = definition({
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

      expect(findingsOf(D)).toEqual([]);

      return machine(D, ({ S, O }) => ({
        default: S.READY,
        states: {
          READY: {
            activities: [
              O.one.subscribe(() => ({ room: "r1" })),
              O.two.subscribe(() => ({ room: "r1" })),
            ],
          },
        },
        on: { Got: {}, Gap: {}, Err: {} },
      }));
    };

    const M1 = makeEveryMachine(f1);
    const M2 = makeEveryMachine(f2);
    const MPosSeq = makeEveryMachine(fPosSeq);
    const MPosRev = makeEveryMachine(fPosRev);

    const D3 = definition({
      id: "Stamp/Host",
      persist: true,
      states: ["READY"],
      events: {},
      internalEvents: { Got: {}, Err: {} },
      memory: {},
      operations: ({ E }) => ({
        one: f3.outcomes({
          value: E.Got,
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

    const M3 = machine(D3, ({ S, O }) => ({
      default: S.READY,
      states: { READY: { activities: [O.one.subscribe(() => ({ room: "r1" }))] } },
      on: { Got: {}, Err: {} },
    }));

    const recordDigestFor = async (
      m: typeof M1 | typeof M2 | typeof M3 | typeof MPosSeq | typeof MPosRev,
      s: typeof f1 | typeof f2 | typeof f3 | typeof fPosSeq | typeof fPosRev,
    ) => {
      const ref = actorRef(m, "id1");
      const fake = Fake.stream(s);

      const run = await Story.app(
        runtimeSetup({
          app: app({ id: "stamp-probe", machines: { h: m } }),
          services: layerIndexedDb(),
          scope: "stamp-probe",
          persistence: { captureMs: 0 },
        }),
        {
          id: `streams/stamp-probe/${s.delivers}/${s.position ?? "none"}`,
          fixtures: [fake.layer()],
          runRules,
        },
      )
        .ensure(ref)
        .run();

      const stored = run.end.records.stored.get(`actor/${actorKey(ref)}`);

      expect(stored).toBeDefined();

      return decodeEnvelope(stored!).shape;
    };

    const digest1 = await recordDigestFor(M1, f1);
    const digest2 = await recordDigestFor(M2, f2);
    const digest3 = await recordDigestFor(M3, f3);
    const digestPosSeq = await recordDigestFor(MPosSeq, fPosSeq);
    const digestPosRev = await recordDigestFor(MPosRev, fPosRev);

    expect(digest1).toBeDefined();
    expect(digest1).not.toBe(digest2);
    expect(digest1).not.toBe(digest3);
    expect(digestPosSeq).toBeDefined();
    expect(digestPosSeq).not.toBe(digestPosRev);
  });
});
