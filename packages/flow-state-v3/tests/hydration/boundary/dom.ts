/* oxlint-disable flow-state/no-host-apis -- happy-dom DOM integration helper hydrates React trees over a server render's HTML */
import { Context, Effect, Exit, Layer, Option, Scope } from "effect";
import { TestClock } from "effect/testing";
import { Window } from "happy-dom";
import type * as React from "react";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { browserPlatform, buildRuntime } from "../../../src/host/internals.ts";
import type { StoreScope } from "../../../src/host/persistence.ts";
import type { App } from "../../../src/index.ts";

const setGlobal = <T>(
  name: "window" | "document" | "navigator" | "IS_REACT_ACT_ENVIRONMENT",
  value: T,
) => {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
};

/**
 * A server render of `element`: its HTML, as the host streams it before the browser hydrates.
 */
export const serverHtml = (element: React.ReactElement) => renderToString(element);

/**
 * Hydrates `element` over `html` in a fresh document, as a browser does, and collects every error
 * React recovered from and every error it logged while hydrating: a mismatched text or attribute
 * is one of them.
 */
export const hydrateInDom = async (html: string, element: React.ReactElement) => {
  const win = new Window({ url: "https://flow.example/" });

  const previous = (["window", "document", "navigator", "IS_REACT_ACT_ENVIRONMENT"] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );

  setGlobal("window", win);
  setGlobal("document", win.document);
  setGlobal("navigator", win.navigator);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.appendChild(container);
  const recovered: Array<string> = [];
  const marked = container.firstElementChild;
  let root: ReturnType<typeof hydrateRoot> | undefined;

  // React reports an attribute that differs only on the console, not as a recoverable error.
  const logged = console.error;

  console.error = (...args: ReadonlyArray<string>) =>
    void recovered.push(args.map(String).join(" "));

  try {
    await act(async () => {
      root = hydrateRoot(container, element, {
        onRecoverableError: (error) => void recovered.push(String(error)),
      });
    });
  } finally {
    console.error = logged;
  }

  return {
    container,
    recovered,
    // A mismatch makes React regenerate the tree, so the server's first element is gone.
    kept: () => marked !== null && container.contains(marked),
    rerender: async (next: React.ReactElement) => {
      await act(async () => {
        root?.render(next);
      });
    },
    settle: async () => {
      await act(async () => {});
    },
    unmount: async () => {
      await act(async () => {
        root?.unmount();
      });

      for (const [name, desc] of previous)
        if (desc === undefined) Reflect.deleteProperty(globalThis, name);
        else Object.defineProperty(globalThis, name, desc);

      win.close();
    },
  };
};

/**
 * A browser Runtime of `app` under `scope` with a TestClock as its Clock, not readied, and the
 * clock's controls; the clock starts at epoch 0. `persisted` saves each capture at once to the
 * store `services` holds.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a services Layer may fail with its own error.
export const clientOf = <R, A extends App>(
  app: A,
  services: Layer.Layer<R, never, StoreScope>,
  scope: string,
  persisted = false,
) => {
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the clock lives as long as the test's Runtime; close() closes it
  const clockScope = Scope.makeUnsafe();
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test builds its clock at its own boundary
  const clock = Effect.runSync(Layer.buildWithScope(TestClock.layer(), clockScope));
  const platform = Context.merge(browserPlatform(), clock);

  const { runtime } = buildRuntime<R, A>(
    persisted ? { app, services, scope, persistence: { captureMs: 0 } } : { app, services, scope },
    platform,
    () => undefined,
    Option.none(),
  );

  return {
    runtime,
    // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
    ready: () => Effect.runPromise(runtime.ready()),
    adjust: (by: Parameters<typeof TestClock.adjust>[0]) =>
      // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test moves its clock at its own boundary
      Effect.runPromiseWith(clock)(TestClock.adjust(by)),
    close: () =>
      // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test ends its Runtime and clock at its own boundary
      Effect.runPromise(Effect.andThen(runtime.dispose(), Scope.close(clockScope, Exit.void))),
  };
};
