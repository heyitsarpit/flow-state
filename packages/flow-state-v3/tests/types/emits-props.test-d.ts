import { Effect, type Option, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import {
  type Actor,
  type ActorRef,
  actorRef,
  app,
  definition,
  deny,
  Flow,
  type Machine,
  machine,
  runtimeSetup,
  type Snapshot,
  trait,
} from "../../src/index.ts";
import { type MachineStory, Story } from "../../src/host/testing/index.ts";

// Emits, props and guard ports (Machines O1, O2, O4, O7, O8; Runtime O3, O4; Testing O1; Host's
// emit listener inputs), two-sided: each positive line compiles with no annotation and is pinned
// exactly, each `@ts-expect-error` line names the rule that refuses it.

const zero = Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)));

const Screen = definition({
  id: "Types/Screen",
  states: ["CODE", "DONE"],
  events: { Code: { code: Schema.String } },
  memory: { email: Flow.initial(Schema.String, "") },
  emits: { SignedIn: { email: Schema.String }, Cleared: {} },
});

const ScreenMachine = machine(Screen, ({ S, emits }) => ({
  default: S.CODE,
  on: {
    Code: {
      target: S.DONE,
      emit: [
        emits.SignedIn.from(({ memory, event }) => {
          expectTypeOf(memory).toEqualTypeOf<{ readonly email: string }>();
          expectTypeOf(event).toEqualTypeOf<{ readonly code: string }>();

          return { email: memory.email };
        }),
        emits.Cleared(),
      ],
    },
  },
}));

const Pager = definition({
  id: "Types/Pager",
  states: ["READY"],
  events: { Next: {} },
  internalEvents: { Shrunk: {} },
  memory: { page: Flow.initial(Schema.Number, 0) },
  props: {
    total: zero,
    size: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(20))),
  },
  emits: { PageChanged: { page: Schema.Number } },
});

type PagerProps = { readonly total: number; readonly size: number };

// A helper typed from the definition, as a fixture writes one: no hand-written shape.
const pagesOf = (props: typeof Pager.Props.Type) => Math.ceil(props.total / props.size);

const PagerMachine = machine(Pager, ({ S, E, P, emits }) => ({
  default: S.READY,
  onProps: [
    P.total.change({
      when: (now, before) => {
        expectTypeOf(now).toEqualTypeOf<number>();
        expectTypeOf(before).toEqualTypeOf<number>();

        return now < before;
      },
      event: E.Shrunk,
    }),
  ],
  on: {
    Next: {
      guard: [
        ({ memory, props }) => {
          expectTypeOf(props).toEqualTypeOf<PagerProps>();

          return memory.page < pagesOf(props) - 1 || deny("LastPage");
        },
      ],
      updateMemory: ({ memory, props }) => {
        expectTypeOf(props).toEqualTypeOf<PagerProps>();

        return { page: Math.min(memory.page + 1, pagesOf(props) - 1) };
      },
      emit: [
        emits.PageChanged.from(({ memory, props }) => ({ page: (memory.page + 1) % props.total })),
      ],
    },
    Shrunk: { updateMemory: ({ props }) => ({ page: pagesOf(props) - 1 }) },
  },
}));

const Item = trait(
  {
    id: "Types/Item",
    hostEvents: { Check: {} },
    memory: { id: Flow.input(Schema.String), text: Flow.input(Schema.String) },
    emits: { Checked: { text: Schema.String } },
    guards: {
      mayCheck: Flow.guard({ text: Schema.String }),
      quiet: Flow.optional(Flow.guard({})),
    },
  },
  ({ emits, guards }) => ({
    on: {
      Check: {
        guard: [guards.mayCheck.from(({ memory }) => ({ text: memory.text })), guards.quiet],
        emit: [emits.Checked.from(({ memory }) => ({ text: memory.text }))],
      },
    },
  }),
);

const Card = trait(
  {
    id: "Types/Card",
    hostEvents: { CheckAll: {} },
    memory: {
      id: Flow.input(Schema.String),
      items: Flow.initial(
        Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String })),
        [],
      ),
    },
    traits: { checklist: Item.each({ of: "items", by: "id", max: 50 }) },
  },
  ({ E }) => ({
    traits: {
      checklist: {
        input: ({ item }) => ({ id: item.id, text: item.text }),
        guards: {
          mayCheck: ({ payload, memory }) => {
            expectTypeOf(payload).toEqualTypeOf<{ readonly text: string }>();

            return memory.id !== "" || deny("NoCard");
          },
        },
      },
    },
    on: { CheckAll: { raise: [E.checklist.Check] } },
  }),
);

const Board = definition({
  id: "Types/Board",
  states: ["OPEN"],
  events: { CheckAll: {} },
  memory: {
    cards: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
  },
  traits: { stack: Card.each({ of: "cards", by: "id", max: 10 }) },
  emits: { Opened: {} },
});

const BoardMachine = machine(Board, ({ S, E }) => ({
  default: S.OPEN,
  traits: { stack: { input: ({ item }) => ({ id: item.id }) } },
  on: { CheckAll: { raise: [E.stack.CheckAll] } },
}));

const emitting = app({
  id: "types-emits-props",
  machines: { screen: ScreenMachine, pager: PagerMachine, board: BoardMachine },
});

const runtime = runtimeSetup({ app: emitting }).construct();

const screenRef = actorRef(ScreenMachine, "screen");

const boardRef = actorRef(BoardMachine, "board");

describe("declared emits (Machines O2; Changes R19)", () => {
  it("an emit token takes its declared payload, bare or mapped, and nothing else", () => {
    expectTypeOf(
      machine(Screen, ({ S, emits }) => ({
        default: S.CODE,
        on: { Code: { emit: [emits.SignedIn({ email: "a" }), emits.Cleared()] } },
      })),
    ).toEqualTypeOf<Machine<typeof Screen, never, true>>();
    machine(Screen, ({ S, emits }) => ({
      default: S.CODE,
      on: {
        Code: {
          // @ts-expect-error Machines O2: SignedIn's payload is `{ email }`
          emit: [emits.SignedIn({ mail: "a" })],
        },
      },
    }));
    machine(Screen, ({ S, emits }) => ({
      default: S.CODE,
      // @ts-expect-error Machines O2: an emit the definition does not declare
      on: { Code: { emit: [emits.LoggedIn()] } },
    }));
    expectTypeOf(Screen.Emits.SignedIn.Type).toEqualTypeOf<{ readonly email: string }>();
  });

  it("onEmit takes a handler per root emit with its payload, and returns its stop", () => {
    const screen = runtime.ensureActor(screenRef);

    expectTypeOf(
      screen.onEmit({
        SignedIn: (payload) => expectTypeOf(payload).toEqualTypeOf<{ readonly email: string }>(),
        Cleared: (payload) => expectTypeOf(payload).toEqualTypeOf<Record<never, never>>(),
      }),
    ).toEqualTypeOf<() => void>();
    expectTypeOf(screen.onEmit({ SignedIn: () => undefined })).toEqualTypeOf<() => void>();
    expectTypeOf(screen.onEmit({})).toEqualTypeOf<() => void>();
    // @ts-expect-error Machines O2: no emit of that name
    screen.onEmit({ SignedIn: () => undefined, LoggedIn: () => undefined });
    // A root emit's handler takes its payload and nothing else, so a second parameter is refused.
    expectTypeOf<
      Parameters<NonNullable<Parameters<typeof screen.onEmit>[0]["SignedIn"]>>
    >().toEqualTypeOf<[payload: { readonly email: string }]>();
    // @ts-expect-error Host CallbackInputs: a root emit's listener hears its payload only
    screen.onEmit({ SignedIn: (_, { key }) => key });
  });

  it("a fragment's emits are heard under its slot path, with its innermost key and every key along the address", () => {
    const board = runtime.ensureActor(boardRef);

    expectTypeOf(
      board.onEmit({
        Opened: (payload) => expectTypeOf(payload).toEqualTypeOf<Record<never, never>>(),
        stack: {
          checklist: {
            Checked: (payload, { key, keys }) => {
              expectTypeOf(payload).toEqualTypeOf<{ readonly text: string }>();
              expectTypeOf(key).toEqualTypeOf<string>();
              expectTypeOf(keys).toEqualTypeOf<readonly [string, string]>();
            },
          },
        },
      }),
    ).toEqualTypeOf<() => void>();
    expectTypeOf(board.onEmit({ Opened: () => undefined })).toEqualTypeOf<() => void>();
    expectTypeOf(
      board.onEmit({ stack: { checklist: { Checked: () => undefined } } }),
    ).toEqualTypeOf<() => void>();
    // @ts-expect-error React O3: a fragment's emits are heard only under its instance name
    board.onEmit({ Opened: () => undefined, Checked: () => undefined });
    // @ts-expect-error Machines O1: a misspelt slot
    board.onEmit({ Opened: () => undefined, stak: { checklist: { Checked: () => undefined } } });
  });
});

describe("declared props (Machines O1, O7, O8; Runtime O3)", () => {
  it("a local actor takes props on create and setProps; a shared one has neither", () => {
    const pager = runtime.createActor(PagerMachine, { input: {}, props: { total: 95 } });

    pager.setProps({ size: 10 });
    pager.setProps({ total: undefined });
    expectTypeOf(pager.setProps)
      .parameter(0)
      .toEqualTypeOf<{ readonly [K in keyof PagerProps]?: PagerProps[K] | undefined }>();
    expectTypeOf(
      runtime.createActor(PagerMachine, { input: {}, props: { size: 10 } }).getSnapshot(),
    ).toEqualTypeOf<Option.Option<Snapshot<typeof Pager, "outside">>>();
    expectTypeOf(runtime.ensureActor(screenRef)).toEqualTypeOf<Actor<typeof Screen>>();
    expectTypeOf(actorRef(ScreenMachine, "other")).toEqualTypeOf<ActorRef<typeof Screen>>();
    // @ts-expect-error Machines O1: a prop is of its declared Schema
    pager.setProps({ total: "95" });
    // @ts-expect-error Machines O1: no prop of that name
    runtime.createActor(PagerMachine, { input: {}, props: { count: 1 } });
    // @ts-expect-error Runtime O3: a shared actor takes no props
    runtime.ensureActor(screenRef).setProps({});
    // @ts-expect-error Runtime O3: a machine that declares props has no shared actors
    actorRef(PagerMachine, "shared");
  });

  it("the snapshot shows props beside memory, and P names each prop", () => {
    expectTypeOf<Snapshot<typeof Pager, "outside">["props"]>().toEqualTypeOf<PagerProps>();
    expectTypeOf(
      machine(Pager, ({ S, E, P }) => ({
        default: S.READY,
        onProps: [P.size.change({ event: E.Shrunk })],
      })),
    ).toEqualTypeOf<Machine<typeof Pager, never, true>>();
    machine(Pager, ({ S, E, P }) => ({
      default: S.READY,
      // @ts-expect-error Machines O7: no prop of that name
      onProps: [P.count.change({ event: E.Shrunk })],
    }));
  });

  it("Story.machine's props step and its options take the declaration's props and input exactly", () => {
    type Pagers = MachineStory<never, typeof Pager>;

    expectTypeOf<Parameters<Pagers["props"]>[0]>().toEqualTypeOf<{
      readonly [K in keyof PagerProps]?: PagerProps[K] | undefined;
    }>();
    expectTypeOf<
      NonNullable<Parameters<typeof Story.machine<typeof Pager>>[1]["input"]>
    >().toEqualTypeOf<Record<never, never>>();
    // @ts-expect-error Testing O1: a prop is of its declared Schema
    Story.machine(PagerMachine, { id: "types/pager-wrong", props: { total: "3" }, runRules: [] });
  });

  it("Story.machine takes props and a props step typed by the declaration", () => {
    expectTypeOf(
      Story.machine(PagerMachine, { id: "types/pager", props: { total: 3 }, runRules: [] })
        .props({ size: 1 })
        .checkpoint("one").id,
    ).toEqualTypeOf<string>();
    // @ts-expect-error Testing O1: no prop of that name
    Story.machine(PagerMachine, { id: "types/pager-bad", runRules: [] }).props({ count: 1 });
  });
});

describe("guard ports (Machines O1, O4)", () => {
  const Shelf = definition({
    id: "Types/Shelf",
    states: ["OPEN"],
    events: {},
    memory: {
      lines: Flow.initial(
        Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String })),
        [],
      ),
    },
    traits: { items: Item.each({ of: "lines", by: "id", max: 50 }) },
  });

  it("a host fills a required guard with its declared payload and its own memory; an optional one may be left unfilled", () => {
    expectTypeOf(
      machine(Shelf, ({ S }) => ({
        default: S.OPEN,
        traits: {
          items: {
            input: ({ item }) => ({ id: item.id, text: item.text }),
            guards: {
              mayCheck: ({ payload, memory }) => {
                expectTypeOf(payload).toEqualTypeOf<{ readonly text: string }>();

                return memory.lines.length > 1 || deny("LastItem");
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof Shelf, never, true>>();
    machine(Shelf, ({ S }) => ({
      default: S.OPEN,
      traits: {
        // @ts-expect-error Machines O1: a required guard port left unfilled
        items: { input: ({ item }) => ({ id: item.id, text: item.text }) },
      },
    }));
  });
});

describe("context-slot wiring (Actors R18; routed with props, both type a machine's inputs)", () => {
  const Account = definition({
    id: "Types/Account",
    states: ["IN"],
    events: {},
    memory: { who: Flow.initial(Schema.String, "") },
  });

  const AccountMachine = machine(Account, ({ S }) => ({ default: S.IN }));

  const Badge = definition({
    id: "Types/Badge",
    states: ["SHOWN"],
    events: {},
    context: { who: Flow.context(Account.M.who) },
  });

  const BadgeMachine = machine(Badge, ({ S }) => ({ default: S.SHOWN }));

  it("a slot is wired to a ref of its provider's machine, and to no other", () => {
    const wired = app({
      id: "types-wired",
      machines: {
        account: AccountMachine,
        badge: { machine: BadgeMachine, context: { who: actorRef(AccountMachine, "a") } },
      },
    });

    expectTypeOf(wired.machines.badge.machine).toEqualTypeOf<typeof BadgeMachine>();
    app({
      id: "types-miswired",
      machines: {
        account: AccountMachine,
        // @ts-expect-error Actors R18: `who` is provided by Account, not Screen
        badge: { machine: BadgeMachine, context: { who: screenRef } },
      },
    });
  });
});

describe("the Story's emits step and a fragment Story's guard answers (Testing O1)", () => {
  const story = Story.app(runtimeSetup({ app: emitting }), {
    id: "types/told",
    fixtures: [],
    runRules: [],
  });

  it("an emits step names the actor's own emits with their payloads, and an address for a fragment's", () => {
    expectTypeOf(
      story.emits(screenRef, [
        { name: "SignedIn", payload: { email: "a" } },
        { name: "Cleared", payload: {} },
      ]),
    ).toEqualTypeOf<typeof story>();
    expectTypeOf(
      story.emits(boardRef, [
        { name: "Checked", payload: { text: "a" }, address: "stack[c1]/checklist[i1]" },
      ]),
    ).toEqualTypeOf<typeof story>();
    // @ts-expect-error Testing O1: no emit of that name
    story.emits(screenRef, [{ name: "LoggedIn", payload: {} }]);
    // @ts-expect-error Testing O1: SignedIn's payload is `{ email }`
    story.emits(screenRef, [{ name: "SignedIn", payload: { mail: "a" } }]);
    // @ts-expect-error Testing O1: a root emit lists no address
    story.emits(screenRef, [{ name: "Cleared", payload: {}, address: "stack[c1]" }]);
    // @ts-expect-error Testing O1: a fragment's emit lists its address
    story.emits(boardRef, [{ name: "Checked", payload: { text: "a" } }]);
  });

  it("a fragment Story answers the guards its fragment asks, true or a denial, by name", () => {
    const alone = Story.fragment(Item, { id: "types/item-alone", runRules: [] });

    expectTypeOf(alone.guards({ mayCheck: true, quiet: deny("NotNow") })).toEqualTypeOf<
      typeof alone
    >();
    expectTypeOf(alone.guards({ mayCheck: deny("NotYours") })).toEqualTypeOf<typeof alone>();
    // @ts-expect-error Testing O1: no guard of that name
    alone.guards({ mayChek: true });
    // @ts-expect-error Machines O4: a guard answers true or a denial, never false
    alone.guards({ mayCheck: false });
  });
});

describe("helpers typed from the declaration's Schemas (Types: no hand-written shape)", () => {
  it("a helper typed from a definition's or a fragment's emit Schema takes the payload exactly", () => {
    const signedInText = (payload: typeof Screen.Emits.SignedIn.Type) => payload.email;
    const checkedText = (payload: typeof Item.Emits.Checked.Type) => payload.text;

    expectTypeOf(signedInText).parameter(0).toEqualTypeOf<{ readonly email: string }>();
    expectTypeOf(checkedText).parameter(0).toEqualTypeOf<{ readonly text: string }>();
    // @ts-expect-error Machines O2: SignedIn's payload has no `text`
    signedInText({ text: "a" });
  });

  it("a guard port's mapper reads the part's memory and event", () => {
    trait(
      {
        id: "Types/Asker",
        hostEvents: { Ask: { n: Schema.Number } },
        memory: { label: Flow.initial(Schema.String, "") },
        guards: { fits: Flow.guard({ length: Schema.Number }) },
      },
      ({ guards }) => ({
        on: {
          Ask: {
            guard: [
              guards.fits.from(({ memory, event }) => {
                expectTypeOf(memory).toEqualTypeOf<{ readonly label: string }>();
                expectTypeOf(event).toEqualTypeOf<{ readonly n: number }>();

                return { length: event.n };
              }),
            ],
          },
        },
      }),
    );
  });
});
