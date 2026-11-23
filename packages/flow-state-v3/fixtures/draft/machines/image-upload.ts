import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { putImage } from "../operations/writes.ts";

/**
 * A section's image on its way to the images service: put as soon as it is placed. An image
 * replaced or a section deleted is worth nothing, so its upload is released; the document's actor
 * ending (the editor closed in the app) keeps it going, as the image is still the document's.
 */
export const ImageUpload = trait(
  {
    id: "Draft/ImageUpload",
    internalEvents: { Begin: {}, Stored: {}, Unsure: Flow.uncertain({}) },
    memory: {
      image: Flow.input(Schema.String),
      size: Flow.input(Schema.Number),
      stored: Flow.initial(Schema.Boolean, false),
    },
    operations: ({ E }) => ({
      putImage: putImage.outcomes({ success: E.Stored, failure: {}, unknown: E.Unsure }),
    }),
    schedules: { begin: {} },
  },
  ({ E, O }) => ({
    schedules: { begin: { schedule: "0 millis", send: E.Begin, armOn: [Flow.entry] } },
    on: {
      Begin: {
        actions: [O.putImage.commit(({ memory }) => ({ image: memory.image, size: memory.size }))],
      },
      Stored: { updateMemory: () => ({ stored: true }) },
      Unsure: {},
    },
    whenAbandoned: [O.putImage.cancel({ onDispose: false })],
  }),
);
