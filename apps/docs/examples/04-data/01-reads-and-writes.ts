// Reads, writes and honest endings

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Effect, Layer, Schema } from "effect";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  resource,
  runtimeSetup,
  transaction,
} from "flow-state";
import { Story } from "flow-state/testing";

// Prose: TBD

// Example: a service that can fail to answer
export class NoResponse extends Schema.TaggedError<NoResponse>()("NoResponse", {}) {}

export class Catalog extends Context.Service<
  Catalog,
  {
    readonly suggest: (q: string) => Effect.Effect<ReadonlyArray<string>, NoResponse>;
  }
>()("Docs/Catalog") {}

export const CatalogLive = Layer.succeed(Catalog, {
  suggest: (q) =>
    Effect.succeed(["shoes", "shorts", "socks"].filter((product) => product.startsWith(q))),
});

// Prose: TBD

// Example: declare a read
export const suggestions = resource({
  id: "Docs/suggestions",
  input: { q: Schema.String },
  key: ["q"],
  services: [Catalog],
  staleTime: "10 minutes",
  gcTime: "1 minute",
  lookup: (input) =>
    Catalog.use((catalog) => catalog.suggest(input.q)).pipe(
      Effect.map((found) => ({ suggestions: found })),
    ),
});

// Prose: TBD

// Example: read it into a machine
export const SearchBox = definition({
  id: "Docs/SearchBox",
  states: ["IDLE", "ASKING"],
  events: { Type: { text: Schema.String } },
  internalEvents: {
    Suggested: { suggestions: Schema.Array(Schema.String) },
    NoSuggestions: {},
  },
  memory: {
    suggestions: Flow.initial(Schema.Array(Schema.String), []),
  },
  operations: ({ E }) => ({
    suggestions: suggestions.outcomes({
      success: E.Suggested.from((found) => ({ suggestions: found.suggestions })),
      failure: {
        NoResponse: E.NoSuggestions,
        Defect: E.NoSuggestions,
        Interrupted: E.NoSuggestions,
      },
    }),
  }),
});

export const SearchBoxMachine = machine(SearchBox, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Type: {
      target: S.ASKING,
      actions: [O.suggestions.lookup(({ event }) => ({ q: event.text }))],
    },
    Suggested: {
      target: S.IDLE,
      updateMemory: ({ event }) => ({ suggestions: event.suggestions }),
    },
    NoSuggestions: { target: S.IDLE, updateMemory: () => ({ suggestions: [] }) },
  },
  states: { IDLE: {}, ASKING: {} },
}));

export const box = actorRef(SearchBoxMachine, "box");

export const searchSetup = runtimeSetup({
  app: app({ id: "search", machines: { box: SearchBoxMachine } }),
  services: CatalogLive,
});

// Example: a Story of the read
export const searches = Story.app(searchSetup, {
  id: "search/types",
  fixtures: [CatalogLive],
  runRules: [],
})
  .ensure(box)
  .send(box, SearchBox.E.Type({ text: "sh" }))
  .checkpoint("typed");

// Example: check what the box shows
const searched = await searches.run();

assert.equal(searched.checkpoints.typed.read(box)?.state, "IDLE");

assert.deepEqual(searched.checkpoints.typed.read(box)?.memory.suggestions, ["shoes", "shorts"]);

// Prose: TBD

// Example: declare writes, one that queues and one that replaces
export const upload = transaction({
  id: "Docs/upload",
  input: { folder: Schema.String, name: Schema.String },
  key: ["folder"],
  concurrency: "serialize",
  services: [],
  commit: (input) => Effect.sleep("1 second").pipe(Effect.as({ name: input.name })),
});

export const rename = transaction({
  id: "Docs/rename",
  input: { id: Schema.String, title: Schema.String },
  key: ["id"],
  concurrency: "cancel",
  services: [],
  commit: (input) => Effect.sleep("1 second").pipe(Effect.as({ title: input.title })),
});

// Prose: TBD

// Example: choose a lane by the write's concurrency
export const Library = definition({
  id: "Docs/Library",
  states: ["OPEN"],
  events: { Upload: { name: Schema.String }, Rename: { title: Schema.String } },
  internalEvents: {
    Uploaded: { name: Schema.String },
    Renamed: { title: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {
    uploads: Flow.initial(Schema.Array(Schema.String), []),
    title: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    upload: upload.outcomes({
      success: E.Uploaded.from((done) => ({ name: done.name })),
      failure: {},
      unknown: E.Unsure,
    }),
    rename: rename.outcomes({
      success: E.Renamed.from((done) => ({ title: done.title })),
      failure: {},
      unknown: E.Unsure,
    }),
  }),
});

export const LibraryMachine = machine(Library, ({ S, O }) => ({
  default: S.OPEN,
  on: {
    Upload: { actions: [O.upload.commit(({ event }) => ({ folder: "docs", name: event.name }))] },
    Rename: { actions: [O.rename.commit(({ event }) => ({ id: "book", title: event.title }))] },
    Uploaded: {
      updateMemory: ({ memory, event }) => ({ uploads: [...memory.uploads, event.name] }),
    },
    Renamed: { updateMemory: ({ event }) => ({ title: event.title }) },
    Unsure: {},
  },
  states: { OPEN: {} },
}));

export const library = actorRef(LibraryMachine, "library");

export const libraryApp = app({ id: "library", machines: { library: LibraryMachine } });

// Example: a Story of the lanes
export const lanes = Story.app(runtimeSetup({ app: libraryApp }), {
  id: "library/lanes",
  fixtures: [],
  runRules: [],
})
  .ensure(library)
  .send(library, Library.E.Upload({ name: "a.txt" }))
  .send(library, Library.E.Upload({ name: "b.txt" }))
  .send(library, Library.E.Rename({ title: "Draft" }))
  .send(library, Library.E.Rename({ title: "Final" }))
  .advance("1 second")
  .checkpoint("first")
  .advance("1 second")
  .checkpoint("second");

// Example: check the queue kept both and the replacement kept one
const laned = await lanes.run();

assert.deepEqual(laned.checkpoints.first.read(library)?.memory.uploads, ["a.txt"]);

assert.deepEqual(laned.checkpoints.second.read(library)?.memory.uploads, ["a.txt", "b.txt"]);

assert.equal(laned.checkpoints.second.read(library)?.memory.title, "Final");

// Prose: TBD

// Example: a write whose answer can be lost
export class Declined extends Schema.TaggedError<Declined>()("Declined", { code: Schema.String }) {}

export class Bank extends Context.Service<
  Bank,
  { readonly deposit: (cents: number) => Effect.Effect<void, NoResponse | Declined> }
>()("Docs/Bank") {}

export const deposit = transaction({
  id: "Docs/deposit",
  input: { cents: Schema.Number },
  key: ["cents"],
  concurrency: "reject",
  services: [Bank],
  commit: (input) =>
    Bank.use((bank) => bank.deposit(input.cents)).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

// Prose: TBD

// Example: tell a refusal from a write that may have been sent
export const Deposit = definition({
  id: "Docs/Deposit",
  states: ["READY", "SENDING", "DONE", "REFUSED", "CHECKING"],
  events: { Send: { cents: Schema.Number } },
  internalEvents: {
    Done: {},
    Refused: { code: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {},
  operations: ({ E }) => ({
    deposit: deposit.outcomes({
      success: E.Done,
      failure: { Declined: E.Refused.from((error) => ({ code: error.code })) },
      unknown: E.Unsure,
    }),
  }),
});

export const DepositMachine = machine(Deposit, ({ S, O }) => ({
  default: S.READY,
  on: {
    Done: S.DONE,
    Refused: S.REFUSED,
    Unsure: { target: S.CHECKING, actions: [O.deposit.cancel] },
  },
  states: {
    READY: {
      on: {
        Send: {
          target: S.SENDING,
          actions: [O.deposit.commit(({ event }) => ({ cents: event.cents }))],
        },
      },
    },
    SENDING: {},
    DONE: {},
    REFUSED: {},
    CHECKING: {},
  },
}));

export const account = actorRef(DepositMachine, "account");

export const depositSetup = (bank: Layer.Layer<Bank>) =>
  Story.app(
    runtimeSetup({
      app: app({ id: "deposit", machines: { account: DepositMachine } }),
      services: bank,
    }),
    { id: "deposit/sends", fixtures: [bank], runRules: [] },
  )
    .ensure(account)
    .send(account, Deposit.E.Send({ cents: 500 }))
    .checkpoint("ended");

export const accepted = depositSetup(Layer.succeed(Bank, { deposit: () => Effect.void }));

export const declined = depositSetup(
  Layer.succeed(Bank, { deposit: () => Effect.fail(new Declined({ code: "limit" })) }),
);

export const lost = depositSetup(
  Layer.succeed(Bank, { deposit: () => Effect.fail(new NoResponse()) }),
);

// Example: check each ending
const endings = {
  accepted: await accepted.run(),
  declined: await declined.run(),
  lost: await lost.run(),
};

assert.equal(endings.accepted.checkpoints.ended.read(account)?.state, "DONE");

assert.equal(endings.declined.checkpoints.ended.read(account)?.state, "REFUSED");

assert.equal(endings.lost.checkpoints.ended.read(account)?.state, "CHECKING");
