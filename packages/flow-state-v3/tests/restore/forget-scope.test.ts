import { Cause, Effect, Exit, Option, Predicate, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { bankStory } from "../../fixtures/transfers/stories/usual.ts";
import { client } from "../../fixtures/sync/app.ts";
import { gitStory } from "../../fixtures/sync/stories/usual.ts";
import { Fake, type StoryRun } from "../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  Flow,
  FlowError,
  machine,
  RuntimeDefaults,
  runtimeSetup,
} from "../../src/index.ts";

// Forgetting a scope (Restore R10, I16, I18; Diagnostics O2): dispose({ forget: true }) deletes
// every record of the scope only when the disposal saved everything first; otherwise it fails
// StorageFailure with its reason and deletes nothing. A Story's disposeRuntime keeps each
// disposal's Exit in `run.disposals`; a forget before the Runtime booted has no Story (a Story
// boots first), so its rows use the public route over one memory store.

const sent = (id: string) =>
  bankStory(id)
    .ensure(account)
    .send(account, Transfers.E.Send({ transferId: "t1", cents: 5 }));

// The FlowError a disposal failed with, or none when it ran or is missing.
const errorOf = (exit: Option.Option<Exit.Exit<void, unknown>>) =>
  Option.flatMap(exit, (e) =>
    Exit.isSuccess(e)
      ? Option.none()
      : Option.filter(Cause.findErrorOption(e.cause), (f) => f instanceof FlowError),
  );

// The reason a failed forget gave, or none when it did not fail.
const reasonOf = (exit: Option.Option<Exit.Exit<void, unknown>>) =>
  Option.flatMap(errorOf(exit), (e) => {
    const details = e instanceof FlowError ? e.diagnostics[0].details : undefined;

    return Predicate.hasProperty(details, "reason") ? Option.some(details.reason) : Option.none();
  });

// The Exit of a run's nth disposal.
const disposal = (run: StoryRun<string>, n: number) => Option.fromUndefinedOr(run.disposals[n]);

const ran = (exit: Option.Option<Exit.Exit<void, unknown>>) => Option.exists(exit, Exit.isSuccess);

const storedAt = (run: StoryRun<string>, name: string) =>
  run.checkpoints[name]?.records.stored ?? new Map<string, string>();

describe("forgetting a scope (Restore R10, I18)", () => {
  it("Restore R10: dispose({ forget: true }) deletes every record of the scope before it succeeds", async () => {
    const run = await sent("forget/deletes")
      .world(Fake.storage.put("lane/elsewhere|op|{}", "kept by no one"))
      .checkpoint("saved")
      .disposeRuntime({ forget: true })
      .advance(RuntimeDefaults.disposalBound)
      .run();

    expect(storedAt(run, "saved").size).toBeGreaterThan(1);
    expect(ran(disposal(run, 0))).toBe(true);
    expect([...run.end.records.stored.keys()]).toEqual([]);
  });

  it("Restore R10: a forget after the disposal's own write was refused fails StorageFailure unsaved, calls no store, and the records stay", async () => {
    const run = await sent("forget/unsaved")
      .checkpoint("saved")
      .world(Fake.storage.refuse())
      .disposeRuntime({ forget: true })
      .advance(RuntimeDefaults.disposalBound)
      .run();

    expect(reasonOf(disposal(run, 0))).toEqual(Option.some("unsaved"));
    expect(run.end.records.clears).toEqual([]);
    expect(run.end.records.stored).toEqual(storedAt(run, "saved"));
  });

  it("Restore I18: with the disposal's write still unanswered, a forget fails StorageFailure and deletes nothing", async () => {
    const run = await sent("forget/unanswered")
      .checkpoint("saved")
      .world(Fake.storage.hold())
      .disposeRuntime({ forget: true })
      .advance(RuntimeDefaults.disposalBound)
      .run();

    expect(reasonOf(disposal(run, 0))).toEqual(Option.some("unsaved"));
    expect(run.end.records.clears).toEqual([]);
    expect(run.end.records.stored).toEqual(storedAt(run, "saved"));
  });

  it("Restore R10: a forget asked once the disposal released the services fails StorageFailure and deletes nothing", async () => {
    const run = await sent("forget/late")
      .disposeRuntime()
      .advance(RuntimeDefaults.disposalBound)
      .checkpoint("disposed")
      .disposeRuntime({ forget: true })
      .run();

    expect(ran(disposal(run, 0))).toBe(true);
    expect(reasonOf(disposal(run, 1))).toEqual(Option.some("late"));
    expect(run.end.records.stored).toEqual(storedAt(run, "disposed"));
  });

  it("Restore I16, R10: a forget on a Runtime whose store refused its load fails StorageFailure unloaded and deletes nothing", async () => {
    const run = await sent("forget/unloaded")
      .world(Fake.storage.refuseLoad())
      .reload()
      .checkpoint("reloaded")
      .disposeRuntime({ forget: true })
      .advance(RuntimeDefaults.disposalBound)
      .run();

    const issued = (r: StoryRun<string>, at: number) => r.end.records.batches.slice(at);

    expect(reasonOf(disposal(run, 0))).toEqual(Option.some("unloaded"));
    expect(issued(run, run.checkpoints.reloaded.records.batches.length)).toEqual([]);
    expect(run.end.records.clears).toEqual([]);
  });

  it("Restore R10: an ordinary disposal keeps the scope's records", async () => {
    const run = await sent("forget/ordinary")
      .checkpoint("saved")
      .disposeRuntime()
      .advance(RuntimeDefaults.disposalBound)
      .run();

    expect(ran(disposal(run, 0))).toBe(true);
    expect(run.end.records.stored).toEqual(storedAt(run, "saved"));
  });
});

describe("forgetting a scope with persistence off (Restore R10)", () => {
  it("Restore R10: with persistence off a forget asked after the close passed it still has nothing to delete, and succeeds", async () => {
    const run = await gitStory("forget/off-late")
      .ensure(client)
      .disposeRuntime()
      .advance(RuntimeDefaults.disposalBound)
      .disposeRuntime({ forget: true })
      .run();

    expect([ran(disposal(run, 0)), ran(disposal(run, 1))]).toEqual([true, true]);
  });

  it("Restore R10: with persistence off there is nothing saved, so a forget succeeds with nothing to delete", async () => {
    const run = await gitStory("forget/off")
      .ensure(client)
      .disposeRuntime({ forget: true })
      .advance(RuntimeDefaults.disposalBound)
      .run();

    expect(ran(disposal(run, 0))).toBe(true);
  });
});

const Note = definition({
  id: "Forget/Note",
  persist: true,
  states: ["OPEN"],
  events: { Write: { text: Schema.String } },
  memory: { text: Flow.initial(Schema.String, "") },
});

const NoteMachine = machine(Note, ({ S }) => ({
  default: S.OPEN,
  on: { Write: { updateMemory: ({ event }) => ({ text: event.text }) } },
}));

const note = actorRef(NoteMachine, "n1");

// Opens of one notes scope over one memory store, the first of which saved a note: each construct
// is the next open, not yet ready.
const savedOpens = async () => {
  const store = Fake.storage.layer();

  const open = () =>
    runtimeSetup({
      app: app({ id: "forget", machines: { note: NoteMachine } }),
      services: store,
      scope: "forget",
      persistence: { captureMs: 0 },
    }).construct();

  const first = open();
  await Effect.runPromise(first.ready());
  first.ensureActor(note).send(Note.E.Write({ text: "milk" }));
  await Effect.runPromise(first.dispose());

  return open;
};

const textIn = async (open: () => ReturnType<ReturnType<typeof runtimeSetup>["construct"]>) => {
  const runtime = open();
  await Effect.runPromise(runtime.ready());
  const text = Option.map(runtime.ensureActor(note).getSnapshot(), (s) => s.memory.text);
  await Effect.runPromise(runtime.dispose());

  return text;
};

describe("a forget before the Runtime booted (Restore R10; Diagnostics O2)", () => {
  it("Restore R10: a forget before the Runtime booted fails StorageFailure unbooted and deletes nothing", async () => {
    const open = await savedOpens();
    const forgot = await Effect.runPromiseExit(open().dispose({ forget: true }));

    expect(reasonOf(Option.some(forgot))).toEqual(Option.some("unbooted"));
    expect(await textIn(open)).toEqual(Option.some("milk"));
  });

  it("Diagnostics O2: a forget that called no store says nothing of the store: it only could not know the scope is deleted", async () => {
    const open = await savedOpens();
    const forgot = await Effect.runPromiseExit(open().dispose({ forget: true }));

    const said = Option.map(errorOf(Option.some(forgot)), (e) =>
      e instanceof FlowError ? e.diagnostics[0].summary : "",
    );

    expect(Option.map(said, (text) => /\bstore\b/u.test(text))).toEqual(Option.some(false));
  });
});
