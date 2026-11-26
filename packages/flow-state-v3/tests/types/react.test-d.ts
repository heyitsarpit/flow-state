// @effect-diagnostics missingEffectContext:off -- the wrong line checking RuntimeSetup<never> under FlowProvider<ShopApi> intentionally triggers Effect's missing service context check
import type { ReactNode } from "react";
import { Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { CardMenu, CardMenuMachine } from "../../fixtures/kanban/machines/card-menu.ts";
import { basket, orderSetup } from "../../fixtures/number-input/order-app.ts";
import type { OrderForm } from "../../fixtures/number-input/machines/order-form.ts";
import { Stepper, StepperMachine } from "../../fixtures/number-input/machines/stepper.ts";
import { badge, mainSession, workspaceSetup } from "../../fixtures/session/app.ts";
import type { Badge } from "../../fixtures/session/machines/badge.ts";
import { Session } from "../../fixtures/session/machines/session.ts";
import { mainCart, mainFlow, shopSetup, storeSetup } from "../../fixtures/shop/app.ts";
import { Cart } from "../../fixtures/shop/machines/cart.ts";
import { CheckoutFlow, CheckoutFlowMachine } from "../../fixtures/shop/machines/checkout-flow.ts";
import type { ShopApi } from "../../fixtures/services/shop/services.ts";
import {
  type Actor,
  type App,
  definition,
  Flow,
  type LocalActor,
  machine,
  type PropsPatchOf,
  type Runtime,
  type RuntimeSetup,
  type Snapshot,
} from "../../src/index.ts";
import {
  FlowProvider,
  type FlowProviderProps,
  useActor,
  type UseActorOptions,
  useActorByRef,
  useView,
} from "../../src/react/index.ts";

// Minimal React binding public types (Package O1; React O1, O2, O4; Public Types PT1–PT7):
// `FlowProvider`, `useActorByRef`, `useActor`, `useView`, plus zero-annotation user helpers.

const Secret = definition({
  id: "types/react/Secret",
  states: ["IDLE"],
  events: {},
  memory: {
    shown: Flow.initial(Schema.Number, 0),
    token: Flow.private(Flow.initial(Schema.String, "")),
  },
});

const SecretMachine = machine(Secret, ({ S }) => ({ default: S.IDLE }));

type CheckoutStep = typeof CheckoutFlow.State.Type;

type StepperMemory = typeof Stepper.Memory.Type;

type OrderMemory = typeof OrderForm.Memory.Type;

// PT3/PT7: user helpers typed from `.Type` with no hand-written shapes, called inside `useView`.
const lineCountOf = (lines: OrderMemory["lines"]) => lines.length;
const heldDirectionOf = (held: StepperMemory["held"]) => held.direction;

declare const maybeFlowRef: typeof mainFlow | null;
declare const runtime: Runtime<ShopApi>;
declare const typedStepper: LocalActor<typeof Stepper>;
declare const typedSharedFlow: Actor<typeof CheckoutFlow>;

describe("FlowProvider (Package O1; React O1)", () => {
  it("accepts either setup or runtime with matching services and app, never both, neither, or mismatched props", () => {
    const withSetup: FlowProviderProps<
      ShopApi,
      typeof shopSetup extends RuntimeSetup<ShopApi, infer A> ? A : App
    > = {
      setup: shopSetup,
    };

    expectTypeOf(FlowProvider(withSetup)).toEqualTypeOf<ReactNode>();
    expectTypeOf(FlowProvider({ setup: orderSetup, children: null })).toEqualTypeOf<ReactNode>();
    expectTypeOf(FlowProvider({ setup: storeSetup })).toEqualTypeOf<ReactNode>();
    expectTypeOf(FlowProvider({ setup: workspaceSetup })).toEqualTypeOf<ReactNode>();
    expectTypeOf(FlowProvider({ runtime })).toEqualTypeOf<ReactNode>();
    expectTypeOf<FlowProviderProps<ShopApi>["children"]>().toEqualTypeOf<ReactNode | undefined>();

    // @ts-expect-error React O1: setup and runtime cannot both be passed
    void FlowProvider({ setup: shopSetup, runtime });
    // @ts-expect-error React O1: one of setup or runtime is required
    void FlowProvider({});
    // @ts-expect-error React O1: setup must be a RuntimeSetup
    void FlowProvider({ setup: 123 });
    // @ts-expect-error React O1: unknown FlowProvider prop is refused
    void FlowProvider({ setup: shopSetup, extra: true });
    // @ts-expect-error React O1: runtime services must match FlowProviderProps type argument
    void FlowProvider<ShopApi>({ setup: orderSetup });
  });
});

describe("useActorByRef (React O2; PT1–PT7)", () => {
  it("ensures with `{}` to `Actor<D>`, looks up without options to `Actor<D> | null`, and handles null", () => {
    const ensured = useActorByRef(mainFlow, {});
    const lookedUp = useActorByRef(mainFlow);

    expectTypeOf(ensured).toEqualTypeOf<Actor<typeof CheckoutFlow>>();
    expectTypeOf(useActorByRef(mainFlow, {})).toEqualTypeOf<Actor<typeof CheckoutFlow>>();
    expectTypeOf<Actor<typeof CheckoutFlow>>().toExtend<Actor>();
    expectTypeOf<Actor<typeof CheckoutFlow>["send"]>().toEqualTypeOf<
      (event: typeof CheckoutFlow.Event.Type) => void
    >();
    expectTypeOf(typedSharedFlow).toEqualTypeOf<Actor<typeof CheckoutFlow>>();
    expectTypeOf(lookedUp).toEqualTypeOf<Actor<typeof CheckoutFlow> | null>();
    expectTypeOf(useActorByRef(mainFlow)).toEqualTypeOf<Actor<typeof CheckoutFlow> | null>();
    expectTypeOf(useActorByRef(null)).toEqualTypeOf<null>();
    expectTypeOf(useActorByRef(null, {})).toEqualTypeOf<null>();
    expectTypeOf(useActorByRef(maybeFlowRef, {})).toEqualTypeOf<Actor<
      typeof CheckoutFlow
    > | null>();
    expectTypeOf(useActorByRef(maybeFlowRef)).toEqualTypeOf<Actor<typeof CheckoutFlow> | null>();

    // @ts-expect-error React O2: Actor has no setProps method
    void typedSharedFlow.setProps;
    // @ts-expect-error React O2: shared Actor from useActorByRef has no setProps
    void ensured.setProps;
    // @ts-expect-error React O2: nullable shared Actor has no setProps
    void lookedUp?.setProps;
    // @ts-expect-error React O2: a shared actor takes no props
    void useActorByRef(mainFlow, { props: { max: 1 } });
    // @ts-expect-error React O2: unknown option key is refused
    void useActorByRef(mainFlow, { extra: true });
    // @ts-expect-error React O2: a Machine is not an ActorRef
    void useActorByRef(CheckoutFlowMachine, {});
  });
});

describe("useActor (React O2; PT1–PT7)", () => {
  it("creates a local actor handle `LocalActor<D>`, requiring `input` only when declared", () => {
    const stepper = useActor(StepperMachine);

    /* oxlint-disable lint-bomb/no-optional-domain-properties -- pins exact optional option and patch shapes of UseActorOptions and PropsPatchOf */
    expectTypeOf<UseActorOptions<typeof Stepper>>().toEqualTypeOf<{
      readonly input?: typeof Stepper.Input.Type;
    }>();
    expectTypeOf<UseActorOptions<typeof CardMenu>>().toEqualTypeOf<{
      readonly input: typeof CardMenu.Input.Type;
    }>();
    expectTypeOf(useActor(StepperMachine)).toEqualTypeOf<LocalActor<typeof Stepper>>();
    expectTypeOf(useActor(StepperMachine, {})).toEqualTypeOf<LocalActor<typeof Stepper>>();
    expectTypeOf<LocalActor<typeof Stepper>>().toExtend<Actor>();
    expectTypeOf(
      useActor(CardMenuMachine, { input: { card: "c1", board: "b1", workspace: "w1" } }),
    ).toEqualTypeOf<LocalActor<typeof CardMenu>>();
    expectTypeOf<PropsPatchOf<typeof Stepper>>().toEqualTypeOf<
      Parameters<LocalActor<typeof Stepper>["setProps"]>[0]
    >();
    expectTypeOf<PropsPatchOf<typeof Stepper>>().toEqualTypeOf<{
      readonly value?: number | null | undefined;
      readonly min?: number | null | undefined;
      readonly max?: number | null | undefined;
      readonly step?: number | null | undefined;
      readonly percent?: boolean | undefined;
      readonly fractionDigits?: number | undefined;
      readonly wheel?: boolean | undefined;
      readonly disabled?: boolean | undefined;
    }>();
    /* oxlint-enable lint-bomb/no-optional-domain-properties */
    expectTypeOf(stepper.setProps).toEqualTypeOf<(patch: PropsPatchOf<typeof Stepper>) => void>();
    expectTypeOf(typedStepper.setProps).toEqualTypeOf<
      (patch: PropsPatchOf<typeof Stepper>) => void
    >();
    expectTypeOf(stepper.setProps({ value: 2 })).toEqualTypeOf<void>();
    expectTypeOf(
      stepper.setProps({ max: null, disabled: true, wheel: false }),
    ).toEqualTypeOf<void>();

    // @ts-expect-error PT2: unknown prop key is rejected on LocalActor.setProps
    typedStepper.setProps({ bogus: 1 });
    // @ts-expect-error PT2: wrong prop value type is rejected on LocalActor.setProps
    typedStepper.setProps({ value: "not-a-number" });
    // @ts-expect-error PT2: unknown prop key is rejected on useActor().setProps
    stepper.setProps({ bogus: 1 });
    // @ts-expect-error PT2: wrong prop value type is rejected on useActor().setProps
    stepper.setProps({ value: "not-a-number" });

    // @ts-expect-error React O2: CardMenu declares required input fields
    void useActor(CardMenuMachine);
    // @ts-expect-error React O2: empty options fail when CardMenu declares required input fields
    void useActor(CardMenuMachine, {});
    // @ts-expect-error React O2: input field type is enforced by Schema
    void useActor(CardMenuMachine, { input: { card: 42, board: "b1", workspace: "w1" } });
    // @ts-expect-error React O2: minimal binding keeps setProps directly and rejects `{ props }` option
    void useActor(StepperMachine, { props: { value: 1 } });
    // @ts-expect-error React O2: an ActorRef is not a Machine
    void useActor(mainFlow);
  });
});

describe("useView (React O4; Types outside; PT1–PT7)", () => {
  it("projects `Snapshot<D, 'outside'>`, preserves exact return types with zero annotations, and rejects comparators", () => {
    const form = useActorByRef(basket, {});
    const stepper = useActor(StepperMachine);
    const flow = useActorByRef(mainFlow, {});
    const cart = useActorByRef(mainCart, {});
    const teamBadge = useActorByRef(badge, {});
    const session = useActorByRef(mainSession, {});
    const secret = useActor(SecretMachine);
    const maybe = useActorByRef(mainFlow);

    // No-annotation user snippet (PT7):
    expectTypeOf(useView(flow, (s) => s.state)).toEqualTypeOf<CheckoutStep>();
    expectTypeOf(useView(form, (s) => lineCountOf(s.memory.lines))).toEqualTypeOf<number>();
    expectTypeOf(useView(stepper, (s) => heldDirectionOf(s.memory.held))).toEqualTypeOf<-1 | 1>();
    expectTypeOf(useView(stepper, (s) => s.props.max)).toEqualTypeOf<number | null>();
    expectTypeOf(useView(teamBadge, (s) => s.context.team)).toEqualTypeOf<string | undefined>();
    expectTypeOf(
      useView(cart, (s) => Cart.O.add.get(s.operations, { cartId: s.memory.owner })),
    ).toEqualTypeOf<ReturnType<typeof Cart.O.add.get>>();
    expectTypeOf(useView(session, (s) => Session.O.signIn.get(s.operations, {}))).toEqualTypeOf<
      ReturnType<typeof Session.O.signIn.get>
    >();
    expectTypeOf(useView(session, (s) => s.issues.length)).toEqualTypeOf<number>();
    expectTypeOf(useView(stepper, (s) => s.schedules.delay)).toEqualTypeOf<
      Snapshot<typeof Stepper, "outside">["schedules"]["delay"]
    >();
    expectTypeOf(useView(secret, (s) => s.memory.shown)).toEqualTypeOf<number>();
    expectTypeOf<Snapshot<typeof Secret, "outside">["memory"]>().toEqualTypeOf<{
      readonly shown: number;
    }>();
    expectTypeOf<typeof Secret.Memory.Type>().toEqualTypeOf<{
      readonly shown: number;
      readonly token: string;
    }>();
    expectTypeOf<typeof Badge.Memory.Type>().toEqualTypeOf<{ readonly pings: number }>();

    // @ts-expect-error Types R7/O4: Flow.private fields are omitted from outside view snapshots
    void useView(secret, (s) => s.memory.token);
    // @ts-expect-error React O4: nullable ActorRef lookup must be narrowed before useView
    void useView(maybe, (s) => s.state);
    // @ts-expect-error React O4: useView rejects an ActorRef
    void useView(mainFlow, (s) => s.state);
    // @ts-expect-error React O4: useView rejects a Machine
    void useView(CheckoutFlowMachine, (s) => s.state);
    // @ts-expect-error React O4: custom comparator argument is rejected
    void useView(flow, (s) => s.state, Object.is);
  });
});
