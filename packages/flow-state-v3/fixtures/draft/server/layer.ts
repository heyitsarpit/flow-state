import { Effect, Layer } from "effect";
import { DocsApi, ImagesApi } from "../services.ts";
import { Docs } from "./docs.ts";
import { Images } from "./images.ts";

/**
 * The documents port over the documents server, each save carrying its idempotency key; a lost
 * answer is the port's NoResponse.
 */
export const DocsFake = Layer.effect(
  DocsApi,
  Effect.map(Docs, (docs) =>
    DocsApi.of({
      document: docs.document,
      outline: docs.outline,
      save: (input, { idempotencyKey }) => docs.save({ ...input, key: idempotencyKey }),
    }),
  ),
);

/**
 * The images port over the images server; a lost answer is the port's NoResponse.
 */
export const ImagesFake = Layer.effect(
  ImagesApi,
  Effect.map(Images, (images) =>
    ImagesApi.of({ put: (input) => images.put(input).pipe(Effect.asVoid) }),
  ),
);
