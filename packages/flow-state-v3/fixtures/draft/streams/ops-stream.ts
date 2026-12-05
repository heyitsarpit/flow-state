import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import {
  actorRef,
  app,
  definition,
  Feed,
  Flow,
  machine,
  runtimeSetup,
  stream,
  trait,
} from "../../../src/index.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Docs } from "../server/docs.ts";
import { DocsFake, ImagesFake } from "../server/layer.ts";
import { DocsLive } from "../adapters/docs.ts";
import { ImagesLive } from "../adapters/images.ts";
import { sectionsApp } from "../grown-app.ts";
import { document } from "../operations/reads.ts";
import { save } from "../operations/writes.ts";
import { Section } from "../machines/section.ts";

/**
 * Collaborative document CRDT/operation item delivered by the draft stream.
 */
export const DocOp = Schema.Struct({
  seq: Schema.Number,
  author: Schema.String,
  patch: Schema.String,
});

/**
 * Failure raised by the collaborative operations feed.
 */
export class OpsStreamError extends Schema.TaggedError<OpsStreamError>()("OpsStreamError", {
  why: Schema.String,
}) {}

/**
 * Document collaborative operations stream and catch-up port.
 */
export class DraftOpsApi extends Context.Service<
  DraftOpsApi,
  {
    readonly open: (input: {
      readonly docId: string;
      readonly from: Option.Option<number>;
    }) => Stream.Stream<typeof DocOp.Type | Feed.Signal<number>, OpsStreamError>;
    readonly catchUp: (input: {
      readonly docId: string;
      readonly from: Option.Option<number>;
      readonly next: Option.Option<string>;
    }) => Effect.Effect<Feed.CatchUpResult<typeof DocOp.Type, number>, OpsStreamError>;
  }
>()("flow-state-v3/fixtures/draft/DraftOpsApi") {}

/**
 * Live fallback layer for `DraftOpsApi`.
 */
export const DraftOpsLive = Layer.succeed(DraftOpsApi, {
  open: () => Stream.succeed(Feed.live({ proof: "ok" })),
  catchUp: ({ from }) =>
    Effect.succeed(Feed.done({ items: [], proof: "ok", through: Option.getOrElse(from, () => 0) })),
});

/**
 * Positioned `"every"` collaborative operations stream keyed by `docId`.
 */
export const opsStream = stream({
  id: "Draft/ops",
  input: { docId: Schema.String },
  output: DocOp,
  key: ["docId"],
  services: [DraftOpsApi],
  delivers: "every",
  position: "seq",
  reconnect: {
    schedule: { base: Duration.millis(100), factor: 2, max: Duration.seconds(2), attempts: 2 },
  },
  idleTime: Duration.seconds(15),
  subscribe: (input, { from }) =>
    Stream.unwrap(
      Effect.map(DraftOpsApi, (api) =>
        api.open({ docId: input.docId, from: Option.fromUndefinedOr(from) }),
      ),
    ),
  catchUp: (input, { from, next }) =>
    DraftOpsApi.use((api) =>
      api.catchUp({
        docId: input.docId,
        from: Option.fromUndefinedOr(from),
        next: Option.fromUndefinedOr(next),
      }),
    ),
});

/**
 * Collaborators trait placed inside `DocumentWithOps` (`Collaborators` inside `Document`), tracking active co-editors while editing.
 */
export const Collaborators = trait(
  {
    id: "Draft/Collaborators",
    hostEvents: {
      JoinEditor: { name: Schema.String },
      LeaveEditor: { name: Schema.String },
    },
    memory: {
      docId: Flow.input(Schema.String),
      activeEditors: Flow.initial(Schema.Array(Schema.String), []),
    },
  },
  () => ({
    on: {
      JoinEditor: {
        updateMemory: ({ event, memory }) => ({
          activeEditors: [...memory.activeEditors.filter((e) => e !== event.name), event.name],
        }),
      },
      LeaveEditor: {
        updateMemory: ({ event, memory }) => ({
          activeEditors: memory.activeEditors.filter((e) => e !== event.name),
        }),
      },
    },
  }),
);

/**
 * Document definition extended with `ops` stream (`fills: "ops"`), placed `Collaborators`, key swap (`FillsOtherKey`), and wipe vs clear transitions.
 */
export const DocumentWithOps = definition({
  id: "Draft/DocumentWithOps",
  persist: true,
  states: [
    "LOADING",
    {
      EDITING: Flow.state(
        {},
        {
          traits: {
            parts: Section.each({ of: "sections", by: "id", max: 50 }).resumable(),
            collaborators: Collaborators,
          },
        },
      ),
    },
    "ARCHIVED",
  ],
  events: {
    Open: {},
    LoadDoc: {},
    SaveDoc: { body: Schema.String },
    JoinEditor: { name: Schema.String },
    SwitchDocKey: { docId: Schema.String, clearOps: Schema.Boolean },
    ClearOpsInPlace: {},
    ArchiveAndWipe: {},
    Reopen: {},
  },
  internalEvents: {
    Loaded: { title: Schema.String, body: Schema.String, revision: Schema.Number },
    LoadFailed: {},
    Saved: { body: Schema.String, revision: Schema.Number },
    Conflicted: { revision: Schema.Number },
    SaveUnsure: Flow.uncertain({}),
    SaveNotSent: { why: Schema.String },
    OpApplied: { op: DocOp },
    OpsPageApplied: { ops: Schema.Array(DocOp) },
    OpsGap: { kind: Schema.String },
    OpsFailed: { why: Schema.String },
  },
  memory: {
    id: Flow.input(Schema.String),
    activeDocKey: Flow.initial(Schema.String, "doc-1"),
    title: Flow.initial(Schema.String, ""),
    body: Flow.initial(Schema.String, ""),
    revision: Flow.initial(Schema.Number, 0),
    ops: Flow.initial(Schema.Array(DocOp), []),
    notice: Flow.initial(Schema.String, ""),
    sections: Flow.initial(
      Schema.Array(Schema.Struct({ id: Schema.String, heading: Schema.String })),
      [],
    ),
  },
  operations: ({ E }) => ({
    document: document.outcomes({
      success: E.Loaded.from((v) => ({ title: v.title, body: v.body, revision: v.revision })),
      failure: { NoResponse: E.LoadFailed, Defect: E.LoadFailed, Interrupted: E.LoadFailed },
    }),
    save: save.outcomes({
      success: E.Saved.from((v, { input }) => ({ body: input.body, revision: v.revision })),
      failure: { Conflict: E.Conflicted.from((e) => ({ revision: e.revision })) },
      notSent: E.SaveNotSent.from((n) => ({ why: n._tag })),
      unknown: E.SaveUnsure,
    }),
    ops: opsStream.outcomes({
      fills: "ops",
      value: E.OpApplied.from((op) => ({ op })),
      pages: E.OpsPageApplied.from((page) => ({ ops: page })),
      missed: {
        Unproven: E.OpsGap.from(() => ({ kind: "Unproven" })),
        Lost: E.OpsGap.from(() => ({ kind: "Lost" })),
        Reset: E.OpsGap.from(() => ({ kind: "Reset" })),
      },
      failure: {
        OpsStreamError: E.OpsFailed.from((e) => ({ why: e.why })),
        Closed: E.OpsFailed.from(() => ({ why: "Closed" })),
        Silent: E.OpsFailed.from(() => ({ why: "Silent" })),
        Flapping: E.OpsFailed.from(() => ({ why: "Flapping" })),
        Defect: E.OpsFailed.from(() => ({ why: "Defect" })),
        Interrupted: E.OpsFailed.from(() => ({ why: "Interrupted" })),
      },
    }),
  }),
});

/**
 * Document machine subscribing to `ops` while `EDITING`, exercising `Collaborators`, `save`, `FillsOtherKey`, `clear` vs `wipe`, and `pages` catch-up delivery.
 */
export const DocumentWithOpsMachine = machine(DocumentWithOps, ({ S, O, E }) => ({
  default: S.LOADING,
  states: {
    LOADING: { on: { Open: S.EDITING } },
    EDITING: {
      traits: {
        parts: { input: ({ item }) => ({ id: item.id, heading: item.heading }) },
        collaborators: { input: ({ memory }) => ({ docId: memory.activeDocKey }) },
      },
      activities: [O.ops.subscribe(({ memory }) => ({ docId: memory.activeDocKey }))],
      on: {
        JoinEditor: {
          raise: [E.collaborators.JoinEditor.from(({ event }) => ({ name: event.name }))],
        },
        ArchiveAndWipe: { target: S.ARCHIVED, updateMemory: () => ({ ops: [] }) },
      },
    },
    ARCHIVED: { on: { Reopen: S.EDITING } },
  },
  on: {
    LoadDoc: { actions: [O.document.lookup(({ memory }) => ({ id: memory.id }))] },
    Loaded: {
      updateMemory: ({ event }) => ({
        title: event.title,
        body: event.body,
        revision: event.revision,
      }),
    },
    LoadFailed: { updateMemory: () => ({ notice: "load-failed" }) },
    SaveDoc: {
      actions: [
        O.save.commit(({ event, memory }) => ({
          id: memory.id,
          body: event.body,
          revision: memory.revision,
        })),
      ],
    },
    Saved: {
      updateMemory: ({ event }) => ({ body: event.body, revision: event.revision }),
    },
    Conflicted: { updateMemory: ({ event }) => ({ revision: event.revision, notice: "conflict" }) },
    SaveUnsure: {},
    SaveNotSent: { updateMemory: ({ event }) => ({ notice: event.why }) },
    SwitchDocKey: {
      updateMemory: ({ event, memory }) => ({
        activeDocKey: event.docId,
        ops: event.clearOps ? [] : memory.ops,
      }),
    },
    ClearOpsInPlace: { updateMemory: () => ({ ops: [] }) },
    // An op applies only as an insert (`+`) or a delete (`-`); any other patch is corrupt, so its
    // turn throws and is refused.
    OpApplied: {
      updateMemory: ({ event, memory }) => {
        if (!/^[+-]/u.test(event.op.patch))
          throw new Error(`op ${event.op.seq} does not apply to the document`);

        return { ops: [...memory.ops, event.op], body: `${memory.body}\n${event.op.patch}` };
      },
    },
    OpsPageApplied: {
      updateMemory: ({ event, memory }) => ({
        ops: [...memory.ops, ...event.ops],
      }),
    },
    OpsGap: { updateMemory: ({ event }) => ({ notice: `ops-gap:${event.kind}` }) },
    OpsFailed: { updateMemory: ({ event }) => ({ notice: `ops-fail:${event.why}` }) },
  },
}));

/**
 * Draft document with ops actor ref.
 */
export const planWithOps = actorRef(DocumentWithOpsMachine, { id: "doc-1" });

/**
 * Draft app extended with collaborative `ops` and placed `Collaborators` under the draft app id.
 */
export const draftOpsApp = app({
  id: "draft",
  machines: {
    ...sectionsApp.machines,
    collabDocument: DocumentWithOpsMachine,
  },
});

/**
 * Runtime setup for the ops-enabled draft app.
 */
export const draftOpsSetup = runtimeSetup({
  app: draftOpsApp,
  services: Layer.mergeAll(
    DocsLive("https://docs.example"),
    ImagesLive("https://images.example"),
    DraftOpsLive,
    layerIndexedDb(),
  ),
  scope: "draft",
  persistence: { captureMs: 0 },
});

/**
 * Deterministic `Fake.stream` handle for `opsStream`.
 */
export const fakeDraftOps = Fake.stream(opsStream);

/**
 * Story: loading `document`, collaborating while `save` is held in flight (`Docs.save.hold()`), then completing `save` (`revision: 2`).
 */
export const draftCollaborateAndSaveStory = Story.app(draftOpsSetup, {
  id: "draft/ops-collaborate-and-save",
  fixtures: [DocsFake, ImagesFake, fakeDraftOps.layer(DraftOpsApi)],
  runRules,
})
  .ensure(planWithOps)
  .send(planWithOps, DocumentWithOps.E.LoadDoc())
  .send(planWithOps, DocumentWithOps.E.Open())
  .send(planWithOps, DocumentWithOps.E.JoinEditor({ name: "ada" }))
  .world(fakeDraftOps.live({ docId: "doc-1" }, { proof: "ok" }))
  .world(Docs.save.hold())
  .send(planWithOps, DocumentWithOps.E.SaveDoc({ body: "merged-body" }))
  .world(fakeDraftOps.emit({ docId: "doc-1" }, { seq: 1, author: "ada", patch: "+collab" }))
  .checkpoint("collab-while-saving")
  .world(Docs.save.release())
  .checkpoint("saved-with-collab");

/**
 * Story of wrong ending: switching `activeDocKey` while `memory.ops` retains key-A items emits `FillsOtherKey`.
 */
export const draftFillsOtherKeyStory = Story.app(draftOpsSetup, {
  id: "draft/ops-fills-other-key",
  fixtures: [DocsFake, ImagesFake, fakeDraftOps.layer(DraftOpsApi)],
  runRules,
})
  .ensure(planWithOps)
  .send(planWithOps, DocumentWithOps.E.Open())
  .world(fakeDraftOps.live({ docId: "doc-1" }, { proof: "ok" }))
  .world(fakeDraftOps.emit({ docId: "doc-1" }, { seq: 1, author: "ada", patch: "+line1" }))
  .send(planWithOps, DocumentWithOps.E.SwitchDocKey({ docId: "doc-2", clearOps: false }))
  .checkpoint("switched-without-clearing");

/**
 * Story: clearing `ops` while placed retains `filled: true`, whereas wiping `ops` while releasing (`ArchiveAndWipe`) clears `filled: false` so `Reopen` catches up.
 */
export const draftWipeVsClearStory = Story.app(draftOpsSetup, {
  id: "draft/ops-wipe-vs-clear",
  fixtures: [DocsFake, ImagesFake, fakeDraftOps.layer(DraftOpsApi)],
  runRules,
})
  .ensure(planWithOps)
  .send(planWithOps, DocumentWithOps.E.Open())
  .world(fakeDraftOps.live({ docId: "doc-1" }, { proof: "ok" }))
  .world(fakeDraftOps.emit({ docId: "doc-1" }, { seq: 1, author: "ada", patch: "+a" }))
  .send(planWithOps, DocumentWithOps.E.ClearOpsInPlace())
  .checkpoint("cleared-in-place")
  .send(planWithOps, DocumentWithOps.E.ArchiveAndWipe())
  .checkpoint("wiped-on-release")
  .send(planWithOps, DocumentWithOps.E.Reopen())
  .world(fakeDraftOps.live({ docId: "doc-1" }, { head: 2 }))
  .world(
    fakeDraftOps.catchUpPage(
      { docId: "doc-1" },
      Feed.done({
        items: [{ seq: 2, author: "ada", patch: "+restored" }],
        proof: "ok",
        through: 2,
      }),
    ),
  );

/**
 * Story of the wrong ending: an op that does not apply is refused in its turn; the session halts
 * and goes Down, the bookmark stays before it, and the op pulled with it is not applied. After a
 * reload the feed resumes from the held bookmark, so the fixed op and the one after it apply.
 */
export const draftPoisonOpStory = Story.app(draftOpsSetup, {
  id: "draft/ops-poison-op-refused",
  fixtures: [DocsFake, ImagesFake, fakeDraftOps.layer(DraftOpsApi)],
  runRules,
})
  .ensure(planWithOps)
  .send(planWithOps, DocumentWithOps.E.Open())
  .world(fakeDraftOps.live({ docId: "doc-1" }, { proof: "ok" }))
  .world(fakeDraftOps.emit({ docId: "doc-1" }, { seq: 1, author: "ada", patch: "+a" }))
  .world(
    fakeDraftOps.emit(
      { docId: "doc-1" },
      { seq: 2, author: "mallory", patch: "?corrupt" },
      { seq: 3, author: "ada", patch: "+b" },
    ),
  )
  .checkpoint("refused")
  .reload()
  .world(fakeDraftOps.live({ docId: "doc-1" }, { proof: "ok" }))
  .world(
    fakeDraftOps.emit(
      { docId: "doc-1" },
      { seq: 2, author: "mallory", patch: "-a" },
      { seq: 3, author: "ada", patch: "+b" },
    ),
  )
  .checkpoint("resumed");

/**
 * Sample event adding Ada to the document's collaborators.
 */
export const joinEditorEvent = DocumentWithOps.E.JoinEditor({ name: "ada" });

/**
 * Sample event saving the edited document body.
 */
export const saveCollabEvent = DocumentWithOps.E.SaveDoc({ body: "merged-draft" });

const emptySaveEvent = DocumentWithOps.E.SaveDoc({ body: "" });
const longSaveEvent = DocumentWithOps.E.SaveDoc({ body: "draft-section-".repeat(64) });

/**
 * Sample event switching document key while retaining previous ops.
 */
export const switchKeyKeepOpsEvent = DocumentWithOps.E.SwitchDocKey({
  docId: "doc-2",
  clearOps: false,
});

/**
 * Generated sample seed for collaborative `ops`, `Collaborators`, and `FillsOtherKey` transitions.
 */
export const draftOpsSamples = samplesOf({
  id: "draft-ops",
  story: Story.app(draftOpsSetup, {
    id: "draft-ops/samples",
    fixtures: [DocsFake, ImagesFake, fakeDraftOps.layer(DraftOpsApi)],
    runRules,
  }),
  names: {
    setup: "draftOpsSetup",
    fixtures: ["DocsFake", "ImagesFake", "fakeDraftOps.layer(DraftOpsApi)"],
  },
  actors: { planWithOps },
  servers: { Docs },
  failures: [
    Docs.edit({ id: "doc-1", body: "server-conflict" }),
    fakeDraftOps.down({ docId: "doc-1" }, "disconnect"),
    fakeDraftOps.fail({ docId: "doc-1" }, new OpsStreamError({ why: "closed" })),
  ],
  landedFailures: [],
  values: {
    joinEditorEvent,
    emptySaveEvent,
    saveCollabEvent,
    longSaveEvent,
    switchKeyKeepOpsEvent,
  },
  controls: [
    fakeDraftOps.live({ docId: "doc-1" }, { proof: "ok" }),
    fakeDraftOps.emit({ docId: "doc-1" }, { seq: 1, author: "ada", patch: "+a" }),
  ],
  steps: (story) =>
    story
      .ensure(planWithOps)
      .send(planWithOps, DocumentWithOps.E.LoadDoc())
      .send(planWithOps, DocumentWithOps.E.Open())
      .send(planWithOps, joinEditorEvent)
      .send(planWithOps, emptySaveEvent)
      .send(planWithOps, saveCollabEvent)
      .send(planWithOps, longSaveEvent)
      .send(planWithOps, switchKeyKeepOpsEvent)
      .send(planWithOps, DocumentWithOps.E.ClearOpsInPlace())
      .send(planWithOps, DocumentWithOps.E.ArchiveAndWipe())
      .send(planWithOps, DocumentWithOps.E.Reopen()),
});
