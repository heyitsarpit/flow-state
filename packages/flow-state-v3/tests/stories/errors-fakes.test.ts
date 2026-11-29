import { Effect, Layer, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { BankHttp } from "../../fixtures/transfers/adapters/bank.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { BankApi } from "../../fixtures/transfers/services.ts";
import { ChunkedPromiseBank, PromiseBank } from "../../fixtures/transfers/stories/promise-bank.ts";
import { NoPortBank, noPortBankHttp } from "../../fixtures/transfers/stories/no-port-bank.ts";
import { Toast } from "../../fixtures/kanban/machines/toast.ts";
import {
  fakeLiveReadings,
  homeLiveReadingsSetup,
  homeStreamFixtures,
  kitchenReadingsRoom,
  RoomWithReadings,
} from "../../fixtures/home/streams/live-readings.ts";
import { runRules } from "../../fixtures/rules.ts";
import { Fake, Story, StoryFailed, type StoryRun } from "../../src/host/testing/index.ts";
import { Evidence, StepData, TraceRecord } from "../../src/host/internals.ts";
import { loose } from "../../src/test/loose.ts";
import { endingOf } from "./rejection.ts";

// The named Story errors and the connection errors (Stories R4, R25, R26, I30, I31). Each fault
// that StoryScriptFault carried as text now rejects with its own tag and reason, at the time the
// world stood at, before its step changes anything.

const send = (transferId: string, cents = 1) => Transfers.E.Send({ transferId, cents });

const bank = (id: string) => Story.app(bankSetup, { id, fixtures: [BankFake], runRules });

const thrower = Fake.server("pending/Thrower", {
  truth: Schema.Struct({}),
  initial: {},
  endpoints: {},
  controls: {
    boom: Fake.control({}, (_truth: Record<string, never>) => {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- the fault under test: a control that throws
      throw new Error("boom");
    }),
  },
  lost: () => new Fake.Lost(),
});

describe("StoryInvalidCommand (Stories R25)", () => {
  it("Stories R25: a release with nothing held is NothingHeld", async () => {
    expect(await endingOf(bank("errors/nothing-held").world(Bank.transfer.release()).run())).toBe(
      "StoryInvalidCommand NothingHeld at 0",
    );
  });

  it("Stories R25: a detach with no use held is ActorAbsent (wrong ending: the run passes)", async () => {
    expect(await endingOf(bank("errors/actor-absent").detach(account).run())).toBe(
      "StoryInvalidCommand ActorAbsent at 0",
    );
  });

  it("Stories R25: a send after disposeRuntime is RuntimeDisposed", async () => {
    expect(
      await endingOf(
        bank("errors/disposed").ensure(account).disposeRuntime().send(account, send("t1")).run(),
      ),
    ).toBe("StoryInvalidCommand RuntimeDisposed at 0");
  });

  it("Stories R25: a hide on a closed tab is TabClosed", async () => {
    expect(await endingOf(bank("errors/tab-closed").closeTab().hide().run())).toBe(
      "StoryInvalidCommand TabClosed at 0",
    );
  });

  it("Stories R25: entering a fragment twice is AlreadyEntered; leaving before entering is NotEntered", async () => {
    const toast = (id: string) => Story.fragment(Toast, { id, runRules: [] });

    expect(
      await endingOf(toast("errors/entered").enter({ id: "a" }).enter({ id: "a" }).run()),
    ).toBe("StoryInvalidCommand AlreadyEntered at 0");
    expect(await endingOf(toast("errors/not-entered").leave().run())).toBe(
      "StoryInvalidCommand NotEntered at 0",
    );
  });

  it("Stories R25: a stream word whose session's connections all ended is NoConnection (wrong ending: the word is dropped and the run passes)", async () => {
    const story = Story.app(homeLiveReadingsSetup, {
      id: "errors/no-connection",
      fixtures: homeStreamFixtures,
      runRules,
    })
      .ensure(kitchenReadingsRoom)
      .send(kitchenReadingsRoom, RoomWithReadings.E.Connected())
      .send(kitchenReadingsRoom, RoomWithReadings.E.Disconnected())
      .world(
        fakeLiveReadings.emit({ room: "kitchen" }, { room: "kitchen", sensor: "t-1", celsius: 21 }),
      );

    expect(await endingOf(story.run())).toBe("StoryInvalidCommand NoConnection at 0");
  });

  it("Stories I30: a rejected step leaves the time it found: NothingHeld after ten seconds is at 10000", async () => {
    expect(
      await endingOf(
        bank("errors/at-ten").advance("10 seconds").world(Bank.transfer.release()).run(),
      ),
    ).toBe("StoryInvalidCommand NothingHeld at 10000");
  });
});

describe("StoryFakeError and DuplicateFixture (Stories R25)", () => {
  it("Stories R25: a control that throws is StoryFakeError Crashed", async () => {
    expect(await endingOf(bank("errors/crashed").world(thrower.boom({})).run())).toBe(
      "StoryFakeError Crashed at 0",
    );
  });

  it("Stories R25: a handler answering a connection error is StoryFakeError InvalidRefusal", async () => {
    const story = Story.app(bankSetup, {
      id: "errors/refusal",
      fixtures: [noPortBankHttp().layer],
      runRules,
    })
      .ensure(account)
      .send(account, send("t1", 500));

    expect(await endingOf(story.run())).toBe("StoryFakeError InvalidRefusal at 0");
  });

  it("Stories R25: an unrouted Fake.http request is StoryFakeError NoRoute", async () => {
    const unrouted = BankHttp("https://bank.example").pipe(
      Layer.provide(Fake.http(NoPortBank, {})),
    );

    const story = Story.app(bankSetup, { id: "errors/no-route", fixtures: [unrouted], runRules })
      .ensure(account)
      .send(account, send("t1"));

    expect(await endingOf(story.run())).toBe("StoryFakeError NoRoute at 0");
  });

  it("Stories R25: a stream word for a session no placement opened is StoryFakeError UnplacedStream (wrong ending: the word is dropped and the run passes)", async () => {
    const story = Story.app(homeLiveReadingsSetup, {
      id: "errors/unplaced-stream",
      fixtures: homeStreamFixtures,
      runRules,
    })
      .ensure(kitchenReadingsRoom)
      .world(fakeLiveReadings.ping({ room: "kitchen" }));

    expect(await endingOf(story.run())).toBe("StoryFakeError UnplacedStream at 0");
  });

  it("Stories R25: two fixtures of one service, past the type check, are DuplicateFixture before either builds", async () => {
    const twice = Story.app(bankSetup, {
      id: "errors/duplicate",
      fixtures: loose([BankFake, BankFake]),
      runRules,
    });

    expect(await endingOf(twice.run())).toBe("DuplicateFixture");
  });
});

describe("Fake.Refused and Fake.Closed over Fake.http (Stories R26, I31)", () => {
  const overHttp = (id: string) => {
    const http = noPortBankHttp();

    return {
      causes: http.causes,
      story: Story.app(bankSetup, { id, fixtures: [http.layer], runRules }).ensure(account),
    };
  };

  it("Stories R26: a refused call fails with Fake.Refused, which the binding maps to a TransportError; the handler never ran (wrong ending: Fake.Lost)", async () => {
    const { causes, story } = overHttp("http/no-port-refused");

    const run = await story.world(NoPortBank.transfer.refuse()).send(account, send("t1")).run();

    expect(causes).toEqual(["FakeRefused"]);
    expect(run.end.read(NoPortBank).receipts).toEqual({});
  });

  it("Stories R26: a closed call fails with Fake.Closed after its handler ran once", async () => {
    const { causes, story } = overHttp("http/no-port-closed");

    const run = await story.world(NoPortBank.transfer.close()).send(account, send("t1")).run();

    expect(causes).toEqual(["FakeClosed"]);
    expect(Object.keys(run.end.read(NoPortBank).receipts)).toHaveLength(1);
  });

  it("Stories R26 (contrast, holds today): a dropped call of a server behind no port fails with Fake.Lost", async () => {
    const { causes, story } = overHttp("http/no-port-dropped");

    await story.world(NoPortBank.transfer.drop()).send(account, send("t1")).run();

    expect(causes).toEqual(["FakeLost"]);
  });
});

describe("a Promise-based adapter settles inside the step (Stories R5, R26)", () => {
  it("Stories R5: a transfer through a Promise SDK over Fake.http ends inside the send's own step (wrong ending: no ending, or one in a later step)", async () => {
    const story = Story.app(bankSetup, {
      id: "http/promise-sdk",
      fixtures: [PromiseBank],
      runRules,
    })
      .ensure(account)
      .send(account, send("t1"))
      .checkpoint("sent");

    const run = await story.run();
    const sendStep = story.steps.findIndex(StepData.$is("send"));

    const ended = run.trace.events.flatMap((e) =>
      TraceRecord.$is("Runtime")(e.record) && Evidence.$is("Ended")(e.record.evidence)
        ? [`${e.record.evidence.channel} ${e.record.evidence.reason} in step ${String(e.step)}`]
        : [],
    );

    expect(ended).toEqual([`success success in step ${String(sendStep)}`]);
    expect(run.checkpoints.sent.read(Bank.transfer).map((c) => c.status)).toEqual(["answered"]);
  });

  // Each ending of the run's trace, as "<channel> in step <n>".
  const endings = (run: StoryRun<string>) =>
    run.trace.events.flatMap((e) =>
      TraceRecord.$is("Runtime")(e.record) && Evidence.$is("Ended")(e.record.evidence)
        ? [`${e.record.evidence.channel} in step ${String(e.step)}`]
        : [],
    );

  const chunked = (id: string) =>
    Story.app(bankSetup, { id, fixtures: [ChunkedPromiseBank], runRules })
      .ensure(account)
      .send(account, send("t1"));

  it("Stories R5: an SDK that reads its answer in 100 chunks through an async generator ends in a later step's drain, never lost (wrong ending: no ending)", async () => {
    const run = await chunked("http/chunked-carried")
      .checkpoint("sent")
      .advance("1 second")
      .advance("1 second")
      .advance("1 second")
      .advance("1 second")
      .checkpoint("later")
      .run();

    expect(endings(run)).toHaveLength(1);
    expect(endings(run)[0]?.startsWith("success")).toBe(true);
    expect(run.checkpoints.later.read(Bank.transfer).map((c) => c.status)).toEqual(["answered"]);
  });

  it("Stories R5, Q3: that ending still pending at the run's end lands and breaks PromisePending, which silencing CleanupLeft leaves in place (wrong ending: the run passes with no ending)", async () => {
    const failed = await chunked("http/chunked-at-end")
      .rules({ off: ["CleanupLeft"] })
      .run()
      .then(
        () => Option.none<StoryFailed>(),
        (fault: unknown) => Option.liftPredicate(fault, (f) => f instanceof StoryFailed),
      );

    const verdict = Option.map(failed, (f) =>
      f.verdict.broken.map((b) => `${b.rule}: ${b.summary}`),
    );

    const run = Option.map(failed, (f) => endings(f.run));

    expect(
      Option.getOrElse(verdict, () => []).map((line) =>
        line.startsWith("PromisePending: a Promise was still pending at the run's end"),
      ),
    ).toEqual([true]);
    expect(Option.getOrElse(run, () => [])).toEqual(["success in step 1"]);
  });

  it("Stories R5: PromisePending is its own switchable rule: turned off, the late ending stays in the trace and the run passes", async () => {
    const run = await chunked("http/chunked-at-end-off")
      .rules({ off: ["PromisePending"] })
      .run();

    expect(endings(run)).toEqual(["success in step 1"]);
  });

  it("Stories R5, R6: a Promise loop that queues a task on every hop shares the settle cap and ends the run unfinished with reason Settle (wrong ending: the step never ends)", async () => {
    // An SDK that polls forever: each poll awaits a Promise, then yields to the scheduler.
    const polling = Layer.succeed(
      BankApi,
      BankApi.of({
        transfer: () =>
          Effect.forever(
            // oxlint-disable-next-line lint-bomb/no-effect-promise -- the fault under test: a Promise loop with no end
            Effect.promise(() => Promise.resolve()).pipe(Effect.andThen(Effect.yieldNow)),
          ),
      }),
    );

    const failed = await Story.app(bankSetup, { id: "http/polling", fixtures: [polling], runRules })
      .ensure(account)
      .send(account, send("t1"))
      .run()
      .then(
        () => Option.none<StoryFailed>(),
        (fault: unknown) => Option.liftPredicate(fault, (f) => f instanceof StoryFailed),
      );

    expect(Option.flatMap(failed, (f) => f.verdict.unfinished)).toEqual(Option.some("Settle"));
  });
});
