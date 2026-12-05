/* oxlint-disable flow-state/no-host-apis -- happy-dom React DOM mount helper for host useView unit test */
import { Effect, Option, Schema } from "effect";
import { Window } from "happy-dom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../index.ts";
import { FlowProvider, useView } from "../react/index.ts";
import { actorIdOf } from "./refs.ts";
import { internalsOf } from "./runtime.ts";

describe("useView with unattached external handles (React O3)", () => {
  it("React O3: useView recomputes when switching between two unattached external handles with NONE snapshots", async () => {
    const win = new Window({ url: "https://flow.example/" });
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const prevActEnv = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");

    Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", {
      value: win.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
      writable: true,
    });

    const Keyed = definition({
      id: "HostUseViewSwitch/Keyed",
      states: ["IDLE"],
      events: {},
      memory: { id: Flow.input(Schema.String) },
    });

    const KeyedMachine = machine(Keyed, ({ S }) => ({ default: S.IDLE }));

    const rt = runtimeSetup({
      app: app({ id: "host-useview-none-switch", machines: { k: KeyedMachine } }),
    }).construct();

    await Effect.runPromise(rt.ready());

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: ReturnType<typeof createRoot> | undefined;

    try {
      const { handles } = internalsOf(rt);
      const a1 = handles.shared(KeyedMachine, actorIdOf(actorRef(KeyedMachine, { id: "alpha" })));
      const a2 = handles.shared(KeyedMachine, actorIdOf(actorRef(KeyedMachine, { id: "beta" })));
      expect(Option.isNone(a1.getSnapshot())).toBe(true);
      expect(Option.isNone(a2.getSnapshot())).toBe(true);

      const selectId = (s: { readonly memory: { readonly id: string } }) => s.memory.id;

      const Viewer = ({ actor }: { readonly actor: typeof a1 }) => {
        const value = useView(actor, selectId);

        return React.createElement("span", { "data-viewed": value }, value);
      };

      await act(async () => {
        root = createRoot(container);
        root.render(
          React.createElement(
            FlowProvider,
            { runtime: rt },
            React.createElement(Viewer, { actor: a1 }),
          ),
        );
      });

      expect(container.querySelector("[data-viewed]")?.textContent).toBe("alpha");

      await act(async () => {
        root?.render(
          React.createElement(
            FlowProvider,
            { runtime: rt },
            React.createElement(Viewer, { actor: a2 }),
          ),
        );
      });

      expect(container.querySelector("[data-viewed]")?.textContent).toBe("beta");

      const LifeViewer = ({ actor }: { readonly actor: typeof a1 }) => {
        const value = useView(actor, (s) => `${s.memory.id}:${s.lifecycle}`);

        return React.createElement("span", { "data-life": value }, value);
      };

      await act(async () => {
        root?.render(
          React.createElement(
            FlowProvider,
            { runtime: rt },
            React.createElement(LifeViewer, { actor: a1 }),
          ),
        );
      });
      expect(container.querySelector("[data-life]")?.textContent).toBe("alpha:active");

      await act(async () => {
        await Effect.runPromiseExit(rt.dispose());
        root?.render(
          React.createElement(
            FlowProvider,
            { runtime: rt },
            React.createElement(LifeViewer, { actor: a1 }),
          ),
        );
      });
      expect(container.querySelector("[data-life]")?.textContent).toBe("alpha:disposed");
    } finally {
      await act(async () => {
        root?.unmount();
      });

      for (const [name, desc] of [
        ["window", prevWindow],
        ["document", prevDocument],
        ["IS_REACT_ACT_ENVIRONMENT", prevActEnv],
      ] as const) {
        if (desc === undefined) Reflect.deleteProperty(globalThis, name);
        else Object.defineProperty(globalThis, name, desc);
      }

      win.close();
      await Effect.runPromiseExit(rt.dispose());
    }
  });
});
