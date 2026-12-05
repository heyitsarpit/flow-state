import { Effect, Schema } from "effect";
import { Outcome, transaction } from "../../../src/index.ts";
import { DocsApi, ImagesApi } from "../services.ts";

/**
 * Saves a document's body on the revision it was read at; a newer save replaces one still
 * queued. A lost answer is unknown.
 */
export const save = transaction({
  id: "Draft/save",
  input: { id: Schema.String, body: Schema.String, revision: Schema.Number },
  key: ["id"],
  concurrency: "latest",
  services: [DocsApi],
  commit: (input, { attempt }) =>
    DocsApi.use((api) => api.save(input, { idempotencyKey: attempt.id })).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});

/**
 * Puts a section's image, idempotent by the image; a newer image for the same id interrupts the one
 * on the wire. A lost answer is unknown.
 */
export const putImage = transaction({
  id: "Draft/putImage",
  input: { image: Schema.String, size: Schema.Number },
  key: ["image"],
  concurrency: "cancel",
  idempotency: ["image"],
  services: [ImagesApi],
  commit: (input) =>
    ImagesApi.use((api) => api.put(input)).pipe(
      Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)),
    ),
});
