// The app every host proof renders: notes the server writes and a reader may type over, kept in
// the browser's store, and badges held only in memory, which keep the server's text only while
// something holds them.
import { Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state-v3";
import { layerIndexedDb } from "flow-state-v3/persistence";

const written = (id, persist) =>
  definition({
    id,
    persist,
    states: ["SHOWN"],
    events: { Write: { text: Schema.String } },
    memory: { text: Flow.initial(Schema.String, "") },
  });

export const Note = written("Host/Note", true);
export const Badge = written("Host/Badge", false);

const writes = (definition) =>
  machine(definition, ({ S }) => ({
    default: S.SHOWN,
    on: { Write: { updateMemory: ({ event }) => ({ text: event.text }) } },
  }));

const NoteMachine = writes(Note);
const BadgeMachine = writes(Badge);

export const noteOf = (name) => actorRef(NoteMachine, name);
export const badgeOf = (name) => actorRef(BadgeMachine, name);

export const hostApp = app({ id: "host", machines: { notes: NoteMachine, badges: BadgeMachine } });

// The browser's Runtime: every capture written at once, so a reload reads the latest draft.
export const clientSetup = runtimeSetup({
  app: hostApp,
  services: layerIndexedDb(),
  scope: "host",
  persistence: { captureMs: 0 },
});

// The server's Runtime for one request: nothing saved.
export const serverSetup = runtimeSetup({ app: hostApp, scope: "host" });
