import { Deferred, Effect, Layer, Option, Predicate, Ref, Result, Schema } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import type { Manifest } from "../../fixtures/index.ts";
import { basket, orderApp } from "../../fixtures/number-input/order-app.ts";
import { OrderPage } from "../../fixtures/number-input/order-view.tsx";
import { OrdersApi } from "../../fixtures/number-input/services.ts";
import { ShopFake } from "../../fixtures/services/shop/server/layer.ts";
import { workspace } from "../../fixtures/session/app.ts";
import { IdentityFake, WorkspaceFake } from "../../fixtures/session/server/layer.ts";
import { WorkspacePage } from "../../fixtures/session/workspace-view.tsx";
import { store as shopStore } from "../../fixtures/shop/app.ts";
import { CheckoutPage } from "../../fixtures/shop/checkout-view.tsx";
import { CartFake } from "../../fixtures/shop/server/layer.ts";
import * as Internals from "../../src/host/internals.ts";
import { layerIndexedDb, type Store, type StoreScope } from "../../src/host/persistence.ts";
import { Fake, type Fixture } from "../../src/host/testing/index.ts";
import { type Actor, actorRef, type ActorRef, runtimeSetup } from "../../src/index.ts";
import { FlowProvider, useActorByRef, useView } from "../../src/react/index.ts";
import { loose } from "../../src/test/loose.ts";
import { countingIndexedDb, GRACE_WAIT_MS, renderDom, sleep, waitFor } from "./react-dom.ts";

const canonicalView = (s: {
  readonly state: string;
  // FLOW_STATE_ALLOW_UNKNOWN: snapshot memory across generic fixtures is compared via encodeCanonical.
  readonly memory: unknown;
  // FLOW_STATE_ALLOW_UNKNOWN: write lane rows (untagged) persist across reload; read cache rows carry _tag.
  readonly operations: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
}) =>
  Result.getOrThrow(
    Internals.encodeCanonical({
      state: s.state,
      memory: s.memory,
      ops: [...s.operations].flatMap(([op, rows]) => {
        const writeCount = [...rows.values()].filter(
          (r) => !Predicate.hasProperty(r, "_tag"),
        ).length;

        return writeCount > 0 ? [[op, writeCount] as const] : [];
      }),
    }),
  );

const parseJsonKey = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

describe("all 16 fixtures each alone in Chrome & Safari over React + IndexedDB", () => {
  type LoadedFixture = {
    readonly manifest: Manifest;
    readonly steps: ReadonlyArray<Internals.Step>;
    readonly expectPersisted: boolean;
    readonly customFixtures: Option.Option<ReadonlyArray<Fixture>>;
  };

  const FIXTURE_LOADERS: ReadonlyArray<readonly [string, () => Promise<LoadedFixture>]> = [
    [
      "cells",
      async () => {
        const m = (await import("../../fixtures/cells/index.ts")).cells;

        return {
          manifest: m,
          steps: m.stories.reloadedOnWire!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "chat",
      async () => {
        const m = (await import("../../fixtures/chat/index.ts")).chat;

        return {
          manifest: m,
          steps: m.stories.newDeleteAfterReload!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "command-palette",
      async () => {
        const m = (await import("../../fixtures/command-palette/index.ts")).commandPalette;

        return {
          manifest: m,
          steps: m.stories.usual!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "draft",
      async () => {
        const m = (await import("../../fixtures/draft/index.ts")).draft;

        return {
          manifest: m,
          steps: m.stories.savedEntry!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "home",
      async () => {
        const m = (await import("../../fixtures/home/index.ts")).home;

        return {
          manifest: m,
          steps: m.stories.hubUsual!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "kanban",
      async () => {
        const m = (await import("../../fixtures/kanban/index.ts")).kanban;

        return {
          manifest: m,
          steps: m.stories.boardReloaded!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "lanes",
      async () => {
        const m = (await import("../../fixtures/lanes/index.ts")).lanes;
        const { GitApi, NoResponse } = await import("../../fixtures/services/git/services.ts");

        const lostSyncLayer = Layer.succeed(
          GitApi,
          GitApi.of({
            sync: () => Effect.fail(new NoResponse()),
            remoteHead: () => Effect.succeed({ head: "main" }),
          }),
        );

        return {
          manifest: m,
          steps: m.stories.reloadedWithWork!.steps,
          expectPersisted: true,
          customFixtures: Option.some([loose(lostSyncLayer)]),
        };
      },
    ],
    [
      "number-input",
      async () => {
        const m = (await import("../../fixtures/number-input/index.ts")).numberInput;

        return {
          manifest: m,
          steps: m.stories.orderUsual!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "shop",
      async () => {
        const m = (await import("../../fixtures/shop/index.ts")).shop;

        return {
          manifest: m,
          steps: m.stories.checkoutSteps!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "player",
      async () => {
        const m = (await import("../../fixtures/player/index.ts")).player;

        return {
          manifest: m,
          steps: m.stories.roomReloaded!.steps,
          expectPersisted: false,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "search",
      async () => {
        const m = (await import("../../fixtures/search/index.ts")).search;

        return {
          manifest: m,
          steps: m.stories.resultsUsual!.steps,
          expectPersisted: false,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "session",
      async () => {
        const m = (await import("../../fixtures/session/index.ts")).session;

        return {
          manifest: m,
          steps: m.stories.usual!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "sign-in",
      async () => {
        const m = (await import("../../fixtures/sign-in/index.ts")).signIn;

        return {
          manifest: m,
          steps: m.stories.reloadedChoosing!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "sync",
      async () => {
        const m = (await import("../../fixtures/sync/index.ts")).sync;

        return {
          manifest: m,
          steps: m.stories.pullFirstPause!.steps,
          expectPersisted: false,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "transfers",
      async () => {
        const m = (await import("../../fixtures/transfers/index.ts")).transfers;

        return {
          manifest: m,
          steps: m.stories.switcherReloaded!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
    [
      "wizard",
      async () => {
        const m = (await import("../../fixtures/wizard/index.ts")).wizard;

        return {
          manifest: m,
          steps: m.stories.pricedNone!.steps,
          expectPersisted: true,
          customFixtures: Option.none(),
        };
      },
    ],
  ];

  const resolveEnsuredActors = (
    // FLOW_STATE_ALLOW_UNKNOWN: manifest machine maps hold heterogeneous compiled machines across fixtures.
    machines: Readonly<Record<string, unknown>>,
    steps: ReadonlyArray<{ readonly actor: { readonly machine: string; readonly name: string } }>,
  ) => {
    const actors = new Map<string, ActorRef>();

    for (const s of steps) {
      const id = `${s.actor.machine}|${s.actor.name}`;

      if (actors.has(id)) continue;

      const entry = Object.values(machines).find(
        (e) => Internals.compiledOf(Internals.machineOf(loose(e))).id === s.actor.machine,
      );

      if (entry === undefined) continue;

      const mach = Internals.machineOf(loose(entry));
      const compiled = Internals.compiledOf(mach);

      const key =
        Internals.inputFieldsOf(compiled).length > 0 ? parseJsonKey(s.actor.name) : s.actor.name;

      actors.set(id, actorRef(mach, loose(key)));
    }

    return actors;
  };

  const provideFixtures = (fixtures: ReadonlyArray<Fixture>) =>
    fixtures.reduce<Layer.Layer<never, unknown>>(
      (acc, layer) => Layer.merge(acc, Layer.provide(layer, Fake.world)),
      Layer.empty,
    );

  for (const [fixtureName, loadFixture] of FIXTURE_LOADERS) {
    it(`${fixtureName} replays multi-step Story and verifies real IndexedDB reload behavior over FlowProvider + useActorByRef + useView`, async () => {
      const { manifest, steps, expectPersisted, customFixtures } = await loadFixture();

      // Use story/sample subject aligned with the steps we selected.
      const sourceStory =
        Object.values(manifest.stories).find((s) => s.steps === steps) ??
        manifest.samples[0]!.story;

      const subject = sourceStory[Internals.SubjectId];
      const reloadIdx = steps.findIndex(Internals.StepData.$is("reload"));
      const preReloadSteps = reloadIdx >= 0 ? steps.slice(0, reloadIdx) : steps;

      const sends = preReloadSteps.filter(Internals.StepData.$is("send"));

      expect(sends.length >= 1).toBe(true);

      const ensures = preReloadSteps.filter(Internals.StepData.$is("ensure"));

      const ensuredActors = resolveEnsuredActors(
        subject.config.app.machines,
        ensures.length > 0 ? ensures : sends,
      );

      const persisted = expectPersisted || subject.config.persistence !== undefined;
      const database = `fixture-reload-${manifest.name}-${Date.now()}`;
      const fakes = provideFixtures(Option.getOrElse(customFixtures, () => subject.fixtures));

      const makeSetup = () =>
        persisted
          ? runtimeSetup({
              app: subject.config.app,
              scope: subject.config.scope ?? manifest.name,
              persistence: { captureMs: 0 },
              services: Layer.merge(fakes, layerIndexedDb({ database })),
            })
          : runtimeSetup({
              app: subject.config.app,
              services: fakes,
            });

      const rt1 = makeSetup().construct();
      let v1: Awaited<ReturnType<typeof renderDom>> | undefined;
      let rt2: ReturnType<ReturnType<typeof makeSetup>["construct"]> | undefined;
      let v2: Awaited<ReturnType<typeof renderDom>> | undefined;

      try {
        await Effect.runPromise(rt1.ready());

        const handles = new Map<string, Actor>();

        const ActorRow = ({
          actorKey,
          target,
        }: {
          readonly actorKey: string;
          readonly target: ActorRef;
        }) => {
          const actor = useActorByRef(target, {});
          handles.set(actorKey, actor);
          const encoded = useView(actor, canonicalView);

          return React.createElement("pre", { "data-actor": actorKey }, encoded);
        };

        const FixtureRoot = () =>
          React.createElement(
            "div",
            { "data-fixture": manifest.name },
            ...[...ensuredActors.entries()].map(([actorKey, target]) =>
              React.createElement(ActorRow, { key: actorKey, actorKey, target }),
            ),
          );

        const readDomViews = (rootEl: Element) => {
          const out: Record<string, string> = {};

          for (const el of rootEl.querySelectorAll("pre[data-actor]")) {
            const k = el.getAttribute("data-actor") ?? "";
            out[k] = el.textContent;
          }

          return out;
        };

        v1 = await renderDom(
          React.createElement(FlowProvider, { runtime: rt1 }, React.createElement(FixtureRoot)),
        );
        const initialViews = readDomViews(v1.container);

        for (const sendStep of sends) {
          await act(async () => {
            const k = `${sendStep.actor.machine}|${sendStep.actor.name}`;
            const actor = handles.get(k);

            if (actor !== undefined) actor.send(loose(sendStep.event));

            await sleep(20);
          });
        }

        await act(async () => {
          await sleep(50);
        });

        const settledViews = readDomViews(v1.container);
        // Guard against vacuous initial === initial passes.
        expect(settledViews).not.toEqual(initialViews);

        if (expectPersisted) {
          const persistedMutated = [...ensuredActors.entries()].some(
            ([actorKey, target]) =>
              Internals.compiledOf(target.machine).persist &&
              settledViews[actorKey] !== initialViews[actorKey],
          );

          expect(persistedMutated).toBe(true);
        }

        await v1.unmount();
        v1 = undefined;
        await Effect.runPromise(rt1.dispose());

        // Reload into fresh rt2 over the same IndexedDB database.
        rt2 = makeSetup().construct();
        await Effect.runPromise(rt2.ready());
        handles.clear();
        v2 = await renderDom(
          React.createElement(FlowProvider, { runtime: rt2 }, React.createElement(FixtureRoot)),
        );
        await act(async () => {
          await sleep(50);
        });

        const restoredViews = readDomViews(v2.container);

        if (expectPersisted) {
          for (const [actorKey, target] of ensuredActors.entries()) {
            if (Internals.compiledOf(target.machine).persist)
              expect(restoredViews[actorKey]).toBe(settledViews[actorKey]);
          }
        } else {
          // Non-persisting actors (player, sync, search SearchPage/Saved) restart cleanly without stale state.
          expect(restoredViews).toEqual(initialViews);
        }
      } finally {
        await v1?.unmount().catch(() => undefined);
        await v2?.unmount().catch(() => undefined);
        await Effect.runPromise(rt1.dispose()).catch(() => undefined);

        if (rt2 !== undefined) await Effect.runPromise(rt2.dispose()).catch(() => undefined);
      }
    });
  }

  it("shop checkout-view mounts flow/cart/checkout state, adds cart items, starts Pay, and restores cart/flow state across IndexedDB reload", async () => {
    const database = `checkout-view-${Date.now()}`;
    const checkoutLoads = Ref.makeUnsafe(0);

    const makeSetup = () => {
      const fakes = Layer.provide(Layer.mergeAll(ShopFake, CartFake), Fake.world);

      return runtimeSetup({
        app: shopStore,
        services: Layer.merge(fakes, countingIndexedDb(database, checkoutLoads)),
        scope: "shop",
        persistence: { captureMs: 0 },
      });
    };

    const setup1 = makeSetup();

    const mounted = await renderDom(
      React.createElement(CheckoutPage, { setup: setup1, startPayment: false }),
    );

    try {
      await act(async () => {
        await waitFor(() => mounted.container.querySelector('[data-payment="IDLE"]') !== null);
      });
      expect(mounted.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "IDLE",
      );

      const addButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Add item",
      );

      const beginButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Begin",
      );

      const addressButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Use this address",
      );

      // Add item settles first so Begin passes Cart.count > 0 && !CartBusy.
      await act(async () => {
        addButton?.click();
      });
      await act(async () => {
        await waitFor(
          () =>
            mounted.container.querySelector("[data-count]")?.textContent === "1" &&
            mounted.container.querySelector("section")?.getAttribute("data-add-op") === "Idle",
        );
      });

      await act(async () => {
        beginButton?.click();
        addressButton?.click();
        await waitFor(
          () => mounted.container.querySelector("[data-line1]")?.textContent === "1 Main St",
        );
      });
      expect(mounted.container.querySelector("[data-count]")?.textContent).toBe("1");
      expect(mounted.container.querySelector("[data-line1]")?.textContent).toBe("1 Main St");

      await mounted.rerender(
        React.createElement(CheckoutPage, { setup: setup1, startPayment: true }),
      );

      const startButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Start payment",
      );

      await act(async () => {
        startButton?.click();
        await waitFor(
          () =>
            mounted.container.querySelector("[data-payment]")?.getAttribute("data-payment") ===
            "CARD",
        );
      });

      expect(mounted.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "CARD",
      );
    } finally {
      await mounted.unmount();
    }

    // Wait past freeGrace so old Runtime disposes and fresh page mount restores from real IndexedDB.
    await sleep(GRACE_WAIT_MS);

    const reloaded = await renderDom(
      React.createElement(CheckoutPage, { setup: makeSetup(), startPayment: true }),
    );

    try {
      await act(async () => {
        await waitFor(() => reloaded.container.querySelector("[data-count]")?.textContent === "1");
      });
      expect(Effect.runSync(Ref.get(checkoutLoads))).toBe(2);
      expect(reloaded.container.querySelector("[data-count]")?.textContent).toBe("1");
      expect(reloaded.container.querySelector("[data-line1]")?.textContent).toBe("1 Main St");
      expect(reloaded.container.querySelector("[data-payment]")?.getAttribute("data-payment")).toBe(
        "CARD",
      );
    } finally {
      await reloaded.unmount();
    }
  });

  it("number-input order-view covers S6 with decoupled OrderSteppers (form-first & stepper-first with active hold), full remount assertions, StrictMode, and IndexedDB reload", async () => {
    const saveGate = Deferred.makeUnsafe<void>();

    const ordersLayer = Layer.succeed(
      OrdersApi,
      OrdersApi.of({
        stock: () => Effect.succeed({ left: 5 }),
        save: () => Deferred.await(saveGate),
      }),
    );

    const database = `order-view-${Date.now()}`;
    const orderLoads = Ref.makeUnsafe(0);

    const makeSetup = () =>
      runtimeSetup({
        app: orderApp,
        services: Layer.merge(ordersLayer, countingIndexedDb(database, orderLoads)),
        scope: "orders",
        persistence: { captureMs: 0 },
      });

    const setup = makeSetup();
    let expectedQty = "";

    const mounted = await renderDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(OrderPage, { setup, showForm: true, showSteppers: true }),
      ),
    );

    try {
      await act(async () => {
        await waitFor(() => mounted.container.querySelector('input[name="product"]') !== null);
      });

      const input = mounted.container.querySelector<HTMLInputElement>('input[name="product"]');
      expect(input).not.toBeNull();
      const form = mounted.container.querySelector("form");

      const recheckButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Recheck",
      );

      const saveButton = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Save",
      );

      await act(async () => {
        input!.value = "apples";
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        recheckButton?.click();
        await waitFor(() => mounted.container.querySelector('[data-product="apples"]') !== null);
      });
      expect(mounted.container.querySelector('[data-product="apples"]')).not.toBeNull();

      // Stepper + exercises Change -> Quantity useEffect bridge, plus active hold left down at unmount.
      const moreApples = mounted.container.querySelector<HTMLButtonElement>(
        '[aria-label="more apples"]',
      );

      await act(async () => {
        moreApples?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        moreApples?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        await waitFor(
          () =>
            mounted.container.querySelector('[data-product="apples"] output')?.textContent === "1",
        );
      });
      expect(mounted.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        "1",
      );

      await act(async () => {
        saveButton?.click();
        moreApples?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await waitFor(
          () => mounted.container.querySelector("form")?.getAttribute("data-save") === "Pending",
        );
      });
      expect(mounted.container.querySelector("form")?.getAttribute("data-save")).toBe("Pending");

      // Stepper-first hide WITH active pointerdown hold (no pointerup before unmount) past freeGrace.
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: true, showSteppers: false }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });

      const heldLinesAfterStepperGrace =
        mounted.container.querySelector("form")?.getAttribute("data-lines") ?? "";

      // Re-mount steppers: fresh LineStepper must return IDLE; then test active press during form-first hide.
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: true, showSteppers: true }),
        ),
      );
      expect(
        mounted.container
          .querySelector('[data-product="apples"]')
          ?.getAttribute("data-stepper-state"),
      ).toBe("IDLE");

      const qtyBeforeFormHide =
        mounted.container.querySelector('[data-product="apples"] output')?.textContent ?? "";

      expect(heldLinesAfterStepperGrace).toBe(`apples:${qtyBeforeFormHide}`);

      // Form-first hide (OrderEditor unmounts, dropping basket's last React `use`) WITH active press while save is held.
      const pressMoreDuringFormHide = mounted.container.querySelector<HTMLButtonElement>(
        '[aria-label="more apples"]',
      );

      await act(async () => {
        pressMoreDuringFormHide?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      });
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: false, showSteppers: true }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      // Because saveOrder is inFlight, OrderSteppers (non-ensuring lookup) still sees basket alive!
      expect(mounted.container.querySelector('[data-steppers="mounted"]')).not.toBeNull();
      await act(async () => {
        pressMoreDuringFormHide?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        await waitFor(
          () =>
            Number(
              mounted.container.querySelector('[data-product="apples"] output')?.textContent ?? "0",
            ) > Number(qtyBeforeFormHide),
        );
      });
      expectedQty =
        mounted.container.querySelector('[data-product="apples"] output')?.textContent ?? "";
      expect(Number(expectedQty) > Number(qtyBeforeFormHide)).toBe(true);

      // Remount OrderEditor and let held save complete; assert FULL post-remount state.
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: true, showSteppers: true }),
        ),
      );
      await act(async () => {
        Deferred.doneUnsafe(saveGate, Effect.void);
        await waitFor(
          () => mounted.container.querySelector("form")?.getAttribute("data-save") === "Idle",
        );
      });

      const remountedForm = mounted.container.querySelector("form");
      expect(remountedForm?.getAttribute("data-save")).toBe("Idle");
      expect(remountedForm?.getAttribute("data-issues")).toBe("");
      expect(remountedForm?.getAttribute("data-lines")).toBe(`apples:${expectedQty}`);
      expect(mounted.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        expectedQty,
      );
      expect(mounted.container.querySelector('[data-stock="apples"]')?.textContent).toBe("5");

      // Non-held form-first unmount past freeGrace: basket ends (no incarnation), and the
      // OrderSteppers lookup still shows it from its saved record (Host R15).
      await mounted.rerender(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(OrderPage, { setup, showForm: false, showSteppers: true }),
        ),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      expect(Internals.setupHolds(setup, basket)).toBe(false);
      expect(mounted.container.querySelector('[data-steppers="mounted"]')).not.toBeNull();
      expect(mounted.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        expectedQty,
      );
    } finally {
      await mounted.unmount();
    }

    // Reload fresh OrderPage against same IndexedDB database and verify persisted state restored.
    await sleep(GRACE_WAIT_MS);

    const reloaded = await renderDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(OrderPage, {
          setup: makeSetup(),
          showForm: true,
          showSteppers: true,
        }),
      ),
    );

    try {
      await act(async () => {
        await waitFor(() => reloaded.container.querySelector('[data-product="apples"]') !== null);
      });
      expect(Effect.runSync(Ref.get(orderLoads))).toBe(2);
      const restoredForm = reloaded.container.querySelector("form");
      expect(restoredForm?.getAttribute("data-save")).toBe("Idle");
      expect(restoredForm?.getAttribute("data-issues")).toBe("");
      expect(reloaded.container.querySelector('[data-product="apples"] output')?.textContent).toBe(
        expectedQty,
      );
      expect(reloaded.container.querySelector('[data-stock="apples"]')?.textContent).toBe("5");
    } finally {
      await reloaded.unmount();
    }
  });

  it("session workspace-view mounts singleton tree, nullable lookup, and ProviderGrace switch", async () => {
    const loadsA = Ref.makeUnsafe(0);

    const makeSetup = (scope: string, db: Layer.Layer<Store, never, StoreScope>) =>
      runtimeSetup({
        app: workspace,
        services: Layer.merge(
          Layer.provide(Layer.mergeAll(IdentityFake, WorkspaceFake), Fake.world),
          db,
        ),
        scope,
        persistence: { captureMs: 0 },
      });

    const dbA = `workspace-a-${Date.now()}`;

    const setupA = makeSetup("a", countingIndexedDb(dbA, loadsA));

    const setupB = makeSetup("b", layerIndexedDb({ database: `workspace-b-${Date.now()}` }));

    const mounted = await renderDom(
      React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: false }),
    );

    try {
      await act(async () => {
        await waitFor(() => Effect.runSync(Ref.get(loadsA)) >= 1);
      });
      expect(Effect.runSync(Ref.get(loadsA))).toBe(1);
      expect(
        mounted.container.querySelector("[data-guest-badge]")?.getAttribute("data-guest-badge"),
      ).toBe("none");

      const renameTeam = Array.from(mounted.container.querySelectorAll("button")).find(
        (b) => b.textContent === "Name team",
      );

      await act(async () => {
        renameTeam?.click();
        await waitFor(
          () =>
            mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team") ===
            "Core",
        );
      });
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");

      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: true }),
      );
      await act(async () => {
        await waitFor(
          () =>
            mounted.container
              .querySelector("[data-guest-badge]")
              ?.getAttribute("data-guest-badge") !== "none",
        );
      });
      expect(
        mounted.container.querySelector("[data-guest-badge]")?.getAttribute("data-guest-badge"),
      ).not.toBe("none");

      // Scope switch within freeGrace keeps live Runtime (loadsA === 1); past freeGrace disposes A,
      // then returning to A boots a fresh Runtime (loadsA === 2) and restores Core from IndexedDB.
      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupB, showBadge: true, ensureGuest: false }),
      );
      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: false }),
      );
      expect(Effect.runSync(Ref.get(loadsA))).toBe(1);
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");

      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupB, showBadge: true, ensureGuest: false }),
      );
      await act(async () => {
        await sleep(GRACE_WAIT_MS);
      });
      await mounted.rerender(
        React.createElement(WorkspacePage, { setup: setupA, showBadge: true, ensureGuest: false }),
      );
      await act(async () => {
        await waitFor(() => Effect.runSync(Ref.get(loadsA)) >= 2);
      });
      expect(Effect.runSync(Ref.get(loadsA))).toBe(2);
      expect(
        mounted.container.querySelector('[data-badge="main"]')?.getAttribute("data-team"),
      ).toBe("Core");
    } finally {
      await mounted.unmount();
    }
  });
});
