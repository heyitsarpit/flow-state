import { Option } from "effect";
import {
  createElement,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { flowError, raise } from "../error.ts";
import type { Hydration } from "../host/hydration-envelope.ts";
import { overlayOf, type Overlays } from "../host/react-overlay.ts";
import type { App } from "../index.ts";
import { OverlayContext, ProviderContext } from "./contexts.ts";
import { FrameContext } from "./frame.ts";

/**
 * Props of {@link Hydrate}: one request's payload, from `dehydrate` on the server, and the subtree
 * that shows it.
 */
export type HydrateProps<A extends App = App> = {
  readonly payload: Hydration<A>;
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React's children are optional
  readonly children?: ReactNode;
};

/**
 * Shows a server render's payload to its subtree, then hands it to the Runtime.
 *
 * **When to use**
 *
 * Around each client subtree a server component prepared, inside the {@link FlowProvider} of the
 * Runtime the payload fills; a layout and each streamed segment may each pass their own.
 *
 * **Details**
 *
 * In render the hooks beneath read the payload, nearest boundary first, so the first client render
 * matches the server's. At commit the payload applies as one store version, and each actor it
 * inserted is held until its first consumer attaches or the boundary unmounts.
 *
 * **Gotchas**
 *
 * - Outside a provider it throws `HydrateOutsideProvider`.
 */
// RETURN_TYPE: React component contract preserves ReactNode.
export function Hydrate<A extends App>(props: HydrateProps<A>): ReactNode {
  // A frame shows its recorded snapshots: a payload has nothing to add.
  if (useContext(FrameContext) !== null) return props.children;

  const entry = useContext(ProviderContext) ?? outsideProvider();
  const outer = useContext(OverlayContext);
  const overlay = overlayOf(props.payload);
  const [refused, setRefused] = useState(Option.none<typeof overlay>());

  // Every layout effect of a commit runs before any passive one, so the children's attaches in
  // this commit meet the applied payload.
  useLayoutEffect(() => {
    const { hydration } = entry.internals;

    if (hydration.hydrate(props.payload)) setRefused(Option.some(overlay));

    return Option.match(overlay.id, { onNone: () => () => undefined, onSome: hydration.hold });
  }, [entry, overlay]);

  const shown = useMemo<Overlays>(
    () => [{ overlay, refused: Option.exists(refused, (r) => r === overlay) }, ...outer],
    [overlay, refused, outer],
  );

  return createElement(OverlayContext.Provider, { value: shown }, props.children);
}

// RETURN_TYPE: never; a boundary outside a provider is a defect of the page's tree.
const outsideProvider = (): never =>
  raise(flowError([{ code: "HydrateOutsideProvider", path: ["Hydrate"], details: {} }]));
