import { type Duration, Option, Predicate } from "effect";
import { defect } from "../../core/defect.ts";
import { Evidence } from "../../core/evidence.ts";
import { sameValue } from "../../core/same.ts";
import type { Machine } from "../../definition.ts";
import { TraceRecord } from "../trace-record.ts";
import { type Connection, type Origin, Sends } from "../surface.ts";
import type { Cut, Frame, StoryRun } from "./run.ts";
import { type Step, StepData } from "./steps.ts";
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
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- a step before the Story's first checkpoint has none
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
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an element with no accessible name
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
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: the least time the scene's frame stays shown in autoplay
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

/**
 * The checkpoint names among a Story's steps, nested scopes included.
 */
// RETURN_TYPE: a recursive walk states its result.
export const checkpointNames = (steps: ReadonlyArray<Step>): ReadonlyArray<string> =>
  steps.flatMap((step) =>
    StepData.$match(step, {
      checkpoint: ({ name }) => [name],
      together: (s) => checkpointNames(s.steps),
      openTab: (s) => checkpointNames(s.steps),
      inTab: (s) => checkpointNames(s.steps),
      ensure: () => [],
      create: () => [],
      props: () => [],
      detach: () => [],
      send: () => [],
      dispose: () => [],
      disposeRuntime: () => [],
      world: () => [],
      advance: () => [],
      advanceTo: () => [],
      advanceNext: () => [],
      setContext: () => [],
      reload: () => [],
      closeTab: () => [],
      hide: () => [],
      show: () => [],
      freeze: () => [],
      resume: () => [],
      dehydrate: () => [],
      hydrate: () => [],
      emits: () => [],
      render: () => [],
    }),
  );

// One send step of a run: its index, its actor and its event.
type SendStep = {
  readonly index: number;
  readonly actor: readonly [string, string];
  readonly event: Tagged;
};

const sendsOf = (steps: ReadonlyArray<Step>) =>
  steps.flatMap((step, index) =>
    StepData.$is("send")(step)
      ? [{ index, actor: [step.actor.machine, step.actor.name] as const, event: step.event }]
      : [],
  );

const checkpointsOf = (steps: ReadonlyArray<Step>) =>
  steps.flatMap((step, index) =>
    StepData.$is("checkpoint")(step) ? [{ name: step.name, index }] : [],
  );

// An app Story's checkpoint is a cut; a machine Story's is its subject's snapshot.
// FLOW_STATE_ALLOW_UNKNOWN: a checkpoint of either kind of Story.
const isCut = (value: unknown): value is Cut =>
  Predicate.hasProperty(value, "read") &&
  Predicate.isFunction(value.read) &&
  Predicate.hasProperty(value, "inspection") &&
  Predicate.hasProperty(value, "now");

// A checkpoint's cut as a frame of its step, in the tab of the run's first frame.
// RETURN_TYPE: the Frame contract a frame Surface shows.
const frameOfCut = (cut: Cut, step: number, first: Frame): Frame => ({
  step,
  tab: first.tab,
  now: cut.now,
  cause: 0,
  inspection: cut.inspection,
  read: (ref) => cut.read(ref),
});

/**
 * What the player reads of a recorded run, once (S10): its frames, where each scene starts, the
 * send each frame leads to, the checkpoint before a step, and a step's denial reasons.
 */
export const recordingOf = (
  run: StoryRun<string, Machine["definition"], unknown>,
  scenes: ReadonlyArray<Scene<string>>,
) => {
  const steps: ReadonlyArray<Step> = run.steps;
  const checkpoints = checkpointsOf(steps);
  const [opening] = run.frames;

  if (opening === undefined) return defect("a recorded run with no frame to show");

  // A scene whose checkpoint comes before the run's first publication shows the checkpoint's
  // recorded cut: the state the Story held there, which no frame shows.
  const early = checkpoints.flatMap((c) => {
    const cut = run.checkpoints[c.name];

    return c.index < opening.step && isCut(cut) && scenes.some((s) => s.at === c.name)
      ? [frameOfCut(cut, c.index, opening)]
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

  const sends = sendsOf(steps);

  const nextSend = (frame: number) => {
    const from = frames[frame]?.step ?? -1;
    const until = frames[frame + 1]?.step ?? Number.POSITIVE_INFINITY;

    return Option.fromUndefinedOr(sends.find((s) => s.index > from && s.index <= until));
  };

  const checkpointBefore = (index: number) =>
    Option.fromUndefinedOr(checkpoints.findLast((c) => c.index < index)?.name);

  const deniedAt = (index: number, tag: string) => {
    const reasons = run.trace.events.flatMap((e) =>
      e.step === index &&
      TraceRecord.$is("Runtime")(e.record) &&
      Evidence.$is("Denied")(e.record.evidence) &&
      e.record.evidence.event === tag
        ? e.record.evidence.reasons
        : [],
    );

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

/**
 * A recorded run as the player reads it.
 */
export type Recording = ReturnType<typeof recordingOf>;

// RETURN_TYPE: the causes GapCause names, not every string.
const causeOf = (el: Element): Option.Option<GapCause> => {
  if (!el.isConnected) return Option.some("Detached");

  const shown = !("checkVisibility" in el) || el.checkVisibility({ visibilityProperty: true });

  if (el.closest("[hidden]") !== null || !shown) return Option.some("Hidden");

  if (el.closest("[inert]") !== null) return Option.some("Inert");

  const laidOut = el.ownerDocument.documentElement.getBoundingClientRect().width > 0;
  const box = el.getBoundingClientRect();

  return laidOut && box.width === 0 && box.height === 0 ? Option.some("ZeroBox") : Option.none();
};

/**
 * Whether a declared element is live for a player: connected, visible, not inert, with a box.
 */
export const isLive = (el: Element) => Option.isNone(causeOf(el));

const labelOf = (el: Element) => {
  const named = el.getAttribute("aria-label");
  const text = el.textContent.trim();

  return Option.orElse(Option.fromNullishOr(named), () =>
    text === "" ? Option.none() : Option.some(text),
  );
};

// The element a control's enabled state is read from: a form's submitter, else the element.
const judgedOf = (el: Element) =>
  el.tagName === "FORM"
    ? (el.querySelector("button[type=submit], input[type=submit], button:not([type])") ?? el)
    : el;

// An inert control is no live control, so it is a gap (`Inert`), never judged here.
const disabledOf = (el: Element) =>
  el.matches(":disabled") || el.getAttribute("aria-disabled") === "true";

/**
 * Whether two Connection or step actors are the same identity.
 */
export const sameActor = (a: readonly [string, string], b: readonly [string, string]) =>
  a[0] === b[0] && a[1] === b[1];

/**
 * A step's judged control: its report, whether autoplay must stop there, and whether it is a gap
 * the player may still wait out.
 */
export type Judged = {
  readonly report: PlaybackReport;
  readonly blocked: boolean;
  readonly gap: boolean;
};

const fixedOf = (c: Connection) =>
  Sends.$is("Fixed")(c.sends) ? Option.some(c.sends.event) : Option.none();

const builtTagOf = (c: Connection) =>
  Sends.$is("Built")(c.sends) ? Option.some(c.sends.tag) : Option.none();

const callbackTagsOf = (c: Connection) => (Sends.$is("Callback")(c.sends) ? c.sends.tags : []);

/**
 * The step's controls by tier (R11): an equal fixed event, a built one of its tag, a fixed one of
 * its tag.
 */
export const tiersOf = (connections: ReadonlyArray<Connection>, step: SendStep) => {
  const own = connections.filter((c) => sameActor(c.actor, step.actor));
  const tag = step.event._tag;

  return {
    own,
    tiers: [
      own.filter((c) => Option.exists(fixedOf(c), (e) => sameValue(e, step.event))),
      own.filter((c) => Option.exists(builtTagOf(c), (t) => t === tag)),
      own.filter((c) => Option.exists(fixedOf(c), (e) => e._tag === tag)),
    ],
  };
};

// RETURN_TYPE: the Judged contract the player reads.
const unfound = (
  base: Omit<PlaybackReport, "codes">,
  own: ReadonlyArray<Connection>,
  tiers: ReadonlyArray<ReadonlyArray<Connection>>,
): Judged => {
  if (own.some((c) => callbackTagsOf(c).includes(base.expected._tag)))
    return { report: { ...base, codes: ["SentByCallback"] }, blocked: false, gap: false };

  const causes = tiers
    .flat()
    .flatMap((c) => (c.target === null ? [] : Option.toArray(causeOf(c.target))));

  return {
    report: { ...base, codes: ["Gap"], cause: causes[0] ?? "NotRendered" },
    blocked: true,
    gap: true,
  };
};

const codesOf = (ambiguous: boolean, differs: boolean, denied: boolean, mismatch: boolean) => {
  const codes: Array<PlaybackCode> = [ambiguous ? "ControlAmbiguous" : "ControlFound"];

  if (differs) codes.push("PayloadDiffers");
  codes.push(denied ? "Denied" : "Allowed");

  if (mismatch) codes.push("Mismatch");

  return codes;
};

/**
 * R11 and R12: the step's live controls among the Connections, the best tier, and how the
 * element's enabled state agrees with the machine's recorded outcome.
 */
export const judge = (
  recording: Recording,
  connections: ReadonlyArray<Connection>,
  step: SendStep,
) => {
  const { own, tiers } = tiersOf(connections, step);
  const live = tiers.map((tier) => tier.filter((c) => c.target !== null && isLive(c.target)));
  const at = live.findIndex((tier) => tier.length > 0);
  const denied = recording.deniedAt(step.index, step.event._tag);

  const base = {
    story: recording.story,
    step: step.index,
    checkpoint: Option.getOrNull(recording.checkpointBefore(step.index)),
    expected: step.event,
    ...Option.match(denied, { onNone: () => ({}), onSome: (reasons) => ({ reasons }) }),
  };

  const matches = live[at] ?? [];
  const [found] = matches;

  if (found === undefined || found.target === null) return unfound(base, own, tiers);

  const disabled = disabledOf(judgedOf(found.target));
  const mismatch = Option.isSome(denied) ? !disabled : disabled;
  const label = Option.getOrNull(labelOf(found.target));

  const judged: Judged = {
    report: {
      ...base,
      codes: codesOf(matches.length > 1, at === 2, Option.isSome(denied), mismatch),
      control: { source: found.source, name: found.name, label },
    },
    blocked: matches.length > 1,
    gap: false,
  };

  return judged;
};

/**
 * The live elements of a step's best matching tier: what the spotlight and the ghost press show.
 */
export const targetsOf = (connections: ReadonlyArray<Connection>, step: SendStep) => {
  const live = tiersOf(connections, step).tiers.map((tier) =>
    tier.flatMap((c) => (c.target !== null && isLive(c.target) ? [c.target] : [])),
  );

  return live.find((tier) => tier.length > 0) ?? [];
};
