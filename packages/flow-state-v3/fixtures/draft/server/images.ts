import { Exit, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { NoResponse, Stored } from "../services.ts";

const ImagesTruth = Schema.Struct({ stored: Schema.Array(Schema.String), links: Schema.Boolean });

type Truth = typeof ImagesTruth.Type;

/**
 * The images server: the images it has stored, and whether its answers carry a working link.
 */
export const Images = Fake.server("Images", {
  truth: ImagesTruth,
  initial: { stored: [], links: true },
  endpoints: {
    put: Fake.call({
      idempotencyKey: "image",
      request: { image: Schema.String, size: Schema.Number },
      success: Stored,
      failure: Schema.Never,
      handle: (truth: Truth, { image }) => ({
        truth: { ...truth, stored: [...truth.stored, image] },
        exit: Exit.succeed({
          link: `${truth.links ? "https://" : ""}images.example/i/${encodeURIComponent(image)}`,
        }),
      }),
    }),
  },
  controls: {
    links: Fake.control({ working: Schema.Boolean }, (truth: Truth, { working }) => ({
      ...truth,
      links: working,
    })),
  },
  lost: () => new NoResponse(),
});
