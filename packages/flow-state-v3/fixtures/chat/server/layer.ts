import { Effect, Layer } from "effect";
import { AssistantApi, UploadsApi } from "../services.ts";
import { Chat } from "./chat.ts";
import { Uploads } from "./uploads.ts";

/**
 * The assistant port over the chat server.
 */
export const AssistantFake = Layer.effect(
  AssistantApi,
  Effect.map(Chat, (chat) => AssistantApi.of({ ask: chat.ask })),
);

/**
 * The uploads port over its fake.
 */
export const UploadsFake = Layer.effect(
  UploadsApi,
  Effect.map(Uploads, (server) =>
    UploadsApi.of({ chunk: (input) => server.chunk(input).pipe(Effect.asVoid) }),
  ),
);
