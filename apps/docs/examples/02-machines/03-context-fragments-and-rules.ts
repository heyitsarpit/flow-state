// Context, fragments and rules

// Prose: TBD

import assert from "node:assert/strict";
import { Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
  subroutine,
  trait,
} from "flow-state";
import { Story } from "flow-state/testing";

// Prose: TBD

// Example: a machine that reads another machine's memory
export const Account = definition({
  id: "Docs/Account",
  states: ["OUT", "IN"],
  events: { SignIn: { who: Schema.String }, SignOut: {} },
  memory: { who: Flow.initial(Schema.String, "") },
});

export const AccountMachine = machine(Account, ({ S }) => ({
  default: S.OUT,
  states: {
    OUT: { on: { SignIn: { target: S.IN, updateMemory: ({ event }) => ({ who: event.who }) } } },
    IN: { on: { SignOut: { target: S.OUT, updateMemory: () => ({ who: "" }) } } },
  },
}));

export const Note = definition({
  id: "Docs/Note",
  states: ["EDITING"],
  events: { Save: { text: Schema.String } },
  memory: { saved: Flow.initial(Schema.String, "") },
  context: { author: Flow.context(Account.M.who) },
});

export const NoteMachine = machine(Note, ({ S }) => ({
  default: S.EDITING,
  states: {
    EDITING: {
      on: {
        Save: {
          guard: [({ context }) => (context.author ?? "") !== "" || deny("SignedOut")],
          updateMemory: ({ event, context }) => ({
            saved: `${context.author ?? ""}: ${event.text}`,
          }),
        },
      },
    },
  },
}));

// Prose: TBD

// Example: wire the context in the app
export const me = actorRef(AccountMachine, "me");

export const notesApp = app({
  id: "notes",
  machines: {
    account: AccountMachine,
    note: { machine: NoteMachine, context: { author: me } },
  },
});

export const note = actorRef(NoteMachine, "note");

export const notes = Story.app(runtimeSetup({ app: notesApp }), {
  id: "notes/saves",
  fixtures: [],
  runRules: [],
})
  .ensure(me)
  .ensure(note)
  .send(me, Account.E.SignIn({ who: "ada" }))
  .send(note, Note.E.Save({ text: "hello" }))
  .checkpoint("saved");

// Example: check the note read the account
const saved = await notes.run();

assert.equal(saved.checkpoints.saved.read(note)?.memory.saved, "ada: hello");

// Prose: TBD

// Example: a trait reused by a machine
export const Tally = trait(
  {
    id: "Docs/Tally",
    hostEvents: { Bump: {} },
    memory: { count: Flow.initial(Schema.Number, 0) },
  },
  () => ({
    on: { Bump: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } },
  }),
);

export const Page = definition({
  id: "Docs/Page",
  states: ["SHOWN"],
  events: {},
  memory: {},
  traits: { views: Tally },
});

export const PageMachine = machine(Page, ({ S }) => ({
  default: S.SHOWN,
  states: { SHOWN: {} },
}));

// Prose: TBD

// Example: a subroutine that exits with a result
export const Upload = subroutine(
  {
    id: "Docs/Upload",
    states: ["RUNNING"],
    default: "RUNNING",
    hostEvents: { Finish: {}, Abort: {} },
    exits: { Done: Flow.exit({}), Aborted: Flow.exit({ reason: Schema.String }) },
    memory: {},
  },
  ({ exits }) => ({
    on: {
      Finish: exits.Done,
      Abort: exits.Aborted.from(() => ({ reason: "aborted" })),
    },
  }),
);

export const Uploader = definition({
  id: "Docs/Uploader",
  states: [{ BUSY: Upload }, "DONE", "FAILED"],
  events: { Finish: {} },
  memory: {},
});

export const UploaderMachine = machine(Uploader, ({ S, E }) => ({
  default: S.BUSY,
  states: {
    BUSY: {
      exits: { Done: S.DONE, Aborted: S.FAILED },
      on: { Finish: { raise: [E.BUSY.Finish] } },
    },
    DONE: {},
    FAILED: {},
  },
}));

export const uploader = actorRef(UploaderMachine, "uploader");

export const uploads = Story.app(
  runtimeSetup({ app: app({ id: "uploader", machines: { uploader: UploaderMachine } }) }),
  {
    id: "uploader/uploads",
    fixtures: [],
    runRules: [],
  },
)
  .ensure(uploader)
  .send(uploader, Uploader.E.Finish({}))
  .checkpoint("done");

// Example: check the subroutine exited into DONE
const uploaded = await uploads.run();

assert.equal(uploaded.checkpoints.done.read(uploader)?.state, "DONE");

// Prose: TBD

// Example: rules that must always hold
export const Meter = definition({
  id: "Docs/Meter",
  states: ["IDLE"],
  events: { Tick: {} },
  memory: { count: Flow.initial(Schema.Number, 0) },
});

export const MeterMachine = machine(Meter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: { on: { Tick: { updateMemory: ({ memory }) => ({ count: memory.count + 1 }) } } },
  },
})).rules(({ E, turn }) => ({
  invariants: {
    NeverNegative: ({ memory }) => memory.count >= 0,
  },
  turns: {
    TickGrows: turn({
      on: E.Tick,
      check: ({ before, after }) => after.memory.count === before.memory.count + 1,
    }),
  },
}));

export const meter = actorRef(MeterMachine, "meter");

export const ticks = Story.app(
  runtimeSetup({ app: app({ id: "meter", machines: { meter: MeterMachine } }) }),
  {
    id: "meter/ticks",
    fixtures: [],
    runRules: [],
  },
)
  .ensure(meter)
  .send(meter, Meter.E.Tick({}))
  .send(meter, Meter.E.Tick({}))
  .checkpoint("ticked");

// Example: check the rules held
const ticked = await ticks.run();

assert.equal(ticked.checkpoints.ticked.read(meter)?.memory.count, 2);
