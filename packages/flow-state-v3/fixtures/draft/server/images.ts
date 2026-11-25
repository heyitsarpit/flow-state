import { Exit, Schema } from "effect";
import { Fake } from "../../../src/host/testing/index.ts";
import { NoResponse } from "../services.ts";

const ImagesTruth = Schema.Struct({ stored: Schema.Array(Schema.String) });

type Truth = typeof ImagesTruth.Type;

/**
 * The images server: the images it has stored.
 */
export const Images = Fake.server("Images", {
  truth: ImagesTruth,
  initial: { stored: [] },
  endpoints: {
    put: Fake.call({
      idempotencyKey: "image",
      request: { image: Schema.String, size: Schema.Number },
      success: Schema.Struct({}),
      failure: Schema.Never,
      handle: (truth: Truth, { image }) => ({
        truth: { stored: [...truth.stored, image] },
        exit: Exit.succeed({}),
      }),
    }),
  },
  controls: {},
  lost: () => new NoResponse(),
});
