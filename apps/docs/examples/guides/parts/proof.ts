import { Schema } from "effect";

export class ProofFailed extends Schema.TaggedError<ProofFailed>()("ProofFailed", {
  message: Schema.String,
}) {}
