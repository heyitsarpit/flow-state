import { Context, Effect, Exit, Layer, Schema } from "effect";
import { runRules } from "../../../fixtures/rules.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, FakeLost, Story } from "../../../src/host/testing/index.ts";
import {
  actorRef,
  app,
  definition,
  domain,
  entity,
  Flow,
  machine,
  Outcome,
  read,
  resource,
  runtimeSetup,
  transaction,
  write,
} from "../../../src/index.ts";

// A note editor whose predictions break the rules on purpose, so each prediction fault has a Story:
// a field function that writes to its frozen record, one that answers differently on its second
// call, and a whole callback that throws on an empty body. Expected results are EntityStore R6, I9.

export const Note = entity({
  id: "Notes/Note",
  fields: { id: Schema.String, body: Schema.String, words: Schema.Number },
  primaryKey: "id",
});

export class NotesApi extends Context.Service<
  NotesApi,
  {
    readonly get: (input: {
      readonly id: string;
    }) => Effect.Effect<typeof Note.Record.Type, FakeLost>;
    readonly save: (input: {
      readonly id: string;
      readonly body: string;
    }) => Effect.Effect<typeof Note.Record.Type, FakeLost>;
    readonly stamp: (input: {
      readonly id: string;
    }) => Effect.Effect<typeof Note.Record.Type, FakeLost>;
  }
>()("flow-state-v3/tests/entities/NotesApi") {}

const Truth = Schema.Struct({ body: Schema.String });

type Truth = typeof Truth.Type;

const noteOf = (id: string, body: string) => ({ id, body, words: body.split(" ").length });

export const NotesServer = Fake.server("Notes", {
  truth: Truth,
  initial: { body: "one two" },
  endpoints: {
    get: Fake.call({
      request: { id: Schema.String },
      success: Note.Record,
      failure: Schema.Never,
      handle: (truth: Truth, { id }) => ({ truth, exit: Exit.succeed(noteOf(id, truth.body)) }),
    }),
    save: Fake.call({
      request: { id: Schema.String, body: Schema.String },
      success: Note.Record,
      failure: Schema.Never,
      handle: (_truth: Truth, { id, body }) => ({
        truth: { body },
        exit: Exit.succeed(noteOf(id, body)),
      }),
    }),
    stamp: Fake.call({
      request: { id: Schema.String },
      success: Note.Record,
      failure: Schema.Never,
      handle: (truth: Truth, { id }) => ({ truth, exit: Exit.succeed(noteOf(id, truth.body)) }),
    }),
  },
  controls: {},
  lost: () => new FakeLost(),
});

export const noteById = resource({
  id: "Notes/get",
  input: { id: Schema.String },
  output: Note.Record,
  key: ["id"],
  services: [NotesApi],
  staleTime: 0,
  gcTime: 0,
  lookup: (input) => NotesApi.use((api) => api.get(input)),
});

export const save = transaction({
  id: "Notes/save",
  input: { id: Schema.String, body: Schema.String },
  output: Note.Record,
  key: ["id"],
  concurrency: "serialize",
  services: [NotesApi],
  commit: (input) =>
    NotesApi.use((api) => api.save(input)).pipe(
      Effect.catchTag("FakeLost", (e) => Outcome.unknown(e)),
    ),
});

export const stamp = transaction({
  id: "Notes/stamp",
  input: { id: Schema.String },
  output: Note.Record,
  key: ["id"],
  concurrency: "serialize",
  services: [NotesApi],
  commit: (input) =>
    NotesApi.use((api) => api.stamp(input)).pipe(
      Effect.catchTag("FakeLost", (e) => Outcome.unknown(e)),
    ),
});

// A field function that writes to the record it is given: frozen, so it is a prediction fault.
const wordsWriting = (beneath: typeof Note.Record.Type) => {
  Object.assign(beneath, { body: "mutated" });

  return 0;
};

// A field function whose second call differs from its first: caught by `checkReplays`.
const calls = new Map<string, number>();

const wordsCounting = (beneath: typeof Note.Record.Type) => {
  const seen = calls.get(beneath.id) ?? 0;

  // oxlint-disable-next-line lint-bomb/no-module-level-mutable-state -- a prediction whose second call differs is the fault this helper shows
  calls.set(beneath.id, seen + 1);

  return seen + 1;
};

export const Notes = domain("Notes", {
  note: read(noteById)
    .one(Note)
    .byKey(({ input }) => ({ id: input.id })),
  save: write(save)
    .one(Note)
    .predicts(({ input }) => {
      if (input.body === "") throw new Error("an empty note has no prediction");

      return Note.patch({ id: input.id }, { body: input.body, words: wordsWriting });
    }),
  stamp: write(stamp)
    .one(Note)
    .predicts(({ input }) => Note.patch({ id: input.id }, { words: wordsCounting })),
});

export const Editor = definition({
  id: "Notes/Editor",
  persist: true,
  states: ["OPEN"],
  events: { Open: {}, Save: { body: Schema.String }, Stamp: {} },
  internalEvents: { StampUnsure: Flow.uncertain({}) },
  memory: { id: Flow.input(Schema.String) },
  operations: ({ E }) => ({
    Notes: Notes.outcomes({
      save: { success: Flow.ignore, failure: {}, unknown: Flow.ignore },
      stamp: { success: Flow.ignore, failure: {}, unknown: E.StampUnsure },
    }),
  }),
});

export const EditorMachine = machine(Editor, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Open: { actions: [O.Notes.note.lookup(({ memory }) => ({ id: memory.id }))] },
    Save: {
      actions: [O.Notes.save.commit(({ memory, event }) => ({ id: memory.id, body: event.body }))],
    },
    Stamp: { actions: [O.Notes.stamp.commit(({ memory }) => ({ id: memory.id }))] },
    StampUnsure: {},
  },
}));

export const NotesFake = Layer.effect(
  NotesApi,
  Effect.map(NotesServer, (server) =>
    NotesApi.of({
      get: (input) => server.get(input),
      save: (input) => server.save(input),
      stamp: (input) => server.stamp(input),
    }),
  ),
);

export const editor = actorRef(EditorMachine, { id: "n1" });

export const notesSetup = runtimeSetup({
  app: app({ id: "notes", machines: { editors: EditorMachine } }),
  services: Layer.merge(Layer.provide(NotesFake, Fake.world), layerIndexedDb()),
  scope: "notes",
  persistence: { captureMs: 0 },
});

export const notesStory = (id: string) =>
  Story.app(notesSetup, { id, fixtures: [NotesFake], runRules });
