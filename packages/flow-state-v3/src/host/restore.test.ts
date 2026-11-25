import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Option,
  Predicate,
  Schema,
  type Fiber,
} from "effect";
import { RuntimeDefaults } from "../core/defaults.ts";
import { describe, expect, it } from "vite-plus/test";
import type { FlowError } from "../error.ts";
import { actorRef, app, definition, Flow, machine } from "../index.ts";
import { Store, StorageFailure } from "./store.ts";
import { bootWith, platformOver, testing } from "./testing/seam.ts";

const Session = definition({
  id: "Restore/Session",
  persist: true,
  states: ["READY"],
  events: { SignIn: { user: Schema.String } },
  memory: { user: Flow.initial(Schema.String, "") },
});

const SessionMachine = machine(Session, ({ S }) => ({
  default: S.READY,
  on: { SignIn: { updateMemory: ({ event }) => ({ user: event.user }) } },
}));

const Badge = definition({
  id: "Restore/Badge",
  persist: true,
  states: ["SHOWN"],
  events: { Ping: {} },
  memory: { pings: Flow.initial(Schema.Number, 0) },
  context: { user: Flow.context(Session.M.user) },
});

const BadgeMachine = machine(Badge, ({ S }) => ({
  default: S.SHOWN,
  on: { Ping: { updateMemory: ({ memory }) => ({ pings: memory.pings + 1 }) } },
}));

const main = actorRef(SessionMachine, "main");
const other = actorRef(SessionMachine, "other");

const badges = app({
  id: "badges",
  machines: {
    session: SessionMachine,
    badge: { machine: BadgeMachine, context: { user: main } },
  },
});

const badgeId = { machine: "Restore/Badge", name: "badge" };

describe("context bindings survive a reload (Actors R18; WriteAhead R4)", () => {
  it("Actors R18: a consumer whose ref overrode its provider binds that provider again when its record restores", () => {
    const store = new Map<string, string>();
    const first = bootWith(badges, store, 1);

    first.built.runtime.ensureActor(actorRef(SessionMachine, "main")).send({
      _tag: "SignIn",
      user: "ann",
    });
    first.built.runtime.ensureActor(other).send({ _tag: "SignIn", user: "bob" });
    first.built.runtime.ensureActor(actorRef(BadgeMachine, "badge", { context: { user: other } }));
    first.tab.settle();

    const second = bootWith(badges, store, 2);
    testing.send(second.built, badgeId, "Ping", {});
    second.tab.settle();

    expect(Option.map(testing.snapshot(second.built, badgeId), (s) => s.context)).toEqual(
      Option.some({ user: "bob" }),
    );
  });
});

const outcome = (fiber: Fiber.Fiber<void, { readonly code: string }>) =>
  Option.match(Option.fromUndefinedOr(fiber.pollUnsafe()), {
    onNone: () => "pending",
    onSome: (exit) =>
      Exit.isSuccess(exit)
        ? "ran"
        : Option.match(Cause.findErrorOption(exit.cause), {
            onNone: () => "threw",
            onSome: (e) => e.code,
          }),
  });

// What a failed forget printed: its summary, or none when it did not fail.
const forgetSaid = (fiber: Fiber.Fiber<void, FlowError>) =>
  Option.flatMap(Option.fromUndefinedOr(fiber.pollUnsafe()), (exit) =>
    Exit.isSuccess(exit)
      ? Option.none()
      : Option.map(Cause.findErrorOption(exit.cause), (e) => e.diagnostics[0].summary),
  );

// The reason a failed forget gave, or none when it did not fail.
const forgetReason = (fiber: Fiber.Fiber<void, FlowError>) =>
  Option.flatMap(Option.fromUndefinedOr(fiber.pollUnsafe()), (exit) =>
    Exit.isSuccess(exit)
      ? Option.none()
      : Option.flatMap(Cause.findErrorOption(exit.cause), (e) => {
          const details = e.diagnostics[0].details;

          return Predicate.hasProperty(details, "reason")
            ? Option.some(details.reason)
            : Option.none();
        }),
  );

describe("forgetting a scope (Restore R10, I18)", () => {
  it("Restore R10: dispose({ forget: true }) deletes every record of the scope before it succeeds", () => {
    const store = new Map<string, string>([["lane/elsewhere|op|{}", "kept by no one"]]);
    const { built, tab } = bootWith(badges, store, 1);
    built.runtime.ensureActor(other).send({ _tag: "SignIn", user: "bob" });
    tab.settle();

    expect(store.size).toBeGreaterThan(1);

    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));

    expect(outcome(disposing)).toBe("ran");
    expect([...store.keys()]).toEqual([]);
  });

  it("Restore R10: a forget after the disposal's own writes were refused fails StorageFailure unsaved, calls no store, and the records stay", () => {
    const store = new Map<string, string>();
    const refusals = { left: Array.of<true>() };
    const { built, tab } = bootWith(badges, store, 1, true, undefined, refusals);
    built.runtime.ensureActor(other).send({ _tag: "SignIn", user: "bob" });
    tab.settle();
    const saved = new Map(store);

    // The store refuses every write from here on: the disposal's own and the deletion.
    refusals.left.push(true, true, true);
    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));

    expect(forgetReason(disposing)).toEqual(Option.some("unsaved"));
    expect(store).toEqual(saved);
  });

  it("Restore I18: with the disposal's write still unanswered, a forget fails StorageFailure and deletes nothing", () => {
    const store = new Map<string, string>([["actor/Restore/Session/main", "saved before"]]);

    const { built, tab } = bootWith(badges, store, 1, true, { captureMs: 0, hung: true });
    built.runtime.ensureActor(other).send({ _tag: "SignIn", user: "bob" });
    tab.settle();

    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));

    expect(outcome(disposing)).toBe("StorageFailure");
    expect([...store.keys()]).toEqual(["actor/Restore/Session/main"]);
    expect(forgetReason(disposing)).toEqual(Option.some("unsaved"));
  });

  it("Restore R10: a forget asked once the disposal released the services fails StorageFailure and deletes nothing", () => {
    const store = new Map<string, string>();
    const { built, tab } = bootWith(badges, store, 1);
    built.runtime.ensureActor(other).send({ _tag: "SignIn", user: "bob" });
    tab.settle();

    const disposing = Effect.runFork(built.runtime.dispose());
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));
    expect(outcome(disposing)).toBe("ran");
    const kept = new Map(store);

    const forgetting = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();

    expect(forgetReason(forgetting)).toEqual(Option.some("late"));
    expect(store).toEqual(kept);
  });

  it("Restore R10: a forget before the Runtime booted fails StorageFailure and deletes nothing", () => {
    const store = new Map<string, string>([["actor/Restore/Session/main", "saved before"]]);
    const tab = platformOver(store, 1);
    const built = testing.build({ app: badges, scope: "test", persistence: {} }, tab.platform);

    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();

    expect(forgetReason(disposing)).toEqual(Option.some("unbooted"));
    expect([...store.keys()]).toEqual(["actor/Restore/Session/main"]);
  });

  it("Restore I16, R10: a forget on a Runtime whose store refused its load fails StorageFailure unloaded and deletes nothing", () => {
    const tab = platformOver(new Map(), 1);
    let writes = 0;

    const refusing: Store["Service"] = {
      load: Effect.fail(new StorageFailure({ reason: "closed" })),
      write: () => Effect.sync(() => void (writes += 1)),
      clear: Effect.sync(() => void (writes += 1)),
    };

    const built = testing.build(
      { app: badges, scope: "test", persistence: { captureMs: 0 } },
      Context.add(tab.platform, Store, refusing),
    );

    Effect.runFork(built.runtime.ready());
    tab.settle();

    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));

    expect([forgetReason(disposing), writes]).toEqual([Option.some("unloaded"), 0]);
  });

  it("Restore R10: with persistence off a forget asked after the close passed it still has nothing to delete, and succeeds", () => {
    const tab = platformOver(new Map(), 1);
    const built = testing.build({ app: badges, scope: "test" }, tab.platform);

    Effect.runFork(built.runtime.ready());
    tab.settle();

    const disposing = Effect.runFork(built.runtime.dispose());
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));
    expect(outcome(disposing)).toBe("ran");

    const forgetting = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();

    expect(outcome(forgetting)).toBe("ran");
  });

  it("Restore R10: with persistence off there is nothing saved, so a forget succeeds with nothing to delete", () => {
    const tab = platformOver(new Map(), 1);
    const built = testing.build({ app: badges, scope: "test" }, tab.platform);

    Effect.runFork(built.runtime.ready());
    tab.settle();

    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));

    expect(outcome(disposing)).toBe("ran");
  });

  it("Diagnostics O2: a forget that called no store says nothing of the store: it only could not know the scope is deleted", () => {
    const store = new Map<string, string>([["actor/Restore/Session/main", "saved before"]]);
    const tab = platformOver(store, 1);
    const built = testing.build({ app: badges, scope: "test", persistence: {} }, tab.platform);

    const disposing = Effect.runFork(built.runtime.dispose({ forget: true }));
    tab.settle();

    expect(Option.map(forgetSaid(disposing), (said) => /\bstore\b/u.test(said))).toEqual(
      Option.some(false),
    );
  });

  it("Restore R10: an ordinary disposal keeps the scope's records", () => {
    const store = new Map<string, string>();
    const { built, tab } = bootWith(badges, store, 1);
    built.runtime.ensureActor(other).send({ _tag: "SignIn", user: "bob" });
    tab.settle();
    const saved = new Map(store);

    const disposing = Effect.runFork(built.runtime.dispose());
    tab.settle();
    tab.advance(Duration.toMillis(RuntimeDefaults.disposalBound));

    expect(outcome(disposing)).toBe("ran");
    expect(store).toEqual(saved);
  });
});
