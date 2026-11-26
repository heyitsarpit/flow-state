import { existsSync, readdirSync, readFileSync } from "node:fs";
import { Duration, Effect, Layer, Option, Predicate, Schema } from "effect";
import { Window } from "happy-dom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";
import { compiledOf } from "../../../src/compiled-of.ts";
import { CardMenu, CardMenuMachine } from "../../../fixtures/kanban/machines/card-menu.ts";
import { WorkspaceApi } from "../../../fixtures/kanban/services.ts";
import { Org, OrgMachine } from "../../../fixtures/session/machines/org.ts";
import { RuntimeDefaults } from "../../../src/core/defaults.ts";
import { Input, Stored } from "../../../src/core/input.ts";
import { Alarm, step } from "../../../src/core/step.ts";
import { emptyWorld } from "../../../src/core/world.ts";
import { Fake } from "../../../src/host/testing/index.ts";
import { app, actorRef, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";

const PACKAGE = new URL("../../../", import.meta.url);
const REACT_ENTRY = "../../../src/react/index.ts";
const GRACE_WAIT_MS = Duration.toMillis(RuntimeDefaults.freeGrace) + 50;

const loadReactBinding = async () =>
  // @vite-ignore
  await import(/* @vite-ignore */ REACT_ENTRY);

const renderInDom = async (element: React.ReactElement) => {
  const win = new Window({ url: "https://flow.example/" });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
  };

  Object.assign(globalThis, { window: win, document: win.document, navigator: win.navigator });

  const container = win.document.createElement("div");
  win.document.body.appendChild(container);
  let root: ReturnType<typeof createRoot> | undefined;

  await act(async () => {
    root = createRoot(container);
    root.render(element);
  });

  return {
    container,
    rerender: async (next: React.ReactElement) => {
      await act(async () => {
        root?.render(next);
      });
    },
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });
      Object.assign(globalThis, prev);
      await win.close();
    },
  };
};

// ── 1. Package route & minimal export surface (Package O1; React O1–O4) ─────────────────
describe("the minimal React binding route (Package O1; React O1)", () => {
  it("Package O1: package.json exports ./react, src/react/index.ts starts with 'use client' and exposes the minimal binding", async () => {
    const pkg = JSON.parse(readFileSync(new URL("package.json", PACKAGE), "utf8")) as {
      exports?: Record<string, unknown>;
    };

    expect(pkg.exports?.["./react"]).toEqual({
      types: "./dist/react/index.d.mts",
      import: "./dist/react/index.mjs",
    });

    const entryUrl = new URL("src/react/index.ts", PACKAGE);
    expect(existsSync(entryUrl)).toBe(true);
    expect(readFileSync(entryUrl, "utf8").trimStart().startsWith('"use client"')).toBe(true);

    const mod = await loadReactBinding();
    expect(Object.keys(mod).toSorted()).toEqual([
      "FlowProvider",
      "useActor",
      "useActorByRef",
      "useView",
    ]);
  });
});

// ── 2. Condition 4: Provider grace is a core Alarm firing only on Tick ──────────────────────
describe("Provider grace as a core alarm (React O1; Binding Condition 4)", () => {
  it("React O1: Input.ProviderAcquire / ProviderRelease and Alarm.ProviderGrace live in the core alarm loop", () => {
    expect([
      Predicate.hasProperty(Input, "ProviderAcquire"),
      Predicate.hasProperty(Input, "ProviderRelease"),
      Predicate.hasProperty(Alarm, "ProviderGrace"),
    ]).toEqual([true, true, true]);
  });

  it("React O1, Condition 4: on an Open world, ProviderRelease arms ProviderGrace at both grace=0 and default freeGrace, ProviderAcquire clears it, and Tick disposes only at deadline", () => {
    const Tally = definition({
      id: "ProviderGrace/Tally",
      states: ["A"],
      events: { Bump: {} },
      memory: { n: Flow.initial(Schema.Number, 0) },
    });
    const TallyMachine = machine(Tally, ({ S }) => ({
      default: S.A,
      on: { Bump: { updateMemory: ({ memory }) => ({ n: memory.n + 1 }) } },
    }));

    expect(Predicate.hasProperty(Input, "ProviderAcquire")).toBe(true);
    expect(Predicate.hasProperty(Input, "ProviderRelease")).toBe(true);

    const machines = new Map([[Tally.id, compiledOf(TallyMachine)]]);
    const acquire = (Input as unknown as { ProviderAcquire: () => Input }).ProviderAcquire();
    const releaseZero = (
      Input as unknown as { ProviderRelease: (o: { graceMs: number }) => Input }
    ).ProviderRelease({
      graceMs: 0,
    });
    const defaultMs = Duration.toMillis(RuntimeDefaults.freeGrace);
    const releaseDefault = (
      Input as unknown as { ProviderRelease: (o: { graceMs: number }) => Input }
    ).ProviderRelease({
      graceMs: defaultMs,
    });

    const envAt = (now: number) =>
      ({
        now,
        seed: "0".repeat(32),
        admit: <A>(v: A) => v,
        step: () => Option.none(),
      }) as never;

    const booted = step(
      machines,
      step(machines, emptyWorld(false), Input.Start(), envAt(1000)).world,
      Input.Boot({ stored: Stored.Loaded({ records: new Map() }) }),
      envAt(1000),
    ).world;
    expect(booted.life._tag).toBe("Open");

    // grace=0: Acquire -> Release(0ms) -> Acquire in same task clears ProviderGrace before Tick.
    const afterAcquire = step(machines, booted, acquire, envAt(1000)).world;
    const afterRelease = step(machines, afterAcquire, releaseZero, envAt(1000)).world;
    expect(
      [...afterRelease.alarms.values()].some((a) => String(a.alarm._tag) === "ProviderGrace"),
    ).toBe(true);

    const afterReacquire = step(machines, afterRelease, acquire, envAt(1000)).world;
    expect(
      [...afterReacquire.alarms.values()].some((a) => String(a.alarm._tag) === "ProviderGrace"),
    ).toBe(false);

    const afterTickKept = step(machines, afterReacquire, Input.Tick(), envAt(1001)).world;
    expect(afterTickKept.life._tag).toBe("Open");

    // grace=freeGrace: Tick before deadline keeps Open; Tick at deadline disposes.
    const releasedDefault = step(machines, afterTickKept, releaseDefault, envAt(1001)).world;
    const beforeDeadline = step(
      machines,
      releasedDefault,
      Input.Tick(),
      envAt(1001 + Math.max(0, defaultMs - 1)),
    ).world;
    expect(beforeDeadline.life._tag).toBe("Open");

    const atDeadline = step(machines, beforeDeadline, Input.Tick(), envAt(1001 + defaultMs)).world;
    expect(atDeadline.life._tag).toBe("Disposed");
  });

  it("React O1, Condition 4 (wrong-ending check): switching FlowProvider scope away and back inside grace preserves the actor handle/state; staying past grace disposes the old Runtime", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReactBinding();

    const aliceApp = app({ id: "grace-switch-a", machines: { org: OrgMachine } });
    const aliceSetup = runtimeSetup({ app: aliceApp });
    const bobSetup = runtimeSetup({
      app: app({ id: "grace-switch-b", machines: { org: OrgMachine } }),
    });
    const aliceOrgRef = actorRef(OrgMachine, "alice");

    let latestSend: ((e: unknown) => void) | undefined;

    const OrgProbe = () => {
      const org = useActorByRef(aliceOrgRef, {});
      latestSend = org.send;
      const name = useView(org, (s: { memory: { name: string } }) => s.memory.name);
      return React.createElement("span", { "data-org": name }, name);
    };

    const view = await renderInDom(
      React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
    );
    try {
      await act(async () => {
        latestSend?.(Org.E.Rename({ name: "Acme" }));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("Acme");

      // Immediate switch to bob and back to alice within grace preserves Alice's in-memory state.
      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup: bobSetup },
          React.createElement("span", null, "bob"),
        ),
      );
      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
      );
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("Acme");

      // Staying on bob past freeGrace disposes alice; returning later creates a fresh Runtime.
      await view.rerender(
        React.createElement(
          FlowProvider,
          { setup: bobSetup },
          React.createElement("span", null, "bob"),
        ),
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, GRACE_WAIT_MS));
      });
      await view.rerender(
        React.createElement(FlowProvider, { setup: aliceSetup }, React.createElement(OrgProbe)),
      );
      expect(view.container.querySelector("[data-org]")?.textContent).toBe("");
    } finally {
      await view.unmount();
    }
  });
});

// ── 3. Conditions 1–3 & getSnapshot referential stability via useSyncExternalStore ────────────
describe("minimal React binding conditions & useSyncExternalStore (React O1–O4; Host R1, R2)", () => {
  it("Host R2; React O2, O4: getSnapshot returns identical object until turn publishes, so useView renders once per published turn even across Strict Mode and mail chains", async () => {
    const { FlowProvider, useActorByRef, useView } = await loadReactBinding();

    const Chain = definition({
      id: "ReactSnap/Chain",
      states: ["IDLE", "STEP", "DONE"],
      events: { Go: {}, Hop: {} },
      memory: { hops: Flow.initial(Schema.Number, 0) },
    });

    const ChainMachine = machine(Chain, ({ S, E }) => ({
      default: S.IDLE,
      states: {
        IDLE: {
          on: {
            Go: {
              target: S.STEP,
              updateMemory: ({ memory }) => ({ hops: memory.hops + 1 }),
              raise: [E.Hop],
            },
          },
        },
        STEP: {
          on: {
            Hop: {
              target: S.DONE,
              updateMemory: ({ memory }) => ({ hops: memory.hops + 1 }),
            },
          },
        },
        DONE: {},
      },
    }));

    const chainRef = actorRef(ChainMachine, "c");
    const setup = runtimeSetup({
      app: app({ id: "react-snap", machines: { chain: ChainMachine } }),
    });

    let renders = 0;
    let latestHandle: { send: (e: unknown) => void; getSnapshot: () => unknown } | undefined;

    const Counter = () => {
      renders += 1;
      const actor = useActorByRef(chainRef, {});
      latestHandle = actor;
      const hops = useView(actor, (s: { memory: { hops: number } }) => s.memory.hops);

      return React.createElement("output", { "data-hops": hops }, String(hops));
    };

    const mounted = await renderInDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(FlowProvider, { setup }, React.createElement(Counter)),
      ),
    );
    try {
      const beforeRenders = renders;
      const snapBefore = latestHandle?.getSnapshot();
      expect(latestHandle?.getSnapshot()).toBe(snapBefore);

      await act(async () => {
        latestHandle?.send(Chain.E.Go());
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(mounted.container.querySelector("output")?.textContent).toBe("2");
      expect(renders - beforeRenders).toBeLessThanOrEqual(2);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O1, Condition 2: a local useActor actor never persists across unmount/reload even on a persisted Runtime", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    const LocalNote = definition({
      id: "ReactLocal/Note",
      states: ["IDLE", "EDITED"],
      events: { Mark: {} },
      memory: { text: Flow.initial(Schema.String, "") },
    });
    const LocalNoteMachine = machine(LocalNote, ({ S }) => ({
      default: S.IDLE,
      states: {
        IDLE: { on: { Mark: { target: S.EDITED, updateMemory: () => ({ text: "kept-now" }) } } },
        EDITED: {},
      },
    }));

    const store = Fake.storage.layer();
    const makeSetup = () =>
      runtimeSetup({
        app: app({ id: "react-local-nonpersist", machines: { note: LocalNoteMachine } }),
        scope: "s",
        persistence: { captureMs: 0 },
        services: store,
      });

    let latestSend: ((e: unknown) => void) | undefined;
    const NoteView = () => {
      const actor = useActor(LocalNoteMachine);
      latestSend = actor.send;
      const text = useView(actor, (s: { memory: { text: string } }) => s.memory.text);
      return React.createElement("span", { "data-note": text }, text);
    };

    const first = await renderInDom(
      React.createElement(FlowProvider, { setup: makeSetup() }, React.createElement(NoteView)),
    );
    try {
      await act(async () => {
        latestSend?.(LocalNote.E.Mark());
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(first.container.querySelector("[data-note]")?.textContent).toBe("kept-now");
    } finally {
      await first.unmount();
    }

    const second = await renderInDom(
      React.createElement(FlowProvider, { setup: makeSetup() }, React.createElement(NoteView)),
    );
    try {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(second.container.querySelector("[data-note]")?.textContent).toBe("");
    } finally {
      await second.unmount();
    }
  });

  it("React O1 (Condition 3 — closed binding alphabet): no module under src/react imports disposeActor, forget, Input.DisposeActor, Input.Forget, or FinalizationRegistry", () => {
    const reactDir = new URL("src/react/", PACKAGE);
    expect(existsSync(reactDir)).toBe(true);

    const files = readdirSync(reactDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:ts|tsx)$/u.test(entry.name))
      .map((entry) => entry.name);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const text = readFileSync(new URL(file, reactDir), "utf8");
      expect(text).not.toMatch(
        /\b(disposeActor|Forget|DisposeActor|forget|FinalizationRegistry)\b/u,
      );
    }
  });
});

// ── 4. Local identity oldest-first lane adoption + wrong ending (React O2, O3) ───────────────
describe("local identity lane adoption oldest-first (React O2, O3)", () => {
  const heldWorkspace = (gate: Promise<void>) =>
    Layer.succeed(
      WorkspaceApi,
      WorkspaceApi.of({
        boards: () => Effect.succeed([]),
        archive: () => Effect.promise(() => gate),
        restore: () => Effect.void,
      }),
    );

  it("React O2: when two mounted local incarnations share (machine, input) and the oldest ends mid-write, the next-oldest live incarnation (never newest or first) receives its ending", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    let heldResolve: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      heldResolve = resolve;
    });

    const setup = runtimeSetup({
      app: app({ id: "kanban-local-adopt", machines: { cardMenu: CardMenuMachine } }),
      services: heldWorkspace(gate),
    });

    const sharedInput = { card: "c1", board: "b1", workspace: "w1" } as const;
    const seen: Record<string, Array<string>> = { first: [], second: [], third: [] };
    let firstHandle: { send: (e: unknown) => void } | undefined;

    const MenuSlot = ({ slot }: { readonly slot: "first" | "second" | "third" }) => {
      const actor = useActor(CardMenuMachine, { input: sharedInput });
      if (slot === "first") firstHandle = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Archived: ({ card }: { card: string }) => void seen[slot]?.push(`Archived:${card}`),
            NotArchived: ({ card, reason }: { card: string; reason: string }) =>
              void seen[slot]?.push(`NotArchived:${card}:${reason}`),
          }),
        [actor, slot],
      );

      const state = useView(actor, (s: { state: string }) => s.state);
      return React.createElement("span", { "data-slot": slot }, state);
    };

    const HostView = ({
      showFirst,
      showThird,
    }: {
      readonly showFirst: boolean;
      readonly showThird: boolean;
    }) =>
      React.createElement(
        FlowProvider,
        { setup },
        showFirst ? React.createElement(MenuSlot, { slot: "first" }) : null,
        React.createElement(MenuSlot, { slot: "second" }),
        showThird ? React.createElement(MenuSlot, { slot: "third" }) : null,
      );

    // Mount first (oldest) and second (next-oldest) with identical (machine, input).
    const mounted = await renderInDom(
      React.createElement(HostView, { showFirst: true, showThird: false }),
    );
    try {
      // Oldest starts archiveCard write, then unmounts while third mounts.
      await act(async () => {
        firstHandle?.send(CardMenu.E.Shortcut({ item: "archive" }));
      });
      await mounted.rerender(React.createElement(HostView, { showFirst: false, showThird: true }));

      // Past freeGrace, first ends/unbinds its lane; second (oldest live) adopts it, not third.
      await act(async () => {
        await new Promise((r) => setTimeout(r, GRACE_WAIT_MS));
        heldResolve?.();
        await gate;
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(seen.first).toEqual([]);
      expect(seen.second).toEqual(["Archived:c1"]);
      expect(seen.third).toEqual([]);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O2, O3 (wrong-ending check): unmounting a single local incarnation while in flight and remounting with equal (machine, input) delivers the ending to the remounted incarnation, never an unequal input", async () => {
    const { FlowProvider, useActor, useView } = await loadReactBinding();

    let heldResolve: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      heldResolve = resolve;
    });

    const setup = runtimeSetup({
      app: app({ id: "kanban-local-remount", machines: { cardMenu: CardMenuMachine } }),
      services: heldWorkspace(gate),
    });

    const sameInput = { card: "c1", board: "b1", workspace: "w1" } as const;
    const otherInput = { card: "other", board: "b1", workspace: "w1" } as const;
    const seen = { same: [] as Array<string>, other: [] as Array<string> };
    let firstHandle: { send: (e: unknown) => void } | undefined;

    const Slot = ({
      phase,
      cardInput,
      bucket,
    }: {
      readonly phase: string;
      readonly cardInput: typeof sameInput;
      readonly bucket: "same" | "other";
    }) => {
      const actor = useActor(CardMenuMachine, { input: cardInput });
      if (phase === "first") firstHandle = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Archived: ({ card }: { card: string }) => void seen[bucket].push(`Archived:${card}`),
          }),
        [actor, bucket],
      );

      const state = useView(actor, (s: { state: string }) => s.state);
      return React.createElement("span", { "data-phase": phase }, state);
    };

    const mounted = await renderInDom(
      React.createElement(
        FlowProvider,
        { setup },
        React.createElement(Slot, { phase: "first", cardInput: sameInput, bucket: "same" }),
        React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
      ),
    );
    try {
      await act(async () => {
        firstHandle?.send(CardMenu.E.Shortcut({ item: "archive" }));
      });

      // Unmount first completely while write is on wire, then remount fresh incarnation with equal input.
      await mounted.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
        ),
      );
      await mounted.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, { phase: "remounted", cardInput: sameInput, bucket: "same" }),
          React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
        ),
      );

      await act(async () => {
        heldResolve?.();
        await gate;
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(seen.same).toEqual(["Archived:c1"]);
      expect(seen.other).toEqual([]);
    } finally {
      await mounted.unmount();
    }
  });
});
