import { Clock, Duration, Effect, Fiber, Option, Predicate } from "effect";
import { createElement, type ReactNode, useEffect, useRef, useState } from "react";
import { defect } from "../../core/defect.ts";
import { sameValue } from "../../core/same.ts";
import { entry } from "../../entry.ts";
import { flowError, invalid, raise } from "../../error.ts";
import type { Machine } from "../../definition.ts";
import { FlowProvider } from "../../react/index.ts";
import {
  type Connection,
  type Fired,
  observeCore,
  type Origin,
  type Surface,
} from "../surface.ts";
import { stageOf } from "./frame-surface.ts";
import type { Cut, Frame, StoryRun } from "./run.ts";
import type { Scripted } from "./story.ts";

type Tagged = { readonly _tag: string };

/**
 * A diagnostic code a playback report carries.
 */
export type PlaybackCode =
  | "ControlFound"
  | "ControlAmbiguous"
  | "PayloadDiffers"
  | "Allowed"
  | "Denied"
  | "Mismatch"
  | "Gap"
  | "SentByCallback"
  | "PressedOther"
  | "UnlistedCallbackEvent";

/**
 * Why a step's control was not found: none declared, or declared on an element that is hidden,
 * detached, inert or has no box.
 */
export type GapCause = "NotRendered" | "Hidden" | "Detached" | "Inert" | "ZeroBox";

/**
 * One step's report, joined to the trace by its step position: the codes, the expected event, what
 * the viewer pressed, the machine's denial reasons and the control found.
 */
export type PlaybackReport = {
  readonly story: string;
  readonly step: number;
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- a step before the Story's first checkpoint has none
  readonly checkpoint: string | null;
  readonly codes: ReadonlyArray<PlaybackCode>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- only a gap has a cause
  readonly cause?: GapCause;
  readonly expected: Tagged;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- only a viewer's press has an actual event
  readonly actual?: Tagged;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- only a denied step has reasons
  readonly reasons?: ReadonlyArray<string>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- only a found control is named
  readonly control?: {
    readonly source: Origin["source"];
    readonly name: string;
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- an element with no accessible name
    readonly label: string | null;
  };
};

/**
 * One scene: a checkpoint of the presented Story, with the caption, the extra hold and the route
 * the player shows from it until the next scene.
 */
export type Scene<Names extends string> = {
  readonly at: Names;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: a scene may carry no caption
  readonly caption?: string;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: a scene may hold no longer than a frame
  readonly hold?: Duration.Input;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: a scene may name no route
  readonly route?: string;
};

/**
 * How fast a presentation plays: `speed` scales both waits; `minDwell` is the least time a frame
 * stays shown in autoplay; `maxWait` bounds the wait for a control before a gap is reported.
 */
export type Pacing = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: 1 unless given
  readonly speed?: number;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: 500 millis unless given
  readonly maxWait?: Duration.Input;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: 120 millis unless given
  readonly minDwell?: Duration.Input;
};

/**
 * One Story's presentation: the Story, its scenes and its pacing. It holds no event callbacks.
 */
export type Presentation<Names extends string> = {
  readonly story: Scripted<Names, Machine["definition"], unknown>;
  readonly scenes: ReadonlyArray<Scene<Names>>;
  readonly pacing: Pacing;
};

/**
 * A recorded run to play, with optional scenes and pacing.
 */
export type RecordedRun<Names extends string> = {
  readonly run: StoryRun<Names>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a run plays with no scenes
  readonly scenes?: ReadonlyArray<Scene<Names>>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a run plays at the default pacing
  readonly pacing?: Pacing;
};

// FLOW_STATE_ALLOW_UNKNOWN: a Story step, read for its tag and its fields.
type StepValue = unknown;

// The checkpoint names among a Story's steps, nested scopes included.
const checkpointNames = (steps: ReadonlyArray<StepValue>): ReadonlyArray<string> =>
  steps.flatMap((step) => {
    if (!Predicate.hasProperty(step, "_tag")) return [];

    if (step._tag === "checkpoint" && Predicate.hasProperty(step, "name"))
      return Predicate.isString(step.name) ? [step.name] : [];

    return Predicate.hasProperty(step, "steps") && Array.isArray(step.steps)
      ? checkpointNames(step.steps)
      : [];
  });

const checkedScenes = <Names extends string>(
  names: ReadonlyArray<string>,
  scenes: ReadonlyArray<Scene<Names>>,
) => {
  const unknown = scenes.flatMap((scene, i) =>
    names.includes(scene.at)
      ? []
      : [invalid(["scenes", i, "at"], "UnknownField", { about: "configuration", name: scene.at })],
  );

  const [first, ...rest] = unknown;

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
  ): Presentation<Names> => ({
    story,
    scenes: checkedScenes(checkpointNames(story.steps), options.scenes),
    pacing: options.pacing ?? {},
  }),
);

// One send step of a run: its index, its actor and its event.
type SendStep = {
  readonly index: number;
  readonly actor: readonly [string, string];
  readonly event: Tagged;
};

const sendOf = (step: StepValue, index: number): Option.Option<SendStep> => {
  if (!Predicate.hasProperty(step, "_tag") || step._tag !== "send") return Option.none();

  const actor = Predicate.hasProperty(step, "actor") ? step.actor : undefined;
  const event = Predicate.hasProperty(step, "event") ? step.event : undefined;

  if (
    !Predicate.hasProperty(actor, "machine") ||
    !Predicate.hasProperty(actor, "name") ||
    !Predicate.isString(actor.machine) ||
    !Predicate.isString(actor.name) ||
    !Predicate.hasProperty(event, "_tag") ||
    !Predicate.isString(event._tag)
  )
    return Option.none();

  // SAFETY: a send step's event is an envelope with a string tag.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked for its tag above
  return Option.some({ index, actor: [actor.machine, actor.name], event: event as Tagged });
};

// What the player reads of a recorded run, once (S10).
const recordingOf = (run: StoryRun<string>, scenes: ReadonlyArray<Scene<string>>) => {
  const steps: ReadonlyArray<StepValue> = run.steps;

  const checkpoints = steps.flatMap((step, index) =>
    Predicate.hasProperty(step, "_tag") &&
    step._tag === "checkpoint" &&
    Predicate.hasProperty(step, "name") &&
    Predicate.isString(step.name)
      ? [{ name: step.name, index }]
      : [],
  );

  // A scene whose checkpoint comes before the run's first publication shows the checkpoint's
  // recorded cut: the state the Story held there, which no frame shows.
  const firstStep = run.frames[0]?.step ?? Number.POSITIVE_INFINITY;

  const early = checkpoints.flatMap((c) => {
    const cut = run.checkpoints[c.name];

    return c.index < firstStep && cut !== undefined && scenes.some((s) => s.at === c.name)
      ? [frameOfCut(cut, c.index, run.frames[0])]
      : [];
  });

  const frames: ReadonlyArray<Frame> = [...early, ...run.frames];

  const frameAtStep = (index: number) =>
    Math.max(
      0,
      frames.findLastIndex((f) => f.step <= index),
    );

  const placed = scenes.flatMap((scene) => {
    const at = checkpoints.find((c) => c.name === scene.at);

    return at === undefined ? [] : [{ scene, frame: frameAtStep(at.index) }];
  });

  const sends = steps.flatMap((step, i) => Option.toArray(sendOf(step, i)));

  const nextSend = (frame: number) => {
    const from = frames[frame]?.step ?? -1;
    const until = frames[frame + 1]?.step ?? Number.POSITIVE_INFINITY;

    return Option.fromUndefinedOr(sends.find((s) => s.index > from && s.index <= until));
  };

  const checkpointBefore = (index: number) =>
    checkpoints.findLast((c) => c.index < index)?.name ?? null;

  const deniedAt = (index: number, tag: string) => {
    const reasons = run.trace.events.flatMap((e) => {
      if (e.step !== index || e.record._tag !== "Runtime") return [];

      const evidence = e.record.evidence;

      return evidence._tag === "Denied" && evidence.event === tag ? evidence.reasons : [];
    });

    return reasons.length === 0 ? Option.none() : Option.some(reasons);
  };

  return {
    story: run.trace.storyId,
    frames,
    scenes: placed,
    first: placed[0]?.frame ?? 0,
    nextSend,
    checkpointBefore,
    deniedAt,
  };
};

type Recording = ReturnType<typeof recordingOf>;

// A checkpoint's cut as a frame of its step, in the tab of the run's first frame.
const frameOfCut = (cut: Cut, step: number, first: Frame | undefined): Frame => ({
  step,
  tab: first?.tab ?? defect("a run with checkpoints and no frame"),
  now: cut.now,
  cause: 0,
  inspection: cut.inspection,
  read: (ref) => cut.read(ref),
});

// Where an element stands for a player: live, or why not.
const causeOf = (el: Element): Option.Option<GapCause> => {
  if (!el.isConnected) return Option.some("Detached");

  if (el.closest("[hidden]") !== null) return Option.some("Hidden");

  if (el.closest("[inert]") !== null) return Option.some("Inert");

  const laidOut = (el.ownerDocument.documentElement?.getBoundingClientRect().width ?? 0) > 0;
  const box = el.getBoundingClientRect();

  return laidOut && box.width === 0 && box.height === 0 ? Option.some("ZeroBox") : Option.none();
};

const labelOf = (el: Element) => {
  const named = el.getAttribute("aria-label");

  if (named !== null) return named;

  const text = el.textContent?.trim() ?? "";

  return text === "" ? null : text;
};

// The element a control's enabled state is read from: a form's submitter, else the element.
const judgedOf = (el: Element) =>
  el.tagName === "FORM"
    ? (el.querySelector("button[type=submit], input[type=submit], button:not([type])") ?? el)
    : el;

const disabledOf = (el: Element) =>
  (Predicate.hasProperty(el, "disabled") && el.disabled === true) ||
  el.getAttribute("aria-disabled") === "true" ||
  el.closest("[inert]") !== null;

const sameActor = (a: readonly [string, string], b: readonly [string, string]) =>
  a[0] === b[0] && a[1] === b[1];

type Judged = { readonly report: PlaybackReport; readonly blocked: boolean; readonly gap: boolean };

// R11 and R12: the step's live controls among the Connections, the best match tier, and how the
// element agrees with the machine's outcome.
const judge = (
  recording: Recording,
  connections: ReadonlyArray<Connection>,
  step: SendStep,
): Judged => {
  const expected = step.event;
  const own = connections.filter((c) => sameActor(c.actor, step.actor));

  const tiers = [
    own.filter((c) => c.sends._tag === "Fixed" && sameValue(c.sends.event, expected)),
    own.filter((c) => c.sends._tag === "Built" && c.sends.tag === expected._tag),
    own.filter((c) => c.sends._tag === "Fixed" && c.sends.event._tag === expected._tag),
  ];

  const live = tiers.map((tier) =>
    tier.filter((c) => c.target !== null && Option.isNone(causeOf(c.target))),
  );

  const at = live.findIndex((tier) => tier.length > 0);
  const denied = recording.deniedAt(step.index, expected._tag);

  const base = {
    story: recording.story,
    step: step.index,
    checkpoint: recording.checkpointBefore(step.index),
    expected,
  };

  if (at === -1) {
    const byCallback = own.some(
      (c) => c.sends._tag === "Callback" && c.sends.tags.includes(expected._tag),
    );

    if (byCallback)
      return { report: { ...base, codes: ["SentByCallback"] }, blocked: false, gap: false };

    const cause = tiers
      .flat()
      .flatMap((c) => (c.target === null ? [] : Option.toArray(causeOf(c.target))));

    return {
      report: { ...base, codes: ["Gap"], cause: cause[0] ?? "NotRendered" },
      blocked: true,
      gap: true,
    };
  }

  const matches = live[at] ?? [];
  const [found] = matches;
  const target = found?.target ?? null;
  const disabled = target !== null && disabledOf(judgedOf(target));
  const verdict: PlaybackCode = Option.isSome(denied) ? "Denied" : "Allowed";
  const mismatch = Option.isSome(denied) ? !disabled : disabled;

  const codes: ReadonlyArray<PlaybackCode> = [
    matches.length > 1 ? "ControlAmbiguous" : "ControlFound",
    ...(at === 2 ? (["PayloadDiffers"] as const) : []),
    verdict,
    ...(mismatch ? (["Mismatch"] as const) : []),
  ];

  const control =
    found === undefined
      ? {}
      : {
          control: {
            source: found.source,
            name: found.name,
            label: target === null ? null : labelOf(target),
          },
        };

  return {
    report: {
      ...base,
      codes,
      ...control,
      ...Option.match(denied, { onNone: () => ({}), onSome: (reasons) => ({ reasons }) }),
    },
    blocked: matches.length > 1,
    gap: false,
  };
};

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

const millisOf = (input: Duration.Input | undefined, fallback: number, speed: number) =>
  Option.getOrElse(Option.map(Duration.fromInput(input ?? fallback), Duration.toMillis), () => fallback) /
  speed;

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
export const play = <Names extends string>(
  presentation: Presentation<Names> | RecordedRun<Names>,
  options: {
    readonly root: HTMLElement;
    readonly mount: (surface: Surface, el: HTMLElement) => () => void;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: paused unless given
    readonly mode?: "autoplay" | "interactive";
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: reports are optional
    readonly onReport?: (report: PlaybackReport) => void;
  },
): { readonly stop: () => void } => {
  const scenes: ReadonlyArray<Scene<string>> = presentation.scenes ?? [];
  const pacing = presentation.pacing ?? {};
  const speed = pacing.speed ?? 1;
  const minDwell = millisOf(pacing.minDwell, 120, speed);
  const maxWait = millisOf(pacing.maxWait, 500, speed);
  const doc = options.root.ownerDocument;
  let stopped = false;
  let player = Option.none<{ readonly stop: () => void }>();

  const recorded =
    "run" in presentation
      ? Promise.resolve(presentation.run)
      : // SAFETY: a presentation's Story records a run of its own checkpoints.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the Story's run erases its cut type here
        (presentation.story.run() as Promise<StoryRun<Names>>);

  void recorded.then((run) => {
    if (stopped) return;
    player = Option.some(
      start(recordingOf(run, scenes), {
        ...options,
        doc,
        minDwell,
        maxWait,
        holdOf: (scene) => millisOf(scene.hold, 0, speed),
      }),
    );
  });

  return {
    stop: () => {
      stopped = true;
      Option.map(player, (p) => p.stop());
    },
  };
};

type Started = {
  readonly root: HTMLElement;
  readonly mount: (surface: Surface, el: HTMLElement) => () => void;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- as play's option
  readonly mode?: "autoplay" | "interactive";
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- as play's option
  readonly onReport?: (report: PlaybackReport) => void;
  readonly doc: Document;
  readonly minDwell: number;
  readonly maxWait: number;
  readonly holdOf: (scene: Scene<string>) => number;
};

// The player once its run is recorded: the stage, the overlay, position and mode (S6), the
// gesture window (S7), pacing (S8) and reports (S9).
const start = (recording: Recording, options: Started) => {
  const { doc, frames } = { doc: options.doc, frames: recording.frames };
  // The first frame is applied by the mount itself.
  let applying = true;

  const stage = stageOf(frames[recording.first] ?? frameMissing(), {
    presenting: true,
    firing: () => !applying,
  });

  const observed = observeCore(stage.core);
  const stageEl = doc.createElement("div");
  const overlay = doc.createElement("div");
  const caption = doc.createElement("p");
  const spotlight = doc.createElement("div");

  stageEl.dataset["flowStage"] = "";
  overlay.dataset["flowPlayer"] = "";
  spotlight.dataset["flowSpotlight"] = "";
  Object.assign(spotlight.style, { position: "fixed", pointerEvents: "none", outline: "3px solid" });
  spotlight.hidden = true;

  const position = {
    frame: recording.first,
    mode: (options.mode ?? "paused") satisfies Mode as Mode,
    busy: false,
  };

  let fiber = Option.none<Fiber.Fiber<void>>();

  const report = (r: PlaybackReport) => {
    options.onReport?.(r);
  };

  const sceneAt = (frame: number) =>
    Option.fromUndefinedOr(recording.scenes.findLast((s) => s.frame <= frame)?.scene);

  const render = () => {
    const frame = frames[position.frame];
    overlay.dataset["frame"] = String(position.frame);
    overlay.dataset["step"] = String(frame?.step ?? -1);
    overlay.dataset["mode"] = position.mode;
    overlay.setAttribute("aria-busy", String(position.busy));

    Option.match(sceneAt(position.frame), {
      onNone: () => {
        delete overlay.dataset["scene"];
        delete overlay.dataset["route"];
        caption.textContent = "";
      },
      onSome: (scene) => {
        overlay.dataset["scene"] = scene.at;
        caption.textContent = scene.caption ?? "";

        if (scene.route === undefined) delete overlay.dataset["route"];
        else overlay.dataset["route"] = scene.route;
      },
    });
  };

  const spot = (targets: ReadonlyArray<Element>, pressing: boolean) => {
    const [first] = targets;

    if (first === undefined) {
      spotlight.hidden = true;

      return;
    }

    if (Predicate.hasProperty(first, "scrollIntoView") && Predicate.isFunction(first.scrollIntoView))
      first.scrollIntoView({ block: "nearest" });

    const box = first.getBoundingClientRect();
    spotlight.hidden = false;
    spotlight.dataset["pressing"] = String(pressing);
    Object.assign(spotlight.style, {
      left: `${String(box.left)}px`,
      top: `${String(box.top)}px`,
      width: `${String(box.width)}px`,
      height: `${String(box.height)}px`,
    });
  };

  let unmount = options.mount(stage.surface, stageEl);

  // Looks up the next step's control until found, or reports a gap after maxWait.
  const lookup = (frame: number) =>
    Effect.gen(function* () {
      const step = recording.nextSend(frame);

      if (Option.isNone(step)) return Option.none<Judged>();

      const startedAt = yield* Clock.currentTimeMillis;

      for (;;) {
        const judged = judge(recording, observed.connections(), step.value);
        const now = yield* Clock.currentTimeMillis;

        if (!judged.gap || now - startedAt >= options.maxWait) return Option.some(judged);

        yield* Effect.sleep(Duration.millis(Math.min(25, options.maxWait)));
      }
    });

  const targetsOf = (frame: number) =>
    Option.match(recording.nextSend(frame), {
      onNone: () => [],
      onSome: (step) =>
        observed
          .connections()
          .filter(
            (c) =>
              sameActor(c.actor, step.actor) &&
              c.target !== null &&
              Option.isNone(causeOf(c.target)) &&
              (c.sends._tag === "Fixed"
                ? c.sends.event._tag === step.event._tag
                : c.sends._tag === "Built" && c.sends.tag === step.event._tag),
          )
          .flatMap((c) => (c.target === null ? [] : [c.target])),
    });

  // A frame settles after the UI's commit and its running animations; library callbacks during it
  // are ignored (the gesture window is closed).
  const settle = Effect.gen(function* () {
    yield* Effect.sleep(Duration.millis(0));

    const running = Predicate.hasProperty(doc, "getAnimations") && Predicate.isFunction(doc.getAnimations)
      ? doc.getAnimations()
      : [];

    yield* Effect.promise(() => Promise.all(running.map((a) => a.finished.catch(() => undefined))));
    yield* Effect.sleep(Duration.millis(16));
  });

  // Shows a frame, settles, looks up its next step, and in autoplay dwells and moves on.
  const land = (frame: number, shownAt: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* settle;
      applying = false;
      const judged = yield* lookup(frame);

      Option.map(judged, (j) => report(j.report));
      position.busy = false;
      spot(targetsOf(frame), false);
      render();

      if (position.mode !== "autoplay") return;

      if (Option.exists(judged, (j) => j.blocked) || frame + 1 >= frames.length) {
        position.mode = "paused";
        render();

        return;
      }

      const hold = Option.match(sceneAt(frame), { onNone: () => 0, onSome: options.holdOf });
      const now = yield* Clock.currentTimeMillis;
      yield* Effect.sleep(Duration.millis(Math.max(0, shownAt + Math.max(options.minDwell, hold) - now)));
      spot(targetsOf(frame), true);
      yield* show(frame + 1, false);
    });

  const show = (frame: number, back: boolean): Effect.Effect<void> =>
    Effect.gen(function* () {
      const next = frames[frame];

      if (next === undefined) return;
      applying = true;
      position.frame = frame;
      position.busy = true;
      stage.show(next);

      if (back) {
        unmount();
        unmount = options.mount(stage.surface, stageEl);
      }

      render();
      yield* land(frame, yield* Clock.currentTimeMillis);
    });

  const run = (effect: Effect.Effect<void>) => {
    Option.map(fiber, (f) => Effect.runFork(Fiber.interrupt(f)));
    fiber = Option.some(Effect.runFork(effect));
  };

  const go = (frame: number) => {
    if (frame < 0 || frame >= frames.length || frame === position.frame) return;
    run(show(frame, frame < position.frame));
  };

  const sceneFrames = recording.scenes.map((s) => s.frame);

  const press = (name: ControlName) => {
    const at = position.frame;

    switch (name) {
      case "Play":
        position.mode = "autoplay";
        render();
        run(Effect.flatMap(Clock.currentTimeMillis, (now) => land(at, now)));
        break;
      case "Pause":
        position.mode = "paused";
        Option.map(fiber, (f) => Effect.runFork(Fiber.interrupt(f)));
        position.busy = false;
        render();
        break;
      case "Previous frame":
        go(at - 1);
        break;
      case "Next frame":
        go(at + 1);
        break;
      case "Previous scene":
        go(sceneFrames.findLast((f) => f < at) ?? at);
        break;
      case "Next scene":
        go(sceneFrames.find((f) => f > at) ?? at);
        break;
      case "Restart":
        run(show(recording.first, true));
        break;
    }
  };

  // A viewer's gesture (R13): a match moves to the Story's next frame; anything else is reported.
  const hear = (fired: Fired) => {
    const event = fired.event;

    if (event === null) return;

    const step = recording.nextSend(position.frame);

    if (Option.isNone(step)) return;

    const expected = step.value;
    const connection = fired.connection;

    const base = {
      story: recording.story,
      step: expected.index,
      checkpoint: recording.checkpointBefore(expected.index),
      expected: expected.event,
      actual: event,
    };

    position.mode = "interactive";

    if (connection?.sends._tag === "Callback" && !connection.sends.tags.includes(event._tag)) {
      report({ ...base, codes: ["UnlistedCallbackEvent"] });
      render();

      return;
    }

    const matched =
      sameActor(fired.actor, expected.actor) &&
      (sameValue(event, expected.event) ||
        (connection?.sends._tag === "Built" && event._tag === expected.event._tag));

    if (!matched) {
      report({ ...base, codes: ["PressedOther"] });
      render();

      return;
    }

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
    button.addEventListener("click", () => press(name));

    return button;
  });

  overlay.append(caption, ...buttons, spotlight);
  options.root.append(stageEl, overlay);
  render();
  run(Effect.gen(function* () {
    applying = true;
    position.busy = true;
    render();
    yield* land(position.frame, yield* Clock.currentTimeMillis);
  }));

  return {
    stop: () => {
      Option.map(fiber, (f) => Effect.runFork(Fiber.interrupt(f)));
      unsubscribe();
      unmount();
      overlay.remove();
      stageEl.remove();
      stage.release();
    },
  };
};

const frameMissing = (): Frame => raise(flowError([invalid(["run", "frames"], "MissingField", { about: "configuration" })]));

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
 */
// RETURN_TYPE: React component contract preserves ReactNode.
export function StoryPlayer<Names extends string>(
  props: ({ readonly presentation: Presentation<Names> } | { readonly run: StoryRun<Names> }) & {
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React's children are optional
    readonly children?: ReactNode;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- reports are optional
    readonly onReport?: (report: PlaybackReport) => void;
  },
): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const onReport = useRef(props.onReport);
  const [shown, setShown] = useState(Option.none<{ readonly surface: Surface; readonly key: number }>());
  const given = "presentation" in props ? props.presentation : { run: props.run };

  onReport.current = props.onReport;

  useEffect(() => {
    const el = root.current;

    if (el === null) return undefined;

    let mounts = 0;

    const { stop } = play(given, {
      root: el,
      mount: (surface) => {
        mounts += 1;
        setShown(Option.some({ surface, key: mounts }));

        return () => setShown(Option.none());
      },
      onReport: (r) => onReport.current?.(r),
    });

    return stop;
  }, ["presentation" in props ? props.presentation : props.run]);

  return createElement(
    "div",
    { ref: root },
    Option.match(shown, {
      onNone: () => null,
      onSome: ({ surface, key }) => createElement(FlowProvider, { key, surface }, props.children),
    }),
  );
}
