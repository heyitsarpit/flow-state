/* oxlint-disable lint-bomb/no-optional-domain-properties, lint-bomb/no-nullish-function-contracts, lint-bomb/no-unknown -- the Plan's proposed signatures as written (optional options, nullable actors, a source-typed target); the build judges each */
import type { Actor, ActorRef, Runtime } from "../../../src/index.ts";
import { loose } from "../../../src/test/loose.ts";

// The root route's proposed words for the UI bridge (Presentation R1-R6), typed as the Plan writes
// them and not built: every call throws `NotBuilt`. The build replaces these imports with the
// route's own and deletes this file.

/**
 * Thrown by every proposed word until it is built.
 */
export class NotBuilt extends Error {
  constructor(readonly word: string) {
    super(`${word} is not built`);
  }
}

/**
 * A value of the proposed type whose every call and member read throws `NotBuilt`.
 */
export const notBuilt = (word: string) =>
  loose(
    new Proxy(() => undefined, {
      apply: () => {
        throw new NotBuilt(word);
      },
      get: (_, key) => {
        throw new NotBuilt(`${word}.${String(key)}`);
      },
    }),
  );

type Tagged = { readonly _tag: string };

/**
 * The events an actor handle accepts.
 */
export type EventOfActor<A extends Actor> = Parameters<A["send"]>[0];

/**
 * An event's fields without its tag.
 */
export type FieldsOf<Ev extends Tagged> = Omit<Ev, "_tag">;

/**
 * A built event: an event constructor's existing `.from(map)` mapping, whose tag is known at
 * registration and whose map reads the prop's own event. Distributes over the actor's events, so a
 * mapping of another event fails.
 */
export type Built<Ev extends Tagged, E> = Ev extends Tagged
  ? {
      readonly ending: { readonly event: Ev["_tag"] };
      readonly "~maps"?: (value: E, context: never) => FieldsOf<Ev>;
    }
  : never;

/**
 * One row value: a fixed event, a built one, or `{ send, also }`.
 */
export type Row<Ev extends Tagged, E> = Ev | Built<Ev, E> | Kept<Ev, E>;

/**
 * The per-prop `{ send, also }` form: what Flow sends, and the user's own code for the prop, run first.
 */
export type Kept<Ev extends Tagged, E> =
  | {
      readonly send: Ev | Built<Ev, E>;
      readonly also?: (e: E) => void;
    }
  | { readonly also: (e: E) => void };

/**
 * Where a send through `handle` came from (Presentation R5).
 */
export type Origin = {
  readonly via: "prop" | "callback";
  readonly source: string;
  readonly name: string;
  readonly reason?: string;
  readonly input: "mouse" | "touch" | "pen" | "keyboard" | "virtual" | "programmatic";
  readonly trusted: boolean;
};

/**
 * What a UI reads actors from: a live Runtime's, or a frame's (Presentation R7).
 */
export type Surface = {
  readonly ensure: <D extends Parameters<Runtime["ensureActor"]>[0]>(
    ref: D,
  ) => { readonly actor: ActorOfRef<D>; readonly release: () => void };
};

type ActorOfRef<R> = R extends ActorRef<infer D> ? Actor<D> : never;

/**
 * A live Runtime's Surface (proposed name).
 */
export const surfaceOf: (runtime: Runtime) => Surface = notBuilt("surfaceOf");

type DomEl<K> = K extends "input" | "change"
  ? HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  : K extends "submit" | "reset"
    ? HTMLFormElement
    : HTMLElement;

type DomArg<K extends keyof HTMLElementEventMap, El> = HTMLElementEventMap[K] & {
  readonly currentTarget: [El] extends [never] ? DomEl<K> : El;
};

type DomRows<Ev extends Tagged, El> = {
  readonly [K in keyof HTMLElementEventMap]?: Row<Ev, DomArg<K, El>>;
};

type DomUser<El> = {
  readonly [K in keyof HTMLElementEventMap]?: (e: DomArg<K, El>) => void;
};

/**
 * What `connect` takes: a DOM declaration, typed by its element.
 */
export type Connectable<El extends Element> = { readonly "~connectable": (el: El) => void };

type DomHandle = {
  <A extends Actor>(
    actor: A | null,
    rows: DomRows<EventOfActor<A>, never>,
    userProps?: DomUser<never> | Connectable<HTMLElement>,
  ): Connectable<HTMLElement>;
  readonly declare: <A extends Actor>(
    actor: A | null,
    event: EventOfActor<A>,
    userProps?: Connectable<HTMLElement>,
  ) => Connectable<HTMLElement>;
  readonly callback: <
    A extends Actor,
    Args extends ReadonlyArray<unknown>,
    const Sends extends ReadonlyArray<(...payload: never) => EventOfActor<A>>,
  >(
    actor: A | null,
    build: (...args: Args) => ReturnType<Sends[number]> | null,
    options: { readonly sends: Sends; readonly name?: string },
  ) => (...args: Args) => void;
  readonly skip: (e: Event) => void;
  readonly presenting: (e: Event) => boolean;
};

/**
 * The DOM `handle` on the root route.
 */
export const handle: DomHandle = notBuilt("handle");

type Connect = {
  <El extends Element>(el: El, declared: Connectable<El>): () => void;
  readonly all: (...disconnects: ReadonlyArray<() => void>) => () => void;
};

/**
 * Connects a DOM declaration to its element; returns the disconnect.
 */
export const connect: Connect = notBuilt("connect");
