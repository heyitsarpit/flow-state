/**
 * Bytes from the platform's entropy: a digest key no Story id, seed or record can derive.
 */
export const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
