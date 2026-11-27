import { describe, expectTypeOf, it } from "vite-plus/test";
import { Schema } from "effect";
import {
  definition,
  type EachOf,
  Flow,
  type Machine,
  machine,
  type Placement,
  subroutine,
  trait,
} from "../../src/index.ts";
import { evidenceOf, type FragmentStory, Story } from "../../src/host/testing/index.ts";
import { Sensor } from "../../fixtures/home/machines/sensor.ts";
import { Room } from "../../fixtures/home/machines/room.ts";
import { ThreeDSecure } from "../../fixtures/shop/machines/three-d-secure.ts";
import { Composer } from "../../fixtures/chat/machines/composer.ts";
import { putImage } from "../../fixtures/draft/operations/writes.ts";

// Fragment typing (Machines O1; Types R9; Testing O1), two-sided: each positive line compiles with
// no annotation, each `@ts-expect-error` line names the rule that refuses it. It joins the type
// check with the fixtures it reads.

describe("a placed fragment's tokens and fillings (Machines O1, O8)", () => {
  it("an `.each` slot's raise tokens are the trait's events, under the slot's name", () => {
    expectTypeOf(Room.E.probes.Pause).not.toBeAny();
    expectTypeOf(Room.E.SetTarget.Type).toEqualTypeOf<{ readonly celsius: number }>();
    // @ts-expect-error Machines O1: a misspelt slot is a type error
    void Room.E.probez;
    // @ts-expect-error Machines O1: a trait's own event is reached only through its slot
    void Room.E.Pause;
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

    expectTypeOf(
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
      })),
    ).toEqualTypeOf<Machine<typeof Note, never, true>>();

    void machine(Note, ({ S }) => ({
      default: S.OPEN,
      // @ts-expect-error Machines O1: an input filler returns the fragment's Input, `label` included
      traits: { chips: { input: () => ({}) } },
    }));

    expectTypeOf(
      definition({
        id: "Types/NoteOk",
        states: ["OPEN"],
        events: {},
        memory: { tags: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
        traits: { chips: Tag.each({ of: "tags", by: "id", max: 5 }) },
      }).id,
    ).toEqualTypeOf<"Types/NoteOk">();

    void definition({
      id: "Types/NoteBad",
      states: ["OPEN"],
      events: {},
      memory: { tags: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
      // @ts-expect-error Machines O1: `of` names a list field of the host's memory
      traits: { chips: Tag.each({ of: "nope", by: "id", max: 5 }) },
    });

    void definition({
      id: "Types/NoteClash",
      states: ["OPEN"],
      events: {},
      memory: {
        chips: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []),
      },
      // @ts-expect-error Machines O1: a trait slot and a memory field share one namespace
      traits: { chips: Tag.each({ of: "chips", by: "id", max: 5 }) },
    });

    void definition({
      id: "Types/NoteNoKey",
      states: ["OPEN"],
      events: {},
      memory: { tags: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
      // @ts-expect-error Machines O1: an `.each` over a list names its entries' key field with `by`
      traits: { chips: Tag.each({ of: "tags", max: 5 }) },
    });

    expectTypeOf(
      definition({
        id: "Types/NoteByKey",
        states: ["OPEN"],
        events: {},
        memory: {
          tags: Flow.initial(
            Schema.Record(Schema.String, Schema.Struct({ label: Schema.String })),
            {},
          ),
        },
        traits: { chips: Tag.each({ of: "tags", max: 5 }) },
      }).id,
    ).toEqualTypeOf<"Types/NoteByKey">();
  });

  it("a subroutine's exits are filled with their payloads typed", () => {
    expectTypeOf(ThreeDSecure.E.Answered({ authId: "a" })).toEqualTypeOf<
      { readonly _tag: "Answered" } & { readonly authId: string }
    >();
    // @ts-expect-error Machines O1: a hostEvent's payload is checked by its fields
    ThreeDSecure.E.Answered({ code: "x" });
  });
});

describe("a listed cancel's disposal option (Changes R16)", () => {
  it("`O.x.cancel({ onDispose: false })` is listed in `whenAbandoned`; only `false` is taken, and only on a cancel", () => {
    const put = trait(
      {
        id: "Types/Put",
        internalEvents: { Stored: {}, Unsure: Flow.uncertain({}) },
        memory: { image: Flow.input(Schema.String) },
        operations: ({ E }) => ({
          putImage: putImage.outcomes({ success: E.Stored, failure: {}, unknown: E.Unsure }),
        }),
      },
      ({ O }) => ({
        whenAbandoned: [O.putImage.cancel, O.putImage.cancel({ onDispose: false })],
      }),
    );

    expectTypeOf(put.id).toEqualTypeOf<"Types/Put">();
    expectTypeOf(trait({ id: "Types/PutPlain" }, () => ({})).id).toEqualTypeOf<"Types/PutPlain">();
    void trait(
      {
        id: "Types/PutTrue",
        internalEvents: { Stored: {}, Unsure: Flow.uncertain({}) },
        memory: { image: Flow.input(Schema.String) },
        operations: ({ E }) => ({
          putImage: putImage.outcomes({ success: E.Stored, failure: {}, unknown: E.Unsure }),
        }),
      },
      // @ts-expect-error Changes R16: `onDispose` takes only `false` (a listed cancel fires on disposal by default)
      ({ O }) => ({ whenAbandoned: [O.putImage.cancel({ onDispose: true })] }),
    );
    void trait(
      {
        id: "Types/PutTypo",
        internalEvents: { Stored: {}, Unsure: Flow.uncertain({}) },
        memory: { image: Flow.input(Schema.String) },
        operations: ({ E }) => ({
          putImage: putImage.outcomes({ success: E.Stored, failure: {}, unknown: E.Unsure }),
        }),
      },
      // @ts-expect-error Changes R16: a misspelt option is a type error
      ({ O }) => ({ whenAbandoned: [O.putImage.cancel({ onDisposed: false })] }),
    );
  });
});

describe("Story.fragment (Testing O1)", () => {
  it("takes a trait or a subroutine, and refuses a machine", () => {
    expectTypeOf(
      Story.fragment(ThreeDSecure, { id: "types/fragment-subroutine", runRules: [] }),
    ).toEqualTypeOf<FragmentStory<typeof ThreeDSecure>>();
    expectTypeOf(
      Story.fragment(Sensor, { id: "types/fragment-trait", runRules: [] }),
    ).toEqualTypeOf<FragmentStory<typeof Sensor>>();

    const M = machine(definition({ id: "Types/M", states: ["A"], events: {} }), ({ S }) => ({
      default: S.A,
    }));

    // @ts-expect-error Testing O1: handing the wrong kind of subject to a constructor is a type error
    Story.fragment(M, { id: "types/fragment-machine", runRules: [] });
  });
});

describe("a fragment's typed face (Machines O1; Types R9)", () => {
  it("`typeof Composer.Memory.Type` and `typeof Composer.E.Attach.Type` type a helper, as a definition's do", () => {
    const attached = (
      memory: typeof Composer.Memory.Type,
      attach: typeof Composer.E.Attach.Type,
    ) => [...memory.attachments, { ref: attach.ref, chunks: attach.chunks }];

    expectTypeOf(attached).returns.toEqualTypeOf<
      Array<{ readonly ref: string; readonly chunks: number }>
    >();
    expectTypeOf(Composer.Input.Type).toEqualTypeOf<{
      readonly replyTo: string;
      readonly text: string;
    }>();

    expectTypeOf(
      (memory: typeof Composer.Memory.Type) => memory.text,
    ).returns.toEqualTypeOf<string>();

    const draftOf = (memory: typeof Composer.Memory.Type) => {
      // @ts-expect-error Machines O1: a field the fragment's memory does not declare
      const draft: string = memory.draft;

      return draft;
    };

    expectTypeOf(draftOf).returns.toEqualTypeOf<string>();
    expectTypeOf(Composer.E.Attach({ ref: "a", chunks: 1 })).toEqualTypeOf<
      { readonly _tag: "Attach" } & { readonly ref: string; readonly chunks: number }
    >();
    // @ts-expect-error Machines O1: a payload field the event does not declare
    Composer.E.Attach({ ref: "a", chunks: 1, size: 2 });
  });

  it("a trait's handlers read typed `memory` and `event`, and write only its memory", () => {
    const counter = trait(
      {
        id: "Types/Counter",
        hostEvents: { Add: { by: Schema.Number } },
        memory: { label: Flow.input(Schema.String), count: Flow.initial(Schema.Number, 0) },
      },
      () => ({
        on: {
          Add: {
            updateMemory: ({ event, memory }) => {
              expectTypeOf(event).toEqualTypeOf<{ readonly by: number }>();

              return { count: memory.count + event.by, label: `${memory.label}+` };
            },
          },
        },
      }),
    );

    expectTypeOf(trait({ id: "Types/Plain" }, () => ({})).id).toEqualTypeOf<"Types/Plain">();
    expectTypeOf(counter.Memory.Type).toEqualTypeOf<{
      readonly label: string;
      readonly count: number;
    }>();
    void trait(
      {
        id: "Types/CounterBad",
        hostEvents: { Add: { by: Schema.Number } },
        memory: { count: Flow.initial(Schema.Number, 0) },
      },
      // @ts-expect-error Machines O1: a handler writes only fields the fragment's memory declares
      () => ({ on: { Add: { updateMemory: () => ({ total: 1 }) } } }),
    );
  });

  it("a subroutine's exits are targets as states are, `.from` checked against the exit's payload", () => {
    const Ask = subroutine(
      {
        id: "Types/Ask",
        states: ["ASKING"],
        hostEvents: { Said: { text: Schema.String }, Quit: {} },
        exits: { Answered: Flow.exit({ text: Schema.String }), Quit: Flow.exit({}) },
        memory: {},
      },
      ({ S, exits }) => ({
        default: S.ASKING,
        on: {
          Said: exits.Answered.from(({ event }) => ({ text: event.text })),
          Quit: [{ target: exits.Quit }],
        },
      }),
    );

    expectTypeOf(Ask.State.Type).toEqualTypeOf<"ASKING">();
    expectTypeOf(
      subroutine(
        { id: "Types/AskOk", hostEvents: { Quit: {} }, exits: { Quit: Flow.exit({}) } },
        ({ exits }) => ({ on: { Quit: exits.Quit } }),
      ).id,
    ).toEqualTypeOf<"Types/AskOk">();

    void subroutine(
      {
        id: "Types/AskBare",
        hostEvents: { Said: { text: Schema.String } },
        exits: { Answered: Flow.exit({ text: Schema.String }) },
      },
      // @ts-expect-error Machines O1: a bare exit with a payload fills no field
      ({ exits }) => ({ on: { Said: exits.Answered } }),
    );
    void subroutine(
      {
        id: "Types/AskWrong",
        hostEvents: { Said: { text: Schema.String } },
        exits: { Answered: Flow.exit({ text: Schema.String }) },
      },
      // @ts-expect-error Machines O1: an exit's mapper returns the exit's payload
      ({ exits }) => ({ on: { Said: exits.Answered.from(() => ({ words: "x" })) } }),
    );
  });

  it("a host fills a subroutine state's input, callbacks and exits, their payloads typed", () => {
    const Host = definition({
      id: "Types/Host",
      states: ["IDLE", { CHALLENGE: ThreeDSecure }],
      events: { Help: {} },
      memory: { intentId: Flow.initial(Schema.String, ""), auth: Flow.initial(Schema.String, "") },
    });

    expectTypeOf(Host.State.Type).toEqualTypeOf<
      "IDLE" | "CHALLENGE.OPEN.BANK" | "CHALLENGE.OPEN.WAITING" | "CHALLENGE.HELP"
    >();

    expectTypeOf(
      machine(Host, ({ S, E }) => ({
        default: S.IDLE,
        states: {
          CHALLENGE: {
            input: ({ memory }) => ({ intentId: memory.intentId }),
            callbacks: { onLeftOpen: {} },
            exits: {
              Passed: {
                target: S.IDLE,
                updateMemory: ({ payload }) => {
                  expectTypeOf(payload).toEqualTypeOf<{ readonly authId: string }>();

                  return { auth: payload.authId };
                },
              },
              Declined: S.IDLE,
              TimedOut: S.IDLE,
            },
            on: { Help: { raise: [E.CHALLENGE.Help] } },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof Host, never, true>>();

    void machine(Host, ({ S }) => ({
      default: S.IDLE,
      states: {
        CHALLENGE: {
          input: ({ memory }) => ({ intentId: memory.intentId }),
          callbacks: { onLeftOpen: {} },
          // @ts-expect-error Machines O1: every exit of a placed subroutine is filled
          exits: { Passed: S.IDLE, Declined: S.IDLE },
        },
      },
    }));

    void machine(Host, ({ S }) => ({
      default: S.IDLE,
      states: {
        CHALLENGE: {
          // @ts-expect-error Machines O1: an input filler returns the fragment's Input
          input: ({ memory }) => ({ intent: memory.intentId }),
          callbacks: { onLeftOpen: {} },
          exits: { Passed: S.IDLE, Declined: S.IDLE, TimedOut: S.IDLE },
        },
      },
    }));
  });

  it("an optional callback may be left unfilled; a plain one may not", () => {
    const Field = trait(
      {
        id: "Types/Field",
        hostEvents: {},
        callbacks: {
          onChange: Flow.callback({ text: Schema.String }),
          onBlur: Flow.optional(Flow.callback({})),
        },
      },
      () => ({}),
    );

    const Form = definition({
      id: "Types/Form",
      states: ["OPEN"],
      events: {},
      memory: { text: Flow.initial(Schema.String, "") },
      traits: { field: Field },
    });

    expectTypeOf(
      machine(Form, ({ S }) => ({
        default: S.OPEN,
        traits: {
          field: {
            callbacks: { onChange: { updateMemory: ({ payload }) => ({ text: payload.text }) } },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof Form, never, true>>();
    void machine(Form, ({ S }) => ({
      default: S.OPEN,
      // @ts-expect-error Machines O1: a callback that is not `Flow.optional` is filled
      traits: { field: { callbacks: { onBlur: {} } } },
    }));
  });

  it("a host raises into a slot with the slot's event payload; a reset placement takes its selector", () => {
    expectTypeOf(
      machine(Room, ({ S, E }) => ({
        default: S.OFFLINE,
        on: {
          HubFailed: { raise: [E.probes.Fault.from(({ event }) => ({ ids: event.ids }))] },
          SensorFailed: { raise: [E.probes.Fault.from(({ event }) => ({ ids: [event.id] }))] },
          Calibrate: { raise: [E.probes.Calibrate] },
        },
        states: {
          ONLINE: {
            default: S.ONLINE.IDLE,
            traits: {
              probes: {
                input: ({ item, memory }) => ({ id: item.id, room: memory.room, kind: item.kind }),
                callbacks: { onFailed: {} },
              },
            },
          },
        },
      })),
    ).toEqualTypeOf<Machine<typeof Room, never, true>>();

    void machine(Room, ({ S, E }) => ({
      default: S.OFFLINE,
      on: {
        // @ts-expect-error Machines O1: a raise's mapper returns the slot event's payload
        SensorFailed: { raise: [E.probes.Fault.from(({ event }) => ({ id: event.id }))] },
        // @ts-expect-error Machines O1: a bare raise with a payload fills no field
        Calibrate: { raise: [E.probes.Fault] },
      },
      states: {
        ONLINE: {
          default: S.ONLINE.IDLE,
          traits: {
            probes: {
              input: ({ item, memory }) => ({ id: item.id, room: memory.room, kind: item.kind }),
              callbacks: { onFailed: {} },
            },
          },
        },
      },
    }));

    const Reset = trait({ id: "Types/Reset", memory: {} }, () => ({}));

    expectTypeOf(Reset.each({ of: "xs", max: 1 })).toEqualTypeOf<
      Placement<typeof Reset, EachOf<"xs", never>>
    >();
    // @ts-expect-error Machines O1: `.resetOn` exists only on a plain placement, not after `.each`
    Reset.each({ of: "xs", max: 1 }).resetOn(Schema.String);

    const Holder = definition({
      id: "Types/Holder",
      states: ["OPEN"],
      events: {},
      memory: { q: Flow.initial(Schema.String, "") },
      traits: { reset: Reset.resetOn(Schema.String) },
    });

    expectTypeOf(
      machine(Holder, ({ S }) => ({
        default: S.OPEN,
        traits: { reset: { resetOn: ({ memory }) => memory.q } },
      })),
    ).toEqualTypeOf<Machine<typeof Holder, never, true>>();
    // @ts-expect-error Machines O1: a reset placement's selector is filled
    void machine(Holder, ({ S }) => ({ default: S.OPEN }));
  });

  it("a fragment Story's `enter` takes the fragment's Input, `send` its events, `run` its checkpoints", async () => {
    const story = Story.fragment(ThreeDSecure, { id: "types/fragment-typed", runRules: [] })
      .enter({ intentId: "pi_1" })
      .send(ThreeDSecure.E.Answered({ authId: "a" }))
      .checkpoint("answered");

    const run = await story.run();

    expectTypeOf<keyof typeof run.checkpoints>().toEqualTypeOf<"answered">();
    expectTypeOf(
      Story.fragment(ThreeDSecure, { id: "types/fragment-again", runRules: [] }),
    ).toEqualTypeOf<FragmentStory<typeof ThreeDSecure>>();
    expectTypeOf(evidenceOf(run, ThreeDSecure.exits.Passed)[0]?.exit).toEqualTypeOf<
      "Passed" | undefined
    >();
    expectTypeOf(evidenceOf(run, ThreeDSecure.callbacks.onLeftOpen)[0]?.fragment).toEqualTypeOf<
      "Shop/ThreeDSecure" | undefined
    >();
    // @ts-expect-error Testing O1: an exit the subroutine does not declare
    evidenceOf(run, ThreeDSecure.exits.Escaped);
    // @ts-expect-error Testing O1: a checkpoint the Story never names
    void run.checkpoints.missing;
    const badFrag = Story.fragment(ThreeDSecure, { id: "types/fragment-bad", runRules: [] });

    expectTypeOf<Parameters<typeof badFrag.enter>>().toEqualTypeOf<
      [input: { readonly intentId: string }]
    >();
    // @ts-expect-error Testing O1: `enter` takes the fragment's Input
    void badFrag.enter({ intent: "pi_1" });
  });
});
