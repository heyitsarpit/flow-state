import { describe, expectTypeOf, it } from "vite-plus/test";
import { CardMenu } from "../../fixtures/kanban/machines/card-menu.ts";
import type { MenuNav } from "../../fixtures/kanban/machines/menu-nav.ts";
import { MoveTo } from "../../fixtures/kanban/machines/move-to.ts";
import { Toast } from "../../fixtures/kanban/machines/toast.ts";
import { Toaster } from "../../fixtures/kanban/machines/toaster.ts";
import { menuStory } from "../../fixtures/kanban/stories/menu.ts";
import { Stepper } from "../../fixtures/number-input/machines/stepper.ts";
import { evidenceOf, type Recorded } from "../../src/host/testing/index.ts";
import type { Snapshot } from "../../src/index.ts";

// The UI primitives' fixtures read their declarations with no hand-written shape (public types
// PT3, PT7): each exact pin beside its refused misspelling, and the helper a view writes from
// `.Type`. The toaster, the card menu and its fragments add no public word, nor does the number
// input's stepper, whose props and `Change` emit are its own declaration.

type Entry = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly kind: "default" | "success" | "error" | "loading";
  readonly lasts: number | "default" | "sticky";
  // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exact pin of a declared Schema, whose null is the declaration's own
  readonly card: string | null;
};

describe("the toaster's face (Changes R19; Schedules R8, R16)", () => {
  it("its emits, list and timers read the declaration", () => {
    const idOf = (shown: typeof Toaster.Emits.Shown.Type) => shown.id;

    expectTypeOf(idOf).returns.toEqualTypeOf<string>();
    expectTypeOf(Toaster.Emits.Shown.Type).toEqualTypeOf<{
      readonly id: string;
      readonly priority: "polite" | "assertive";
    }>();
    expectTypeOf(Toaster.Emits.Dismissed.Type).toEqualTypeOf<{
      readonly id: string;
      readonly reason: "timeout" | "close" | "swipe" | "all";
    }>();
    // @ts-expect-error Changes R19: an emit the toaster does not declare
    void Toaster.Emits.Show;
    expectTypeOf<(typeof Toaster.Memory.Type)["toasts"][number]>().toEqualTypeOf<Entry>();
    expectTypeOf<Snapshot<typeof Toaster>["memory"]["stack"][number]>().toEqualTypeOf<
      { readonly key: string } & typeof Toast.Memory.Type
    >();
    expectTypeOf(Toast.Memory.Type).toEqualTypeOf<{
      readonly id: string;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exact pin of a declared Schema, whose null is the declaration's own
      readonly failed: string | null;
    }>();
  });

  it("Schedules R16: the expire timer's key is its Schema's type, and its reasons the declared names", () => {
    type Expire = Snapshot<typeof Toaster>["schedules"]["expire"];

    type Paused = Extract<
      Recorded<typeof Toaster>["evidence"][number],
      { readonly _tag: "Paused" }
    >;

    expectTypeOf<NonNullable<Expire>[number]["key"]>().toEqualTypeOf<{ readonly id: string }>();
    expectTypeOf<keyof Snapshot<typeof Toaster>["schedules"]>().toEqualTypeOf<"expire">();
    expectTypeOf<"expires">().not.toExtend<keyof Snapshot<typeof Toaster>["schedules"]>();
    expectTypeOf<Paused["reasons"][number]>().toEqualTypeOf<
      "Hovered" | "Hidden" | "Pressing" | "Undoing"
    >();
    expectTypeOf<"Hover">().not.toExtend<Paused["reasons"][number]>();
  });
});

describe("the card menu's face (Changes R12, R13, R20)", () => {
  it("its props, emits and fragments read the declaration", () => {
    const highlightOf = (memory: typeof MenuNav.Memory.Type) => memory.highlighted;

    expectTypeOf(highlightOf).returns.toEqualTypeOf<string | null>();
    expectTypeOf(CardMenu.Props.Type).toEqualTypeOf<{
      readonly triggers: ReadonlyArray<string>;
      readonly readOnly: boolean;
      readonly disabled: boolean;
      readonly priority: "low" | "medium" | "high";
    }>();
    expectTypeOf(CardMenu.Emits.Chose.Type).toEqualTypeOf<{
      readonly item: "rename" | "archive" | "copy-link";
    }>();
    expectTypeOf(CardMenu.Emits.Chose.make({ item: "rename" })).toEqualTypeOf<{
      readonly item: "rename" | "archive" | "copy-link";
    }>();
    // @ts-expect-error Changes R19: Move is not an item the menu tells the view it chose
    CardMenu.Emits.Chose.make({ item: "move" });
    expectTypeOf<(typeof MoveTo.Memory.Type)["boards"][number]>().toEqualTypeOf<{
      readonly id: string;
      readonly title: string;
    }>();
  });

  it("a Story of the menu takes its props and a subroutine's exits are its declared ones", async () => {
    const run = await menuStory("types/menu").props({ readOnly: true }).checkpoint("made").run();

    expectTypeOf(run.checkpoints.made.props.priority).toEqualTypeOf<"low" | "medium" | "high">();
    expectTypeOf(evidenceOf(run, MoveTo.exits.Picked)[0]?.exit).toEqualTypeOf<
      "Picked" | undefined
    >();
    // @ts-expect-error Testing O1: an exit "Move to" does not declare
    evidenceOf(run, MoveTo.exits.Cancelled);
    expectTypeOf(menuStory("types/menu-ok").props({ readOnly: true })).toEqualTypeOf<
      ReturnType<typeof menuStory>
    >();
    // @ts-expect-error Runtime O3: a prop the menu does not declare
    menuStory("types/menu-bad").props({ readonly: true });
  });
});

describe("the number input on props and emits (Changes R19, R20)", () => {
  it("the stepper's Change emit carries the amount, and its props are the field's settings and value", () => {
    const byOf = (change: typeof Stepper.Emits.Change.Type) => change.by;

    expectTypeOf(byOf).returns.toEqualTypeOf<number>();
    expectTypeOf(Stepper.Emits.Change.Type).toEqualTypeOf<{ readonly by: number }>();
    expectTypeOf(Stepper.Props.Type).toEqualTypeOf<{
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exact pin of a declared Schema, whose null is the declaration's own
      readonly value: number | null;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exact pin of a declared Schema, whose null is the declaration's own
      readonly min: number | null;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exact pin of a declared Schema, whose null is the declaration's own
      readonly max: number | null;
      // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- an exact pin of a declared Schema, whose null is the declaration's own
      readonly step: number | null;
      readonly percent: boolean;
      readonly fractionDigits: number;
      readonly wheel: boolean;
      readonly disabled: boolean;
    }>();
    // @ts-expect-error Changes R19: an emit the stepper does not declare
    void Stepper.Emits.Set;
    // @ts-expect-error Changes R20: a prop the stepper does not declare
    expectTypeOf<(typeof Stepper.Props.Type)["settings"]>().toBeNever();
  });
});
