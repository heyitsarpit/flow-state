/* oxlint-disable flow-state/no-host-apis, flow-state/no-timers, flow-state/no-clock -- happy-dom DOM integration helper mounts React trees and waits on real browserPlatform() freeGrace timers */
import { Duration, Effect, Option } from "effect";
import { Window } from "happy-dom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { RuntimeDefaults } from "../../src/index.ts";

export const GRACE_WAIT_MS = Duration.toMillis(RuntimeDefaults.freeGrace) + 50;

export const pauseMs = async (ms: number) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- test helper executes a timer wait at the test boundary
  await Effect.runPromise(
    Effect.callback<void>((resume) => {
      const id = globalThis.setTimeout(() => resume(Effect.void), ms);

      return Effect.sync(() => {
        globalThis.clearTimeout(id);
      });
    }),
  );

export const waitUntil = async (done: () => boolean, limitMs = 1500) => {
  const start = performance.now();

  while (!done() && performance.now() - start < limitMs) await pauseMs(10);
};

type BoundaryState = { readonly error: Option.Option<Error> };

export class Boundary extends React.Component<
  { readonly children: React.ReactNode },
  BoundaryState
> {
  override state: BoundaryState = { error: Option.none() };

  static getDerivedStateFromError(error: Error) {
    return { error: Option.some(error instanceof Error ? error : new Error(String(error))) };
  }

  override render() {
    return Option.match(this.state.error, {
      onNone: () => this.props.children,
      onSome: (err) => React.createElement("div", { "data-boundary": "caught" }, err.message),
    });
  }
}

const setGlobal = <T>(
  name: "window" | "document" | "navigator" | "IS_REACT_ACT_ENVIRONMENT",
  value: T,
) => {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
};

export const renderInDom = async (element: React.ReactElement) => {
  const win = new Window({ url: "https://flow.example/" });
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const prevActEnv = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");

  setGlobal("window", win);
  setGlobal("document", win.document);
  setGlobal("navigator", win.navigator);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);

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

      for (const [name, desc] of [
        ["window", prevWindow],
        ["document", prevDocument],
        ["navigator", prevNavigator],
        ["IS_REACT_ACT_ENVIRONMENT", prevActEnv],
      ] as const) {
        if (desc === undefined) Reflect.deleteProperty(globalThis, name);
        else Object.defineProperty(globalThis, name, desc);
      }

      win.close();
    },
  };
};
