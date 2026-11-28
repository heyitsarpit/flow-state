import { Effect, Exit, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { BankHttp } from "../../fixtures/transfers/adapters/bank.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { BankFake } from "../../fixtures/transfers/server/layer.ts";
import { Fake, Story, type StoryRun } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { runRules } from "../../fixtures/rules.ts";

// The fake servers as hostile as a real network (Testing O3): answers late, never, twice,
// refused before the handler or cut after it,
// repeated words, one answer per idempotency key, and the app's own HTTP adapter run over the
// servers through `Fake.http`.

const send = (transferId: string) => Transfers.E.Send({ transferId, cents: 1 });

const bank = (id: string) =>
  Story.app(bankSetup, { id, fixtures: [BankFake], runRules }).ensure(account);

const endings = (run: StoryRun<string>) =>
  run.evidence.flatMap((e) => (Evidence.$is("Ended")(e) ? [`${e.channel} ${e.reason}`] : []));

describe("wire words (Testing O3)", () => {
  it("Testing O3: late(d) answers d after the call, on the calling tab's clock", async () => {
    const run = await bank("servers/late")
      .world(Bank.transfer.late("2 seconds"))
      .send(account, send("t1"))
      .checkpoint("sent")
      .advance("2 seconds")
      .checkpoint("answered")
      .run();

    expect(run.checkpoints.sent.read(Bank.transfer).map((c) => c.status)).toEqual(["late"]);
    expect(run.checkpoints.answered.read(Bank.transfer).map((c) => c.status)).toEqual(["answered"]);
  });

  it("Testing O3: never() is never answered, however long the run goes on", async () => {
    const run = await bank("servers/never")
      .world(Bank.transfer.never())
      .send(account, send("t1"))
      .advance("10 minutes")
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["never"]);
    expect(endings(run).filter((e) => e.startsWith("success"))).toEqual([]);
  });

  it("Testing O3: duplicate() delivers the next request twice: the server logs two calls for one send", async () => {
    const run = await bank("servers/duplicate")
      .world(Bank.transfer.duplicate())
      .send(account, send("t1"))
      .run();

    expect(run.end.read(Bank.transfer)).toHaveLength(2);
    expect(endings(run)).toEqual(["success success"]);
  });

  it("Testing O3: hold({ times: 2 }) holds the next two calls", async () => {
    const run = await bank("servers/hold-times")
      .world(Bank.transfer.hold({ times: 2 }))
      .send(account, send("t1"))
      .send(account, send("t2"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual([
      "held at request",
      "held at request",
    ]);
  });

  it("Testing O3: drop({ times: 2 }) drops the next two calls", async () => {
    const run = await bank("servers/drop-times")
      .world(Bank.transfer.drop({ times: 2 }))
      .send(account, send("t1"))
      .send(account, send("t2"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual([
      "dropped at request",
      "dropped at request",
    ]);
  });

  it("Host I11: a late answer whose caller's tab died is never delivered: the dead open's clock never moves", async () => {
    const run = await Story.app(bankSetup, {
      id: "servers/after-gone",
      fixtures: [BankFake],
      runRules,
    })
      .ensure(account)
      .world(Bank.transfer.late("2 seconds"))
      .send(account, send("t1"))
      .closeTab()
      .advance("2 seconds")
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["late"]);
  });

  it("Testing O3, E5: late(0) answers within the step of the call", async () => {
    const run = await bank("servers/late-0")
      .world(Bank.transfer.late("0 millis"))
      .send(account, send("t1"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["answered"]);
  });

  it("Testing O3, E5: late(-1 ms) is the script fault InvalidDuration", async () => {
    await expect(
      bank("servers/late-negative").world(Bank.transfer.late(-1)).send(account, send("t1")).run(),
    ).rejects.toThrow("InvalidDuration");
  });

  it("Testing O3, E5: late(2^31 ms) is still waiting after a day", async () => {
    const run = await bank("servers/late-huge")
      .world(Bank.transfer.late(2 ** 31))
      .send(account, send("t1"))
      .advance("1 day")
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["late"]);
  });

  it("Testing O3, E4: hold({ times: 2 }) leaves the third call answered at once", async () => {
    const run = await bank("servers/hold-times-third")
      .world(Bank.transfer.hold({ times: 2 }))
      .send(account, send("t1"))
      .send(account, send("t2"))
      .send(account, send("t3"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual([
      "held at request",
      "held at request",
      "answered",
    ]);
  });
});

describe("one answer per idempotency key (Testing O3: stateful fakes remember idempotency results)", () => {
  const Counter = Schema.Struct({ calls: Schema.Number });

  const Ledger = Fake.server("pending/Ledger", {
    truth: Counter,
    initial: { calls: 0 },
    endpoints: {
      post: Fake.call({
        request: { key: Schema.String, cents: Schema.Number },
        success: Schema.Number,
        failure: Schema.Never,
        idempotencyKey: "key",
        handle: (truth: typeof Counter.Type) => ({
          truth: { calls: truth.calls + 1 },
          exit: Exit.succeed(truth.calls + 1),
        }),
      }),
    },
    lost: () => new Fake.Lost(),
  });

  const twice = (first: string, second: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const a = yield* ledger.post({ key: first, cents: 1 });
        const b = yield* ledger.post({ key: second, cents: 1 });

        return [a, b];
      }).pipe(Effect.provide(Fake.world)),
    );

  it("Testing O3: a repeated key runs the handler once and answers the first answer again", async () => {
    expect(await twice("k1", "k1")).toEqual([1, 1]);
  });

  it("Testing O3: two keys run the handler twice", async () => {
    expect(await twice("k1", "k2")).toEqual([1, 2]);
  });
});

// Control calls queue: each applies in order to the truth the one before left, as an operator's
// changes reach a real server one after another; none is refused or replaced.
describe("control calls queue, in order (Testing O3)", () => {
  it("Testing O3: two different controls in one world step both apply, in order", async () => {
    const run = await bank("servers/controls-compose")
      .world(Bank.receiptLength({ chars: 8 }), Bank.receiptPad({ pad: "x" }))
      .send(account, send("t1"))
      .run();

    expect(Object.values(run.end.read(Bank).receipts)).toEqual(["r1xxxxxx"]);
  });

  it("Testing O3: the same control twice in one step: the later applies after the earlier, so its value stands", async () => {
    const run = await bank("servers/controls-twice")
      .world(Bank.limit({ cents: 0 }), Bank.limit({ cents: 1000 }))
      .send(account, send("t1"))
      .run();

    expect(endings(run)).toEqual(["success success"]);
  });

  it("Testing O3: a call held at request meets the truth of its release, after a control applied meanwhile", async () => {
    const run = await bank("servers/control-while-held")
      .world(Bank.transfer.hold())
      .send(account, send("t1"))
      .world(Bank.limit({ cents: 0 }), Bank.transfer.release())
      .run();

    expect(endings(run)).toEqual(["failure Declined"]);
  });
});

describe("refuse() and close() on a port fake (Testing O3)", () => {
  it("Testing O3: refuse() on a port fake fails the call with the server's lost error before the handler runs", async () => {
    const run = await bank("servers/refuse-port")
      .world(Bank.transfer.refuse())
      .send(account, send("t1"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["refused at request"]);
    expect(run.end.read(Bank).receipts).toEqual({});
  });

  it("Testing O3: close() on a port fake runs the handler and loses the answer", async () => {
    const run = await bank("servers/close-port")
      .world(Bank.transfer.close())
      .send(account, send("t1"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["closed at response"]);
    expect(Object.keys(run.end.read(Bank).receipts)).toHaveLength(1);
  });
});

describe("a control named like an endpoint (Stories R8, at run time)", () => {
  it("Stories R8: Fake.server refuses a control named like one of its endpoints, even past the type check", () => {
    const declare = () =>
      Fake.server("pending/Clash", {
        truth: Schema.Struct({ n: Schema.Number }),
        initial: { n: 0 },
        // SAFETY: the point of the row: a declaration past the type check reaches the run-time refusal.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a declaration the types refuse, passed on purpose
        endpoints: Bank["~server"].endpoints as never,
        // SAFETY: the point of the row: a declaration past the type check reaches the run-time refusal.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a declaration the types refuse, passed on purpose
        controls: { transfer: Fake.control({}, (truth: { readonly n: number }) => truth) } as never,
        lost: () => new Fake.Lost(),
      });

    expect(declare).toThrow("pending/Clash's control transfer is named like its endpoint transfer");
  });
});

describe("Fake.http: the app's own HTTP adapter over the fake servers (Testing O3)", () => {
  // Built inside each row, so a missing Fake.http fails each row on its own.
  const bankOverHttp = () =>
    BankHttp("https://bank.example").pipe(
      Layer.provide(
        Fake.http(Bank, {
          transfer: {
            method: "POST",
            path: "/transfers",
            request: ({ body, headers }) => ({ ...body, key: headers["idempotency-key"] ?? "" }),
            failure: 402,
          },
        }),
      ),
    );

  const overHttp = (id: string) =>
    Story.app(bankSetup, { id, fixtures: [bankOverHttp()], runRules }).ensure(account);

  it("Testing O3: a transfer through the bank's HTTP adapter is answered by the bank's handler with its receipt", async () => {
    const run = await overHttp("http/ok").send(account, send("t1")).run();

    expect(endings(run)).toEqual(["success success"]);
    expect(run.end.read(Bank.transfer)).toHaveLength(1);
  });

  it("Testing O3: a declined transfer is a 402 with the failure's JSON, which the adapter decodes as Declined", async () => {
    const run = await overHttp("http/declined")
      .world(Bank.limit({ cents: 0 }))
      .send(account, send("t1"))
      .run();

    expect(endings(run)).toEqual(["failure Declined"]);
  });

  it("Testing O3: refuse() fails the request before the server: the handler never runs (Fake.Refused)", async () => {
    const run = await overHttp("http/refused")
      .world(Bank.transfer.refuse())
      .send(account, send("t1"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["refused at request"]);
    expect(run.end.read(Bank).receipts).toEqual({});
  });

  it("Testing O3: close() cuts the response after the handler ran (Fake.Closed)", async () => {
    const run = await overHttp("http/closed")
      .world(Bank.transfer.close())
      .send(account, send("t1"))
      .run();

    expect(run.end.read(Bank.transfer).map((c) => c.status)).toEqual(["closed at response"]);
    expect(Object.keys(run.end.read(Bank).receipts)).toHaveLength(1);
  });

  it("Testing O3: a request no route matches is the script fault NoRoute", async () => {
    const Unrouted = BankHttp("https://bank.example").pipe(Layer.provide(Fake.http(Bank, {})));

    await expect(
      Story.app(bankSetup, { id: "http/no-route", fixtures: [Unrouted], runRules })
        .ensure(account)
        .send(account, send("t1"))
        .run(),
    ).rejects.toThrow("NoRoute");
  });
});
