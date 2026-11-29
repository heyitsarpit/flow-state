import { Option, Predicate } from "effect";
import type { Actor } from "./actor-handle.ts";
import {
  coreFor,
  connectionsOf,
  type Declared,
  makeCallback,
  presenting,
  type RowPlan,
  rowPlan,
  runGesture,
  skip,
} from "./bridge.ts";
import type { Row } from "./handle-rows.ts";
import { attach, detach, Sends } from "./surface.ts";

// FLOW_STATE_ALLOW_UNKNOWN: a DOM gesture, read for its marks.
type Gesture = unknown;

type Part = {
  readonly actor: Option.Option<Actor>;
  readonly declared: ReadonlyArray<Declared>;
};

declare const connectableMark: unique symbol;

/**
 * A DOM declaration `connect` listens on: `handle`'s or `handle.declare`'s result, typed by the
 * element it fits.
 */
export type Connectable<El extends Element = HTMLElement> = {
  readonly [connectableMark]: (el: El) => void;
};

const parts = new WeakMap<object, ReadonlyArray<Part>>();

const partsOf = (declared: object) => parts.get(declared) ?? [];

// RETURN_TYPE: a declaration is opaque to its caller.
const declaration = <El extends Element>(made: ReadonlyArray<Part>): Connectable<El> => {
  // SAFETY: the mark is a phantom; the parts live beside the object.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an opaque declaration carries its parts in a WeakMap
  const value = {} as Connectable<El>;
  parts.set(value, made);

  return value;
};

type DomEl<K> = K extends "input" | "change"
  ? HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  : K extends "submit" | "reset"
    ? HTMLFormElement
    : HTMLElement;

/**
 * The event a DOM row or handler takes: the DOM event of its name, with its element's type as
 * `currentTarget`.
 */
export type DomArg<K extends keyof HTMLElementEventMap> = HTMLElementEventMap[K] & {
  readonly currentTarget: DomEl<K>;
};

/**
 * DOM `handle`'s rows: one per DOM event name, each one of the actor's events, a built one, or
 * `{ send, also }`.
 */
export type DomRows<Ev extends { readonly _tag: string }> = {
  readonly [K in keyof HTMLElementEventMap]?: Row<Ev, DomArg<K>>;
};

type EventOfActor<A extends Actor> = Parameters<A["send"]>[0];

/**
 * The user's own DOM handlers a declaration runs first.
 */
export type DomUser = {
  readonly [K in keyof HTMLElementEventMap]?: (e: DomArg<K>) => void;
};

// FLOW_STATE_ALLOW_UNKNOWN: a user handler, called with the gesture.
const userOf = (value: unknown) =>
  Predicate.isFunction(value)
    ? Option.some((e: Gesture) => {
        value(e);
      })
    : Option.none();

const NONE: RowPlan = { sends: Option.none(), build: () => Option.none(), also: Option.none() };

const domParts = (
  rows: Readonly<Record<string, unknown>>,
  user: Readonly<Record<string, unknown>>,
) => {
  const names = [...new Set([...Object.keys(rows), ...Object.keys(user)])];

  return names.map((name) => ({
    name,
    plan: name in rows ? rowPlan(rows[name]) : NONE,
    user: userOf(user[name]),
    listen: true,
  }));
};

// FLOW_STATE_ALLOW_UNKNOWN: a nested declaration or a record of user handlers.
const isDeclaration = (value: unknown): value is object =>
  Predicate.isObject(value) && parts.has(value);

/**
 * The DOM `handle`: one declaration of the actor's sends for DOM event names, run after the user's
 * handlers; `null` declares nothing beyond `userProps`.
 */
// RETURN_TYPE: a declaration is opaque to its caller.
const domHandle = <A extends Actor>(
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor declares nothing
  actor: A | null,
  rows: DomRows<EventOfActor<A>>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: user handlers are optional
  userProps?: DomUser | Connectable,
): Connectable => {
  const nested = isDeclaration(userProps) ? partsOf(userProps) : [];
  const user = isDeclaration(userProps) || userProps === undefined ? {} : userProps;

  return declaration([
    ...nested,
    actor === null
      ? { actor: Option.none(), declared: domParts({}, user) }
      : { actor: Option.some(actor), declared: domParts(rows, user) },
  ]);
};

/**
 * The DOM `handle`, with its declare, callback, skip and presenting.
 */
export const handle = Object.assign(domHandle, {
  /**
   * Declares an element as the control of one of the actor's events, sending nothing: for an
   * element whose own code or a library sends.
   */
  declare: <A extends Actor>(
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor declares nothing
    actor: A | null,
    event: EventOfActor<A>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a nested declaration is optional
    userProps?: Connectable,
  ): Connectable => {
    const nested = isDeclaration(userProps) ? partsOf(userProps) : [];

    if (actor === null) return declaration(nested);

    return declaration([
      ...nested,
      {
        actor: Option.some(actor),
        declared: [
          {
            name: "declare",
            plan: { ...NONE, sends: Option.some(Sends.Fixed({ event })) },
            user: Option.none(),
            listen: false,
          },
        ],
      },
    ]);
  },
  /**
   * A library or the page's own code reporting a send: `build` maps its arguments to one of the
   * events listed in `sends`, or null to send nothing.
   */
  callback: <
    A extends Actor,
    Args extends ReadonlyArray<unknown>,
    const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
  >(
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor sends nothing
    actor: A | null,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: null sends nothing
    build: (...args: Args) => ReturnType<Sends[number]> | null,
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: the callback's name defaults to "callback"
    options: { readonly sends: Sends; readonly name?: string },
  ): ((...args: Args) => void) => {
    if (actor === null) return () => undefined;

    // SAFETY: the callback is called with the arguments its own signature types.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- erased to the bridge's arguments and restored here
    return makeCallback(actor, "dom", build as never, {
      sends: options.sends,
      name: Option.fromUndefinedOr(options.name),
    }) as (...args: Args) => void;
  },
  /**
   * Called from the user's handler: the row sends nothing for this gesture.
   */
  skip: (e: Event) => skip(e),
  /**
   * Whether the gesture happens inside a player, where sends are inert.
   */
  presenting: (e: Event) => presenting(e),
});

/**
 * Connects a DOM declaration to its element: listens for each declared event and registers its
 * Connections; returns the disconnect.
 */
export const connect = Object.assign(
  <El extends Element>(el: El, declared: Connectable<El>) => {
    const stops = partsOf(declared).map((part) =>
      Option.match(part.actor, {
        onNone: () => {
          const listeners = part.declared.map((d) => {
            const listener = (e: Event) => Option.map(d.user, (user) => user(e));
            el.addEventListener(d.name, listener);

            return () => el.removeEventListener(d.name, listener);
          });

          return () => {
            for (const stop of listeners) stop();
          };
        },
        onSome: (actor) => {
          const core = coreFor(actor);

          const listeners = part.declared
            .filter((d) => d.listen)
            .map((d) => {
              const listener = (e: Event) => runGesture(core, actor, "dom", d, el, e);
              el.addEventListener(d.name, listener);

              return () => el.removeEventListener(d.name, listener);
            });

          attach(core, el, connectionsOf(actor, "dom", el, part.declared));

          return () => {
            for (const stop of listeners) stop();
            detach(
              core,
              el,
              part.declared.map((d) => d.name),
            );
          };
        },
      }),
    );

    return () => {
      for (const stop of stops) stop();
    };
  },
  {
    /**
     * One disconnect for several.
     */
    all:
      (...disconnects: ReadonlyArray<() => void>) =>
      () => {
        for (const stop of disconnects) stop();
      },
  },
);
