// App and Runtime

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup, transaction } from "flow-state";
import { Story } from "flow-state/testing";

// Prose: TBD

// Example: a service a write needs, and the Layer that provides it
export class Mailer extends Context.Service<
  Mailer,
  { readonly send: (to: string) => Effect.Effect<void> }
>()("Docs/Mailer") {}

export const MailerLive = Layer.succeed(Mailer, { send: () => Effect.void });

export const welcome = transaction({
  id: "Docs/welcome",
  input: { to: Schema.String },
  key: ["to"],
  concurrency: "reject",
  services: [Mailer],
  commit: (input) => Mailer.use((mailer) => mailer.send(input.to)),
});

// Prose: TBD

// Example: a machine, an app and a setup that provides its services
export const Signup = definition({
  id: "Docs/Signup",
  states: ["FORM", "SENDING", "SENT"],
  events: { Join: { email: Schema.String } },
  internalEvents: { Welcomed: {}, Unsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    welcome: welcome.outcomes({ success: E.Welcomed, failure: {}, unknown: E.Unsure }),
  }),
});

export const SignupMachine = machine(Signup, ({ S, O }) => ({
  default: S.FORM,
  on: {
    Welcomed: S.SENT,
    Unsure: { target: S.FORM, actions: [O.welcome.cancel] },
  },
  states: {
    FORM: {
      on: {
        Join: {
          target: S.SENDING,
          actions: [O.welcome.commit(({ event }) => ({ to: event.email }))],
        },
      },
    },
    SENDING: {},
    SENT: {},
  },
}));

export const signupApp = app({ id: "signup", machines: { signup: SignupMachine } });
export const signupSetup = runtimeSetup({ app: signupApp, services: MailerLive });

// Prose: TBD

// Example: address an actor by ref and send it an event
export const Room = definition({
  id: "Docs/Room",
  states: ["QUIET", "BUSY"],
  events: { Enter: {}, Leave: {} },
  memory: {
    name: Flow.input(Schema.String),
    people: Flow.initial(Schema.Number, 0),
  },
});

export const RoomMachine = machine(Room, ({ S }) => ({
  default: S.QUIET,
  on: {
    Enter: {
      target: S.BUSY,
      updateMemory: ({ memory }) => ({ people: memory.people + 1 }),
    },
    Leave: {
      target: S.QUIET,
      updateMemory: ({ memory }) => ({ people: Math.max(0, memory.people - 1) }),
    },
  },
}));

export const kitchen = actorRef(RoomMachine, { name: "kitchen" });
export const lounge = actorRef(RoomMachine, { name: "lounge" });

export const roomsApp = app({ id: "rooms", machines: { room: RoomMachine } });
export const roomsSetup = runtimeSetup({ app: roomsApp });

// Prose: TBD

// Example: start a Runtime, send, read the snapshot and dispose
export const enters = Effect.gen(function* () {
  const runtime = roomsSetup.construct();

  yield* runtime.ready();
  runtime.ensureActor(kitchen).send(Room.E.Enter());

  const inKitchen = Option.getOrThrow(runtime.ensureActor(kitchen).getSnapshot());
  const inLounge = Option.getOrThrow(runtime.ensureActor(lounge).getSnapshot());

  assert.equal(inKitchen.state, "BUSY");
  assert.equal(inKitchen.memory.people, 1);
  assert.equal(inLounge.state, "QUIET");

  yield* runtime.dispose();
});

// Prose: TBD

// Example: see what a disposal leaves unsettled
export const disposes = Effect.gen(function* () {
  const runtime = roomsSetup.construct();

  yield* runtime.ready();
  runtime.ensureActor(kitchen).send(Room.E.Enter());

  assert.deepEqual(runtime.unsettledWrites(), []);

  yield* runtime.dispose();
});

// Prose: TBD

// Example: a Story of the rooms, ended with a disposed Runtime
export const closes = Story.app(roomsSetup, { id: "rooms/closes", fixtures: [], runRules: [] })
  .ensure(kitchen)
  .send(kitchen, Room.E.Enter())
  .send(kitchen, Room.E.Enter())
  .checkpoint("busy")
  .send(kitchen, Room.E.Leave())
  .checkpoint("fewer")
  .disposeRuntime();

// Example: check the Story
const closed = await closes.run();

assert.equal(closed.checkpoints.busy.read(kitchen)?.memory.people, 2);

assert.equal(closed.checkpoints.fewer.read(kitchen)?.memory.people, 1);

// Example: a Story of the signup, over the service's fixture
export const joins = Story.app(signupSetup, {
  id: "signup/joins",
  fixtures: [MailerLive],
  runRules: [],
})
  .ensure(actorRef(SignupMachine, "signup"))
  .send(actorRef(SignupMachine, "signup"), Signup.E.Join({ email: "ada@example.com" }))
  .checkpoint("sent");

// Example: check the Story
const joined = await joins.run();

assert.equal(joined.checkpoints.sent.read(actorRef(SignupMachine, "signup"))?.state, "SENT");
