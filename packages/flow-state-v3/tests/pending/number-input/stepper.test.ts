import { Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { played } from "../../rules/played.ts";

// The stepper on declared props and its `Change` emit: the value and the field's settings are the
// view's props, and each change the user asks for is told as the amount to add, never stored.
// Expected results: Changes R19 (an emit is part of its turn, delivered with the publication that
// shows it, never on a reload), R20 and I16 (props move alone, merged when served), the
// controlled-values convention (the emit carries the intent, `by`, rounded to the field's grid),
// and each of the number input's ported cases, NUMBER-1 to NUMBER-12, kept.

const stories = () => import("../../../fixtures/number-input/pending/stories.ts");

const turns = (run: Awaited<ReturnType<typeof played>>, event: string) =>
  run.evidence.filter((e) => e._tag === "Turn" && "event" in e && e.event === event).length;

const denials = (run: Awaited<ReturnType<typeof played>>) =>
  run.evidence.flatMap((e) => (e._tag === "Denied" ? [`${e.event} ${e.reasons.join(",")}`] : []));

describe("the stepper's ported cases on props and emits (NUMBER-1 to NUMBER-12)", () => {
  it.fails("NUMBER-9: a held + asks for a step at once, at 400 ms, then every 60 ms, the view applying none yet; the wheel settles 300 ms after its last turn; typing asks for the difference", async () => {
    const run = await played((await stories()).fieldStories.usual);

    expect(run.checkpoints.held.state).toBe("HOLD_REPEAT");
    expect(run.checkpoints.released.state).toBe("IDLE");
    expect(run.checkpoints.wheeling.state).toBe("WHEELING");
    expect(run.checkpoints.wheeled.state).toBe("IDLE");
    expect(run.checkpoints.typed.props.value).toBe(12);
  });

  it.fails("NUMBER-1: a + at its max is refused AtBound, a disabled field's + Disabled, and − at the max still steps", async () => {
    const run = await played((await stories()).fieldStories.atBound);

    expect(denials(run)).toEqual(["Press AtBound", "Press Disabled"]);
  });

  it.fails("NUMBER-2: End asks for the highest value on the step grid, + there is refused, and a small step still moves", async () => {
    const run = await played((await stories()).fieldStories.endOfGrid);

    expect(denials(run)).toEqual(["Press AtBound"]);
  });

  it.fails("NUMBER-3: typing follows the value only within the bounds, and leaving asks for the clamp", async () => {
    await played((await stories()).fieldStories.typed);
  });

  it.fails("NUMBER-4, NUMBER-5: percents keep a typed 25% and 3.75% at two digits, step by one percent and ten for a large step, and snap to whole percents with none (value only)", async () => {
    const all = (await stories()).fieldStories;

    await played(all.percent);
    await played(all.percentDigits);
  });

  it.fails("NUMBER-6: a step from an empty field starts at 0, within the bounds", async () => {
    await played((await stories()).fieldStories.fromEmpty);
  });

  it.fails("NUMBER-7, NUMBER-8: the user's change back to an earlier value is asked for again; a value the view sets asks for nothing", async () => {
    const all = (await stories()).fieldStories;

    await played(all.backAgain);
    await played(all.viewSet);
  });

  it.fails("NUMBER-10: a hold that reaches the max stops repeating at the next tick and asks for nothing more", async () => {
    const run = await played((await stories()).fieldStories.holdToBound);

    expect(run.checkpoints["399"].state).toBe("HOLD_DELAY");
    expect(run.checkpoints["459"].state).toBe("HOLD_REPEAT");
    expect(run.checkpoints["460"].state).toBe("HOLD_STOPPED");
    expect(run.checkpoints.later.state).toBe("IDLE");
  });

  it.fails("NUMBER-11: leaving mid-wheel ends it at once, and the wheel's timer dies with its state", async () => {
    const run = await played((await stories()).fieldStories.wheelLeft);

    expect(run.checkpoints.left.state).toBe("IDLE");
    expect(turns(run, "WheelDue")).toBe(0);
  });

  it.fails("Changes R20: a max lowered under a hold stops it at its next step. Wrong ending: the field asks past the new max", async () => {
    const run = await played((await stories()).fieldStories.maxLowered);

    expect(run.checkpoints.stopped.state).toBe("HOLD_STOPPED");
  });

  it.fails("E6: + from 2^53 − 3 asks for exactly 1; a step of 0 and a min above the max refuse every step", async () => {
    const run = await played((await stories()).fieldStories.edges);

    expect(denials(run)).toEqual(["Press NoStep", "Press NoRange", "Key NoRange"]);
  });

  it.fails("NUMBER-12: a hundred and fifty gestures and view values with reloads: every change asked for is a finite non-zero step, nothing is stored but the hold, and every timer fires", async () => {
    const { fieldStories } = await stories();
    const run = await played(fieldStories.stress);

    const asked = run.evidence.flatMap((e) =>
      e._tag === "Emitted" && e.name === "Change" && Predicate.hasProperty(e.payload, "by")
        ? [e.payload.by]
        : [],
    );

    expect(fieldStories.stress.steps.length).toBeGreaterThanOrEqual(300);
    expect(asked.length).toBeGreaterThan(10);
    expect(
      asked.filter((by) => typeof by !== "number" || !Number.isFinite(by) || by === 0),
    ).toEqual([]);
    expect(Object.keys(run.checkpoints.end.memory)).toEqual(["held"]);
    expect(["RepeatDue", "Tick", "WheelDue"].map((e) => turns(run, e) > 0)).toEqual([
      true,
      true,
      true,
    ]);
  });
});
