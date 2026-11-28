import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { coreTeam, guestSession, workspace } from "../../fixtures/session/app.ts";
import { Team, TeamMachine } from "../../fixtures/session/machines/team.ts";
import { IdentityFake } from "../../fixtures/session/server/layer.ts";
import { SettingsPage, SettingsShell } from "../../fixtures/session/settings-view.tsx";
import { TeamBadge, WorkspaceHeader } from "../../fixtures/session/workspace-view.tsx";
import { attachInspector } from "../../src/host/inspect.ts";
import { Store, StorageFailure, type StoreScope } from "../../src/host/persistence.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { actorRef, type FlowError, runtimeSetup } from "../../src/index.ts";
import { FlowProvider, useActorByRef } from "../../src/react/index.ts";
import { Boundary, pauseMs, renderInDom, waitUntil } from "../react/dom.ts";
import { Evidence } from "../../src/host/internals.ts";

// The boot queue (Host R18, I30, I31, T10): every pre-attach word of a Runtime waits in one queue,
// in the order made across handles, and drains once at ready, after the Boot step. Expected
// results come from Host R18 and its Boot queue table; the app is the session fixture's workspace
// with its settings bar (`fixtures/session/settings-view.tsx`), over a store whose load waits on a
// gate, as a slow IndexedDB open does.

// A store over one in-memory scope whose every load waits for `gate`, then answers as `answer`
// says: the records, or a refusal.
const gatedStore = (
  memory: Layer.Layer<Store, never, StoreScope>,
  gate: Deferred.Deferred<void>,
  answer: "load" | "refuse",
) =>
  Layer.effect(
    Store,
    Effect.map(Effect.service(Store), (inner) =>
      Store.of({
        load: Effect.andThen(
          Deferred.await(gate),
          answer === "load" ? inner.load : Effect.fail(new StorageFailure({ reason: "failed" })),
        ),
        write: inner.write,
        clear: inner.clear,
      }),
    ),
  ).pipe(Layer.provide(memory));

// The workspace's setup over a gated store and its identity fake; one scope per test.
const setupOver = (
  scope: string,
  memory: Layer.Layer<Store, never, StoreScope>,
  gate: Deferred.Deferred<void>,
  answer: "load" | "refuse" = "load",
) =>
  runtimeSetup({
    app: workspace,
    scope,
    persistence: { captureMs: 0 },
    services: Layer.merge(
      Layer.provide(IdentityFake, Fake.world),
      gatedStore(memory, gate, answer),
    ),
  });

// One in-memory store, kept across the Runtimes of one test as a durable store keeps a scope:
// every build of one `Fake.storage.layer()` loads what the earlier builds landed.
const durable = () => Fake.storage.layer();

const buttonNamed = (container: HTMLElement, text: string) =>
  Option.fromUndefinedOr(
    [...container.querySelectorAll("button")].find((b) => b.textContent.trim() === text),
  );

const click = async (container: HTMLElement, text: string) =>
  act(async () => {
    const button = buttonNamed(container, text);

    expect(Option.isSome(button)).toBe(true);
    Option.map(button, (b) => b.click());
    await pauseMs(5);
  });

// The code ready failed with, if it failed.
const codeOf = (exit: Exit.Exit<void, FlowError>) =>
  Exit.isSuccess(exit)
    ? Option.none()
    : Option.map(Cause.findErrorOption(exit.cause), (e) => e.code);

const teamName = (container: HTMLElement) =>
  container.querySelector("[data-team-name]")?.getAttribute("data-team-name");

describe("words made before ready keep their order across handles (Host R18, I30)", () => {
  it("Host R18, I30 (Story of the wrong ending): the header's rename, then the settings bar's, made while the load waits, leave the team named by the later one", async () => {
    const gate = Deferred.makeUnsafe<void>();

    const view = await renderInDom(
      React.createElement(SettingsPage, {
        setup: setupOver("boot-order", durable(), gate),
        closable: false,
      }),
    );

    try {
      // The settings bar's handle attaches first (it is first in the tree); the user clicks the
      // header first.
      await click(view.container, "Name team");
      await click(view.container, "Use the default name");
      await act(async () => {
        Deferred.doneUnsafe(gate, Exit.void);
        await pauseMs(30);
      });

      await waitUntil(() => teamName(view.container) !== "");
      // Wrong ending: "Core", the header's rename delivered after the settings bar's.
      expect(teamName(view.container)).toBe("Platform");
    } finally {
      await view.unmount();
    }
  });

  it("Host R18, I30: words made while the Runtime is Inert (ready not yet called) and while it boots drain in the order made, and a word after ready runs at once", async () => {
    const gate = Deferred.makeUnsafe<void>();
    const runtime = setupOver("boot-inert", durable(), gate).construct();

    const view = await renderInDom(
      React.createElement(
        FlowProvider,
        { runtime },
        React.createElement(SettingsShell, { closable: false }),
      ),
    );

    try {
      // Inert: nothing has called ready.
      await click(view.container, "Use the default name");
      const booting = Effect.runFork(runtime.ready());
      // Booting: the load waits on the gate.
      await click(view.container, "Name team");
      await click(view.container, "Use the default name");
      await act(async () => {
        Deferred.doneUnsafe(gate, Exit.void);
        await Fiber.join(booting).pipe(Effect.runPromise);
        await pauseMs(20);
      });

      // Wrong ending: "Core", every settings word first, then the header's.
      expect(teamName(view.container)).toBe("Platform");

      await click(view.container, "Name team");
      expect(teamName(view.container)).toBe("Core");
    } finally {
      await view.unmount();
      await Effect.runPromise(runtime.dispose());
    }
  });
});

// Names the team once, from a layout effect, which runs before the handle's own attach effect;
// StrictMode's second mount sends nothing more.
function NamedOnMount({ name }: { readonly name: string }) {
  const team = useActorByRef(coreTeam, {});
  const sent = React.useRef(false);

  React.useLayoutEffect(() => {
    if (sent.current) return;
    sent.current = true;
    team.send(Team.E.Rename({ name }));
  }, [team, name]);

  return null;
}

describe("a handle's attach comes before its own queued sends (Host R18; React O2)", () => {
  it("Host R18, React O2 (Story of the wrong ending): under StrictMode's remount, a rename sent from a layout effect before the load answers still names the team", async () => {
    const gate = Deferred.makeUnsafe<void>();

    const view = await renderInDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          FlowProvider,
          { setup: setupOver("boot-strict", durable(), gate) },
          React.createElement(NamedOnMount, { name: "Platform" }),
          React.createElement(SettingsShell, { closable: false }),
        ),
      ),
    );

    try {
      await act(async () => {
        Deferred.doneUnsafe(gate, Exit.void);
        await pauseMs(30);
      });

      // Wrong ending: the remount's attach queued behind the kept rename, which finds no team.
      expect(teamName(view.container)).toBe("Platform");
    } finally {
      await view.unmount();
    }
  });
});

// A ref to the core team bound to the guest's session: a second ref of one identity with other
// context, which the drain refuses ConflictingActorRef once the header attached the team.
const guestBoundCore = actorRef(TeamMachine, "core", { context: { user: guestSession } });

function GuestRename() {
  const team = useActorByRef(guestBoundCore, {});

  return React.createElement(
    "button",
    { type: "button", onClick: () => team.send(Team.E.Rename({ name: "Guests" })) },
    "Rename as guest",
  );
}

describe("an attach the drain refuses stops only its own handle (Host R18)", () => {
  it("Host R18: the guest-bound ref is refused at the drain and raises to its boundary; the badge's ping, queued after it, still runs", async () => {
    const gate = Deferred.makeUnsafe<void>();

    const view = await renderInDom(
      React.createElement(
        FlowProvider,
        { setup: setupOver("boot-refused-attach", durable(), gate) },
        React.createElement(WorkspaceHeader, { showBadge: false, ensureGuest: false }),
        React.createElement(Boundary, null, React.createElement(GuestRename)),
        React.createElement(TeamBadge),
      ),
    );

    try {
      await click(view.container, "Rename as guest");
      await click(view.container, "Ping");
      await act(async () => {
        Deferred.doneUnsafe(gate, Exit.void);
        await pauseMs(30);
      });

      expect(view.container.querySelector("[data-boundary]")?.textContent).toContain(
        "ConflictingActorRef",
      );
      // Wrong ending: the refusal stops the drain, and the badge never attaches.
      expect(view.container.querySelector("[data-badge]")?.getAttribute("data-pings")).toBe("1");
    } finally {
      await view.unmount();
    }
  });
});

describe("a queued word outlives its handle's unmount, never its page (Host R18, I31)", () => {
  it("Host R18: a shared handle unmounted before the drain leaves its send in the queue: the rename reaches the team the header attached", async () => {
    const gate = Deferred.makeUnsafe<void>();

    const view = await renderInDom(
      React.createElement(SettingsPage, {
        setup: setupOver("boot-unmounted", durable(), gate),
        closable: true,
      }),
    );

    try {
      await click(view.container, "Use the default name");
      await click(view.container, "Close settings");
      await act(async () => {
        Deferred.doneUnsafe(gate, Exit.void);
        await pauseMs(30);
      });

      // Wrong ending: the closed bar's send dropped silently, and the team keeps no name.
      expect(teamName(view.container)).toBe("Platform");
    } finally {
      await view.unmount();
    }
  });

  it("Host R18, I31: a disposal while the load waits drops the queue: no queued word runs, nothing is written, and the next Runtime on the store runs none of it", async () => {
    const memory = durable();
    const gate = Deferred.makeUnsafe<void>();
    const runtime = setupOver("boot-disposed", memory, gate).construct();
    const turns: Array<Evidence> = [];
    attachInspector(runtime, (e) => void (Evidence.$is("Turn")(e) ? turns.push(e) : undefined));

    const view = await renderInDom(
      React.createElement(
        FlowProvider,
        { runtime },
        React.createElement(SettingsShell, { closable: false }),
      ),
    );

    const booting = Effect.runFork(runtime.ready());

    try {
      await click(view.container, "Name team");
      await act(async () => {
        await Effect.runPromise(runtime.dispose());
        Deferred.doneUnsafe(gate, Exit.void);
        await pauseMs(20);
      });

      expect(codeOf(await Effect.runPromise(Fiber.await(booting)))).toEqual(
        Option.some("RuntimeDisposed"),
      );
      expect(turns).toEqual([]);
    } finally {
      await view.unmount();
    }

    const open = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(open, Exit.void);
    const next = setupOver("boot-disposed", memory, open).construct();
    await Effect.runPromise(next.ready());

    const again = await renderInDom(
      React.createElement(
        FlowProvider,
        { runtime: next },
        React.createElement(SettingsShell, { closable: false }),
      ),
    );

    try {
      await act(async () => pauseMs(20));
      expect(teamName(again.container)).toBe("");
    } finally {
      await again.unmount();
      await Effect.runPromise(next.dispose());
    }
  });
});

describe("a failed storage read with a sign-in queued (Host R18; Persistence O5; session catalog)", () => {
  it("Persistence O5, Host R18: the load fails after a sign-in was queued: StorageFailure comes first, then the sign-in runs and its commit ends NotSent { NoPersistence }", async () => {
    const gate = Deferred.makeUnsafe<void>();
    const runtime = setupOver("boot-failed-read", durable(), gate, "refuse").construct();
    const seen: Array<Evidence> = [];

    attachInspector(runtime, (e) => void seen.push(e));

    const view = await renderInDom(
      React.createElement(
        FlowProvider,
        { runtime },
        React.createElement(SettingsShell, { closable: false }),
      ),
    );

    const booting = Effect.runFork(runtime.ready());

    try {
      await click(view.container, "Sign in Ada");
      await act(async () => {
        Deferred.doneUnsafe(gate, Exit.void);
        await Fiber.join(booting).pipe(Effect.runPromise);
        await pauseMs(30);
      });

      const notice = view.container.querySelector("[data-notice]")?.getAttribute("data-notice");
      expect(notice).toBe("NoPersistence");

      const failure = seen.findIndex(
        (e) => Evidence.$is("Reported")(e) && e.code === "StorageFailure",
      );

      const signIn = seen.findIndex(
        (e) => Evidence.$is("Turn")(e) && e.actor.machine === "Workspace/Session",
      );

      expect(failure).toBeGreaterThanOrEqual(0);
      expect(signIn).toBeGreaterThan(failure);
    } finally {
      await view.unmount();
      await Effect.runPromise(runtime.dispose());
    }
  });
});

describe("a ready that fails drops the queue (Host R18, I31)", () => {
  it("Host R18, I31: words made while Inert, then the services fail to build: ready fails, no queued word runs", async () => {
    const broken = Layer.effect(Store, Effect.fail(new StorageFailure({ reason: "failed" })));

    const runtime = runtimeSetup({
      app: workspace,
      scope: "boot-broken",
      persistence: { captureMs: 0 },
      services: Layer.merge(Layer.provide(IdentityFake, Fake.world), broken),
    }).construct();

    const turns: Array<Evidence> = [];

    attachInspector(runtime, (e) => void (Evidence.$is("Turn")(e) ? turns.push(e) : undefined));

    const view = await renderInDom(
      React.createElement(
        FlowProvider,
        { runtime },
        React.createElement(SettingsShell, { closable: false }),
      ),
    );

    try {
      await click(view.container, "Name team");

      const exit = await Effect.runPromise(Effect.exit(runtime.ready()));

      await act(async () => pauseMs(20));

      expect(Exit.isFailure(exit)).toBe(true);
      expect(turns).toEqual([]);
    } finally {
      await view.unmount();
      await Effect.runPromise(runtime.dispose());
    }
  });
});
