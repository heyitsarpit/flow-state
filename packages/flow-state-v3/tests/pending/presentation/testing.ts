/* oxlint-disable lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts, lint-bomb/no-unknown -- the Plan's proposed signatures as written (optional options, nullable actors, a source-typed target); the build judges each */
import type * as React from "react";
import type { Duration } from "effect";
import type { Frame, Scripted, StoryRun, Tab } from "../../../src/host/testing/index.ts";
import type { Machine } from "../../../src/index.ts";
import { notBuilt, type Origin, type Surface } from "./root.ts";

// The testing route's proposed words for presentation (Presentation R7, R9-R14), typed as the Plan
// writes them and not built. The build replaces these imports with the route's own.

type Tagged = { readonly _tag: string };

/**
 * One declared control: who declared it, on what, and what it sends.
 */
export type Connection = {
  readonly actor: ReadonlyArray<unknown>;
  readonly source: string;
  readonly name: string;
  readonly target: unknown;
  readonly sends:
    | { readonly _tag: "Fixed"; readonly event: Tagged }
    | { readonly _tag: "Built"; readonly tag: string }
    | { readonly _tag: "Callback"; readonly tags: ReadonlyArray<string> };
};

/**
 * One gesture's send through a declaration, inert under a frame Surface.
 */
export type Fired = {
  readonly actor: ReadonlyArray<unknown>;
  readonly connection: Connection | null;
  readonly event: Tagged | null;
  readonly origin: Origin;
};

/**
 * What a presentation reads from a Surface while it is observed.
 */
export type Observed = {
  readonly connections: () => ReadonlyArray<Connection>;
  readonly subscribe: (listener: (record: Connection | Fired) => void) => () => void;
};

/**
 * Observes a Surface's declarations and firings.
 */
export const observe: (surface: Surface) => Observed = notBuilt("observe");

/**
 * A frame's Surface: its actors read the frame's snapshots and sends are inert (proposed name).
 */
export const frameSurface: (frame: Frame, options?: { readonly tab?: Tab }) => Surface =
  notBuilt("frameSurface");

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
  | "UnlistedCallbackEvent"
  | "BuilderThrew"
  | "SentDuringPlayback";

/**
 * One step's report, joined to the trace by its step position.
 */
export type PlaybackReport = {
  readonly story: string;
  readonly step: number;
  readonly checkpoint: string | null;
  readonly codes: ReadonlyArray<PlaybackCode>;
  readonly cause?: "MissingActor" | "NotRendered" | "Hidden" | "Detached" | "Inert" | "ZeroBox";
  readonly expected: Tagged;
  readonly actual?: Tagged;
  readonly reasons?: ReadonlyArray<string>;
  readonly control?: {
    readonly source: string;
    readonly name: string;
    readonly label: string | null;
  };
};

/**
 * One scene: a checkpoint of the presented Story, with what the player shows from it.
 */
export type Scene<Names extends string> = {
  readonly at: Names;
  readonly caption?: string;
  readonly hold?: Duration.Input;
  readonly route?: string;
};

/**
 * How fast a presentation plays.
 */
export type Pacing = {
  readonly speed?: number;
  readonly maxWait?: Duration.Input;
  readonly minDwell?: Duration.Input;
};

/**
 * One Story's presentation.
 */
export type Presentation<Names extends string> = {
  readonly story: Scripted<Names, Machine["definition"], unknown>;
  readonly scenes: ReadonlyArray<Scene<Names>>;
  readonly pacing: Pacing;
};

/**
 * Describes how to present one app or machine Story; scenes name its checkpoints.
 */
export const definePresentation: <Names extends string>(
  story: Scripted<Names, Machine["definition"], unknown>,
  options: { readonly scenes: ReadonlyArray<Scene<NoInfer<Names>>>; readonly pacing?: Pacing },
) => Presentation<Names> = notBuilt("definePresentation");

/**
 * Where a played presentation stands.
 */
export type Position = {
  readonly frame: number;
  readonly step: number;
  readonly scene: string | null;
  readonly mode: "autoplay" | "interactive" | "paused";
};

/**
 * The plain DOM player's controls.
 */
export type Playing = {
  readonly ready: Promise<void>;
  readonly stop: () => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly seek: (to: { readonly frame: number } | { readonly scene: string }) => void;
  readonly next: () => void;
  readonly previous: () => void;
  readonly position: () => Position;
  readonly reports: () => ReadonlyArray<PlaybackReport>;
};

/**
 * Plays a presentation over the user's UI mounted under a frame Surface.
 */
export const play: <Names extends string>(
  presentation: Presentation<Names> | { readonly run: StoryRun<Names> },
  options: {
    readonly root: HTMLElement;
    readonly mount: (surface: Surface, el: HTMLElement) => () => void;
    readonly mode?: "autoplay" | "interactive";
  },
) => Playing = notBuilt("play");

/**
 * The React player: the plain DOM player around a React tree.
 */
export const StoryPlayer: <Names extends string>(
  props: ({ readonly presentation: Presentation<Names> } | { readonly run: StoryRun<Names> }) & {
    readonly children?: React.ReactNode;
    readonly onPlaying?: (playing: Playing) => void;
  },
) => React.ReactNode = notBuilt("StoryPlayer");
