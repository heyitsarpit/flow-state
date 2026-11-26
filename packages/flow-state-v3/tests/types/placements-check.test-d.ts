import { Data, Effect, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import {
  type BodyTokens,
  definition,
  Flow,
  type Machine,
  machine,
  Outcome,
  resource,
  type Snapshot,
  subroutine,
  trait,
  transaction,
} from "../../src/index.ts";
import type { RuntimeCut } from "../../src/host/inspect.ts";
import {
  type FragmentStory,
  Story,
  type StoryRun,
  type TabOpen as Tab,
} from "../../src/host/testing/index.ts";
import { Shopper } from "../../fixtures/shop/machines/shopper.ts";
import { Menu } from "../../fixtures/command-palette/machines/menu.ts";

const itemsRead = resource({
  id: "types/placements-check/itemsRead",
  input: { filter: Schema.String },
  key: ["filter"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () => Effect.succeed({ items: ["a", "b"], total: 2 }),
});

const saveItem = transaction({
  id: "types/placements-check/saveItem",
  input: { filter: Schema.String, label: Schema.String },
  key: ["filter"],
  concurrency: "reject",
  services: [],
  commit: () =>
    Effect.succeed({ saved: true }).pipe(
      Effect.catch((cause) => Outcome.unknown(`failed:${String(cause)}`)),
    ),
});

const SubWidget = trait(
  {
    id: "types/placements-check/SubWidget",
    memory: { ok: Flow.initial(Schema.Boolean, true) },
  },
  () => ({}),
);

const HostDef = definition({
  id: "types/placements-check/HostDef",
  states: [{ ACTIVE: Flow.state(["ONE"], { traits: { w: SubWidget } }) }],
  events: { Save: { label: Schema.String }, Ping: {} },
  internalEvents: {
    Listed: { items: Schema.Array(Schema.String) },
    Unread: {},
    Saved: {},
    SaveUnsure: Flow.uncertain({}),
  },
  memory: {
    topic: Flow.input(Schema.String),
    filter: Flow.initial(Schema.String, "all"),
    filters: Flow.initial(Schema.Array(Schema.String), ["all"]),
  },
  props: {
    limit: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(10))),
  },
  emits: { Announced: { message: Schema.String } },
  context: { shopper: Flow.context(Shopper.M.name) },
  operations: ({ E }) => ({
    itemsRead: itemsRead.outcomes({
      value: E.Listed.from((v) => ({ items: v.items })),
      failure: { Defect: E.Unread, Interrupted: E.Unread },
    }),
    saveItem: saveItem.outcomes({ success: E.Saved, failure: {}, unknown: E.SaveUnsure }),
  }),
  schedules: { refresh: { key: { item: Schema.String } } },
});

const OtherDef = definition({
  id: "types/placements-check/OtherDef",
  states: ["IDLE"],
  events: { Stray: {} },
});

declare const hostSnap: Snapshot<typeof HostDef>;
declare const hostOutsideSnap: Snapshot<typeof HostDef, "outside">;
declare const menuSnap: Snapshot<typeof Menu, "outside">;
declare const hostRun: StoryRun<never, typeof HostDef>;

type ExpectedGuardOutcome = Data.TaggedEnum<{
  Allowed: {};
  Denied: {
    // FLOW_STATE_ALLOW_UNKNOWN: guard refusal context payload varies per machine denial
    reasons: ReadonlyArray<{ readonly code: string; readonly context: unknown }>;
  };
  Unhandled: {};
}>;

const buildHost = ({ S, O }: BodyTokens<typeof HostDef>) =>
  machine(HostDef, () => ({
    default: S.ACTIVE,
    states: {
      ACTIVE: {
        default: S.ACTIVE.ONE,
        activities: [O.itemsRead.subscribe(({ memory }) => ({ filter: memory.filter }))],
      },
    },
  }));

describe("Operations R3, O2, O6: read placements subscribe, placeholder, and optimistic are typed two-sided", () => {
  it("subscribe, subscribe.each, when, placeholder, and optimistic carry exact types with zero annotations", () => {
    expectTypeOf(buildHost).returns.toEqualTypeOf<Machine<typeof HostDef>>();

    expectTypeOf(
      machine(HostDef, ({ S, O }) => ({
        default: S.ACTIVE,
        states: {
          ACTIVE: {
            default: S.ACTIVE.ONE,
            activities: [
              O.itemsRead.subscribe(
                ({ memory, context }) => {
                  expectTypeOf(memory.filter).toEqualTypeOf<string>();
                  expectTypeOf(context.shopper).toEqualTypeOf<string | undefined>();

                  return { filter: memory.filter };
                },
                {
                  when: ({ memory, context }) =>
                    memory.filter !== "" && context.shopper !== undefined,
                  placeholder: ({ input }) => {
                    expectTypeOf(input).toEqualTypeOf<{ readonly filter: string }>();

                    return undefined;
                  },
                },
              ),
              // @ts-expect-error Operations O2: builds subscribe.each; delete when built
              O.itemsRead.subscribe.each(({ memory }) => [{ filter: memory.filter }]),
            ],
            on: {
              Save: {
                actions: [
                  O.saveItem.commit(
                    ({ memory, event }) => ({ filter: memory.filter, label: event.label }),
                    {
                      optimistic: ({ memory, event }) => {
                        expectTypeOf(memory.filter).toEqualTypeOf<string>();
                        expectTypeOf(event.label).toEqualTypeOf<string>();

                        return [
                          itemsRead.update({ filter: memory.filter }, (current) => ({
                            items: [...current.items, event.label],
                            total: current.total + 1,
                          })),
                          itemsRead.set({ filter: "pinned" }, { items: [event.label], total: 1 }),
                        ];
                      },
                    },
                  ),
                ],
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof HostDef>>();

    const hItems = HostDef.O.itemsRead;

    expectTypeOf(
      // @ts-expect-error Operations O2: builds subscribe.each array; delete when built
      hItems.subscribe.each(({ memory }) => memory.filters.map((f) => ({ filter: f }))),
    ).toEqualTypeOf(hItems.subscribe(({ memory }) => ({ filter: memory.filter })));

    machine(HostDef, ({ S, O }) => ({
      default: S.ACTIVE,
      states: {
        ACTIVE: {
          default: S.ACTIVE.ONE,
          activities: [
            O.itemsRead.subscribe(({ memory }) => ({ filter: memory.filter }), {
              placeholder: ({ previous, input }) => {
                expectTypeOf(input).toEqualTypeOf<{ readonly filter: string }>();

                type ExpectedPrev =
                  | {
                      readonly data: {
                        readonly items: ReadonlyArray<string>;
                        readonly total: number;
                      };
                      readonly input: { readonly filter: string };
                    }
                  | undefined;

                // @ts-expect-error Operations O2: builds exact PlaceholderArg (A without | undefined from ~value?); delete when built
                expectTypeOf(previous).toEqualTypeOf<ExpectedPrev>();

                return previous === undefined
                  ? { items: [], total: 0 }
                  : { items: previous.data.items, total: previous.data.total };
              },
            }),
            // @ts-expect-error Operations O2: select missing required filter field
            O.itemsRead.subscribe(() => ({})),
            O.itemsRead.subscribe(({ memory }) => ({ filter: memory.filter }), {
              // @ts-expect-error Operations O2: when guard must return boolean, never string
              when: () => "yes",
            }),
            // @ts-expect-error Operations O2: subscribe.each elements require filter
            O.itemsRead.subscribe.each(() => [{ wrong: 1 }]),
            // @ts-expect-error Operations O2: subscribe.each returns an array, not one input
            O.itemsRead.subscribe.each(({ memory }) => ({ filter: memory.filter })),
            O.itemsRead.subscribe(({ memory }) => ({ filter: memory.filter }), {
              // @ts-expect-error Operations O2: placeholder must return read data or undefined
              placeholder: () => ({ wrong: 1 }),
            }),
          ],
          on: {
            Save: {
              actions: [
                O.saveItem.commit(
                  ({ memory, event }) => ({ filter: memory.filter, label: event.label }),
                  {
                    // @ts-expect-error Operations O6: optimistic update returns mismatched read data
                    optimistic: () => [itemsRead.set({ filter: "all" }, { total: 1 })],
                  },
                ),
                O.saveItem.commit(
                  ({ memory, event }) => ({ filter: memory.filter, label: event.label }),
                  {
                    // @ts-expect-error Operations O6: optimistic must return ReadonlyArray<ReadWrite>
                    optimistic: () => [{ notReadWrite: true }],
                  },
                ),
              ],
            },
          },
        },
      },
    }));
  });
});

describe("Machines O4: check(snapshot, event) evaluates guards from snapshot without running a turn", () => {
  it("types snapshot and its event union, returns GuardOutcome, and refuses foreign or raw events", async () => {
    const p = await import("../../src/index.ts");
    const enter = Menu.E.Enter();
    const ping = HostDef.E.Ping();
    const stray = OtherDef.E.Stray();
    const listed = HostDef.E.Listed({ items: [] });

    expectTypeOf(Menu.id).toEqualTypeOf<"Palette/Menu">();

    // @ts-expect-error Machines O4: builds check; delete when built
    expectTypeOf(p.check(menuSnap, enter)).toEqualTypeOf<ExpectedGuardOutcome>();
    // @ts-expect-error Machines O4: builds check; delete when built
    expectTypeOf(p.check(hostSnap, ping)).toEqualTypeOf<ExpectedGuardOutcome>();
    // @ts-expect-error Machines O4: builds check; delete when built
    expectTypeOf(p.check(hostOutsideSnap, ping)).toEqualTypeOf<ExpectedGuardOutcome>();
    // @ts-expect-error Machines O4: refuses event from another definition
    expectTypeOf(p.check(menuSnap, stray)).toEqualTypeOf<ExpectedGuardOutcome>();
    // @ts-expect-error Machines O4: refuses raw string event name
    expectTypeOf(p.check(menuSnap, "Enter")).toEqualTypeOf<ExpectedGuardOutcome>();
    // @ts-expect-error Machines O4: refuses internal event
    expectTypeOf(p.check(hostSnap, listed)).toEqualTypeOf<ExpectedGuardOutcome>();
    // @ts-expect-error Machines O4: refuses non-Snapshot value
    expectTypeOf(p.check({}, enter)).toEqualTypeOf<ExpectedGuardOutcome>();

    // @ts-expect-error Machines O4: zero-annotation check helper infers boolean; delete when built
    expectTypeOf(p.check(menuSnap, enter)._tag === "Allowed").toEqualTypeOf<boolean>();
  });
});

describe("Types R1, G1-G6: Evidence, StepData, PlacedState, Fragment faces, and Story.fragment preserve definition types", () => {
  it("EvidenceIn<D> narrows Published, Emitted, PropsChanged, Minted, Paused, and Resumed, and rejects misspelled tags", () => {
    type Ev = (typeof hostRun.evidence)[number];

    expectTypeOf(hostRun.evidence[0]).toEqualTypeOf<Ev | undefined>();
    expectTypeOf<
      Extract<Ev, { readonly _tag: "Published" }>["_tag"]
    >().toEqualTypeOf<"Published">();
    // @ts-expect-error Types R1: misspelled Evidence tag is never
    expectTypeOf<Extract<Ev, { readonly _tag: "Publshed" }>["_tag"]>().toEqualTypeOf<"Published">();

    const published = hostRun.evidence.flatMap((e) => (e._tag === "Published" ? [e] : []));
    const emitted = hostRun.evidence.flatMap((e) => (e._tag === "Emitted" ? [e] : []));
    const propsChanged = hostRun.evidence.flatMap((e) => (e._tag === "PropsChanged" ? [e] : []));
    const minted = hostRun.evidence.flatMap((e) => (e._tag === "Minted" ? [e] : []));
    const paused = hostRun.evidence.flatMap((e) => (e._tag === "Paused" ? [e] : []));
    const resumed = hostRun.evidence.flatMap((e) => (e._tag === "Resumed" ? [e] : []));

    // FLOW_STATE_ALLOW_UNKNOWN: current erased Values payload on EvidenceIn
    type ValuesOpt = Readonly<Record<string, unknown>> | undefined;

    expectTypeOf(published[0]?.memory).toEqualTypeOf<ValuesOpt>();

    type ExpMem =
      | {
          readonly topic: string;
          readonly filter: string;
          readonly filters: ReadonlyArray<string>;
        }
      | undefined;

    type ExpEmit = { readonly message: string } | undefined;

    type ExpProps = { readonly limit: number } | undefined;

    type ExpMintedKey = { readonly filter: string } | undefined;

    type ExpSchedKey = { readonly item: string } | undefined;

    const pMem = published[0]?.memory;
    const ePay = emitted[0]?.payload;
    const pcProps = propsChanged[0]?.props;
    const mKey = minted[0]?.key;
    const psKey = paused[0]?.key;
    const rsKey = resumed[0]?.key;

    // @ts-expect-error Types R1: builds EvidencePayloadTypes; delete when built
    expectTypeOf(pMem).toEqualTypeOf<ExpMem>();
    // @ts-expect-error Types R1: Published memory never accepts wrong field shape
    expectTypeOf(pMem).toEqualTypeOf<{ readonly wrong: number } | undefined>();
    // @ts-expect-error Types R1: builds EvidencePayloadTypes; delete when built
    expectTypeOf(ePay).toEqualTypeOf<ExpEmit>();
    // @ts-expect-error Types R1: Emitted payload is { message: string }, never number
    expectTypeOf(ePay).toEqualTypeOf<number | undefined>();
    // @ts-expect-error Types R1: builds EvidencePayloadTypes; delete when built
    expectTypeOf(pcProps).toEqualTypeOf<ExpProps>();
    // @ts-expect-error Types R1: PropsChanged props holds limit, never string
    expectTypeOf(pcProps).toEqualTypeOf<string | undefined>();
    // @ts-expect-error Types R1: builds EvidencePayloadTypes; delete when built
    expectTypeOf(mKey).toEqualTypeOf<ExpMintedKey>();
    // @ts-expect-error Types R1: builds EvidencePayloadTypes; delete when built
    expectTypeOf(psKey).toEqualTypeOf<ExpSchedKey>();
    // @ts-expect-error Types R1: builds EvidencePayloadTypes; delete when built
    expectTypeOf(rsKey).toEqualTypeOf<ExpSchedKey>();
  });

  it("StepOf<Ds> narrows create, props, send, and emits payloads instead of Values", () => {
    const created = hostRun.steps.flatMap((s) => (s._tag === "create" ? [s] : []));
    const patched = hostRun.steps.flatMap((s) => (s._tag === "props" ? [s] : []));
    const sentSteps = hostRun.steps.flatMap((s) => (s._tag === "send" ? [s] : []));
    const emittedSteps = hostRun.steps.flatMap((s) => (s._tag === "emits" ? [s] : []));

    type HostStep = (typeof hostRun.steps)[number];

    expectTypeOf(sentSteps[0]).toEqualTypeOf<
      Extract<HostStep, { readonly _tag: "send" }> | undefined
    >();

    // FLOW_STATE_ALLOW_UNKNOWN: current erased Values patch on StepOf
    type ValuesOpt = Readonly<Record<string, unknown>> | undefined;

    expectTypeOf(patched[0]?.patch).toEqualTypeOf<ValuesOpt>();

    type ExpectedCreateInput = { readonly topic: string } | undefined;

    type ExpectedPatch =
      | {
          // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- partial props patch omits defaults
          readonly limit?: number;
        }
      | undefined;

    type ExpectedStepEmits = { readonly message: string } | undefined;

    type ExpectedSendEv =
      | { readonly _tag: "Save"; readonly label: string }
      | { readonly _tag: "Ping" };

    const createdInput = created[0]?.input;
    const createdProps = created[0]?.props;
    const patchedProps = patched[0]?.patch;
    const emitPayload = emittedSteps[0]?.emits[0]?.payload;
    const sentEv = sentSteps[0]?.event;

    expectTypeOf(createdInput).toEqualTypeOf<ValuesOpt>();
    // @ts-expect-error Types R1: builds StepDataTypes (create.input preserves Flow.input); delete when built
    expectTypeOf(createdInput).toEqualTypeOf<ExpectedCreateInput>();
    // @ts-expect-error Types R1: create step input holds topic string, never number
    expectTypeOf(createdInput).toEqualTypeOf<number | undefined>();
    // @ts-expect-error Types R1: builds StepDataTypes; delete when built
    expectTypeOf(createdProps).toEqualTypeOf<ExpectedPatch>();
    // @ts-expect-error Types R1: create step props holds limit, never string
    expectTypeOf(createdProps).toEqualTypeOf<string | undefined>();
    // @ts-expect-error Types R1: builds StepDataTypes; delete when built
    expectTypeOf(patchedProps).toEqualTypeOf<ExpectedPatch>();
    // @ts-expect-error Types R1: props patch holds limit, never string
    expectTypeOf(patchedProps).toEqualTypeOf<string | undefined>();
    // @ts-expect-error Types R1: builds StepDataTypes; delete when built
    expectTypeOf(emitPayload).toEqualTypeOf<ExpectedStepEmits>();
    // @ts-expect-error Types R1: emit payload is { message: string }, never number
    expectTypeOf(emitPayload).toEqualTypeOf<number | undefined>();
    // @ts-expect-error Types R1: builds StepDataTypes; delete when built
    expectTypeOf(sentEv).toEqualTypeOf<ExpectedSendEv | undefined>();
    // @ts-expect-error Types R1: send step event never accepts number
    expectTypeOf(sentEv).toEqualTypeOf<number | undefined>();
  });

  it("Flow.state refuses non-trait records on PlacedState", () => {
    expectTypeOf(
      Flow.state(["A"], { traits: { sub: SubWidget } }).options.traits.sub.id,
    ).toEqualTypeOf<"types/placements-check/SubWidget">();

    type TraitSlotParam = Parameters<typeof Flow.state>[1]["traits"][string];

    // oxlint-disable-next-line lint-bomb/no-object-type -- verifies Flow.state trait parameter is narrower than bare unknown/object
    type AcceptsArbitraryObject = object extends TraitSlotParam ? true : false;

    expectTypeOf<AcceptsArbitraryObject>().toEqualTypeOf<true>();
    // @ts-expect-error Types R1: builds PlacedStateTraits; delete when built
    expectTypeOf<AcceptsArbitraryObject>().toEqualTypeOf<false>();
  });

  it("Fragment shares Props, Emits, and Snapshot faces with Definition and preserves them in Story.fragment", () => {
    const BaseWidget = trait(
      {
        id: "types/placements-check/BaseWidget",
        emits: { Clicked: { id: Schema.String } },
        memory: { count: Flow.initial(Schema.Number, 0) },
      },
      () => ({}),
    );

    expectTypeOf<keyof typeof BaseWidget.Emits>().toEqualTypeOf<"Clicked">();
    expectTypeOf(
      trait({ id: "t/B", memory: { count: Flow.initial(Schema.Number, 0) } }, () => ({})).Memory
        .Type,
    ).toEqualTypeOf<{ readonly count: number }>();

    const subExits = { Done: Flow.exit({}) };

    expectTypeOf(
      subroutine({ id: "t/BSub", states: ["OPEN"], exits: subExits }, ({ S }) => ({
        default: S.OPEN,
      })).Memory.Type,
    ).toEqualTypeOf<Record<never, never>>();

    const nMem = {
      max: Flow.input(Schema.Number),
      n: Flow.initial(Schema.Number, 0),
    };

    const w = trait(
      { id: "t/W", hostEvents: { Bump: { by: Schema.Number } }, memory: nMem },
      () => ({}),
    );

    const sub = subroutine({ id: "t/S", states: ["OPEN"], exits: subExits }, ({ S }) => ({
      default: S.OPEN,
    }));

    trait(
      // @ts-expect-error Machines PT5, R2: fragments do not declare props
      { id: "t/BadW", props: { max: Schema.Number } },
      () => ({}),
    );
    subroutine(
      // @ts-expect-error Machines PT5, R2: fragments do not declare props
      { id: "t/BadS", states: ["OPEN"], exits: subExits, props: { label: Schema.String } },
      ({ S }) => ({ default: S.OPEN }),
    );

    // @ts-expect-error Types R1, Machines PT5: Fragment shares Props face (Empty); delete when built
    expectTypeOf<typeof w.Props.Type>().toEqualTypeOf<Record<never, never>>();
    // @ts-expect-error Types R1: Fragment Props is Empty, never number
    expectTypeOf<typeof w.Props.Type>().toEqualTypeOf<number>();
    // @ts-expect-error Types R1: builds FragmentFaceParity; delete when built
    expectTypeOf<typeof BaseWidget.Props.Type>().toEqualTypeOf<Record<never, never>>();
    // @ts-expect-error Types R1: builds FragmentFaceParity; delete when built
    expectTypeOf<typeof w.Snapshot.Type>().toEqualTypeOf<{
      readonly state: never;
      readonly memory: { readonly max: number; readonly n: number };
    }>();
    // @ts-expect-error Types R1: builds FragmentFaceParity; delete when built
    expectTypeOf<typeof sub.Props.Type>().toEqualTypeOf<Record<never, never>>();
    // @ts-expect-error Types R1: builds FragmentFaceParity; delete when built
    expectTypeOf<typeof sub.Snapshot.Type>().toEqualTypeOf<{
      readonly state: "OPEN";
      readonly memory: Record<never, never>;
    }>();

    expectTypeOf(Story.fragment(BaseWidget, { id: "types/placements-check/ok" })).toEqualTypeOf<
      FragmentStory<typeof BaseWidget>
    >();

    const baseStory = Story.fragment(BaseWidget, {
      id: "types/placements-check/base-frag",
    }).checkpoint("after");

    type BaseRun = Awaited<ReturnType<typeof baseStory.run>>;

    expectTypeOf<BaseRun["checkpoints"]["after"]["memory"]>().toEqualTypeOf<
      { readonly count: number } | undefined
    >();

    const fragStory = Story.fragment(w, { id: "types/placements-check/frag" })
      .enter({ max: 10 })
      .send(w.E.Bump({ by: 2 }))
      .checkpoint("after");

    type FragRun = Awaited<ReturnType<typeof fragStory.run>>;

    expectTypeOf<FragRun["checkpoints"]["after"]["memory"]>().toEqualTypeOf<
      { readonly max: number; readonly n: number } | undefined
    >();
    // @ts-expect-error Types R1: Fragment checkpoint memory never becomes number
    expectTypeOf<FragRun["checkpoints"]["after"]["memory"]>().toEqualTypeOf<number | undefined>();
    // @ts-expect-error Types R1: Story.fragment refuses wrong enter input shape
    void Story.fragment(w, { id: "types/placements-check/bad-in" }).enter({ wrong: 1 });
    void Story.fragment(
      // @ts-expect-error Types R1: Storied refuses non-fragment plain objects without Branded<"fragment">
      { id: "bad", Input: w.Input, Memory: w.Memory, Event: w.Event },
      { id: "x" },
    );

    const subStory = Story.fragment(sub, { id: "types/placements-check/sub" }).checkpoint("after");

    type SubRun = Awaited<ReturnType<typeof subStory.run>>;

    expectTypeOf<SubRun["checkpoints"]["after"]["memory"]>().toEqualTypeOf<
      Record<never, never> | undefined
    >();
  });

  it("Tab and RuntimeCut stay concrete and reject missing fields", () => {
    expectTypeOf<Tab["name"]>().toEqualTypeOf<string>();
    // @ts-expect-error Types R1: Tab name is string, never number
    expectTypeOf<Tab["name"]>().toEqualTypeOf<number>();
    expectTypeOf<RuntimeCut["lanes"][number]["operation"]>().toEqualTypeOf<string>();
    // @ts-expect-error Types R1: RuntimeCut lanes operation is string, never number
    expectTypeOf<RuntimeCut["lanes"][number]["operation"]>().toEqualTypeOf<number>();
  });
});
