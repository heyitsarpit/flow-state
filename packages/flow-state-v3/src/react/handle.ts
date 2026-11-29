import { Option, Predicate } from "effect";
import type * as React from "react";
import type { Actor } from "../host/actor-handle.ts";
import {
  connectionsOf,
  coreFor,
  type Declared,
  makeCallback,
  presenting,
  rowPlan,
  runGesture,
  skip,
} from "../host/bridge.ts";
import type { Row } from "../host/handle-rows.ts";
import { attach, detach, Sends, type SurfaceCore } from "../host/surface.ts";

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

// FLOW_STATE_ALLOW_UNKNOWN: a user handler or ref, as the props carry it.
const userOf = (value: unknown) =>
  Predicate.isFunction(value)
    ? Option.some((e: unknown) => {
        value(e);
      })
    : Option.none();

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

const reactHandle = <A extends Actor>(
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor returns the user's props
  actor: A | null,
  rows: Rows<EventOfActor<A>>,
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: the user's props are optional
  userProps?: UserProps,
): Spread => {
  const user: UserProps = userProps ?? {};

  // SAFETY: with no actor, the user's props pass through unchanged.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the Plan's word: handle(null, …) returns userProps as given
  if (actor === null) return user as Spread;

  const given: Readonly<Record<string, unknown>> = rows;
  const own: Readonly<Record<string, unknown>> = user;

  const declared = Object.keys(given).map((name) => ({
    name,
    plan: rowPlan(given[name]),
    user: userOf(own[name]),
    listen: true,
  }));

  return spreadOf(coreFor(actor), actor, declared, user);
};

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
export const handle = Object.assign(reactHandle, {
  /**
   * Declares an element as the control of one of the actor's events, sending nothing: for an
   * element a library listens on itself, such as a menu trigger.
   */
  declare: <A extends Actor>(
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: a null actor returns the user's props
    actor: A | null,
    event: EventOfActor<A>,
    // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- the Plan's word: the user's props are optional
    userProps?: UserProps,
  ): Spread => {
    const user: UserProps = userProps ?? {};

    // SAFETY: with no actor, the user's props pass through unchanged.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the Plan's word: handle(null, …) returns userProps as given
    if (actor === null) return user as Spread;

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
  },
  /**
   * A library callback that reports a send: `build` maps the library's arguments to one of the
   * events `sends` lists, or null to send nothing; the result has the callback's own signature.
   * An event outside `sends` is not sent.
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
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- the Plan's word: the name defaults to "callback"
    options: { readonly sends: Sends; readonly name?: string },
  ): ((...args: Args) => void) => {
    if (actor === null) return () => undefined;

    // SAFETY: the library calls it with the arguments its own signature types.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- erased to the bridge's arguments and restored here
    return makeCallback(actor, "react", build as never, {
      sends: options.sends,
      name: Option.fromUndefinedOr(options.name),
    }) as (...args: Args) => void;
  },
  /**
   * Called from the user's handler or `also`: the row sends nothing for this gesture.
   */
  skip: (e: React.SyntheticEvent | Event) => skip(e),
  /**
   * Whether the gesture happens inside a player, where sends are inert: skip analytics and
   * navigation there.
   */
  presenting: (e: React.SyntheticEvent | Event) => presenting(e),
});
