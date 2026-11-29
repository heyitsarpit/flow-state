import { Context, Effect, Exit, Layer, Option, Scope } from "effect";
import { TestClock } from "effect/testing";
import * as React from "react";
import {
  browserPlatform,
  buildRuntime,
  type Evidence,
  onEvidence,
} from "../../src/host/internals.ts";
import type { App, Runtime } from "../../src/index.ts";
import { FlowError } from "../../src/index.ts";
import { FlowProvider } from "../../src/react/index.ts";

type CaughtProps = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- React passes children as the element's third argument
  readonly children?: React.ReactNode;
  // FLOW_STATE_ALLOW_UNKNOWN: a boundary catches whatever a render throws.
  readonly onError: (error: unknown) => void;
};

type CaughtState = { readonly caught: boolean };

/**
 * An error boundary that hands each error it catches to the test and shows a marker in its place.
 */
export class Caught extends React.Component<CaughtProps, CaughtState> {
  override state: CaughtState = { caught: false };

  static getDerivedStateFromError() {
    return { caught: true };
  }

  // FLOW_STATE_ALLOW_UNKNOWN: a boundary catches whatever a render throws.
  override componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  override render() {
    return this.state.caught
      ? React.createElement("div", { "data-caught": "yes" })
      : this.props.children;
  }
}

/**
 * The code and reasons of a thrown FlowError, or the message of anything else.
 */
// FLOW_STATE_ALLOW_UNKNOWN: whatever a render or a call threw.
export const codeOf = (error: unknown) =>
  error instanceof FlowError
    ? {
        code: error.code,
        reasons: error.diagnostics.map((d) => String(d.details["reason"] ?? "")),
      }
    : { code: "not a FlowError", reasons: [String(error)] };

/**
 * A tree under one FlowProvider of `runtime`, inside Strict Mode when asked.
 */
export const provided = <R, A extends App>(
  runtime: Runtime<R, A>,
  child: React.ReactElement,
  strict = false,
) => {
  const tree = React.createElement(FlowProvider, { runtime }, child);

  return strict ? React.createElement(React.StrictMode, null, tree) : tree;
};

/**
 * Every evidence record a Runtime publishes from now on, in order.
 */
export const recorded = <R, A extends App>(runtime: Runtime<R, A>) => {
  const all: Array<Evidence> = [];
  const listening = onEvidence(runtime, (e) => void all.push(e));

  return { all, stop: () => listening.dispose() };
};

/**
 * A Runtime of `app` on the browser platform with a TestClock as its Clock, readied, and the
 * clock's controls: the clock starts at epoch 0, so a view that read `Date.now` shows otherwise.
 * `adjust` resolves once every sleep it woke has run.
 */
export const onTestClock = <R, A extends App>(app: A, services: Layer.Layer<R>) => {
  // oxlint-disable-next-line lint-bomb/no-unmanaged-effect-scope -- the clock lives as long as the test's Runtime; close() closes it
  const scope = Scope.makeUnsafe();
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test builds its clock at its own boundary
  const clock = Effect.runSync(Layer.buildWithScope(TestClock.layer(), scope));
  const platform = Context.merge(browserPlatform(), clock);

  const { runtime } = buildRuntime<R, A>(
    { app, services },
    platform,
    () => undefined,
    Option.none(),
  );

  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
  Effect.runSync(runtime.ready());

  return {
    runtime,
    adjust: (by: Parameters<typeof TestClock.adjust>[0]) =>
      // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test moves its clock at its own boundary
      Effect.runPromiseWith(clock)(TestClock.adjust(by)),
    close: () =>
      // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test ends its Runtime and clock at its own boundary
      Effect.runSync(Effect.andThen(runtime.dispose(), Scope.close(scope, Exit.void))),
  };
};
