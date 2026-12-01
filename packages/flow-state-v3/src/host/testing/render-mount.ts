import { Option } from "effect";
import type { Window as HappyWindow } from "happy-dom";
import type * as ReactModule from "react";
import type { ProfilerOnRenderCallback, ReactElement } from "react";
import type { createRoot as CreateRootFn } from "react-dom/client";
import { Evidence, type EvidenceOf } from "../../core/evidence.ts";
import type { ActorId } from "../../core/world.ts";
import type { FlowProvider as FlowProviderFn } from "../../react/index.ts";
import type { Driver } from "../driver.ts";
import { attachRenderObserver, type RenderObserver } from "../react-trace.ts";
import type { Runtime } from "../runtime.ts";
import { surfaceOf } from "../surface-of.ts";
import { TraceRecord } from "../trace-record.ts";
import type { TabOpen } from "./steps.ts";

type ReactDomEnv = {
  readonly Window: typeof HappyWindow;
  readonly createRoot: typeof CreateRootFn;
  readonly act: typeof ReactModule.act;
  readonly createElement: typeof ReactModule.createElement;
  readonly Profiler: typeof ReactModule.Profiler;
  readonly startTransition: typeof ReactModule.startTransition;
  readonly FlowProvider: typeof FlowProviderFn;
};

/**
 * Per-open trace state consumed by a tab's mounted React render observer.
 */
export type OpenRenderLedger = {
  readonly turnForEmit: (actor: ActorId, address: string, name: string) => number;
  readonly takePendingFrame: () => Option.Option<{
    readonly frame: number;
    readonly cause: number;
  }>;
};

/**
 * Trace callbacks handed to a run's render mount manager so React commits, `useOnEmit`
 * deliveries, and selector throws record directly into the active run's trace and evidence log.
 */
export type RenderSink = {
  readonly recordNow: (tab: TabOpen) => number;
  readonly noteCommit: (tab: TabOpen, record: TraceRecord) => number;
  readonly noteHeard: (tab: TabOpen, evidence: Evidence) => void;
  readonly noteSelectorThrow: (tab: TabOpen, record: TraceRecord) => void;
};

// FLOW_STATE_ALLOW_UNKNOWN: copies happy-dom global classes and bound methods onto globalThis for one DOM mount window.
// RETURN_TYPE: explicit tuple entries keep DOM global names paired uniformly with unknown constructor/method values.
const domWindowEntries = (win: HappyWindow): ReadonlyArray<readonly [string, unknown]> => [
  ["window", win],
  ["document", win.document],
  ["navigator", win.navigator],
  ["HTMLElement", win.HTMLElement],
  ["HTMLInputElement", win.HTMLInputElement],
  ["HTMLFormElement", win.HTMLFormElement],
  ["HTMLButtonElement", win.HTMLButtonElement],
  ["SVGElement", win.SVGElement],
  ["Node", win.Node],
  ["Element", win.Element],
  ["Text", win.Text],
  ["DocumentFragment", win.DocumentFragment],
  ["ShadowRoot", win.ShadowRoot],
  ["Event", win.Event],
  ["UIEvent", win.UIEvent],
  ["MouseEvent", win.MouseEvent],
  ["PointerEvent", win.PointerEvent],
  ["KeyboardEvent", win.KeyboardEvent],
  ["FocusEvent", win.FocusEvent],
  ["InputEvent", win.InputEvent],
  ["SubmitEvent", win.SubmitEvent],
  ["CustomEvent", win.CustomEvent],
  ["MutationObserver", win.MutationObserver],
  ["ResizeObserver", win.ResizeObserver],
  ["getComputedStyle", win.getComputedStyle.bind(win)],
  ["requestAnimationFrame", win.requestAnimationFrame.bind(win)],
  ["cancelAnimationFrame", win.cancelAnimationFrame.bind(win)],
];

type MountSession = {
  readonly tab: TabOpen;
  readonly window: HappyWindow;
  readonly render: (element: ReactElement, transition: boolean) => void;
  readonly endActiveCommit: () => void;
  readonly teardown: () => void;
};

type SavedDescriptor = {
  readonly key: string;
  readonly previous: Option.Option<PropertyDescriptor>;
};

// FLOW_STATE_ALLOW_UNKNOWN: installs one DOM global constructor or window object on globalThis.
const defineGlobal = (key: string, value: unknown) => {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value,
  });
};

const saveDescriptor = (key: string) => ({
  key,
  previous: Option.fromUndefinedOr(Object.getOwnPropertyDescriptor(globalThis, key)),
});

const restoreDescriptors = (saved: ReadonlyArray<SavedDescriptor>) => {
  for (let i = saved.length - 1; i >= 0; i -= 1) {
    const entry = saved[i];

    if (entry === undefined) continue;

    if (Option.isNone(entry.previous)) Reflect.deleteProperty(globalThis, entry.key);
    else Object.defineProperty(globalThis, entry.key, entry.previous.value);
  }
};

// RETURN_TYPE: generic pass-through preserves any callback return type under swapped DOM globals.
const withDomWindow = <A>(win: HappyWindow, fn: () => A): A => {
  const entries = domWindowEntries(win);
  const saved = entries.map(([key]) => saveDescriptor(key));

  try {
    for (const [key, value] of entries) defineGlobal(key, value);

    return fn();
  } finally {
    restoreDescriptors(saved);
  }
};

const openKey = (tab: TabOpen) => `${tab.name}:${String(tab.open)}`;

const ordinalOf = (map: Map<WeakKey, number>, key: WeakKey) => {
  const existing = map.get(key);

  if (existing !== undefined) return existing;

  const assigned = map.size + 1;
  map.set(key, assigned);

  return assigned;
};

const loadEnv = () =>
  Promise.all([
    import("happy-dom"),
    import("react-dom/client"),
    import("react"),
    import("../../react/index.ts"),
  ]).then(([happyDom, reactDomClient, react, flowReact]) => ({
    Window: happyDom.Window,
    createRoot: reactDomClient.createRoot,
    act: react.act,
    createElement: react.createElement,
    Profiler: react.Profiler,
    startTransition: react.startTransition,
    FlowProvider: flowReact.FlowProvider,
  }));

/**
 * Owns per-open isolated `happy-dom` React mounts (`S10`–`S12`) for one Story run, pairing React
 * `act` settling with guaranteed `try/finally` root unmount and window closure.
 */
export const makeRenderMounts = (sink: RenderSink) => {
  const sessions = new Map<string, MountSession>();
  const unclosedWindows: Array<HappyWindow> = [];
  let env = Option.none<ReactDomEnv>();
  let inAct = false;

  let installedActWindow = Option.none<{
    readonly win: HappyWindow;
    readonly saved: ReadonlyArray<SavedDescriptor>;
  }>();

  const clearActWindow = () => {
    if (Option.isSome(installedActWindow)) {
      restoreDescriptors(installedActWindow.value.saved);
      installedActWindow = Option.none();
    }
  };

  const installActWindow = (win: HappyWindow) => {
    if (Option.exists(installedActWindow, (cur) => cur.win === win)) return;

    clearActWindow();

    const entries = domWindowEntries(win);
    const saved = entries.map(([key]) => saveDescriptor(key));

    for (const [key, value] of entries) defineGlobal(key, value);

    installedActWindow = Option.some({ win, saved });
  };

  const withActScope = async <A>(tab: Option.Option<TabOpen>, fn: () => Promise<A>) => {
    const prevWindow = Option.map(installedActWindow, (cur) => cur.win);
    const savedAct = saveDescriptor("IS_REACT_ACT_ENVIRONMENT");
    const wasInAct = inAct;
    inAct = true;

    try {
      defineGlobal("IS_REACT_ACT_ENVIRONMENT", true);

      const session = Option.flatMap(tab, (t) => Option.fromUndefinedOr(sessions.get(openKey(t))));

      if (Option.isSome(session)) installActWindow(session.value.window);
      else clearActWindow();

      return await fn();
    } finally {
      if (!wasInAct) {
        inAct = false;
        clearActWindow();
      } else if (Option.isSome(prevWindow)) {
        installActWindow(prevWindow.value);
      } else {
        clearActWindow();
      }

      restoreDescriptors([savedAct]);
    }
  };

  const prepare = async () => {
    if (Option.isSome(env)) return;

    env = Option.some(await loadEnv());
  };

  const makeSession = (
    loaded: ReactDomEnv,
    tab: TabOpen,
    driver: Driver,
    runtime: Runtime,
    ledger: OpenRenderLedger,
  ) => {
    const win = new loaded.Window({ url: "https://flow.test/" });

    const root = withDomWindow(win, () => {
      const container = globalThis.document.createElement("div");
      globalThis.document.body.appendChild(container);

      return loaded.createRoot(container);
    });

    const surface = surfaceOf(runtime);

    const handlerOrdinals = new Map<WeakKey, number>();
    const selectorOrdinals = new Map<WeakKey, number>();
    const snapshotOrdinals = new Map<WeakKey, number>();
    let tornDown = false;

    let activeCommit = Option.none<{
      readonly seq: number;
      readonly reads: Map<WeakKey, number>;
      readonly nowReads: Array<number>;
    }>();

    const ensureCommit = () => {
      if (tornDown) return 0;

      if (Option.isSome(activeCommit)) return activeCommit.value.seq;

      const pf = ledger.takePendingFrame();
      const nowReads: Array<number> = [];

      const record = TraceRecord.Commit({
        version: driver.publication.version(),
        frame: Option.map(pf, (item) => item.frame),
        // oxlint-disable-next-line flow-state/owners-only -- Commit.cause is the causing Turn trace sequence number, not an Owner Task Cause
        cause: Option.match(pf, { onNone: () => 0, onSome: (item) => item.cause }),
        nowReads,
      });

      const seq = sink.noteCommit(tab, record);
      activeCommit = Option.some({ seq, reads: new Map(), nowReads });

      return seq;
    };

    const observer: RenderObserver = {
      ensureCommit,
      endCommit: () => {
        activeCommit = Option.none();
      },
      recordNowRead: (slot, ms) => {
        if (tornDown) return;

        ensureCommit();

        if (Option.isSome(activeCommit) && !activeCommit.value.reads.has(slot)) {
          activeCommit.value.reads.set(slot, ms);
          activeCommit.value.nowReads.push(ms);
        }
      },
      handlerOrdinal: (slot) => ordinalOf(handlerOrdinals, slot),
      turnForEmit: (actor, address, name) => ledger.turnForEmit(actor, address, name),
      heard: (
        actor,
        address,
        name,
        payload: EvidenceOf<"Emitted">["payload"],
        handler,
        turn,
        commit,
      ) => {
        if (tornDown) return;

        void sink.recordNow(tab);
        sink.noteHeard(
          tab,
          Evidence.Heard({ actor, address, name, payload, handler, turn, commit }),
        );
      },
      selectorThrow: (actor, select, snapshot, cached) => {
        if (tornDown) return;

        const selector = ordinalOf(selectorOrdinals, select);
        const snapshotId = ordinalOf(snapshotOrdinals, snapshot);

        sink.noteSelectorThrow(
          tab,
          TraceRecord.SelectorThrow({ actor, selector, snapshot: snapshotId, cached }),
        );
      },
    };

    const detachObserver = attachRenderObserver(driver, observer);

    const onProfilerRender: ProfilerOnRenderCallback = () => {
      if (tornDown) return;

      ensureCommit();
      activeCommit = Option.none();
    };

    const renderTree = (element: ReactElement, transition: boolean) => {
      if (tornDown) return;

      const profiled = loaded.createElement(
        loaded.Profiler,
        { id: `story:${openKey(tab)}`, onRender: onProfilerRender },
        element,
      );

      const tree = loaded.createElement(loaded.FlowProvider, { surface }, profiled);

      const commitTree = () => {
        if (transition) loaded.startTransition(() => root.render(tree));
        else root.render(tree);
      };

      if (inAct) {
        installActWindow(win);
        commitTree();
      } else {
        withDomWindow(win, commitTree);
      }
    };

    return {
      tab,
      window: win,
      render: renderTree,
      endActiveCommit: () => {
        activeCommit = Option.none();
      },
      teardown: () => {
        tornDown = true;
        activeCommit = Option.none();
        detachObserver();

        if (inAct) {
          installActWindow(win);
          root.unmount();
        } else {
          withDomWindow(win, () => {
            root.unmount();
          });
        }
      },
    };
  };

  const focusOpen = (tab: TabOpen) => {
    if (!inAct) return;

    const session = sessions.get(openKey(tab));

    if (session !== undefined) installActWindow(session.window);
    else clearActWindow();
  };

  const render = (
    tab: TabOpen,
    driver: Driver,
    runtime: Runtime,
    ledger: OpenRenderLedger,
    element: ReactElement,
    transition: boolean,
  ) => {
    const loaded = Option.getOrThrow(env);
    const key = openKey(tab);
    let session = sessions.get(key);

    if (session === undefined) {
      session = makeSession(loaded, tab, driver, runtime, ledger);
      sessions.set(key, session);
    }

    if (inAct) installActWindow(session.window);

    session.render(element, transition);
  };

  const teardownOpenSync = (tab: TabOpen) => {
    const key = openKey(tab);
    const session = sessions.get(key);

    if (session === undefined) return;

    sessions.delete(key);

    if (Option.exists(installedActWindow, (cur) => cur.win === session.window)) clearActWindow();

    session.teardown();
    unclosedWindows.push(session.window);
  };

  const closeDisposedWindows = async () => {
    if (unclosedWindows.length === 0) return;

    const batch = unclosedWindows.splice(0);
    await Promise.allSettled(batch.map((win) => win.happyDOM.close()));
  };

  // RETURN_TYPE: preserves callback value through React act wrapper.
  const runOpenInAct = async <A>(tab: Option.Option<TabOpen>, fn: () => Promise<A>): Promise<A> => {
    const loaded = Option.getOrUndefined(env);

    if (loaded === undefined) return await fn();

    let result: Option.Option<A> = Option.none();

    try {
      await withActScope(tab, () =>
        loaded.act(async () => {
          result = Option.some(await fn());
        }),
      );
    } finally {
      Option.match(tab, {
        onSome: (t) => sessions.get(openKey(t))?.endActiveCommit(),
        onNone: () => {
          for (const session of sessions.values()) session.endActiveCommit();
        },
      });
    }

    return Option.getOrThrow(result);
  };

  const unmountAll = async () => {
    const remaining = [...sessions.values()];

    for (const session of remaining) {
      if (Option.isSome(env)) {
        await runOpenInAct(Option.some(session.tab), async () => {
          teardownOpenSync(session.tab);
        });
      } else {
        teardownOpenSync(session.tab);
      }
    }
  };

  const teardownAll = async () => {
    await unmountAll();
    await closeDisposedWindows();
  };

  return {
    prepare,
    hasActiveMounts: () => sessions.size > 0 || unclosedWindows.length > 0,
    hasMount: (tab: TabOpen) => sessions.has(openKey(tab)),
    focusOpen,
    render,
    teardownOpenSync,
    closeDisposedWindows,
    runOpenInAct,
    unmountAll,
    teardownAll,
  };
};
