import { Duration } from "effect";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Stepper, StepperMachine } from "../machines/stepper.ts";

const E = Stepper.E;

/**
 * A field its view made with these props.
 */
export const fieldStory = (id: string, props: Partial<typeof Stepper.Props.Type> = {}) =>
  Story.machine(StepperMachine, { id, props, runRules });

const by = (n: number) => ({ name: "Change", payload: { by: n } }) as const;

/**
 * A quantity of 5 in 0 to 20 with the wheel on: a held + for one second asks for twelve steps,
 * one at once, one at 400 ms and ten every 60 ms after, the view applying none of them yet; the
 * view's 17 then three wheel turns down, settled 300 ms after the last; "12" typed asks for the
 * difference, and leaving the field asks nothing more.
 */
export const usual = fieldStory("number-input/usual", {
  value: 5,
  min: 0,
  max: 20,
  step: 1,
  wheel: true,
})
  .send(E.Press({ direction: 1, size: "step" }))
  .advance("1 second")
  .emits(Array.from({ length: 12 }, () => by(1)))
  .checkpoint("held")
  .send(E.Release())
  .props({ value: 17 })
  .checkpoint("released")
  .send(E.Wheel({ direction: -1 }))
  .advance("100 millis")
  .send(E.Wheel({ direction: -1 }))
  .advance("100 millis")
  .send(E.Wheel({ direction: -1 }))
  .advance("299 millis")
  .checkpoint("wheeling")
  .advance("1 millis")
  .emits([by(-1), by(-1), by(-1)])
  .props({ value: 14 })
  .checkpoint("wheeled")
  .send(E.Typed({ text: "12" }))
  .emits([by(-2)])
  .props({ value: 12 })
  .send(E.Blur({ text: "12" }))
  .emits([])
  .checkpoint("typed");

/**
 * At its max a + is refused; disabled, every + is; − at the max still steps.
 */
export const atBound = fieldStory("NUMBER-1/at-max", { value: 10, max: 10 })
  .send(E.Press({ direction: 1, size: "step" }))
  .send(E.Press({ direction: -1, size: "step" }))
  .send(E.Release())
  .emits([by(-1)])
  .props({ value: 9, disabled: true })
  .send(E.Press({ direction: 1, size: "step" }))
  .emits([])
  .checkpoint("disabled");

/**
 * End asks for the highest value on the step grid; + there is refused; a small step still moves.
 */
export const endOfGrid = fieldStory("NUMBER-2", { value: 3, min: 0, max: 10, step: 3 })
  .send(E.Key({ key: "End" }))
  .emits([by(6)])
  .props({ value: 9 })
  .send(E.Press({ direction: 1, size: "step" }))
  .send(E.Press({ direction: 1, size: "small" }))
  .send(E.Release())
  .emits([by(0.3)])
  .checkpoint("small");

/**
 * Typing follows the value while it is a number within the bounds; leaving with "70" in 1 to 10
 * asks for the clamp to 10.
 */
export const typed = fieldStory("NUMBER-3", { value: 5, min: 1, max: 10 })
  .send(E.Typed({ text: "7" }))
  .emits([by(2)])
  .props({ value: 7 })
  .send(E.Typed({ text: "70" }))
  .emits([])
  .send(E.Blur({ text: "70" }))
  .emits([by(3)])
  .checkpoint("left");

/**
 * A percent with no step keeps a typed 25%, steps by one percent up and down, and ten for a large
 * step.
 */
export const percent = fieldStory("NUMBER-4", { percent: true })
  .send(E.Blur({ text: "25%" }))
  .emits([by(0.25)])
  .props({ value: 0.25 })
  .send(E.Press({ direction: 1, size: "step" }))
  .send(E.Release())
  .emits([by(0.01)])
  .props({ value: 0.26 })
  .send(E.Press({ direction: -1, size: "step" }))
  .send(E.Release())
  .props({ value: 0.25 })
  .send(E.Press({ direction: -1, size: "step" }))
  .send(E.Release())
  .emits([by(-0.01), by(-0.01)])
  .props({ value: 0.24 })
  .send(E.Press({ direction: 1, size: "large" }))
  .send(E.Release())
  .emits([by(0.1)])
  .checkpoint("large");

/**
 * A percent showing two fraction digits keeps a typed 3.75%; one showing none snaps it to 4%.
 */
export const percentDigits = fieldStory("NUMBER-5", { percent: true, fractionDigits: 2 })
  .send(E.Blur({ text: "3.75%" }))
  .emits([by(0.0375)])
  .props({ fractionDigits: 0 })
  .send(E.Blur({ text: "3.75%" }))
  .emits([by(0.04)])
  .checkpoint("snapped");

/**
 * A step from an empty field starts at 0, within the bounds: + with a min of 5 asks for 5; − with
 * no bounds asks for −1.
 */
export const fromEmpty = fieldStory("NUMBER-6", { min: 5 })
  .send(E.Press({ direction: 1, size: "step" }))
  .send(E.Release())
  .emits([by(5)])
  .props({ min: null })
  .send(E.Press({ direction: -1, size: "step" }))
  .send(E.Release())
  .emits([by(-1)])
  .checkpoint("stepped");

/**
 * The user's change back to an earlier value after the view set one is asked for again.
 */
export const backAgain = fieldStory("NUMBER-7", { value: 4 })
  .send(E.Typed({ text: "6" }))
  .props({ value: 6 })
  .send(E.Blur({ text: "6" }))
  .props({ value: 4 })
  .send(E.Typed({ text: "6" }))
  .emits([by(2), by(2)])
  .checkpoint("second");

/**
 * A value the view sets asks for nothing; leaving the field after it asks for nothing.
 */
export const viewSet = fieldStory("NUMBER-8", { value: 1 })
  .props({ value: 2 })
  .send(E.Blur({ text: "2" }))
  .emits([])
  .checkpoint("left");

/**
 * A hold from 18 with a max of 20, the view applying each change: steps at once and at 400 ms,
 * then at the bound stops repeating at the next tick and asks nothing more.
 */
export const holdToBound = fieldStory("NUMBER-10", { value: 18, max: 20 })
  .send(E.Press({ direction: 1, size: "step" }))
  .emits([by(1)])
  .props({ value: 19 })
  .advance("399 millis")
  .checkpoint("399")
  .emits([])
  .advance("1 millis")
  .emits([by(1)])
  .props({ value: 20 })
  .advance("59 millis")
  .checkpoint("459")
  .advance("1 millis")
  .checkpoint("460")
  .advance("1 second")
  .send(E.Release())
  .emits([])
  .checkpoint("later");

/**
 * Leaving the field mid-wheel ends the wheel at once; its timer dies with its state.
 */
export const wheelLeft = fieldStory("NUMBER-11", { value: 5, min: 0, max: 20, wheel: true })
  .send(E.Wheel({ direction: 1 }))
  .advance("100 millis")
  .send(E.Blur({ text: "5" }))
  .checkpoint("left")
  .advance("1 second")
  .emits([by(1)])
  .checkpoint("later");

/**
 * The view's settings change under a hold: a max lowered to the value stops the hold at its next
 * step, the one due at 400 ms. Wrong ending: the field keeps asking past the new max.
 */
export const maxLowered = fieldStory("number-input/max-lowered", { value: 5, max: 20 })
  .send(E.Press({ direction: 1, size: "step" }))
  .props({ value: 6, max: 6 })
  .advance("1 second")
  .emits([by(1)])
  .checkpoint("stopped");

/**
 * E6 and the settings no field should get: + from 2^53 − 3 asks for exactly 1; a step of 0 or less
 * and a min above the max refuse every step, NoStep and NoRange, and ask nothing; + on an empty
 * field whose max is 0 would move nothing, so it is refused at the bound.
 */
export const edges = fieldStory("number-input/edges", { value: 2 ** 53 - 3 })
  .send(E.Press({ direction: 1, size: "step" }))
  .send(E.Release())
  .emits([by(1)])
  .props({ value: 1, step: 0 })
  .send(E.Press({ direction: 1, size: "step" }))
  .props({ step: 1, min: 10, max: 5 })
  .send(E.Press({ direction: -1, size: "step" }))
  .send(E.Key({ key: "End" }))
  .props({ step: -1, min: null, max: null })
  .send(E.Press({ direction: 1, size: "step" }))
  .props({ value: null, step: 1, max: 0 })
  .send(E.Press({ direction: 1, size: "step" }))
  .emits([])
  .checkpoint("refused");

type FieldStory = ReturnType<typeof fieldStory>;

const nextSeed = (seed: number) => (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;

const gestures = [
  (s: FieldStory) => s.send(E.Press({ direction: 1, size: "step" })),
  (s: FieldStory) => s.send(E.Press({ direction: -1, size: "large" })),
  (s: FieldStory) => s.send(E.Press({ direction: 1, size: "small" })),
  (s: FieldStory) => s.send(E.Release()),
  (s: FieldStory) => s.send(E.Cancel()),
  (s: FieldStory) => s.send(E.Wheel({ direction: 1 })),
  (s: FieldStory) => s.send(E.Wheel({ direction: -1 })),
  (s: FieldStory) => s.send(E.Typed({ text: "19.5" })),
  (s: FieldStory) => s.send(E.Typed({ text: "250" })),
  (s: FieldStory) => s.send(E.Blur({ text: "7" })),
  (s: FieldStory) => s.send(E.Key({ key: "End" })),
  (s: FieldStory) => s.send(E.Key({ key: "Home" })),
  (s: FieldStory) => s.props({ value: 20 }),
  (s: FieldStory) => s.props({ value: 0 }),
] as const;

const burst = (story: FieldStory, seed: number) => {
  const gesture = gestures[seed % gestures.length] ?? gestures[0];
  const gap = (seed >>> 8) % 4 === 0 ? (seed >>> 12) % 500 : (seed >>> 12) % 21;
  const moved = gesture(story).advance(Duration.millis(gap));

  return (seed >>> 4) % 33 === 0 ? moved.reload() : moved;
};

/**
 * A hundred and fifty gestures and values set by the view near both bounds of 0 to 20, at gaps of
 * 0 to 20 ms, a quarter followed by up to half a second so the hold, repeat and wheel timers fire
 * mid-burst, with a reload about every thirty gestures, which makes the field again from its last
 * props.
 */
export const stress = Array.from({ length: 150 }, (_, n) => n)
  .reduce(({ story, seed }) => ({ story: burst(story, seed), seed: nextSeed(seed) }), {
    story: fieldStory("number-input/stress", { value: 5, min: 0, max: 20, step: 1, wheel: true }),
    seed: 7,
  })
  .story.checkpoint("end");

/**
 * Clean ruled stepper run: holds, releases, types, disables safely, and blurs without breaking any rule.
 */
export const stepperRuledUsual = Story.machine(StepperMachine, {
  id: "number-input/ruled-usual",
  props: { value: 5, min: 0, max: 20, step: 1, wheel: true },
  runRules,
})
  .send(Stepper.E.Press({ direction: 1, size: "step" }))
  .advance("400 millis")
  .checkpoint("repeating")
  .props({ disabled: true })
  .advance("60 millis")
  .checkpoint("stopped-on-disable")
  .props({ disabled: false })
  .send(Stepper.E.Release())
  .send(Stepper.E.Typed({ text: "12" }))
  .props({ value: 12 })
  .send(Stepper.E.Blur({ text: "12" }))
  .checkpoint("settled");

/**
 * Every Story of the field, by name.
 */
export const fieldStories = {
  usual,
  atBound,
  endOfGrid,
  typed,
  percent,
  percentDigits,
  fromEmpty,
  backAgain,
  viewSet,
  holdToBound,
  wheelLeft,
  maxLowered,
  edges,
  stress,
  stepperRuledUsual,
};
