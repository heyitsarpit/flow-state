/* oxlint-disable lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts, lint-bomb/no-unknown -- the Plan's proposed signatures as written (optional options, nullable actors, a source-typed target); the build judges each */
import type * as React from "react";
import type { Actor } from "../../../src/index.ts";
import {
  FlowProvider as RealFlowProvider,
  type FlowProviderProps,
} from "../../../src/react/index.ts";
import { loose } from "../../../src/test/loose.ts";
import { type EventOfActor, notBuilt, type Row, type Surface } from "./root.ts";

// The react route's proposed words for the UI bridge (Presentation R1-R4, R8), typed as the Plan
// writes them and not built. The build replaces these imports with the route's own.

type Tagged = { readonly _tag: string };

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

type ElOf<P, El> = [El] extends [never] ? DefaultEl<P> : El;

type Rows<Ev extends Tagged, El> = {
  readonly [P in Prop]?: Row<Ev, ArgOf<NonNullable<Handlers<ElOf<P, El> & Element>[P]>>>;
};

/**
 * What a `handle` spread carries: the handlers for its rows, and the ref the user never writes.
 */
export type Spread<El extends Element> = Partial<Handlers<El>> & {
  readonly ref: React.RefCallback<El>;
};

/**
 * The user's own props a spread merges: handlers, a ref, or another spread.
 */
export type UserProps<El extends Element> = Partial<Handlers<El>> & {
  readonly ref?: React.Ref<El>;
};

type ReactHandle = {
  <A extends Actor>(
    actor: A | null,
    rows: Rows<EventOfActor<A>, never>,
    userProps?: UserProps<HTMLElement>,
  ): Spread<HTMLElement>;
  readonly declare: <A extends Actor>(
    actor: A | null,
    event: EventOfActor<A>,
    userProps?: UserProps<HTMLElement>,
  ) => Spread<HTMLElement>;
  readonly callback: <
    A extends Actor,
    Args extends ReadonlyArray<unknown>,
    const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
  >(
    actor: A | null,
    build: (...args: Args) => ReturnType<Sends[number]> | null,
    options: { readonly sends: Sends; readonly name?: string },
  ) => (...args: Args) => void;
  readonly skip: (e: React.SyntheticEvent | Event) => void;
  readonly presenting: (e: React.SyntheticEvent | Event) => boolean;
};

/**
 * The React `handle` on `flow-state/react`.
 */
export const handle: ReactHandle = notBuilt("handle");

/**
 * `FlowProvider` with the `surface` prop the Plan adds beside `setup` and `runtime`: the real
 * component, typed with the proposed prop.
 */
export const FlowProvider: (
  props: FlowProviderProps | { readonly surface: Surface; readonly children?: React.ReactNode },
) => React.ReactNode = loose(RealFlowProvider);
