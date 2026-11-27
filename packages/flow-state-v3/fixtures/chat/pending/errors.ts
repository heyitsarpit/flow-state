import { Schema } from "effect";

/**
 * Failure raised by chat streams and catch-up requests.
 */
export class ChatStreamError extends Schema.TaggedError<ChatStreamError>()("ChatStreamError", {
  reason: Schema.Literals(["network", "rate-limited", "ai-error"]),
  message: Schema.String,
}) {}
