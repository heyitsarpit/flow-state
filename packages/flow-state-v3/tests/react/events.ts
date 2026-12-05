/* oxlint-disable flow-state/no-host-apis -- happy-dom DOM events and focus, at the test boundary like tests/react/dom.ts */
import { Option } from "effect";
import { act } from "react";

/**
 * The first element under `container` that `selector` matches; the test fails when none does.
 */
export const the = (container: ParentNode, selector: string) =>
  Option.getOrThrowWith(
    Option.fromNullOr(container.querySelector(selector)),
    () => new Error(`nothing matches ${selector}`),
  );

/**
 * The first element under `container` that `selector` matches and whose text is `text`.
 */
export const withText = (container: ParentNode, selector: string, text: string) =>
  Option.getOrThrowWith(
    Option.fromUndefinedOr(
      [...container.querySelectorAll(selector)].find((e) => e.textContent === text),
    ),
    () => new Error(`no ${selector} reads ${text}`),
  );

/**
 * Fires a DOM event of `type` on `target` inside `act`, bubbling, as a user's gesture does.
 */
export const fire = async (target: Element, type: string) => {
  await act(async () => {
    target.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));
  });
};

/**
 * Presses `key` on `target` inside `act`.
 */
export const press = async (target: Element, key: string) => {
  await act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
  });
};

/**
 * Clicks `target` inside `act`.
 */
export const click = (target: Element) => fire(target, "click");

/**
 * Presses and lets go of a stepper's button: one pointer down and up.
 */
export const tap = async (target: Element) => {
  await fire(target, "pointerdown");
  await fire(target, "pointerup");
};

/**
 * Types `value` into the form's first field and submits the form.
 */
export const submit = async (container: ParentNode, value: string) => {
  const field = the(container, "input");

  if (field instanceof window.HTMLInputElement) field.value = value;

  await fire(the(container, "form"), "submit");
};

/**
 * The element that has focus.
 */
export const focused = () => document.activeElement;

/**
 * The attribute `name` of the first element on the page that `selector` matches, read now: a
 * handler calls it to see what the committed page shows when it runs.
 */
export const attributeNow = (selector: string, name: string) =>
  Option.fromNullOr(document.querySelector(selector)?.getAttribute(name) ?? null);

/**
 * A click that knows when it is running: `inside()` is true only while the click's own handlers
 * run, so a listener can tell whether it ran inside the click or after React's commit.
 */
export const markedClick = () => {
  const mark = { inside: false };

  return {
    inside: () => mark.inside,
    click: async (target: Element) => {
      await act(async () => {
        mark.inside = true;
        target.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
        mark.inside = false;
      });
    },
  };
};
