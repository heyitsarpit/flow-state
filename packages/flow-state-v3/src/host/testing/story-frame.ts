import { createElement, type ReactNode, useEffect, useMemo } from "react";
import type { AnyDefinition } from "../../definition.ts";
import { FlowProvider } from "../../react/index.ts";
import { door } from "../../entry.ts";
import { stageOf } from "./frame-surface.ts";
import type { Frame } from "./run.ts";
import type { Tab } from "./steps.ts";

/**
 * What `StoryFrame` renders: one frame of a run, the tab whose cut it shows, and the app's own
 * components.
 */
export type StoryFrameProps<Ds extends AnyDefinition = AnyDefinition> = {
  readonly frame: Frame<Ds>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's public word: the default tab unless given
  readonly tab?: Tab;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React's children are optional
  readonly children?: ReactNode;
};

// RETURN_TYPE: React component contract preserves ReactNode.
function FrameOf<Ds extends AnyDefinition>(props: StoryFrameProps<Ds>): ReactNode {
  const stage = useMemo(
    () => stageOf(props.frame, { presenting: false, firing: () => true }),
    [props.frame],
  );

  useEffect(() => stage.release, [stage]);

  return createElement(FlowProvider, { surface: stage.surface }, props.children);
}

/**
 * Renders an app's real components from one frame of a run, starting nothing.
 *
 * **When to use**
 *
 * To show what a Story's run looked like at a frame: in a component test, a story book or a player.
 *
 * **Details**
 *
 * It is `FlowProvider` over a frame Surface (`frameSurface`): actors the frame holds read their
 * snapshot there; an ensuring hook for one it lacks returns the pre-attach snapshot and is a gap;
 * a lookup the frame lacks returns null; `useNow` reads the frame's time; a click sends nothing.
 */
export const StoryFrame = door<typeof FrameOf>("StoryFrame", FrameOf);
