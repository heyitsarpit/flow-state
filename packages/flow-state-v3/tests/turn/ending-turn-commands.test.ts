import { Context, Effect, Exit, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Fake, Story } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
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
import { started } from "../refusals.ts";

// Changes R16, R17: a write a copy commits, retries or cancels in the turn that ends it belongs to
// its lane, not to the ended copy's turn state: it goes to the server, even when the copy's
// `whenAbandoned` lists its cancel, which releases only work in flight before that turn.

class NoAnswer extends Schema.TaggedError<NoAnswer>()("NoAnswer", {}) {}

// The slips server: the slips it has posted. A Story loses its answers with `drop` at response and
// holds them with `hold`.
const Slips = Fake.server("Slips", {
  truth: Schema.Struct({ posted: Schema.Array(Schema.String) }),
  initial: { posted: [] },
  endpoints: {
    post: Fake.call({
      request: { slip: Schema.String },
      success: Schema.Struct({}),
      failure: Schema.Never,
      handle: (truth: { readonly posted: ReadonlyArray<string> }, { slip }) => ({
        truth: { posted: [...truth.posted, slip] },
        exit: Exit.succeed({}),
      }),
    }),
  },
  controls: {},
  lost: () => new NoAnswer(),
});

class SlipsApi extends Context.Service<
  SlipsApi,
  { readonly post: (input: { readonly slip: string }) => Effect.Effect<void, NoAnswer> }
>()("flow-state-v3/tests/turn/SlipsApi") {}

const SlipsFake = Layer.effect(
  SlipsApi,
  Effect.map(Slips, (slips) =>
    SlipsApi.of({ post: (input) => slips.post(input).pipe(Effect.asVoid) }),
  ),
);

const post = transaction({
  id: "Ending/post",
  input: { slip: Schema.String },
  key: ["slip"],
  concurrency: "serialize",
  services: [SlipsApi],
  commit: (input) =>
    SlipsApi.use((api) => api.post(input)).pipe(
      Effect.catchTag("NoAnswer", (e) => Outcome.unknown(e)),
    ),
});

const services = Layer.provide(SlipsFake, Fake.world);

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
    setup: runtimeSetup({
      app: app({ id: id.toLowerCase(), machines: { desk: DeskMachine } }),
      services,
    }),
  };
};

const kept = desk("Ending/Kept", false);
const withdrawn = desk("Ending/Withdrawn", true);

const sent = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.filter((e) => Evidence.$is("Sent")(e) && e.operation === "slips.post").length;

const endings = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.flatMap((e) =>
    Evidence.$is("Ended")(e) && e.operation === "slips.post" ? [`${e.channel} ${e.reason}`] : [],
  );

describe("a write issued in the turn that ends its copy (Changes R16, R17)", () => {
  it("Changes R17: a copy that commits and is removed in one turn, listing no cancel: the post goes to the server", async () => {
    const run = await played(
      Story.app(kept.setup, { id: "ending/kept-commit", fixtures: [SlipsFake], runRules: [] })
        .ensure(kept.ref)
        .send(kept.ref, kept.Desk.E.Add({ id: "a" }))
        .send(kept.ref, kept.Desk.E.Post({ last: true }))
        .checkpoint("posted"),
    );

    expect(run.checkpoints.posted.read(kept.ref)?.memory.slips).toEqual([]);
    expect(sent(run)).toBe(1);
    expect(endings(run)).toEqual(["success success"]);
  });

  it("Changes R16: the same copy listing its cancel: the listed cancel releases only work from before the ending turn, so the post goes to the server", async () => {
    const run = await played(
      Story.app(withdrawn.setup, {
        id: "ending/withdrawn-commit",
        fixtures: [SlipsFake],
        runRules: [],
      })
        .ensure(withdrawn.ref)
        .send(withdrawn.ref, withdrawn.Desk.E.Add({ id: "a" }))
        .send(withdrawn.ref, withdrawn.Desk.E.Post({ last: true }))
        .checkpoint("posted"),
    );

    expect(sent(run)).toBe(1);
    expect(endings(run)).toEqual(["success success"]);
  });

  it("Changes R17: a retry a copy issues in the turn that removes it, listing no cancel, goes to the server", async () => {
    const story = Story.app(kept.setup, {
      id: "ending/kept-retry",
      fixtures: [SlipsFake],
      runRules: [],
    })
      .world(Slips.post.drop({ at: "response", times: 2 }))
      .ensure(kept.ref)
      .send(kept.ref, kept.Desk.E.Add({ id: "a" }))
      .send(kept.ref, kept.Desk.E.Post({ last: false }))
      .checkpoint("lost");

    const run = await played(story.send(kept.ref, kept.Desk.E.Retry({ last: true })));

    expect(sent(run)).toBe(2);
    expect(run.checkpoints.lost.read(kept.ref)?.memory.slips).toHaveLength(1);
  });
});

// A desk whose slips are placed on its OPEN state only, so closing the desk leaves them (Left).
const stateDesk = (id: string) => {
  const Desk = definition({
    id,
    states: [
      {
        OPEN: Flow.state(
          {},
          { traits: { slips: slip(`${id}/Slip`, true).each({ of: "pile", by: "id", max: 4 }) } },
        ),
      },
      "SHUT",
    ],
    events: { Add: { id: Schema.String }, Post: { last: Schema.Boolean }, Close: {} },
    memory: { pile: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
  });

  const DeskMachine = machine(Desk, ({ S, E }) => ({
    default: S.OPEN,
    on: {
      Add: { updateMemory: ({ event, memory }) => ({ pile: [...memory.pile, { id: event.id }] }) },
    },
    states: {
      OPEN: {
        traits: { slips: { input: ({ key }) => ({ id: key }), callbacks: { onDone: {} } } },
        on: {
          Post: { raise: [E.slips.Post.from(({ event }) => ({ last: event.last }))] },
          Close: S.SHUT,
        },
      },
    },
  }));

  const ref = actorRef(DeskMachine, "d");

  return {
    Desk,
    ref,
    setup: runtimeSetup({
      app: app({ id: id.toLowerCase(), machines: { desk: DeskMachine } }),
      services,
    }),
  };
};

// A tray of folders, each a pile of slips that list their cancel: a slip told it is the last asks
// its folder to say it is empty, and the tray drops an empty folder, all in one turn, so the slip
// ends because its host ended (HostEnded).
const tray = (id: string) => {
  const Folder = trait(
    {
      id: `${id}/Folder`,
      hostEvents: { Post: { last: Schema.Boolean } },
      callbacks: { onEmpty: Flow.callback({ id: Schema.String }) },
      memory: {
        id: Flow.input(Schema.String),
        pile: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), [{ id: "s" }]),
      },
      traits: { slips: slip(`${id}/Slip`, true).each({ of: "pile", by: "id", max: 4 }) },
    },
    ({ E, callbacks }) => ({
      traits: {
        slips: {
          input: ({ key }) => ({ id: key }),
          callbacks: {
            onDone: { notify: [callbacks.onEmpty.from(({ memory }) => ({ id: memory.id }))] },
          },
        },
      },
      on: { Post: { raise: [E.slips.Post.from(({ event }) => ({ last: event.last }))] } },
    }),
  );

  const Tray = definition({
    id,
    states: ["OPEN"],
    events: { Post: { last: Schema.Boolean } },
    memory: {
      shelf: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), [{ id: "f" }]),
    },
    traits: { folders: Folder.each({ of: "shelf", by: "id", max: 4 }) },
  });

  const TrayMachine = machine(Tray, ({ S, E }) => ({
    default: S.OPEN,
    traits: {
      folders: {
        input: ({ key }) => ({ id: key }),
        callbacks: {
          onEmpty: {
            updateMemory: ({ memory, payload }) => ({
              shelf: memory.shelf.filter((f) => f.id !== payload.id),
            }),
          },
        },
      },
    },
    on: { Post: { raise: [E.folders.Post.from(({ event }) => ({ last: event.last }))] } },
  }));

  const ref = actorRef(TrayMachine, "t");

  return {
    Tray,
    ref,
    setup: runtimeSetup({
      app: app({ id: id.toLowerCase(), machines: { tray: TrayMachine } }),
      services,
    }),
  };
};

const leaving = stateDesk("Ending/Leaving");
const filed = tray("Ending/Filed");

const ended = (run: Awaited<ReturnType<typeof played>>, operation: string) =>
  run.evidence.flatMap((e) =>
    Evidence.$is("Ended")(e) && e.operation === operation ? [`${e.channel} ${e.reason}`] : [],
  );

describe("the last will: a listed cancel releases only work commanded in earlier turns (Changes R16, End table)", () => {
  it("Changes R16: a retry the copy issues in the turn that removes it, listing its cancel, goes to the server: work commanded in the ending turn is that turn's", async () => {
    const story = Story.app(withdrawn.setup, {
      id: "ending/withdrawn-retry",
      fixtures: [SlipsFake],
      runRules: [],
    })
      .world(Slips.post.drop({ at: "response", times: 2 }))
      .ensure(withdrawn.ref)
      .send(withdrawn.ref, withdrawn.Desk.E.Add({ id: "a" }))
      .send(withdrawn.ref, withdrawn.Desk.E.Post({ last: false }))
      .checkpoint("lost");

    const run = await played(story.send(withdrawn.ref, withdrawn.Desk.E.Retry({ last: true })));

    expect(sent(run)).toBe(2);
  });

  it("Changes R16, HostEnded: a slip that posts in the turn its folder is dropped, listing its cancel, still posts", async () => {
    const run = await played(
      Story.app(filed.setup, {
        id: "ending/host-ended-commit",
        fixtures: [SlipsFake],
        runRules: [],
      })
        .ensure(filed.ref)
        .send(filed.ref, filed.Tray.E.Post({ last: true }))
        .checkpoint("posted"),
    );

    expect(run.checkpoints.posted.read(filed.ref)?.memory.shelf).toEqual([]);
    expect(ended(run, "folders.slips.post")).toEqual(["success success"]);
  });

  it("Changes R16, Left: a post still out from an earlier turn is released when the desk closes and leaves its slips", async () => {
    const run = await played(
      Story.app(leaving.setup, { id: "ending/left-stale", fixtures: [SlipsFake], runRules: [] })
        .ensure(leaving.ref)
        .send(leaving.ref, leaving.Desk.E.Add({ id: "a" }))
        .world(Slips.post.hold())
        .send(leaving.ref, leaving.Desk.E.Post({ last: false }))
        .checkpoint("out")
        .send(leaving.ref, leaving.Desk.E.Close())
        .checkpoint("closed"),
    );

    expect(run.checkpoints.closed.read(leaving.ref)?.state).toBe("SHUT");
    expect(ended(run, "slips.post")).toEqual(["unknown Cancelled"]);
  });

  it("Machines O1: a raise into a fragment the same turn's move leaves is refused at construction, so no command is issued in a Left turn", () => {
    const Host = definition({
      id: "Ending/RaiseAndLeave",
      states: [
        {
          OPEN: Flow.state(
            {},
            {
              traits: {
                slips: slip("Ending/RaiseAndLeave/Slip", true).each({
                  of: "pile",
                  by: "id",
                  max: 4,
                }),
              },
            },
          ),
        },
        "SHUT",
      ],
      events: { Close: {} },
      memory: { pile: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
    });

    expect(() =>
      started(() =>
        machine(Host, ({ S, E }) => ({
          default: S.OPEN,
          states: {
            OPEN: {
              traits: { slips: { input: ({ key }) => ({ id: key }), callbacks: { onDone: {} } } },
              on: { Close: { target: S.SHUT, raise: [E.slips.Post.from(() => ({ last: true }))] } },
            },
          },
        })),
      ),
    ).toThrow(/InvalidConfiguration/u);
  });

  it("Machines O2: a callback filling that moves its host out of the placement's state is refused at construction; one that stays builds", () => {
    expect(() =>
      started(() =>
        machine(leaving.Desk, ({ S }) => ({
          default: S.OPEN,
          states: {
            OPEN: {
              traits: {
                slips: { input: ({ key }) => ({ id: key }), callbacks: { onDone: S.SHUT } },
              },
            },
          },
        })),
      ),
    ).toThrow(/moves out of OPEN/u);
    expect(() =>
      started(() =>
        machine(leaving.Desk, ({ S }) => ({
          default: S.OPEN,
          states: {
            OPEN: {
              traits: {
                slips: { input: ({ key }) => ({ id: key }), callbacks: { onDone: S.OPEN } },
              },
            },
          },
        })),
      ),
    ).not.toThrow();
  });
});
