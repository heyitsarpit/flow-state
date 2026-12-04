// Getting started: React + network Bookmark feature

import assert from "node:assert/strict";
import { Context, Effect, Exit, Layer, Option, Schema } from "effect";
import { act } from "react";
import {
  actorRef,
  app,
  check,
  definition,
  deny,
  Flow,
  GuardOutcome,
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
      readonly key: string;
    }) => Effect.Effect<{ readonly savedAt: number }, SaveFailed | NetworkDropped>;
  }
>()("GettingStarted/BookmarkApi") {}

export const BookmarkLive = Layer.succeed(BookmarkApi, {
  save: ({ url, key }) =>
    // FLOW_STATE_ALLOW_EFFECT_TRY_PROMISE: wraps browser fetch
    Effect.tryPromise({
      try: async () => {
        const response = await fetch("/api/bookmarks", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": key },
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
  commit: (input, { attempt }) =>
    BookmarkApi.use((api) => api.save({ ...input, key: attempt.id })).pipe(
      Effect.flatMap((result) => Outcome.success(result)),
      Effect.catchTag("SaveFailed", (error) => Outcome.failure(error)),
      Effect.catchTag("NetworkDropped", (error) => Outcome.unknown(error)),
    ),
});

const BOOKMARK_KEY = { url: "https://flow-state.dev" } as const;
const byUrl = ({ event }: { readonly event: { readonly url: string } }) => ({ url: event.url });
const byFixedUrl = () => BOOKMARK_KEY;

export const Bookmark = definition({
  id: "GettingStarted/Bookmark",
  states: ["IDLE", "SAVED", "FAILED", "CHECKING"],
  events: {
    Save: { url: Schema.String },
    Retry: {},
    Dismiss: {},
    Reset: {},
  },
  internalEvents: {
    Saved: { savedAt: Schema.Number },
    Failed: { reason: Schema.String },
    NotSent: { why: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {
    lastSavedAt: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    save: saveBookmark.outcomes({
      success: E.Saved.from(({ savedAt }) => ({ savedAt })),
      failure: { SaveFailed: E.Failed.from(({ reason }) => ({ reason })) },
      notSent: E.NotSent.from((reason) => ({ why: reason._tag })),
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
    NotSent: [
      { guard: [({ event }) => event.why === "Rejected" || deny("OtherReason")] },
      { target: S.FAILED },
    ],
    Unsure: S.CHECKING,
    Reset: { target: S.IDLE, actions: [O.save.cancel(byFixedUrl)] },
  },
  states: {
    IDLE: {
      on: {
        Save: {
          guard: [O.save.idle(byUrl)],
          actions: [O.save.commit(({ event }) => ({ url: event.url }))],
        },
      },
    },
    SAVED: {},
    FAILED: {
      on: {
        Save: {
          guard: [O.save.idle(byUrl)],
          actions: [O.save.commit(({ event }) => ({ url: event.url }))],
        },
      },
    },
    CHECKING: {
      on: {
        Retry: {
          guard: [O.save.retryable(byFixedUrl, { times: 2 })],
          target: S.IDLE,
          actions: [O.save.retry(byFixedUrl)],
        },
        Dismiss: { target: S.IDLE, actions: [O.save.cancel(byFixedUrl)] },
      },
    },
  },
}));

export const bookmarkActor = actorRef(BookmarkMachine, "main");
export const bookmarkApp = app({ id: "bookmark", machines: { bookmark: BookmarkMachine } });
export const bookmarkSetup = runtimeSetup({ app: bookmarkApp, services: BookmarkLive });

export const BookmarkServer = Fake.server("BookmarkServer", {
  truth: Schema.Struct({ saved: Schema.Array(Schema.String) }),
  initial: { saved: [] },
  endpoints: {
    save: Fake.call({
      request: { url: Schema.String, key: Schema.String },
      success: Schema.Struct({ savedAt: Schema.Number }),
      failure: SaveFailed,
      idempotencyKey: "key",
      handle: (truth: { readonly saved: ReadonlyArray<string> }, { url }) => ({
        truth: { saved: [...truth.saved, url] },
        exit: Exit.succeed({ savedAt: 1_700_000_000_000 }),
      }),
    }),
  },
  lost: () => new NetworkDropped({ why: "lost" }),
});

export const BookmarkFake = Layer.effect(
  BookmarkApi,
  Effect.map(BookmarkServer, (server) => ({ save: (input) => server.save(input) })),
);

export const savesBookmark = Story.app(bookmarkSetup, {
  id: "bookmark/saves",
  fixtures: [BookmarkFake],
  runRules: [],
})
  .ensure(bookmarkActor)
  .send(bookmarkActor, Bookmark.E.Save(BOOKMARK_KEY))
  .checkpoint("saved");

export const dropsResponse = Story.app(bookmarkSetup, {
  id: "bookmark/drops-response",
  fixtures: [BookmarkFake],
  runRules: [],
})
  .ensure(bookmarkActor)
  .world(BookmarkServer.save.drop({ at: "response" }))
  .send(bookmarkActor, Bookmark.E.Save(BOOKMARK_KEY))
  .checkpoint("checking");

const savedRun = await savesBookmark.run();

assert.equal(savedRun.checkpoints.saved.read(bookmarkActor)?.state, "SAVED");

assert.deepEqual(savedRun.checkpoints.saved.read(BookmarkServer).saved, ["https://flow-state.dev"]);

const droppedRun = await dropsResponse.run();

assert.equal(droppedRun.checkpoints.checking.read(bookmarkActor)?.state, "CHECKING");

assert.deepEqual(droppedRun.checkpoints.checking.read(BookmarkServer).saved, [
  "https://flow-state.dev",
]);

function BookmarkButton({ url }: { readonly url: string }) {
  const actor = useActorByRef(bookmarkActor, {});
  const state = useView(actor, (s) => s.state);

  const blocked = useView(
    actor,
    (s) => !GuardOutcome.$is("Allowed")(check(s, Bookmark.E.Save({ url }))),
  );

  const pending = useView(actor, (s) =>
    Option.exists(Bookmark.O.save.get(s.operations, { url }), (row) => row.pending),
  );

  return (
    <button
      data-testid="save-bookmark"
      disabled={blocked}
      onClick={() => actor.send(Bookmark.E.Save({ url }))}
    >
      {pending && "Saving..."}
      {!pending && state === "SAVED" && "Saved"}
      {state === "CHECKING" && "Checking..."}
      {!pending && (state === "IDLE" || state === "FAILED") && "Save bookmark"}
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
