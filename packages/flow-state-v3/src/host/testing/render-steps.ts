import { Option, Predicate, Result, Schema } from "effect";
import type { ReactElement } from "react";
import { intakeWithCause, readShallowFields } from "../../core/intake.ts";
import { invalid, refuseWithCause } from "../../error.ts";
import { scriptFault } from "../story-faults.ts";
import { type Step, StepData } from "../trace-steps.ts";

/**
 * Options for {@link Story.render} steps: pass `{ transition: true }` to schedule the render
 * inside React `startTransition` rather than committing synchronously.
 */
export type RenderOptions = {
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- omitted transition defaults to synchronous commit
  readonly transition?: true;
};

const RenderStepSchema = Schema.Struct({
  transition: Schema.optionalKey(Schema.Literal(true)),
});

const renderElements = new WeakMap<Step, ReactElement>();

// FLOW_STATE_ALLOW_UNKNOWN: extracts a human component label from React element.type without relying on private symbols.
const namedProperty = (target: unknown, key: string) =>
  Predicate.isObject(target) &&
  Predicate.hasProperty(target, key) &&
  Predicate.isString(target[key]) &&
  target[key] !== ""
    ? Option.some(target[key])
    : Option.none<string>();

// FLOW_STATE_ALLOW_UNKNOWN: inspects React element.type across function, symbol, memo/forwardRef objects, and tag strings.
const elementComponentName = (element: ReactElement) => {
  const type: unknown = element.type;

  if (Predicate.isString(type)) return type;

  if (Predicate.isSymbol(type)) return type.description ?? "Symbol";

  if (Predicate.isFunction(type)) {
    return Option.getOrElse(
      Option.orElse(namedProperty(type, "displayName"), () => namedProperty(type, "name")),
      () => "Component",
    );
  }

  if (Predicate.isObject(type)) {
    const display = namedProperty(type, "displayName");

    if (Option.isSome(display)) return display.value;

    if (Predicate.hasProperty(type, "render") && Predicate.isFunction(type.render))
      return Option.getOrElse(namedProperty(type.render, "name"), () => "Component");
  }

  return "Element";
};

const REACT_ELEMENT_TYPE = Symbol.for("react.element");
const REACT_TRANSITIONAL_ELEMENT_TYPE = Symbol.for("react.transitional.element");

// FLOW_STATE_ALLOW_UNKNOWN: validates React element $$typeof symbols without importing react at runtime.
// RETURN_TYPE: type guard narrows validated React elements at the render step boundary.
const isReactElement = (value: unknown): value is ReactElement =>
  !Array.isArray(value) &&
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, "$$typeof") &&
  (value.$$typeof === REACT_ELEMENT_TYPE || value.$$typeof === REACT_TRANSITIONAL_ELEMENT_TYPE);

/**
 * Builds a pure {@link Step} descriptor for a Story `render` step and retains the live
 * `ReactElement` out-of-band in memory for runner execution.
 */
export const renderStepOf = (
  // FLOW_STATE_ALLOW_UNKNOWN: validates React element at boundary before storing live element.
  element: unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: validates optional transition flag through Schema intake.
  // oxlint-disable-next-line lint-bomb/no-nullish-function-contracts -- omitted option defaults to synchronous commit
  options?: unknown,
) => {
  if (!isReactElement(element))
    return refuseWithCause(
      [invalid(["render"], "WrongKind", { about: "configuration" })],
      Option.none(),
    );

  let transition = false;

  if (options !== undefined) {
    const read = readShallowFields(options, ["render"]);

    if (Result.isFailure(read)) return refuseWithCause([read.failure.finding], read.failure.thrown);

    const parsed = intakeWithCause(
      RenderStepSchema,
      Object.fromEntries(read.success.entries()),
      ["render"],
      "configuration",
    );

    if (Result.isFailure(parsed))
      return refuseWithCause(parsed.failure.findings, parsed.failure.thrown);

    transition = parsed.success.value.transition === true;
  }

  const built = StepData.render({ component: elementComponentName(element), transition });

  renderElements.set(built, element);

  return built;
};

/**
 * Returns the live `ReactElement` registered for a `render` step created in this process.
 */
export const renderElementOf = (step: Step) =>
  renderElements.get(step) ?? scriptFault("render step has no ReactElement to mount");
