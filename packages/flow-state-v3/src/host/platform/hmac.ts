import { Predicate } from "effect";
import { defect } from "../../core/defect.ts";

// The platform's own hashing, read when first used: every server runtime (Node, Bun, Deno) ships
// `node:crypto`, whose hashes answer synchronously, as a Story run, `trace.export` and every
// trace print need; WebCrypto's `subtle` only answers asynchronously.
const platformCrypto = () =>
  Predicate.hasProperty(globalThis, "process")
    ? process.getBuiltinModule("node:crypto")
    : defect("platform crypto: node:crypto");

/**
 * SHA-256 of bytes, by the platform.
 */
export const sha256 = (message: Uint8Array) =>
  new Uint8Array(platformCrypto().createHash("sha256").update(message).digest());

/**
 * HMAC-SHA-256 of bytes under a key, by the platform.
 */
export const hmacSha256 = (key: Uint8Array, message: Uint8Array) =>
  new Uint8Array(platformCrypto().createHmac("sha256", key).update(message).digest());
