import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { putImage } from "../operations/writes.ts";

/**
 * A section's image on its way to the documents service: put as soon as it is placed. An image
 * replaced or a section deleted is worth nothing, so an upload that ends any way but its own finish
 * is released.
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
    whenAbandoned: [O.putImage.cancel],
  }),
);
