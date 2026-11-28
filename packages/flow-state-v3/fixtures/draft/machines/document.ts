import { Schema } from "effect";
import { definition, Flow, machine } from "../../../src/index.ts";
import { Section } from "./section.ts";
import { document } from "../operations/reads.ts";
import { save } from "../operations/writes.ts";

/**
 * One open document, named by its id: its title, body and revision as last read or saved, and a
 * notice.
 */
export const Document = definition({
  id: "Draft/Document",
  persist: true,
  states: [
    "LOADING",
    {
      EDITING: Flow.state(
        {},
        { traits: { parts: Section.each({ of: "sections", by: "id", max: 50 }).resumable() } },
      ),
    },
  ],
  events: {
    Open: {},
    Edit: { body: Schema.String },
    Retry: {},
    Close: {},
    AddSection: { id: Schema.String, heading: Schema.String },
    RemoveSection: { id: Schema.String },
    AttachImage: { section: Schema.String, image: Schema.String, size: Schema.Number },
    DetachImage: { section: Schema.String },
    StopImage: { section: Schema.String },
    ReuploadImage: { section: Schema.String },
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
    save: save.outcomes(
      {
        success: E.Saved.from((v, { input }) => ({ body: input.body, revision: v.revision })),
        failure: { Conflict: E.Conflicted.from((e) => ({ revision: e.revision })) },
        notSent: E.SaveNotSent.from((n) => ({ why: n._tag })),
        unknown: E.SaveUnsure,
      },
      {
        // A save the server took is written into the read, so the document shows it as fresh.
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
 * Opening reads the document; each edit saves the body on the revision read, the latest edit
 * winning, and a save the server took is written into the read, so the document shows it as
 * fresh; a save that conflicts reads the document again now; a save the author is unsure of is
 * tried again on Retry; closing clears the read off the device. Each section is placed while the
 * document is being edited and waits as it was while it is closed; an image attached to a section
 * goes up with it.
 */
export const DocumentMachine = machine(Document, ({ S, E, O }) => ({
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
    AddSection: {
      updateMemory: ({ event, memory }) => ({
        sections: [...memory.sections, { id: event.id, heading: event.heading }],
      }),
    },
    RemoveSection: {
      updateMemory: ({ event, memory }) => ({
        sections: memory.sections.filter((s) => s.id !== event.id),
      }),
    },
  },
  states: {
    LOADING: {},
    EDITING: {
      traits: { parts: { input: ({ item }) => ({ id: item.id, heading: item.heading }) } },
      on: {
        AttachImage: {
          raise: [
            E.parts.Attach.from(({ event }) => ({
              section: event.section,
              image: event.image,
              size: event.size,
            })),
          ],
        },
        DetachImage: {
          raise: [E.parts.Detach.from(({ event }) => ({ section: event.section }))],
        },
        StopImage: {
          raise: [E.parts.StopUpload.from(({ event }) => ({ section: event.section }))],
        },
        ReuploadImage: {
          raise: [E.parts.Reupload.from(({ event }) => ({ section: event.section }))],
        },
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
