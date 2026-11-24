import { Data, Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Story } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  trait,
  transaction,
} from "../../src/index.ts";
import { played } from "../rules/played.ts";

// Changes R16, R17: a write a copy commits, retries or cancels in the turn that ends it belongs to
// its lane, not to the ended copy's turn state: it goes to the server, even when the copy's
// `whenAbandoned` lists its cancel, which releases only work in flight before that turn.

class Lost extends Data.TaggedError("Lost")<{ readonly slip: string }> {}

// Whether the server loses its answers.
const server = { lose: false };

const post = transaction({
  id: "Ending/post",
  input: { slip: Schema.String },
  key: ["slip"],
  concurrency: "serialize",
  services: [],
  commit: (input) =>
    Effect.gen(function* () {
      if (server.lose) return yield* Outcome.unknown(new Lost({ slip: input.slip }));
    }),
});

// A slip that posts itself, or retries its post, and when told it is the last one asks its host to
// remove it in the same turn.
const slip = (id: string, cancels: boolean) =>
  trait(
    {
      id,
      hostEvents: { Post: { last: Schema.Boolean }, Retry: { last: Schema.Boolean } },
      internalEvents: { Posted: {}, NotSent: {}, Unsure: Flow.uncertain({}) },
      callbacks: { onDone: Flow.callback({ id: Schema.String }) },
      memory: { id: Flow.input(Schema.String) },
      operations: ({ E }) => ({
        post: post.outcomes({
          success: E.Posted,
          failure: {},
          notSent: E.NotSent,
          unknown: E.Unsure,
        }),
      }),
    },
    ({ O, callbacks }) => ({
      on: {
        Post: [
          {
            guard: [({ event }) => event.last || deny("NotLast")],
            actions: [O.post.commit(({ memory }) => ({ slip: memory.id }))],
            notify: [callbacks.onDone.from(({ memory }) => ({ id: memory.id }))],
          },
          { actions: [O.post.commit(({ memory }) => ({ slip: memory.id }))] },
        ],
        Retry: [
          {
            guard: [({ event }) => event.last || deny("NotLast")],
            actions: [O.post.retry(({ memory }) => ({ slip: memory.id }))],
            notify: [callbacks.onDone.from(({ memory }) => ({ id: memory.id }))],
          },
          { actions: [O.post.retry(({ memory }) => ({ slip: memory.id }))] },
        ],
        Posted: {},
        NotSent: {},
        Unsure: {},
      },
      whenAbandoned: cancels ? [O.post.cancel] : [],
    }),
  );

const desk = (id: string, cancels: boolean) => {
  const Desk = definition({
    id,
    states: ["OPEN"],
    events: {
      Add: { id: Schema.String },
      Post: { last: Schema.Boolean },
      Retry: { last: Schema.Boolean },
    },
    memory: { pile: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
    traits: { slips: slip(`${id}/Slip`, cancels).each({ of: "pile", by: "id", max: 4 }) },
  });

  const DeskMachine = machine(Desk, ({ S, E }) => ({
    default: S.OPEN,
    traits: {
      slips: {
        input: ({ key }) => ({ id: key }),
        callbacks: {
          onDone: {
            updateMemory: ({ memory, payload }) => ({
              pile: memory.pile.filter((s) => s.id !== payload.id),
            }),
          },
        },
      },
    },
    on: {
      Add: { updateMemory: ({ event, memory }) => ({ pile: [...memory.pile, { id: event.id }] }) },
      Post: { raise: [E.slips.Post.from(({ event }) => ({ last: event.last }))] },
      Retry: { raise: [E.slips.Retry.from(({ event }) => ({ last: event.last }))] },
    },
  }));

  const ref = actorRef(DeskMachine, "d");

  return {
    Desk,
    ref,
    setup: runtimeSetup({ app: app({ id: id.toLowerCase(), machines: { desk: DeskMachine } }) }),
  };
};

const kept = desk("Ending/Kept", false);
const withdrawn = desk("Ending/Withdrawn", true);

const sent = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.filter((e) => e._tag === "Sent" && e.operation === "slips.post").length;

const endings = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.flatMap((e) =>
    e._tag === "Ended" && e.operation === "slips.post" ? [`${e.channel} ${e.reason}`] : [],
  );

describe("a write issued in the turn that ends its copy (Changes R16, R17)", () => {
  it("Changes R17: a copy that commits and is removed in one turn, listing no cancel: the post goes to the server", async () => {
    server.lose = false;

    const run = await played(
      Story.app(kept.setup, { id: "ending/kept-commit", fixtures: [] })
        .ensure(kept.ref)
        .send(kept.ref, kept.Desk.E.Add({ id: "a" }))
        .send(kept.ref, kept.Desk.E.Post({ last: true }))
        .checkpoint("posted"),
    );

    expect(run.checkpoints.posted.read(kept.ref)?.memory.slips).toEqual([]);
    expect(sent(run)).toBe(1);
    expect(endings(run)).toEqual(["success success"]);
  });

  it.fails("Changes R16: the same copy listing its cancel: the listed cancel releases only work from before the ending turn, so the post goes to the server", async () => {
    server.lose = false;

    const run = await played(
      Story.app(withdrawn.setup, { id: "ending/withdrawn-commit", fixtures: [] })
        .ensure(withdrawn.ref)
        .send(withdrawn.ref, withdrawn.Desk.E.Add({ id: "a" }))
        .send(withdrawn.ref, withdrawn.Desk.E.Post({ last: true }))
        .checkpoint("posted"),
    );

    expect(sent(run)).toBe(1);
    expect(endings(run)).toEqual(["success success"]);
  });

  it("Changes R17: a retry a copy issues in the turn that removes it, listing no cancel, goes to the server", async () => {
    server.lose = true;

    const story = Story.app(kept.setup, { id: "ending/kept-retry", fixtures: [] })
      .ensure(kept.ref)
      .send(kept.ref, kept.Desk.E.Add({ id: "a" }))
      .send(kept.ref, kept.Desk.E.Post({ last: false }))
      .checkpoint("lost");

    const run = await played(story.send(kept.ref, kept.Desk.E.Retry({ last: true })));

    expect(sent(run)).toBe(2);
    expect(run.checkpoints.lost.read(kept.ref)?.memory.slips).toHaveLength(1);
  });
});
