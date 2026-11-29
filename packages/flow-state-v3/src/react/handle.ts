import { Option, Predicate } from "effect";
import { door, entry } from "../entry.ts";
import type * as React from "react";
import { useLayoutEffect, useMemo, useRef } from "react";
import type { Actor } from "../host/actor-handle.ts";
import {
  callbackConnection,
  connectionsOf,
  coreFor,
  handlerOf,
  type Declared,
  makeCallback,
  presenting,
  rowPlan,
  runGesture,
  skip,
} from "../host/bridge.ts";
import type { Row } from "../host/handle-rows.ts";
import { attach, detach, holdCallback, Sends, type SurfaceCore } from "../host/surface.ts";

type Handlers<El extends Element> = Omit<
  React.DOMAttributes<El>,
  "children" | "dangerouslySetInnerHTML"
>;

type Prop = keyof Handlers<Element>;

type ArgOf<H> = H extends (e: infer E) => void ? E : never;

type DefaultEl<P> = P extends "onChange" | "onChangeCapture" | "onInput" | "onInputCapture"
  ? HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  : P extends "onSubmit" | "onSubmitCapture" | "onReset" | "onResetCapture"
    ? HTMLFormElement
    : HTMLElement;

/**
 * `handle`'s rows: one per React DOM handler prop, each one of the actor's events, a built one
 * whose map reads the prop's own event, or `{ send, also }`.
 */
export type Rows<Ev extends { readonly _tag: string }> = {
  readonly [P in Prop]?: Row<Ev, ArgOf<NonNullable<Handlers<DefaultEl<P>>[P]>>>;
};

/**
 * The events an actor handle accepts.
 */
export type EventOfActor<A extends Actor> = Parameters<A["send"]>[0];

/**
 * What a `handle` spread carries: the handlers for its rows and the user's, and the ref the user
 * never writes.
 */
export type Spread<El extends Element = HTMLElement> = Partial<Handlers<El>> & {
  readonly ref: React.RefCallback<El>;
};

/**
 * The user's own props a spread merges: handlers, a ref, or another spread.
 */
export type UserProps<El extends Element = HTMLElement> = Partial<Handlers<El>> & {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the user's ref is optional
  readonly ref?: React.Ref<El>;
};

// The user's ref, a function or an object, given the element too.
// oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- React gives a ref null at detach
const setRef = (ref: React.Ref<HTMLElement> | undefined, el: HTMLElement | null) => {
  if (Predicate.isFunction(ref)) ref(el);
  else if (Predicate.isObject(ref)) Object.assign(ref, { current: el });
};

// FLOW_STATE_ALLOW_UNKNOWN: a gesture's currentTarget, an element of any window.
const isElement = (value: unknown): value is Element =>
  Predicate.hasProperty(value, "nodeType") && value.nodeType === 1;

// RETURN_TYPE: the spread React receives.
const spreadOf = (
  core: SurfaceCore,
  actor: Actor,
  declared: ReadonlyArray<Declared>,
  user: UserProps,
): Spread => {
  const handlers = Object.fromEntries(
    declared
      .filter((d) => d.listen && (Option.isSome(d.plan.sends) || Option.isSome(d.plan.also)))
      .map((d) => [
        d.name,
        (e: React.SyntheticEvent) => {
          const target = isElement(e.currentTarget) ? e.currentTarget : null;

          runGesture(core, actor, "react", d, target, e);
        },
      ]),
  );

  const names = declared.map((d) => d.name);
  let held = Option.none<HTMLElement>();

  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- React gives a ref null at detach
  const ref = (el: HTMLElement | null) => {
    setRef(user.ref, el);

    if (el !== null) {
      held = Option.some(el);
      attach(core, el, connectionsOf(actor, "react", el, declared));

      return;
    }

    Option.map(held, (was) => detach(core, was, names));
    held = Option.none();
  };

  return { ...user, ...handlers, ref };
};

// RETURN_TYPE: the callback keeps the library's own signature.
const useHeldCallback = <
  A extends Actor,
  Args extends ReadonlyArray<unknown>,
  const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
>(
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor sends nothing
  actor: A | null,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: null sends nothing
  build: (...args: Args) => ReturnType<Sends[number]> | null,
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: the name defaults to "callback"
  options: { readonly sends: Sends; readonly name?: string },
): ((...args: Args) => void) => {
  const latest = useRef(build);
  const name = Option.fromUndefinedOr(options.name);

  const declared =
    actor === null
      ? Option.none()
      : Option.some(callbackConnection(actor, "react", { sends: options.sends, name }));

  // The Connection's identity across renders: its actor, name and listed events.
  const key = Option.match(declared, {
    onNone: () => "",
    onSome: (c) =>
      [...c.actor, c.name, ...(Sends.$is("Callback")(c.sends) ? c.sends.tags : [])].join("\u0000"),
  });

  useLayoutEffect(() => {
    latest.current = build;
  });

  useLayoutEffect(
    () =>
      actor === null
        ? undefined
        : Option.match(declared, {
            onNone: () => undefined,
            onSome: (c) => holdCallback(coreFor(actor), c),
          }),
    [actor, key],
  );

  return useMemo(
    () =>
      actor === null
        ? () => undefined
        : makeCallback(actor, "react", (...args: Args) => latest.current(...args), {
            sends: options.sends,
            name,
            declares: false,
          }),
    [actor, key],
  );
};

/* oxlint-disable lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor returns the user's props, which are optional */
// RETURN_TYPE: the Spread contract React receives; with no actor, the user's props as given.
function reactHandle<A extends Actor>(
  actor: A | null,
  rows: Rows<EventOfActor<A>>,
  userProps?: UserProps,
): Spread;
// RETURN_TYPE: the implementation's result, the user's props when nothing is declared.
function reactHandle<A extends Actor>(
  actor: A | null,
  rows: Rows<EventOfActor<A>>,
  userProps?: UserProps,
): Spread | UserProps {
  const user: UserProps = userProps ?? {};

  if (actor === null) return user;

  // FLOW_STATE_ALLOW_UNKNOWN: rows by prop, each read by rowPlan.
  const given: Readonly<Record<string, unknown>> = rows;
  // FLOW_STATE_ALLOW_UNKNOWN: the user's props by name, handlers read by handlerOf.
  const own: Readonly<Record<string, unknown>> = user;

  const declared = Object.keys(given).map((name) => ({
    name,
    plan: rowPlan(given[name]),
    user: handlerOf(own[name]),
    listen: true,
  }));

  return spreadOf(coreFor(actor), actor, declared, user);
}

// RETURN_TYPE: the Spread contract React receives; with no actor, the user's props as given.
function declare<A extends Actor>(
  actor: A | null,
  event: EventOfActor<A>,
  userProps?: UserProps,
): Spread;
// RETURN_TYPE: the implementation's result, the user's props when nothing is declared.
function declare<A extends Actor>(
  actor: A | null,
  event: EventOfActor<A>,
  userProps?: UserProps,
): Spread | UserProps {
  const user: UserProps = userProps ?? {};

  if (actor === null) return user;

  const declared: ReadonlyArray<Declared> = [
    {
      name: "declare",
      plan: {
        sends: Option.some(Sends.Fixed({ event })),
        build: () => Option.none(),
        also: Option.none(),
      },
      user: Option.none(),
      listen: false,
    },
  ];

  return spreadOf(coreFor(actor), actor, declared, user);
}
/* oxlint-enable lint-bomb/no-nullish-function-contracts */

/**
 * Maps a component's own props to sends: each row's prop handler runs the user's handler from
 * `userProps`, then the row's `also`, then, unless one of them called `handle.skip(e)`, builds and
 * sends; the returned `ref` registers the element for a player.
 *
 * **When to use**
 *
 * On a DOM element or a component that spreads its props onto one: a submit, a field, a button.
 *
 * **Details**
 *
 * A row is a fixed event of the actor's own definition, a built one (`E.X.from((e) => fields)`),
 * which may return null to send nothing, or `{ send?, also? }`. The user's `ref` is merged, and a
 * nested spread passed as `userProps` keeps its handlers (they run first) and its ref.
 * `handle(null, …)` returns `userProps` unchanged.
 *
 * **Gotchas**
 *
 * - A builder that throws is a defect: the user's code has run, nothing is sent, and the error is
 *   rethrown.
 * - `e.preventDefault()` keeps only its browser meaning; call `handle.skip(e)` to send nothing.
 *
 * @example
 * ```tsx
 * <input value={query} {...handle(search, { onChange: Search.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })) })} />
 * ```
 */
export const handle = Object.assign(door<typeof reactHandle>("handle", reactHandle), {
  /**
   * Declares an element as the control of one of the actor's events, sending nothing: for an
   * element a library listens on itself, such as a menu trigger.
   */
  // RETURN_TYPE: the Spread contract React receives.
  declare: door<typeof declare>("handle.declare", declare),
  /**
   * A library callback that reports a send: `build` maps the library's arguments to one of the
   * events `sends` lists, or null to send nothing; the result has the callback's own signature.
   * An event outside `sends` is not sent.
   *
   * Gotcha: under a player, a callback is registered again by each render of a new frame. In a
   * component a presentation shows that may skip renders, use `handle.useCallback`, which holds
   * its Connection for the component's lifetime.
   */
  // RETURN_TYPE: the callback keeps the library's own signature.
  callback: entry(
    "handle.callback",
    <
      A extends Actor,
      Args extends ReadonlyArray<unknown>,
      const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
    >(
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor sends nothing
      actor: A | null,
      // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: null sends nothing
      build: (...args: Args) => ReturnType<Sends[number]> | null,
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: the name defaults to "callback"
      options: { readonly sends: Sends; readonly name?: string },
    ) => {
      if (actor === null) return () => undefined;

      return makeCallback(actor, "react", build, {
        sends: options.sends,
        name: Option.fromUndefinedOr(options.name),
        declares: true,
      });
    },
  ),
  /**
   * `handle.callback` as a hook: the callback's Connection is held for the component's lifetime,
   * registered at mount, kept while the component skips renders, and removed at unmount.
   *
   * **When to use**
   *
   * In a component a presentation shows that may skip renders (`memo`, an actor passed by prop):
   * the player still finds the step's library callback.
   *
   * **Details**
   *
   * Takes `handle.callback`'s arguments and returns a function with the callback's own signature,
   * stable while the actor, name and listed events stay the same; it calls the latest `build`.
   *
   * **Gotchas**
   *
   * - A hook: call it at a component's top level, never inside `.map` or a condition; use
   *   `handle.callback` there.
   *
   * @example
   * ```tsx
   * const onOpenChange = handle.useCallback(menu, (open: boolean) => (open ? null : RowMenu.E.Close({ itemId, reason: "escape-key" })), { sends: [RowMenu.E.Close] });
   * ```
   */
  useCallback: door<typeof useHeldCallback>("handle.useCallback", useHeldCallback),
  /**
   * Called from the user's handler or `also`: the row sends nothing for this gesture.
   */
  skip: entry("handle.skip", (e: React.SyntheticEvent | Event) => skip(e)),
  /**
   * Whether the gesture happens inside a player, where sends are inert: skip analytics and
   * navigation there.
   */
  presenting: entry("handle.presenting", (e: React.SyntheticEvent | Event) => presenting(e)),
});
