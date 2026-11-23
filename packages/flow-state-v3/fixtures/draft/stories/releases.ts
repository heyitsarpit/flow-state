import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { DocsLive } from "../adapters/docs.ts";
import { documentSetup, plan } from "../app.ts";
import { Document, DocumentMachine } from "../machines/document.ts";
import { LibraryMachine } from "../machines/library.ts";
import { document } from "../operations/reads.ts";
import { save } from "../operations/writes.ts";
import { Docs } from "../server/docs.ts";
import { DocsFake } from "../server/layer.ts";

/**
 * A document of the second release: its notice moved to the app's toasts, and the author may tag
 * it.
 */
export const TaggedDocument = definition({
  id: "Draft/Document",
  persist: true,
  states: ["LOADING", "EDITING"],
  events: {
    Open: {},
    Edit: { body: Schema.String },
    Tag: { tag: Schema.String },
    Retry: {},
    Close: {},
  },
  internalEvents: {
    Loaded: { title: Schema.String, body: Schema.String, revision: Schema.Number },
    LoadFailed: {},
    Saved: { body: Schema.String, revision: Schema.Number },
    Conflicted: { revision: Schema.Number },
    SaveUnsure: Flow.uncertain({}),
    SaveNotSent: { why: Schema.String },
  },
  memory: {
    id: Flow.input(Schema.String),
    title: Flow.initial(Schema.String, ""),
    body: Flow.initial(Schema.String, ""),
    revision: Flow.initial(Schema.Number, 0),
    tags: Flow.initial(Schema.Array(Schema.String), []),
    unsure: Flow.initial(Schema.Number, 0),
  },
  operations: ({ E }) => ({
    document: document.outcomes({
      success: E.Loaded.from((v) => ({ title: v.title, body: v.body, revision: v.revision })),
      failure: { NoResponse: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    }),
    save: save.outcomes(
      {
        success: E.Saved.from((v, { input }) => ({ body: input.body, revision: v.revision })),
        failure: { Conflict: E.Conflicted.from((e) => ({ revision: e.revision })) },
        notSent: E.SaveNotSent.from((n) => ({ why: n.why })),
        unknown: E.SaveUnsure,
      },
      {
        writes: ({ value, input }) => [
          document.update({ id: input.id }, (current) => ({
            ...current,
            body: input.body,
            revision: value.revision,
          })),
        ],
      },
    ),
  }),
});

/**
 * The second release's document: as the first, with tags, and each save it is unsure of counted
 * for the toast, not written as a notice.
 */
export const TaggedDocumentMachine = machine(TaggedDocument, ({ S, O }) => ({
  default: S.LOADING,
  on: {
    Open: { actions: [O.document.lookup(({ memory }) => ({ id: memory.id }))] },
    Loaded: {
      target: S.EDITING,
      updateMemory: ({ event }) => ({
        title: event.title,
        body: event.body,
        revision: event.revision,
      }),
    },
    LoadFailed: {},
    Close: { target: S.LOADING, actions: [O.document.clear(({ memory }) => ({ id: memory.id }))] },
  },
  states: {
    LOADING: {},
    EDITING: {
      on: {
        Edit: {
          updateMemory: ({ event }) => ({ body: event.body }),
          actions: [
            O.save.commit(({ memory }) => ({
              id: memory.id,
              body: memory.body,
              revision: memory.revision,
            })),
          ],
        },
        Tag: { updateMemory: ({ event, memory }) => ({ tags: [...memory.tags, event.tag] }) },
        Saved: { updateMemory: ({ event }) => ({ revision: event.revision }) },
        Conflicted: { actions: [O.document.refetch] },
        SaveUnsure: { updateMemory: ({ memory }) => ({ unsure: memory.unsure + 1 }) },
        Retry: { actions: [O.save.retry(({ memory }) => ({ id: memory.id }))] },
        SaveNotSent: {},
      },
    },
  },
}));

/**
 * A document of a release that only adds sharing: its saved fields are the first release's, listed
 * in another order, and no field is added or removed.
 */
export const SharedDocument = definition({
  id: "Draft/Document",
  persist: true,
  states: ["LOADING", "EDITING"],
  events: { Open: {}, Edit: { body: Schema.String }, Share: {}, Retry: {}, Close: {} },
  internalEvents: {
    Loaded: { title: Schema.String, body: Schema.String, revision: Schema.Number },
    LoadFailed: {},
    Saved: { body: Schema.String, revision: Schema.Number },
    Conflicted: { revision: Schema.Number },
    SaveUnsure: Flow.uncertain({}),
    SaveNotSent: { why: Schema.String },
  },
  memory: {
    id: Flow.input(Schema.String),
    notice: Flow.initial(Schema.String, ""),
    revision: Flow.initial(Schema.Number, 0),
    body: Flow.initial(Schema.String, ""),
    title: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    document: document.outcomes({
      success: E.Loaded.from((v) => ({ title: v.title, body: v.body, revision: v.revision })),
      failure: { NoResponse: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    }),
    save: save.outcomes(
      {
        success: E.Saved.from((v, { input }) => ({ body: input.body, revision: v.revision })),
        failure: { Conflict: E.Conflicted.from((e) => ({ revision: e.revision })) },
        notSent: E.SaveNotSent.from((n) => ({ why: n.why })),
        unknown: E.SaveUnsure,
      },
      {
        writes: ({ value, input }) => [
          document.update({ id: input.id }, (current) => ({
            ...current,
            body: input.body,
            revision: value.revision,
          })),
        ],
      },
    ),
  }),
});

/**
 * The sharing release's document: as the first, and sharing shows the link was copied.
 */
export const SharedDocumentMachine = machine(SharedDocument, ({ S, O }) => ({
  default: S.LOADING,
  on: {
    Open: { actions: [O.document.lookup(({ memory }) => ({ id: memory.id }))] },
    Loaded: {
      target: S.EDITING,
      updateMemory: ({ event }) => ({
        title: event.title,
        body: event.body,
        revision: event.revision,
      }),
    },
    LoadFailed: { updateMemory: () => ({ notice: "offline" }) },
    Close: { target: S.LOADING, actions: [O.document.clear(({ memory }) => ({ id: memory.id }))] },
  },
  states: {
    LOADING: {},
    EDITING: {
      on: {
        Edit: {
          updateMemory: ({ event }) => ({ body: event.body }),
          actions: [
            O.save.commit(({ memory }) => ({
              id: memory.id,
              body: memory.body,
              revision: memory.revision,
            })),
          ],
        },
        Share: { updateMemory: () => ({ notice: "link copied" }) },
        Saved: {
          updateMemory: ({ event }) => ({ revision: event.revision, notice: "saved" }),
        },
        Conflicted: {
          updateMemory: ({ event }) => ({
            notice: `changed elsewhere at ${String(event.revision)}`,
          }),
          actions: [O.document.refetch],
        },
        SaveUnsure: { updateMemory: () => ({ notice: "not sure it saved" }) },
        Retry: { actions: [O.save.retry(({ memory }) => ({ id: memory.id }))] },
        SaveNotSent: { updateMemory: ({ event }) => ({ notice: `not saved: ${event.why}` }) },
      },
    },
  },
}));

const servicesOf = () => Layer.merge(DocsLive("https://docs.example"), layerIndexedDb());

/**
 * The tagging release's real setup: the documents service over HTTP, persisted, each capture
 * written at once.
 */
export const taggedSetup = runtimeSetup({
  app: app({ id: "draft", machines: { library: LibraryMachine, document: TaggedDocumentMachine } }),
  services: servicesOf(),
  scope: "draft",
  persistence: { captureMs: 0 },
});

/**
 * The sharing release's real setup, as the tagging release's.
 */
export const sharedSetup = runtimeSetup({
  app: app({ id: "draft", machines: { library: LibraryMachine, document: SharedDocumentMachine } }),
  services: servicesOf(),
  scope: "draft",
  persistence: { captureMs: 0 },
});

/**
 * The plan document under the tagging release.
 */
export const taggedPlan = actorRef(TaggedDocumentMachine, { id: "doc-1" });

/**
 * The `n`th document under the sharing release.
 */
export const sharedDocumentOf = (n: number) =>
  actorRef(SharedDocumentMachine, { id: `doc-${String(n)}` });

/**
 * The `n`th document under the first release.
 */
export const documentOf = (n: number) => actorRef(DocumentMachine, { id: `doc-${String(n)}` });

/**
 * The tagging release over the store a release left, as a Story with no steps yet.
 */
export const taggedOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(taggedSetup, { id, fixtures: [DocsFake] })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * The sharing release over the store a release left, as a Story with no steps yet.
 */
export const sharedOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(sharedSetup, { id, fixtures: [DocsFake] })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * The plan is opened and edited under the first release; the save's answer is lost on the way
 * back when the release is replaced.
 */
export const saveOut = Story.app(documentSetup, {
  id: "draft/release-save-out",
  fixtures: [DocsFake],
})
  .ensure(plan)
  .send(plan, Document.E.Open())
  .world(Docs.save.hold({ at: "response" }))
  .send(plan, Document.E.Edit({ body: "second draft" }))
  .checkpoint("out");

/**
 * `n` documents opened and edited under the first release, each save answered: the store holds
 * one record per document when the release is replaced. The count is a first guess, to be set
 * from the bench.
 */
export const manyEdited = (n: number) =>
  Array.from({ length: n }, (_, i) => documentOf(i))
    .reduce(
      (story, doc, i) =>
        story
          .ensure(doc)
          .send(doc, Document.E.Open())
          .send(doc, Document.E.Edit({ body: `draft ${String(i)}` })),
      Story.app(documentSetup, { id: `draft/release-many-${String(n)}`, fixtures: [DocsFake] }),
    )
    .checkpoint("edited");

/**
 * The boot of the first release over `n` documents it saved, with nothing ensured: what the bench
 * times as a store grows.
 */
export const bootOver = (n: number) =>
  manyEdited(n).reload({ reattach: false }).checkpoint("booted");
