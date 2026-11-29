/* oxlint-disable flow-state/no-host-apis, lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- happy-dom mounts the mail screen; a helper's options default to the shipped screen; a query reads null when absent */
import { Window } from "happy-dom";
import type * as React from "react";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Frame, StoryRun } from "../../../src/host/testing/index.ts";
import { renderInDom } from "../../react/dom.ts";
import { MailView, type Planted, shipped, type Tracked } from "./mail-view.tsx";
import { mountMail } from "./mail-dom.ts";
import { FlowProvider } from "./react.ts";
import type { Surface } from "./root.ts";
import {
  type Fired,
  type Observed,
  frameSurface,
  observe,
  play,
  type Playing,
  type Presentation,
  StoryPlayer,
} from "./testing.ts";

// What the presentation reds share: a recorded run's frames, and the mail screen mounted under a
// Surface in React or raw DOM.

/**
 * The last frame of a run that `holds` accepts.
 */
export const frameWhere = <Names extends string>(
  run: StoryRun<Names>,
  holds: (frame: Frame) => boolean,
) => {
  const found = run.frames.findLast(holds);

  if (found === undefined) throw new Error("no frame of the run holds");

  return found;
};

/**
 * The screen's own reports, empty.
 */
export const tracked = () => {
  const seen: Tracked = { searches: [], confirms: [], builds: [] };

  return seen;
};

/**
 * The React mail screen under `surface`, observed from before it mounts.
 */
export const mountReact = async (
  surface: Surface,
  options: { readonly confirm?: () => boolean; readonly planted?: Planted } = {},
) => {
  const observed = observe(surface);
  const seen = tracked();

  const view = await renderInDom(
    <FlowProvider surface={surface}>
      <MailView
        tracked={seen}
        confirm={options.confirm ?? (() => true)}
        planted={options.planted ?? shipped}
      />
    </FlowProvider>,
  );

  return { view, observed, seen };
};

/**
 * The raw DOM mail screen under `surface` in a fresh document, observed from before it mounts.
 */
export const mountRaw = (surface: Surface) => {
  const win = new Window({ url: "https://flow.example/" });
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: win, document: win.document });
  const observed = observe(surface);
  const root = document.createElement("div");
  document.body.append(root);
  const unmount = mountMail(root, surface);

  return {
    root,
    observed,
    unmount: () => {
      unmount();
      Object.assign(globalThis, previous);
      win.close();
    },
  };
};

/**
 * A frame's Surface for the frame of `run` that `holds` accepts.
 */
export const surfaceWhere = <Names extends string>(
  run: StoryRun<Names>,
  holds: (frame: Frame) => boolean,
) => frameSurface(frameWhere(run, holds));

/**
 * Plays `presentation` over the mail screen in React or raw DOM, in a fresh document.
 */
export const playMail = async <Names extends string>(
  presentation: Presentation<Names>,
  renderer: "react" | "dom",
  options: {
    readonly mode?: "autoplay" | "interactive";
    readonly planted?: Planted;
    readonly view?: React.ReactElement;
  } = {},
) => {
  const win = new Window({ url: "https://flow.example/" });
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = document.createElement("div");
  document.body.append(root);
  const seen = tracked();
  const fired: Array<Fired> = [];
  const observers: Array<Observed> = [];

  const mount = (surface: Surface, el: HTMLElement) => {
    const observed = observe(surface);
    observers.push(observed);
    observed.subscribe((r) => {
      if ("origin" in r) fired.push(r);
    });

    if (renderer === "dom") return mountMail(el, surface);
    const reactRoot = createRoot(el);
    act(() =>
      reactRoot.render(
        <FlowProvider surface={surface}>
          {options.view ?? (
            <MailView tracked={seen} confirm={() => true} planted={options.planted ?? shipped} />
          )}
        </FlowProvider>,
      ),
    );

    return () => act(() => reactRoot.unmount());
  };

  const playing = play(presentation, { root, mount, mode: options.mode ?? "interactive" });
  await playing.ready;

  return {
    playing,
    root,
    seen,
    fired,
    connections: () => observers.at(-1)?.connections() ?? [],
    stop: () => {
      playing.stop();
      Object.assign(globalThis, previous);
      win.close();
    },
  };
};

/**
 * The mail screen under `surface`, as an element.
 */
export const mailTree = (
  surface: Surface,
  options: { readonly seen?: Tracked; readonly confirm?: () => boolean } = {},
) => (
  <FlowProvider surface={surface}>
    <MailView
      tracked={options.seen ?? tracked()}
      confirm={options.confirm ?? (() => true)}
      planted={shipped}
    />
  </FlowProvider>
);

/**
 * The mail screen in Strict Mode beside a marker that changes on every render `n`.
 */
export const strictMailTree = (surface: Surface, n: number, seen: Tracked) => (
  <StrictMode>
    <FlowProvider surface={surface}>
      <span data-render={n} />
      <MailView tracked={seen} confirm={() => true} planted={shipped} />
    </FlowProvider>
  </StrictMode>
);

/**
 * Any view under `surface`, as an element.
 */
export const underSurface = (surface: Surface, view: React.ReactElement) => (
  <FlowProvider surface={surface}>{view}</FlowProvider>
);

/**
 * The React player around the mail screen.
 */
export const playerTree = <Names extends string>(
  presentation: Presentation<Names>,
  seen: Tracked,
  onPlaying: (playing: Playing) => void,
) => (
  <StoryPlayer presentation={presentation} onPlaying={onPlaying}>
    <MailView tracked={seen} confirm={() => true} planted={shipped} />
  </StoryPlayer>
);

/**
 * Types `text` into a controlled input the way a keystroke does, so React hears the change.
 */
export const typeInto = async (input: HTMLInputElement | null, text: string) => {
  if (input === null) throw new Error("no input");
  // React's onChange hears a value set through the element's prototype setter, as typing sets it.
  // oxlint-disable-next-line typescript/unbound-method -- the setter is called with the input as `this`
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
  await act(async () => {
    setter?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
