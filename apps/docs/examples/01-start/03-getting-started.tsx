// Getting started: React + network Bookmark feature

// Prose: TBD

import assert from "node:assert/strict";
import { Context, Effect, Exit, Layer, Schema } from "effect";
import { act } from "react";
import {
  actorRef,
  app,
  definition,
  Flow,
  machine,
  Outcome,
  runtimeSetup,
  transaction,
} from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { Fake, Story } from "flow-state/testing";

export class SaveFailed extends Schema.TaggedError<SaveFailed>()("SaveFailed", {
  reason: Schema.String,
}) {}

export class NetworkDropped extends Schema.TaggedError<NetworkDropped>()("NetworkDropped", {
  why: Schema.String,
}) {}

export class BookmarkApi extends Context.Service<
  BookmarkApi,
  {
    readonly save: (input: {
      readonly url: string;
    }) => Effect.Effect<{ readonly savedAt: number }, SaveFailed | NetworkDropped>;
  }
>()("GettingStarted/BookmarkApi") {}

export const BookmarkLive = Layer.succeed(BookmarkApi, {
  save: ({ url }) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
    Effect.tryPromise({
      try: async () => {
        const response = await fetch("/api/bookmarks", {
          method: "POST",
          body: JSON.stringify({ url }),
        });

        if (!response.ok) throw new Error(String(response.status));

        return { savedAt: Date.now() };
      },
      catch: (error) => new NetworkDropped({ why: String(error) }),
    }),
});

export const saveBookmark = transaction({
  id: "GettingStarted/saveBookmark",
  input: { url: Schema.String },
  key: ["url"],
  concurrency: "reject",
  services: [BookmarkApi],
  commit: (input) =>
    BookmarkApi.use((api) => api.save(input)).pipe(
      Effect.flatMap((result) => Outcome.success(result)),
      Effect.catchTag("SaveFailed", (error) => Outcome.failure(error)),
      Effect.catchTag("NetworkDropped", (error) => Outcome.unknown(error)),
    ),
});

export const Bookmark = definition({
  id: "GettingStarted/Bookmark",
  states: ["IDLE", "SAVING", "SAVED", "FAILED", "CHECKING"],
  events: {
    Save: { url: Schema.String },
    Reset: {},
  },
  internalEvents: {
    Saved: { savedAt: Schema.Number },
    Failed: { reason: Schema.String },
    Busy: {},
    Unsure: Flow.uncertain({}),
  },
  memory: {
    lastSavedAt: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    save: saveBookmark.outcomes({
      success: E.Saved.from(({ savedAt }) => ({ savedAt })),
      failure: { SaveFailed: E.Failed.from(({ reason }) => ({ reason })) },
      notSent: E.Busy,
      unknown: E.Unsure,
    }),
  }),
});

export const BookmarkMachine = machine(Bookmark, ({ S, O }) => ({
  default: S.IDLE,
  on: {
    Saved: {
      target: S.SAVED,
      updateMemory: ({ event }) => ({ lastSavedAt: event.savedAt }),
    },
    Failed: S.FAILED,
    Busy: S.SAVING,
    Unsure: S.CHECKING,
    Reset: S.IDLE,
  },
  states: {
    IDLE: {
      on: {
        Save: {
          target: S.SAVING,
          actions: [O.save.commit(({ event }) => ({ url: event.url }))],
        },
      },
    },
    SAVING: {},
    SAVED: {},
    FAILED: {
      on: {
        Save: {
          target: S.SAVING,
          actions: [O.save.commit(({ event }) => ({ url: event.url }))],
        },
      },
    },
    CHECKING: {},
  },
}));

export const bookmarkActor = actorRef(BookmarkMachine, "main");

export const bookmarkApp = app({
  id: "bookmark",
  machines: { bookmark: BookmarkMachine },
});

export const bookmarkSetup = runtimeSetup({
  app: bookmarkApp,
  services: BookmarkLive,
});

// Example: Fake server + Story test
export const BookmarkServer = Fake.server("BookmarkServer", {
  truth: Schema.Struct({ saved: Schema.Array(Schema.String) }),
  initial: { saved: [] },
  endpoints: {
    save: Fake.call({
      request: { url: Schema.String },
      success: Schema.Struct({ savedAt: Schema.Number }),
      failure: Schema.Never,
      handle: (truth: { readonly saved: ReadonlyArray<string> }, { url }) => ({
        truth: { saved: [...truth.saved, url] },
        exit: Exit.succeed({ savedAt: 1_700_000_000_000 }),
      }),
    }),
  },
  lost: () => new NetworkDropped({ why: "connection dropped" }),
});

export const BookmarkFake = Layer.effect(
  BookmarkApi,
  Effect.map(BookmarkServer, (server) => ({
    save: (input) => server.save(input),
  })),
);

export const savesBookmark = Story.app(bookmarkSetup, {
  id: "bookmark/saves",
  fixtures: [BookmarkFake],
  runRules: [],
})
  .ensure(bookmarkActor)
  .send(bookmarkActor, Bookmark.E.Save({ url: "https://flow-state.dev" }))
  .checkpoint("saved");

export const dropsResponse = Story.app(bookmarkSetup, {
  id: "bookmark/drops-response",
  fixtures: [BookmarkFake],
  runRules: [],
})
  .ensure(bookmarkActor)
  .world(BookmarkServer.save.drop({ at: "response" }))
  .send(bookmarkActor, Bookmark.E.Save({ url: "https://flow-state.dev" }))
  .checkpoint("unsure");

const savedRun = await savesBookmark.run();

assert.equal(savedRun.checkpoints.saved.read(bookmarkActor)?.state, "SAVED");

assert.deepEqual(savedRun.checkpoints.saved.read(BookmarkServer).saved, ["https://flow-state.dev"]);

const droppedRun = await dropsResponse.run();

assert.equal(droppedRun.checkpoints.unsure.read(bookmarkActor)?.state, "CHECKING");

assert.deepEqual(droppedRun.checkpoints.unsure.read(BookmarkServer).saved, [
  "https://flow-state.dev",
]);

// Example: React component
function BookmarkButton({ url }: { readonly url: string }) {
  const actor = useActorByRef(bookmarkActor, {});
  const state = useView(actor, (snapshot) => snapshot.state);

  return (
    <button
      data-testid="save-bookmark"
      disabled={state === "SAVING"}
      onClick={() => actor.send(Bookmark.E.Save({ url }))}
    >
      {state === "SAVING" && "Saving..."}
      {state === "SAVED" && "Saved"}
      {state === "CHECKING" && "Checking..."}
      {(state === "IDLE" || state === "FAILED") && "Save bookmark"}
    </button>
  );
}

const instantSetup = runtimeSetup({
  app: bookmarkApp,
  services: Layer.succeed(BookmarkApi, {
    save: () => Effect.succeed({ savedAt: 1_700_000_000_000 }),
  }),
});

export const bookmarkView = (
  <FlowProvider setup={instantSetup}>
    <BookmarkButton url="https://flow-state.dev" />
  </FlowProvider>
);

export const interactBookmarkView = async (container: HTMLElement) => {
  const button = container.querySelector('[data-testid="save-bookmark"]');

  assert.ok(button instanceof HTMLButtonElement);
  assert.equal(button.textContent, "Save bookmark");

  await act(async () => {
    button.click();
  });

  assert.equal(button.textContent, "Saved");
};
