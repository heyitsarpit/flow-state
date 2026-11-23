import { describe, expectTypeOf, it } from "vite-plus/test";
import { Schema } from "effect";
import { definition, Flow, machine, trait } from "../../../src/index.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { Sensor } from "../../../fixtures/home/pending/sensor.ts";
import { Room } from "../../../fixtures/home/pending/room.ts";
import { ThreeDSecure } from "../../../fixtures/shop/pending/three-d-secure.ts";
import { putImage } from "../../../fixtures/draft/operations/writes.ts";

// Fragment typing (Types R9; Rules O7; Machines O1), two-sided: each positive line compiles with
// no annotation, each `@ts-expect-error` line names the rule that refuses it. This file is outside
// the type check while `trait`, `subroutine` and `Flow.state` are unbuilt (it fails to compile on
// their imports); the build lifts the `pending` exclude and every pin here goes live.

describe("a placed fragment's tokens and fillings (Machines O1, O8)", () => {
  it("an `.each` slot's raise tokens are the trait's events, under the slot's name", () => {
    expectTypeOf(Room.E.probes.Pause).not.toBeAny();
    // @ts-expect-error Machines O1: a misspelt slot is a type error
    expectTypeOf(Room.E.probez).not.toBeAny();
    // @ts-expect-error Machines O1: a trait's own event is reached only through its slot
    expectTypeOf(Room.E.Pause).not.toBeAny();
  });

  it("an `.each` filling's `item` is the host list's entry and `key` its `by` field, with no annotation", () => {
    const Tag = trait({ id: "Types/Tag", memory: { label: Flow.input(Schema.String) } }, () => ({
      on: {},
    }));
    const Note = definition({
      id: "Types/Note",
      states: ["OPEN"],
      events: {},
      memory: {
        tags: Flow.initial(
          Schema.Array(Schema.Struct({ id: Schema.String, label: Schema.String })),
          [],
        ),
      },
      traits: { chips: Tag.each({ of: "tags", by: "id", max: 5 }) },
    });

    machine(Note, ({ S }) => ({
      default: S.OPEN,
      traits: {
        chips: {
          input: ({ item, key }) => {
            expectTypeOf(item).toEqualTypeOf<{ readonly id: string; readonly label: string }>();
            expectTypeOf(key).toEqualTypeOf<string>();

            return { label: item.label };
          },
        },
      },
    }));

    machine(Note, ({ S }) => ({
      default: S.OPEN,
      // @ts-expect-error Machines O1: an input filler returns the fragment's Input, `label` included
      traits: { chips: { input: () => ({}) } },
    }));

    // @ts-expect-error Machines O1: `of` names a list field of the host's memory
    Tag.each({ of: "nope", by: "id", max: 5 });
  });

  it("a subroutine's exits are filled with their payloads typed", () => {
    expectTypeOf(ThreeDSecure.E.Answered).not.toBeAny();
    // @ts-expect-error Machines O1: a hostEvent's payload is checked by its fields
    ThreeDSecure.E.Answered({ code: "x" });
  });
});

describe("rules on a fragment (Types R9; Rules O7)", () => {
  it("a trait's builder has `E` and `turn` and no `S`, `terminals` or `in`", () => {
    Sensor.rules(({ E, turn }) => ({
      turns: { PausedStays: turn({ on: E.Pause, check: ({ after }) => after.memory.paused }) },
    }));
    // @ts-expect-error Types R9: a trait has no states, so its builder has no `S`
    Sensor.rules(({ S }) => ({ invariants: { Never: { in: S.ANY, check: () => true } } }));
    // @ts-expect-error Types R9: a trait has no `terminals`
    Sensor.rules(() => ({ terminals: [] }));
  });

  it("a subroutine's builder has its own `S` and `E`, `hostEvents` included", () => {
    ThreeDSecure.rules(({ S, E, turn }) => ({
      invariants: { HelpCounted: { in: S.HELP, check: ({ memory }) => memory.helpOpened > 0 } },
      turns: { AnsweredLeaves: turn({ on: E.Answered, check: () => true }) },
    }));
    // @ts-expect-error Types R9: a subroutine's `S` is its own, not its host's
    ThreeDSecure.rules(({ S }) => ({ invariants: { X: { in: S.PAY, check: () => true } } }));
  });

  it("an app Story's rule tokens include those of the fragments its definitions place, at depth two", () => {
    const Ruled = Sensor.rules(({ E, turn }) => ({
      turns: { PausedStays: turn({ on: E.Pause, check: ({ after }) => after.memory.paused }) },
    }));

    expectTypeOf(Ruled.rules.PausedStays).toEqualTypeOf<{
      readonly "~rule": "Home/Sensor.PausedStays";
    }>();
    // @ts-expect-error Types R9: a rule name the build does not declare
    expectTypeOf(Ruled.rules.Typo).not.toBeAny();
  });
});

describe("a listed cancel's disposal option (Changes R16 as ruled)", () => {
  it("`O.x.cancel({ onDispose: false })` is listed in `whenAbandoned`; only `false` is taken, and only on a cancel", () => {
    trait(
      {
        id: "Types/Put",
        memory: { image: Flow.input(Schema.String) },
        operations: { putImage },
      },
      ({ O }) => ({
        whenAbandoned: [O.putImage.cancel, O.putImage.cancel({ onDispose: false })],
      }),
    );
    trait(
      {
        id: "Types/PutTrue",
        memory: { image: Flow.input(Schema.String) },
        operations: { putImage },
      },
      // @ts-expect-error Changes R16: `onDispose` takes only `false` (a listed cancel fires on disposal by default)
      ({ O }) => ({ whenAbandoned: [O.putImage.cancel({ onDispose: true })] }),
    );
    trait(
      {
        id: "Types/PutTypo",
        memory: { image: Flow.input(Schema.String) },
        operations: { putImage },
      },
      // @ts-expect-error Changes R16: a misspelt option is a type error
      ({ O }) => ({ whenAbandoned: [O.putImage.cancel({ onDisposed: false })] }),
    );
  });
});

describe("Story.fragment (Testing O1)", () => {
  it("takes a trait or a subroutine, and refuses a machine", () => {
    Story.fragment(ThreeDSecure, { id: "types/fragment-subroutine" });
    Story.fragment(Sensor, { id: "types/fragment-trait" });
    // @ts-expect-error Testing O1: handing the wrong kind of subject to a constructor is a type error
    Story.fragment(
      machine(definition({ id: "Types/M", states: ["A"], events: {} }), ({ S }) => ({
        default: S.A,
      })),
      { id: "types/fragment-machine" },
    );
  });
});
