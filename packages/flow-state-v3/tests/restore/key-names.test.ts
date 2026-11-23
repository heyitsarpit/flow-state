import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  runtimeSetup,
  transaction,
} from "../../src/index.ts";
import { checked } from "../rules/rules.ts";
import { heard } from "./opens.ts";

// A ledger entry keyed by its 64-bit sequence number, held as a bigint, whose answer never comes.
const post = transaction({
  id: "Keys/post",
  input: { seq: Schema.BigInt },
  key: ["seq"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.never,
});

const Ledger = definition({
  id: "Keys/Ledger",
  persist: true,
  states: ["OPEN"],
  events: { Post: { seq: Schema.BigInt } },
  internalEvents: { Posted: {}, NotPosted: { why: Schema.String }, Unsure: Flow.uncertain({}) },
  memory: { notice: Flow.initial(Schema.String, "") },
  operations: ({ E }) => ({
    post: post.outcomes({
      success: E.Posted,
      failure: {},
      notSent: E.NotPosted.from((n) => ({ why: n.why })),
      unknown: E.Unsure,
    }),
  }),
});

const LedgerMachine = machine(Ledger, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Post: { actions: [O.post.commit(({ event }) => event)] },
    Posted: {},
    NotPosted: { updateMemory: ({ event }) => ({ notice: `not posted ${event.why}` }) },
    Unsure: { updateMemory: () => ({ notice: "unsure" }) },
  },
}));

const ledger = actorRef(LedgerMachine, "books");

const setup = runtimeSetup({
  app: app({ id: "keys", machines: { ledger: LedgerMachine } }),
  services: layerIndexedDb(),
  scope: "keys",
  persistence: { captureMs: 0 },
});

describe("a key value JSON cannot carry (Operations O1)", () => {
  it("Operations O1: a bigint key 1n is stored by the stable name its key Schema encodes, so a post keyed by it is sent, and after a reload its lane is the same and heard unknown once", async () => {
    const run = checked(
      await Story.app(setup, { id: "keys/bigint", fixtures: [] })
        .ensure(ledger)
        .send(ledger, Ledger.E.Post({ seq: 1n }))
        .checkpoint("out")
        .reload()
        .checkpoint("restored")
        .run(),
    );

    expect(run.checkpoints.out.read(ledger)?.memory.notice).toBe("");
    expect(run.checkpoints.out.records.stored.get("work/Keys/Ledger/books")).toContain(
      String.raw`{\"seq\":\"1\"}`,
    );
    expect(heard(run, 2, "post")).toEqual(["Unsure"]);
  });
});
