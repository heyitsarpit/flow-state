import { Option, Predicate, Result, Schema } from "effect";
import type { Compiled } from "../core/compiled.ts";
import { positionKey } from "../core/persist.ts";
import { Staged } from "../core/hydrate-merge.ts";
import { type ActorId, emptyWorld } from "../core/world.ts";
import { Envelope, payloadIdOf } from "./hydration-envelope.ts";
import { outsideOf, type Snapshot, stagedSnapshot } from "./snapshot.ts";

/**
 * One payload as a boundary's render reads it: decoded once per payload object, with each actor's
 * view decoded once per reading machine. A payload that does not decode carries nothing.
 */
export type Overlay = {
  readonly id: Option.Option<string>;
  readonly capturedAt: Option.Option<number>;
  readonly actors: ReadonlyMap<string, string>;
  readonly views: Map<Compiled, Map<string, Option.Option<Snapshot>>>;
};

/**
 * A boundary's overlay as the hooks beneath it read it, nearest first: `refused` once the
 * boundary's commit found its payload refused, so the client reads its own data from then on.
 */
export type Overlays = ReadonlyArray<{ readonly overlay: Overlay; readonly refused: boolean }>;

const NOTHING: Overlay = {
  id: Option.none(),
  capturedAt: Option.none(),
  actors: new Map(),
  views: new Map(),
};

const overlays = new WeakMap<WeakKey, Overlay>();

const decode = Schema.decodeUnknownOption(Envelope);

/**
 * The overlay of a payload, the same object for the same payload object.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a payload is checked by its Schema before it is trusted.
export const overlayOf = (payload: unknown) => {
  if (!Predicate.isObject(payload)) return NOTHING;

  const known = overlays.get(payload);

  if (known !== undefined) return known;

  const made: Overlay = Option.match(decode(payload), {
    onNone: () => NOTHING,
    onSome: (envelope) => ({
      id: Result.getSuccess(payloadIdOf(envelope)),
      capturedAt: Option.some(envelope.capturedAt),
      actors: new Map(Object.entries(envelope.pieces.actors)),
      views: new Map(),
    }),
  });

  overlays.set(payload, made);

  return made;
};

// An actor's outside view in one overlay, decoded with the reader's machine as a staged piece is,
// over an empty World: none when the overlay does not carry it or its piece does not decode.
const viewIn = (overlay: Overlay, compiled: Compiled, actor: ActorId) => {
  const key = positionKey(actor);
  const text = overlay.actors.get(key);

  if (text === undefined) return Option.none<Snapshot>();

  const byKey = overlay.views.get(compiled) ?? new Map<string, Option.Option<Snapshot>>();
  overlay.views.set(compiled, byKey);
  const kept = byKey.get(key);

  if (kept !== undefined) return kept;

  const view = Option.map(
    stagedSnapshot(
      emptyWorld(false),
      new Map(),
      compiled,
      actor,
      Staged.Position({ text, capturedAt: 0 }),
    ),
    (inside) => outsideOf(compiled, inside),
  );

  byKey.set(key, view);

  return view;
};

// The nearest overlay carrying a view of `actor`, with that view.
const nearest = (shown: Overlays, compiled: Compiled, actor: ActorId) =>
  Option.firstSomeOf(
    shown.map(({ overlay, refused }) =>
      Option.map(viewIn(overlay, compiled, actor), (view) => ({ overlay, refused, view })),
    ),
  );

/**
 * The view React's server snapshot shows of `actor`: the nearest payload's that carries it.
 */
export const serverView = (shown: Overlays, compiled: Compiled, actor: ActorId) =>
  Option.map(nearest(shown, compiled, actor), (found) => found.view);

/**
 * The view the client shows of `actor` before its payload applies: the nearest payload's that
 * carries it, while that payload's id is not among the applied ones and its boundary found it
 * not refused; none once the Runtime's own data is what the client shows.
 */
export const clientView = (
  shown: Overlays,
  compiled: Compiled,
  actor: ActorId,
  applied: (id: string) => boolean,
) =>
  Option.map(
    Option.filter(
      nearest(shown, compiled, actor),
      ({ overlay, refused }) => !refused && Option.exists(overlay.id, (id) => !applied(id)),
    ),
    (found) => found.view,
  );

/**
 * The capture instant of the nearest payload that decodes: what `useNow` shows in a server render
 * and while the browser hydrates.
 */
export const capturedAtOf = (shown: Overlays) =>
  Option.firstSomeOf(shown.map(({ overlay }) => overlay.capturedAt));

/**
 * Calls `listener` once when the payload whose overlay the client shows for `actor` applies: a
 * hook whose actor did not change when it applied still reads the Runtime's data from then on.
 * Returns the stop.
 */
export const onApplied = (
  watch: (listener: () => void) => () => void,
  shown: Overlays,
  compiled: Compiled,
  actor: ActorId,
  applied: (id: string) => boolean,
  listener: () => void,
) =>
  Option.match(
    Option.flatMap(
      Option.filter(nearest(shown, compiled, actor), ({ refused }) => !refused),
      ({ overlay }) => Option.filter(overlay.id, (id) => !applied(id)),
    ),
    {
      onNone: () => () => undefined,
      onSome: (id) => {
        const stop = watch(() => {
          if (!applied(id)) return;

          stop();
          listener();
        });

        return stop;
      },
    },
  );
