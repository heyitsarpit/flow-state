import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";
import { ImageUpload } from "./image-upload.ts";

const Picked = Schema.Struct({ image: Schema.String, size: Schema.Number });

/**
 * One section of a document: its heading and the image placed in it, if any. An image attached to
 * this section replaces the one before; one for another section passes it by.
 */
export const Section = trait(
  {
    id: "Draft/Section",
    hostEvents: {
      Attach: { section: Schema.String, ...Picked.fields },
      Detach: { section: Schema.String },
      StopUpload: { section: Schema.String },
      Reupload: { section: Schema.String },
    },
    memory: {
      id: Flow.input(Schema.String),
      heading: Flow.input(Schema.String),
      picked: Flow.initial(Schema.NullOr(Picked), null),
    },
    traits: { picture: ImageUpload.resetOn(Schema.NullOr(Schema.String)) },
  },
  ({ E }) => ({
    traits: {
      picture: {
        input: ({ memory }) => ({
          image: memory.picked?.image ?? "",
          size: memory.picked?.size ?? 0,
        }),
        resetOn: ({ memory }) => memory.picked?.image ?? null,
      },
    },
    on: {
      Attach: [
        {
          guard: [({ event, memory }) => event.section === memory.id || deny("OtherSection")],
          updateMemory: ({ event }) => ({ picked: { image: event.image, size: event.size } }),
        },
        {},
      ],
      Detach: [
        {
          guard: [({ event, memory }) => event.section === memory.id || deny("OtherSection")],
          updateMemory: () => ({ picked: null }),
        },
        {},
      ],
      StopUpload: [
        {
          guard: [({ event, memory }) => event.section === memory.id || deny("OtherSection")],
          raise: [E.picture.Stop],
        },
        {},
      ],
      Reupload: [
        {
          guard: [({ event, memory }) => event.section === memory.id || deny("OtherSection")],
          raise: [E.picture.Again],
        },
        {},
      ],
    },
  }),
);
