/* oxlint-disable flow-state/no-host-apis, lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts -- happy-dom mounts the mail screen; a helper's options default to the shipped screen; a query reads null when absent */
import { Window } from "happy-dom";
import type * as React from "react";
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Frame, StoryRun } from "../../src/host/testing/index.ts";
import { installDom, renderInDom, waitUntil } from "../react/dom.ts";
import {
  MailView,
  type Planted,
  shipped,
  type Tracked,
} from "../../fixtures/session/mail-view.tsx";
import { mountMail } from "../../fixtures/session/mail-dom.ts";
import { FlowProvider } from "../../src/react/index.ts";
import type { Surface } from "../../src/index.ts";
import {
  type Fired,
  type Observed,
  frameSurface,
  observe,
  type PlaybackReport,
  play,
  type Presentation,
  StoryPlayer,
} from "../../src/host/testing/index.ts";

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
  const restore = installDom(win);
  const observed = observe(surface);
  const root = document.createElement("div");
  document.body.append(root);
  const unmount = mountMail(root, surface);

  return {
    root,
    observed,
    unmount: () => {
      unmount();
      restore();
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
  const restore = installDom(win);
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

  const reports: Array<PlaybackReport> = [];

  const { stop } = play(presentation, {
    root,
    mount,
    mode: options.mode ?? "interactive",
    onReport: (r) => void reports.push(r),
  });

  const playing = await controlsOf(root, reports, stop);

  return {
    playing,
    root,
    seen,
    fired,
    connections: () => observers.at(-1)?.connections() ?? [],
    stop: () => {
      playing.stop();
      restore();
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
  reports: Array<PlaybackReport>,
) => (
  <StoryPlayer presentation={presentation} onReport={(r) => void reports.push(r)}>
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

/**
 * The overlay's controls, by their accessible names (Testing O9).
 */
export const CONTROLS = [
  "Play",
  "Pause",
  "Previous frame",
  "Next frame",
  "Previous scene",
  "Next scene",
  "Restart",
] as const;

/**
 * Where the overlay says a played presentation stands.
 */
export type Position = {
  readonly frame: number;
  readonly step: number;
  readonly scene: string | null;
  readonly mode: string;
};

/**
 * The overlay's controls under `root`, driven by their accessible names, with the reports heard so
 * far: what a viewer presses, as a test presses it.
 */
export const controlsOf = async (
  root: ParentNode,
  reports: ReadonlyArray<PlaybackReport>,
  stop: () => void,
) => {
  await waitUntil(() => root.querySelector("[data-flow-player]") !== null);

  const overlay = () => {
    const found = root.querySelector<HTMLElement>("[data-flow-player]");

    if (found === null) throw new Error("no player overlay");

    return found;
  };

  // The overlay is aria-busy while a frame settles and its control is looked up.
  const settled = async () => {
    await waitUntil(() => overlay().getAttribute("aria-busy") !== "true", 3000);

    if (overlay().getAttribute("aria-busy") === "true") throw new Error("the player never settled");
  };

  const position = () => {
    const { frame, step, scene, mode } = overlay().dataset;

    const at: Position = {
      frame: Number(frame),
      step: Number(step),
      scene: scene ?? null,
      mode: mode ?? "",
    };

    return at;
  };

  const press = async (name: (typeof CONTROLS)[number]) => {
    const button = overlay().querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

    if (button === null) throw new Error(`no ${name} control`);
    await act(async () => {
      button.click();
    });
    await settled();
  };

  const seek = async (to: { readonly frame: number } | { readonly scene: string }) => {
    const there = () =>
      "frame" in to ? position().frame === to.frame : position().scene === to.scene;

    await settled();

    for (let n = 0; n < 200 && !there(); n++) {
      const back = "frame" in to ? position().frame > to.frame : false;

      if ("frame" in to) await press(back ? "Previous frame" : "Next frame");
      else await press(n < 50 ? "Next scene" : "Previous scene");
    }

    if (!there()) throw new Error("the player never reached the requested place");
  };

  return {
    stop,
    seek,
    next: () => press("Next frame"),
    previous: () => press("Previous frame"),
    pause: () => press("Pause"),
    resume: () => press("Play"),
    position,
    reports: () => reports,
  };
};
