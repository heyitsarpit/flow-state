// Runs what an example page exports, by what it is. The same file runs from source in `nub run test`
// and against the packed package in `nub run test:docs-packed`, so a page is proven the way a
// reader's copy would run.
//
//   Story            run to its end; no failed report, no refused or dropped send
//   App              built, booted with `ready`, disposed; an App whose machines need services is
//                    booted through the RuntimeSetup the page exports with their Layer
//   RuntimeSetup     constructed, booted with `ready`, disposed
//   Machine          booted in a tiny app with `ready`, unless an exported App already holds it or
//                    it needs services, which an exported RuntimeSetup then boots
//   Effect           run to success (a service key and a fake server are Effects too, and are not run)
//   React element    mounted in happy-dom, rendered without a thrown error or a logged one, then
//                    handed to the page's `interact<Name>(container)` function, which clicks and
//                    reads the rendered text and asserts; an element with no such function fails
//
// Every exported Definition must come with an exported Machine: nothing else compiles it. An
// exported function the runner cannot call is refused, so no page skips one silently: only a class
// (an error or a service) a Schema and an `interact<Name>` function may be one; a helper is not exported.
import { Context, Duration, Effect, Schema } from "effect";
import { app, runtimeSetup, RuntimeDefaults } from "flow-state";
import { isValidElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";

type AnyMachine = Parameters<typeof app>[0]["machines"][string];

type Bag = Readonly<Record<string, unknown>>;

const bag = (value: unknown): Bag | null =>
  typeof value === "object" && value !== null ? (value as Bag) : null;

const has = (value: unknown, key: string) => bag(value)?.[key] !== undefined;

const isStory = (value: unknown) =>
  Array.isArray(bag(value)?.["steps"]) && typeof bag(value)?.["run"] === "function";
const isMachine = (value: unknown) =>
  has(value, "definition") && typeof bag(bag(value)?.["definition"])?.["id"] === "string";
const isApp = (value: unknown) =>
  !isSetup(value) &&
  has(value, "machines") &&
  typeof bag(value)?.["id"] === "string" &&
  !has(value, "definition");
// Traits and subroutines carry `callbacks`; a Definition does not.
const isSetup = (value: unknown) => typeof bag(value)?.["construct"] === "function";
const isDefinition = (value: unknown) =>
  has(value, "E") &&
  has(value, "M") &&
  !has(value, "callbacks") &&
  typeof bag(value)?.["id"] === "string";

// A Story run's evidence a docs example must not show: a send nobody received, an event no state
// handles, an invalid input or key, an issue.
const BAD_EVIDENCE = [
  "SendTargetAbsent",
  "Unhandled",
  "InvalidInput",
  "InvalidUpdate",
  "InvalidKey",
  "Issue",
];

const machinesOf = (held: unknown): ReadonlyArray<unknown> =>
  Object.values(bag(bag(held)?.["machines"]) ?? {}).map((entry) =>
    has(entry, "machine") ? bag(entry)?.["machine"] : entry,
  );

const bootAndDispose = async (made: unknown) => {
  const runtime = (
    made as {
      construct: () => { ready: () => Effect.Effect<void>; dispose: () => Effect.Effect<void> };
    }
  ).construct();

  await Effect.runPromise(runtime.ready());
  await Effect.runPromise(runtime.dispose());
};

// Boots an App with no services; false when its machines need some, which a setup of the page
// boots instead.
const bootBare = async (made: ReturnType<typeof app>) => {
  try {
    await bootAndDispose(runtimeSetup({ app: made }));

    return true;
  } catch (error) {
    if (String(error).includes("needs the service")) return false;

    throw error;
  }
};

const runStory = async (name: string, story: unknown) => {
  const run = (await (story as { run: () => Promise<unknown> }).run()) as {
    reports: ReadonlyArray<unknown>;
    evidence: ReadonlyArray<{ _tag: string }>;
  };
  const bad = run.evidence
    .filter((evidence) => BAD_EVIDENCE.includes(evidence._tag))
    .map((evidence) => evidence._tag);

  if (run.reports.length > 0)
    throw new Error(`${name}: the Story run reported ${run.reports.length} failure(s)`);
  if (bad.length > 0)
    throw new Error(`${name}: the Story run shows ${[...new Set(bad)].join(", ")}`);
};

const DOM_GLOBALS = [
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLButtonElement",
  "Node",
  "Text",
  "Event",
  "MouseEvent",
  "KeyboardEvent",
  "MutationObserver",
];

// The function that drives an exported element: `screen` is driven by `interactScreen`.
const interactionOf = (name: string) => `interact${name.charAt(0).toUpperCase()}${name.slice(1)}`;

const isClass = (value: Function) => /^class\b/u.test(Function.prototype.toString.call(value));

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// Mounts an element in a fresh happy-dom window and unmounts it after the free grace, so the
// provider's Runtime is disposed before the next example.
const mount = async (
  name: string,
  element: React.ReactElement,
  interact: (container: Element) => Promise<void>,
) => {
  const window = new Window({ url: "https://docs.example/" });
  const globals: Record<string, unknown> = {
    window,
    document: window.document,
    navigator: window.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
  };

  for (const key of DOM_GLOBALS) globals[key] = (window as unknown as Bag)[key];

  const before = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  const logged: Array<string> = [];
  const original = console.error;

  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  console.error = (...args: ReadonlyArray<unknown>) => void logged.push(args.map(String).join(" "));

  try {
    const container = window.document.createElement("div");
    window.document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(element);
    });
    await act(async () => {
      await pause(50);
    });

    if (container.innerHTML === "") throw new Error(`${name}: the element rendered nothing`);

    await interact(container as unknown as Element);

    await act(async () => {
      root.unmount();
      await pause(Duration.toMillis(RuntimeDefaults.freeGrace) + 50);
    });
  } finally {
    console.error = original;

    for (const [key, descriptor] of before) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, key);
      else Object.defineProperty(globalThis, key, descriptor);
    }

    await window.happyDOM.close();
  }

  if (logged.length > 0)
    throw new Error(`${name}: React logged an error: ${logged[0]?.slice(0, 300)}`);
};

/**
 * Proves one page's module; resolves to what it ran, one line each, and rejects on the first
 * failure.
 */
export const prove = async (page: string, exported: Bag): Promise<ReadonlyArray<string>> => {
  const ran: Array<string> = [];
  const values = Object.entries(exported);
  const apps = values.filter(([, value]) => isApp(value));
  const held = new Set(apps.flatMap(([, value]) => machinesOf(value)));
  const machines = values.filter(([, value]) => isMachine(value));
  const covered = new Set(machines.map(([, value]) => bag(bag(value)?.["definition"])?.["id"]));

  for (const [name, value] of values)
    if (isDefinition(value) && !covered.has(bag(value)?.["id"]))
      throw new Error(
        `${page}: ${name} is a Definition with no exported Machine, so nothing compiles it`,
      );

  for (const [name, value] of values)
    if (
      typeof value === "function" &&
      !isClass(value) &&
      !Schema.isSchema(value) &&
      !name.startsWith("interact")
    )
      throw new Error(
        `${page}: ${name} is an exported function the runner cannot prove: export a Story, a setup, an Effect or an element, and keep a helper unexported`,
      );

  for (const [name, value] of values) {
    try {
      if (isStory(value)) {
        await runStory(name, value);
        ran.push(`${name}: Story run`);
      } else if (isSetup(value)) {
        await bootAndDispose(value);
        ran.push(`${name}: Setup booted`);
      } else if (isApp(value)) {
        const booted = await bootBare(value as ReturnType<typeof app>);

        if (booted) ran.push(`${name}: App booted`);
        else if (!values.some(([, other]) => isSetup(other)))
          throw new Error(`needs services: export the runtimeSetup that provides them`);
      } else if (isMachine(value) && !held.has(value)) {
        const booted = await bootBare(
          app({ id: `docs-proof-${name}`, machines: { subject: value as AnyMachine } }),
        );

        if (booted) ran.push(`${name}: Machine booted`);
        else if (!values.some(([, other]) => isSetup(other)))
          throw new Error(`needs services: export the runtimeSetup that provides them`);
      } else if (Effect.isEffect(value) && !Context.isKey(value) && !has(value, "~server")) {
        await Effect.runPromise(value as Effect.Effect<unknown>);
        ran.push(`${name}: Effect run`);
      } else if (isValidElement(value)) {
        const interact = values.find(([key]) => key === interactionOf(name))?.[1];

        if (typeof interact !== "function")
          throw new Error(`export ${interactionOf(name)}(container) to click and read ${name}`);

        await mount(name, value, interact as (container: Element) => Promise<void>);
        ran.push(`${name}: element mounted`);
      }
    } catch (error) {
      throw new Error(`${page}: ${name} failed: ${String(error)}`, { cause: error });
    }
  }

  if (ran.length === 0)
    throw new Error(
      `${page}: exports nothing that runs: end it in a Story, an App, a Machine, an Effect or an element`,
    );

  return ran;
};
