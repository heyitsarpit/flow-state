import { Clock, Data, Duration, Effect, Fiber, Option } from "effect";
import type { ReactNode } from "react";
import { defect } from "../../core/defect.ts";
import { sameValue } from "../../core/same.ts";
import { door, entry } from "../../entry.ts";
import { flowError, invalid, raise } from "../../error.ts";
import type { Machine } from "../../definition.ts";
import { reactPeer } from "./react-peer.ts";
import { type Fired, observeCore, Sends, type Surface } from "../surface.ts";
import { stageOf } from "./frame-surface.ts";
import {
  checkpointNames,
  judge,
  type Pacing,
  type PlaybackReport,
  type Presentation,
  type RecordedRun,
  type Recording,
  recordingOf,
  sameActor,
  type Scene,
  targetsOf,
} from "./playback.ts";
import type { StoryRun } from "./run.ts";
import type { Scripted } from "./story.ts";

const checkedScenes = <Names extends string>(
  names: ReadonlyArray<string>,
  scenes: ReadonlyArray<Scene<Names>>,
) => {
  const refused = scenes.flatMap((scene, i) =>
    names.includes(scene.at)
      ? []
      : [invalid(["scenes", i, "at"], "UnknownField", { about: "configuration", name: scene.at })],
  );

  const [first, ...rest] = refused;

  if (first !== undefined) raise(flowError([first, ...rest]));

  return scenes;
};

/**
 * Describes how to present one app or machine Story: each scene names one of its checkpoints.
 *
 * **When to use**
 *
 * To turn a Story into a demo or a walkthrough that `play` or `StoryPlayer` shows over the app's
 * own UI.
 *
 * **Details**
 *
 * A scene applies from its checkpoint's frame until the next scene. The Story is not run here.
 *
 * **Gotchas**
 *
 * - A scene naming a checkpoint the Story lacks throws `InvalidConfiguration` at its path.
 */
export const definePresentation = entry(
  "definePresentation",
  <Names extends string>(
    story: Scripted<Names, Machine["definition"], unknown>,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: pacing is optional
    options: { readonly scenes: ReadonlyArray<Scene<NoInfer<Names>>>; readonly pacing?: Pacing },
  ) => {
    const presentation: Presentation<Names> = {
      story,
      scenes: checkedScenes(checkpointNames(story.steps), options.scenes),
      pacing: checkedPacing(options.pacing ?? {}),
    };

    return presentation;
  },
);

// A play call's life: its Story recording, playing, failed with the failure shown, or stopped.
type Session = Data.TaggedEnum<{
  Recording: {};
  Playing: { stop: () => void };
  Failed: { stop: () => void };
  Stopped: {};
}>;

const Session = Data.taggedEnum<Session>();

// A Story whose run failed: the overlay says so as an alert, and its stop removes it.
// FLOW_STATE_ALLOW_UNKNOWN: whatever the Story's run rejected with.
const failed = (doc: Document, root: HTMLElement, cause: unknown) => {
  const overlay = doc.createElement("div");
  overlay.dataset["flowPlayer"] = "";
  overlay.dataset["mode"] = "failed";
  overlay.setAttribute("role", "alert");
  overlay.setAttribute("aria-busy", "false");
  overlay.textContent = `The Story's run failed: ${cause instanceof Error ? cause.message : String(cause)}`;
  root.append(overlay);

  return () => overlay.remove();
};

// A pacing whose speed is not a positive number never moves: refused, so playback is predictable.
const checkedPacing = (pacing: Pacing) => {
  if (pacing.speed !== undefined && !(Number.isFinite(pacing.speed) && pacing.speed > 0))
    raise(
      flowError([
        invalid(["pacing", "speed"], "WrongKind", { about: "configuration", name: "speed" }),
      ]),
    );

  return pacing;
};

/**
 * A played presentation: its stop removes the overlay, cancels a ghost press, unmounts the UI and
 * releases the frame Surface.
 */
export type Playing = { readonly stop: () => void };

const CONTROLS = [
  "Play",
  "Pause",
  "Previous frame",
  "Next frame",
  "Previous scene",
  "Next scene",
  "Restart",
] as const;

type ControlName = (typeof CONTROLS)[number];

type Mode = "autoplay" | "interactive" | "paused";

// The player's position (S6) and gesture window (S7): a frame being applied (the window closed),
// one whose control is being looked up, or one shown; each holds its frame and mode. Changed only by
// `moved` (PositionTable).
type Position = Data.TaggedEnum<{
  Applying: { frame: number; mode: Mode };
  LookingUp: { frame: number; mode: Mode };
  Shown: { frame: number; mode: Mode };
}>;

const Position = Data.taggedEnum<Position>();

// Each way the position changes (PositionTable).
type Move = Data.TaggedEnum<{
  Apply: { frame: number };
  Settled: {};
  LookedUp: {};
  Halted: {};
  SetMode: { mode: Mode };
}>;

const Move = Data.taggedEnum<Move>();

const moved = (at: Position, move: Move) =>
  Move.$match(move, {
    Apply: ({ frame }) => Position.Applying({ frame, mode: at.mode }),
    Settled: () =>
      Position.$is("Applying")(at) ? Position.LookingUp({ frame: at.frame, mode: at.mode }) : at,
    LookedUp: () => Position.Shown({ frame: at.frame, mode: at.mode }),
    Halted: () => Position.Shown({ frame: at.frame, mode: "paused" }),
    SetMode: ({ mode }) =>
      Position.$match(at, {
        Applying: ({ frame }) => Position.Applying({ frame, mode }),
        LookingUp: ({ frame }) => Position.LookingUp({ frame, mode }),
        Shown: ({ frame }) => Position.Shown({ frame, mode }),
      }),
  });

const millisOf = (input: Option.Option<Duration.Input>, fallback: number, speed: number) =>
  Option.getOrElse(
    Option.flatMap(input, (given) => Option.map(Duration.fromInput(given), Duration.toMillis)),
    () => fallback,
  ) / speed;

type Started = {
  readonly root: HTMLElement;
  readonly mount: (surface: Surface, el: HTMLElement) => () => void;
  readonly mode: Mode;
  readonly report: (report: PlaybackReport) => void;
  readonly minDwell: number;
  readonly maxWait: number;
  readonly holdOf: (scene: Scene<string>) => number;
};

// Waits on the host's Effect Clock: the player's pacing is real time (Presentation R14).
// oxlint-disable-next-line no-restricted-properties -- shipped playback pacing on the host Clock, not a test's wait
const wait = (ms: number) => Effect.sleep(Duration.millis(Math.max(0, ms)));

const overlayOf = (doc: Document) => {
  const overlay = doc.createElement("div");
  const caption = doc.createElement("p");
  const spotlight = doc.createElement("div");
  const chip = doc.createElement("span");

  overlay.dataset["flowPlayer"] = "";
  spotlight.dataset["flowSpotlight"] = "";
  chip.dataset["flowChip"] = "";
  Object.assign(spotlight.style, { pointerEvents: "none" });
  spotlight.hidden = true;

  return { overlay, caption, spotlight, chip };
};

// The player once its run is recorded: the stage, the overlay, the position, pacing (S8) and
// reports (S9).
const start = (recording: Recording, options: Started) => {
  const doc = options.root.ownerDocument;
  const frames = recording.frames;

  // The first frame is applied by the mount itself.
  let position: Position = Position.Applying({ frame: recording.first, mode: options.mode });

  const stage = stageOf(frames[recording.first] ?? defect("a recording with no first frame"), {
    presenting: true,
    firing: () => !Position.$is("Applying")(position),
  });

  const observed = observeCore(stage.core);
  const stageEl = doc.createElement("div");
  const { overlay, caption, spotlight, chip } = overlayOf(doc);
  const running = { fiber: Option.none<Fiber.Fiber<void>>() };

  stageEl.dataset["flowStage"] = "";
  options.root.append(stageEl, overlay);

  const mounted = { unmount: options.mount(stage.surface, stageEl) };

  // Every matched control is spotlit; the first is scrolled into view.
  const spot = (targets: ReadonlyArray<Element>, pressing: boolean) => {
    const [first] = targets;

    if (first !== undefined && "scrollIntoView" in first)
      first.scrollIntoView({ block: "nearest" });

    spotlight.hidden = targets.length === 0;
    spotlight.dataset["pressing"] = String(pressing);
    spotlight.replaceChildren(
      ...targets.map((target) => {
        const box = target.getBoundingClientRect();
        const ring = doc.createElement("div");

        Object.assign(ring.style, {
          position: "fixed",
          outline: "3px solid",
          left: `${String(box.left)}px`,
          top: `${String(box.top)}px`,
          width: `${String(box.width)}px`,
          height: `${String(box.height)}px`,
        });

        return ring;
      }),
    );
  };

  const sceneAt = (frame: number) =>
    Option.fromUndefinedOr(recording.scenes.findLast((s) => s.frame <= frame)?.scene);

  const render = () => {
    overlay.dataset["frame"] = String(position.frame);
    overlay.dataset["step"] = String(frames[position.frame]?.step ?? -1);
    overlay.dataset["mode"] = position.mode;
    overlay.setAttribute("aria-busy", String(!Position.$is("Shown")(position)));

    const scene = sceneAt(position.frame);
    caption.textContent = Option.match(scene, { onNone: () => "", onSome: (s) => s.caption ?? "" });

    Option.match(scene, {
      onNone: () => {
        delete overlay.dataset["scene"];
        delete overlay.dataset["route"];
      },
      onSome: (s) => {
        overlay.dataset["scene"] = s.at;

        if (s.route === undefined) delete overlay.dataset["route"];
        else overlay.dataset["route"] = s.route;
      },
    });
  };

  // The mode as it stands now: a viewer's press changes it while an Effect waits.
  const modeNow = () => position.mode;

  const move = (m: Move) => {
    position = moved(position, m);
    render();
  };

  const remount = () => {
    mounted.unmount();
    mounted.unmount = options.mount(stage.surface, stageEl);
  };

  const targets = (frame: number) =>
    Option.match(recording.nextSend(frame), {
      onNone: () => [],
      onSome: (step) => targetsOf(observed.connections(), step),
    });

  // Looks up the next step's control until found, or reports a gap after maxWait (R11, R14).
  const lookup = (frame: number) =>
    Effect.gen(function* () {
      const step = recording.nextSend(frame);

      if (Option.isNone(step)) return Option.none();

      const from = yield* Clock.currentTimeMillis;

      for (;;) {
        const judged = judge(recording, observed.connections(), step.value);
        const now = yield* Clock.currentTimeMillis;

        if (!judged.gap || now - from >= options.maxWait) return Option.some(judged);

        yield* wait(Math.min(25, options.maxWait));
      }
    });

  // A frame settles after the UI's commit and its running animations; library callbacks until
  // then are ignored, the gesture window being closed.
  const settle = Effect.gen(function* () {
    yield* wait(0);

    const from = yield* Clock.currentTimeMillis;

    const animating = () =>
      "getAnimations" in doc && doc.getAnimations().some((x) => x.playState === "running");

    while (animating() && (yield* Clock.currentTimeMillis) - from < options.maxWait)
      yield* wait(16);

    yield* wait(16);
  });

  // Settles a shown frame, looks up its next step and, in autoplay, dwells and moves on.
  // RETURN_TYPE: land and show call each other, so each states its Effect.
  const land = (frame: number, shownAt: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* settle;
      yield* Effect.sync(() => move(Move.Settled()));

      const judged = yield* lookup(frame);

      yield* Effect.sync(() => {
        Option.map(judged, (j) => options.report(j.report));
        // A step only a library callback sends shows as a chip, not a spotlight (R11).
        chip.textContent = Option.match(judged, {
          onNone: () => "",
          onSome: (j) =>
            j.report.codes.includes("SentByCallback")
              ? `${j.report.expected._tag}: sent by a library callback`
              : "",
        });
        spot(targets(frame), false);
        move(Move.LookedUp());
      });

      if (position.mode !== "autoplay") return;

      if (Option.exists(judged, (j) => j.blocked) || frame + 1 >= frames.length) {
        yield* Effect.sync(() => move(Move.SetMode({ mode: "paused" })));

        return;
      }

      const hold = Option.match(sceneAt(frame), { onNone: () => 0, onSome: options.holdOf });
      const now = yield* Clock.currentTimeMillis;

      yield* wait(shownAt + Math.max(options.minDwell, hold) - now);

      // A viewer's press during the dwell made the mode interactive: nothing moves then.
      if (modeNow() !== "autoplay") return;

      yield* Effect.sync(() => spot(targets(frame), true));
      yield* show(frame + 1, false);
    });

  // Applies a frame: a backward move mounts the UI again, a forward one keeps it (R13).
  // RETURN_TYPE: land and show call each other, so each states its Effect.
  const show = (frame: number, back: boolean): Effect.Effect<void> =>
    Effect.gen(function* () {
      const next = frames[frame];

      if (next === undefined) return;

      yield* Effect.sync(() => {
        move(Move.Apply({ frame }));
        stage.show(next);

        if (back) remount();
      });
      yield* land(frame, yield* Clock.currentTimeMillis);
    });

  const halt = () => Option.map(running.fiber, (f) => Effect.runFork(Fiber.interrupt(f)));

  const run = (effect: Effect.Effect<void>) => {
    halt();
    running.fiber = Option.some(Effect.runFork(effect));
  };

  const go = (frame: number) => {
    if (frame < 0 || frame >= frames.length || frame === position.frame) return;
    run(show(frame, frame < position.frame));
  };

  const sceneFrames = recording.scenes.map((s) => s.frame);

  const controls: Record<ControlName, () => void> = {
    Play: () => {
      move(Move.SetMode({ mode: "autoplay" }));
      run(Effect.flatMap(Clock.currentTimeMillis, (now) => land(position.frame, now)));
    },
    Pause: () => {
      halt();
      move(Move.Halted());
    },
    "Previous frame": () => go(position.frame - 1),
    "Next frame": () => go(position.frame + 1),
    "Previous scene": () => go(sceneFrames.findLast((f) => f < position.frame) ?? position.frame),
    "Next scene": () => go(sceneFrames.find((f) => f > position.frame) ?? position.frame),
    Restart: () => run(show(recording.first, true)),
  };

  // A viewer's gesture (R13): a match moves to the Story's next frame; anything else is reported.
  const hear = (fired: Fired) => {
    const step = recording.nextSend(position.frame);

    if (fired.event === null || Option.isNone(step)) return;

    const event = fired.event;
    const expected = step.value;
    const sends = Option.map(Option.fromNullishOr(fired.connection), (c) => c.sends);

    const base = {
      story: recording.story,
      step: expected.index,
      checkpoint: Option.getOrNull(recording.checkpointBefore(expected.index)),
      expected: expected.event,
      actual: event,
    };

    move(Move.SetMode({ mode: "interactive" }));

    const unlisted = Option.exists(
      sends,
      (s) => Sends.$is("Callback")(s) && !s.tags.includes(event._tag),
    );

    if (unlisted) return options.report({ ...base, codes: ["UnlistedCallbackEvent"] });

    const matched =
      sameActor(fired.actor, expected.actor) &&
      (sameValue(event, expected.event) ||
        (Option.exists(sends, Sends.$is("Built")) && event._tag === expected.event._tag));

    if (!matched) return options.report({ ...base, codes: ["PressedOther"] });

    go(position.frame + 1);
  };

  const unsubscribe = observed.subscribe((record) => {
    if ("origin" in record) hear(record);
  });

  const buttons = CONTROLS.map((name) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", name);
    button.textContent = name;
    button.addEventListener("click", () => controls[name]());

    return button;
  });

  overlay.append(caption, chip, ...buttons, spotlight);
  render();
  run(Effect.flatMap(Clock.currentTimeMillis, (now) => land(position.frame, now)));

  return () => {
    halt();
    unsubscribe();
    mounted.unmount();
    overlay.remove();
    stageEl.remove();
    stage.release();
  };
};

const playOver = <Names extends string>(
  presentation: Presentation<Names> | RecordedRun<Names>,
  options: {
    readonly root: HTMLElement;
    readonly mount: (surface: Surface, el: HTMLElement) => () => void;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: paused unless given
    readonly mode?: "autoplay" | "interactive";
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: reports are optional
    readonly onReport?: (report: PlaybackReport) => void;
  },
) => {
  const root = options.root;
  // Read now, so a call without a document refuses at once rather than after the recording.
  const doc = root.ownerDocument;
  const scenes: ReadonlyArray<Scene<string>> = presentation.scenes ?? [];
  const pacing = checkedPacing(presentation.pacing ?? {});
  const speed = pacing.speed ?? 1;
  let state: Session = Session.Recording();

  const started = (run: StoryRun<string, Machine["definition"], unknown>) =>
    start(recordingOf(run, scenes), {
      root: options.root,
      mount: options.mount,
      mode: options.mode ?? "paused",
      report: (r) => options.onReport?.(r),
      minDwell: millisOf(Option.fromUndefinedOr(pacing.minDwell), 120, speed),
      maxWait: millisOf(Option.fromUndefinedOr(pacing.maxWait), 500, speed),
      holdOf: (scene) => millisOf(Option.fromUndefinedOr(scene.hold), 0, speed),
    });

  const recorded: Promise<StoryRun<string, Machine["definition"], unknown>> =
    "run" in presentation ? Promise.resolve(presentation.run) : presentation.story.run();

  void recorded.then(
    (run) => {
      if (Session.$is("Recording")(state)) state = Session.Playing({ stop: started(run) });
    },
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the Story's run rejected with, shown to the viewer.
    (cause: unknown) => {
      if (Session.$is("Recording")(state))
        state = Session.Failed({ stop: failed(doc, root, cause) });
    },
  );

  const playing: Playing = {
    stop: () => {
      Session.$match(state, {
        Recording: () => undefined,
        Playing: ({ stop }) => stop(),
        Failed: ({ stop }) => stop(),
        Stopped: () => undefined,
      });
      state = Session.Stopped();
    },
  };

  return playing;
};

/**
 * Plays a presentation, or a recorded run, over the user's UI mounted under a frame Surface; returns
 * its stop.
 *
 * **When to use**
 *
 * To show a Story's run on the app's own screens: a demo, a walkthrough, a review of a run.
 *
 * **Details**
 *
 * The Story runs once, before the first frame, unless a run is given; playing, stepping and
 * scrubbing run no Flow work and never run it again. `mount(surface, el)` mounts the UI once under
 * the frame Surface in `el` and returns its unmount; a backward move mounts it again. The overlay
 * `[data-flow-player]` inside `root` holds the controls, named Play, Pause, Previous frame, Next
 * frame, Previous scene, Next scene and Restart; its `data-frame`, `data-step`, `data-scene` and
 * `data-mode` say where playback stands, and it is `aria-busy` while a frame settles. Each step's
 * report reaches `onReport`. A viewer's press runs the user's handlers and builder, sends nothing,
 * and moves to the Story's next frame when it matches the step.
 */
export const play = door<typeof playOver>("play", playOver);

// RETURN_TYPE: React component contract preserves ReactNode.
function Player<Names extends string>(
  props: ({ readonly presentation: Presentation<Names> } | { readonly run: StoryRun<Names> }) & {
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React's children are optional
    readonly children?: ReactNode;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- reports are optional
    readonly onReport?: (report: PlaybackReport) => void;
  },
): ReactNode {
  if (Option.isNone(reactPeer)) return defect("StoryPlayer requires react to be installed");

  const { createElement, useEffect, useRef, useState, FlowProvider } = reactPeer.value;
  const root = useRef<HTMLDivElement>(null);
  const onReport = useRef(props.onReport);

  const [shown, setShown] = useState(
    Option.none<{ readonly surface: Surface; readonly key: number }>(),
  );

  const source = "presentation" in props ? props.presentation : props.run;

  onReport.current = props.onReport;

  useEffect(() => {
    const el = root.current;

    if (el === null) return undefined;

    const mounts = { count: 0 };

    const given = "story" in source ? source : { run: source };

    const { stop } = play(given, {
      root: el,
      mount: (surface) => {
        mounts.count += 1;
        setShown(Option.some({ surface, key: mounts.count }));

        return () => setShown(Option.none());
      },
      onReport: (r) => onReport.current?.(r),
    });

    return stop;
  }, [source]);

  return createElement(
    "div",
    { ref: root },
    Option.match(shown, {
      onNone: () => null,
      onSome: ({ surface, key }) => createElement(FlowProvider, { key, surface }, props.children),
    }),
  );
}

/**
 * The React player: `play` around the user's own screen, with the same overlay and controls.
 *
 * **When to use**
 *
 * In a React app's demo or docs page: give it a presentation, or a recorded run, and the screen to
 * show as its children.
 *
 * **Details**
 *
 * The children render under a frame Surface, so their handlers see `handle.presenting(e)` and
 * their sends are inert; no Runtime runs behind it.
 *
 * **Gotchas**
 *
 * - The player plays again, running the Story again, whenever the `presentation` or `run` prop's
 *   identity changes: define a presentation once, at module level, not inline in render.
 */
export const StoryPlayer = door<typeof Player>("StoryPlayer", Player);
