import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { putImage } from "../operations/writes.ts";

/**
 * What a section shows about its image's upload: nothing once stored, a doubt when the service may
 * not have it, and why when it was never sent.
 */
export const uploadNotice = {
  stored: "",
  unsure: "not sure it uploaded",
  notSent: (why: string) => `not sent: ${why}`,
} as const;

/**
 * A section's image on its way to the images service: put as soon as it is placed, stopped or put
 * again on request, a put again stopping one still out; stored once it has a link, kept as its
 * path; a link the service garbled throws, as `URL` does. An image replaced or
 * a section deleted is worth nothing, so its upload is released; the document's actor ending (the
 * editor closed in the app) keeps it going, as the image is still the document's.
 */
export const ImageUpload = trait(
  {
    id: "Draft/ImageUpload",
    hostEvents: { Stop: {}, Again: {} },
    internalEvents: {
      Begin: {},
      Stored: { link: Schema.String },
      Unsure: Flow.uncertain({}),
      NotSent: {
        why: Schema.Literals([
          "Rejected",
          "Cancelled",
          "StorageFailure",
          "Disposed",
          "NoPersistence",
          "Unencodable",
          "Restored",
        ]),
      },
    },
    memory: {
      image: Flow.input(Schema.String),
      size: Flow.input(Schema.Number),
      link: Flow.initial(Schema.String, ""),
      notice: Flow.initial(Schema.String, uploadNotice.stored),
    },
    operations: ({ E }) => ({
      putImage: putImage.outcomes({
        success: E.Stored.from((v) => ({ link: new URL(v.link).pathname })),
        failure: {},
        notSent: E.NotSent.from((n) => ({ why: n._tag })),
        unknown: E.Unsure,
      }),
    }),
    schedules: { begin: {} },
  },
  ({ E, O }) => ({
    schedules: { begin: { schedule: "0 millis", send: E.Begin, armOn: [Flow.entry] } },
    on: {
      Begin: {
        actions: [O.putImage.commit(({ memory }) => ({ image: memory.image, size: memory.size }))],
      },
      Stop: { actions: [O.putImage.cancel(({ memory }) => ({ image: memory.image }))] },
      Again: {
        actions: [O.putImage.commit(({ memory }) => ({ image: memory.image, size: memory.size }))],
      },
      Stored: {
        updateMemory: ({ event }) => ({ link: event.link, notice: uploadNotice.stored }),
      },
      Unsure: { updateMemory: () => ({ notice: uploadNotice.unsure }) },
      NotSent: { updateMemory: ({ event }) => ({ notice: uploadNotice.notSent(event.why) }) },
    },
    whenAbandoned: [O.putImage.cancel({ onDispose: false })],
  }),
);
