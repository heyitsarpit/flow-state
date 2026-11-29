import { defect } from "../../core/defect.ts";
import { door } from "../../entry.ts";
import type { AnyDefinition } from "../../definition.ts";
import type { Frame } from "./run.ts";
import type { Tab } from "./steps.ts";

/**
 * What `StoryFrame` renders: one frame of a run, and the tab whose cut it shows.
 */
export type StoryFrameProps<Ds extends AnyDefinition = AnyDefinition> = {
  readonly frame: Frame<Ds>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: the default tab unless given
  readonly tab?: Tab;
};

/**
 * Renders an app's real components from one frame of a run, starting nothing.
 *
 * **When to use**
 *
 * To show what a Story's run looked like at a frame: in a component test, a story book or a player.
 *
 * **Details**
 *
 * Actors the frame holds read their snapshot there; an ensuring hook for one it lacks returns the
 * pre-attach snapshot and is reported as a gap; `useNow` reads the frame's time; a click sends
 * nothing. It supplies the Flow context, so the app renders below no FlowProvider.
 */
// RETURN_TYPE: never until it renders; the build gives it React's node type.
export const StoryFrame = door<<Ds extends AnyDefinition>(props: StoryFrameProps<Ds>) => never>(
  "StoryFrame",
  (props: StoryFrameProps) => defect(`StoryFrame of step ${String(props.frame.step)} is not built`),
);
