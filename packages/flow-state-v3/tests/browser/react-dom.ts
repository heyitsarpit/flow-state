import { Duration, Effect, Layer, Ref } from "effect";
import type * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, inject, type TestContext } from "vite-plus/test";
import { layerIndexedDb, Store } from "../../src/host/persistence.ts";
import { RuntimeDefaults } from "../../src/index.ts";

declare module "vite-plus/test" {
  // oxlint-disable-next-line lint-bomb/use-consistent-type-definitions -- Vitest's provided values are declared by merging into its interface
  interface ProvidedContext {
    readonly flowBrowserAttended: boolean;
  }
}

declare module "vitest/internal/browser" {
  // oxlint-disable-next-line lint-bomb/use-consistent-type-definitions -- Vitest's commands are declared by merging into its interface
  interface BrowserCommands {
    readonly hidePage: () => Promise<void>;
    readonly showPage: () => Promise<void>;
  }
}

export const GRACE_WAIT_MS = Duration.toMillis(RuntimeDefaults.freeGrace) + 50;

export const sleep = async (ms: number) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- browser test helper executes a timer wait at the test boundary
  await Effect.runPromise(
    Effect.callback<void>((resume) => {
      const id = setTimeout(() => resume(Effect.void), ms);

      return Effect.sync(() => {
        clearTimeout(id);
      });
    }),
  );

export const waitFor = async (ready: () => boolean, limitMs = 2000) => {
  const start = performance.now();

  while (!ready() && performance.now() - start < limitMs) await sleep(15);
};

export const shownAtStart = (context: TestContext) => {
  if (document.visibilityState === "hidden" && !inject("flowBrowserAttended"))
    context.skip("display-bound: the page starts hidden, so the display is asleep or locked");

  expect(`the page starts ${document.visibilityState}`).toBe("the page starts visible");
};

export const countingIndexedDb = (database: string, loads: Ref.Ref<number>) =>
  Layer.effect(
    Store,
    Effect.map(Effect.service(Store), (inner) =>
      Store.of({
        load: Effect.tap(inner.load, () => Ref.update(loads, (n) => n + 1)),
        write: inner.write,
        clear: inner.clear,
      }),
    ),
  ).pipe(Layer.provide(layerIndexedDb({ database })));

export const renderDom = async (element: React.ReactElement) => {
  const prevActEnv = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    configurable: true,
    writable: true,
    value: true,
  });

  const container = document.createElement("div");
  document.body.appendChild(container);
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
      container.remove();

      if (prevActEnv === undefined) Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
      else Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", prevActEnv);
    },
  };
};
