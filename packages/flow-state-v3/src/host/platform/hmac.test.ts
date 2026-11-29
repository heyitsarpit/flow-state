import { Hex } from "effect/encoding";
import { describe, expect, it } from "vite-plus/test";
import { hmacSha256, sha256 } from "./hmac.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("the platform's hashes answer the published vectors", () => {
  it("RFC 4231 test case 1: a key of twenty 0x0b bytes over 'Hi There'", () => {
    const key = new Uint8Array(20).fill(0x0b);

    expect(Hex.encode(hmacSha256(key, bytes("Hi There")))).toBe(
      "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
    );
  });

  it("RFC 4231 test case 2: the key 'Jefe' over 'what do ya want for nothing?'", () => {
    expect(Hex.encode(hmacSha256(bytes("Jefe"), bytes("what do ya want for nothing?")))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("RFC 4231 test case 6: a key longer than the block is hashed first", () => {
    const key = new Uint8Array(131).fill(0xaa);

    expect(
      Hex.encode(hmacSha256(key, bytes("Test Using Larger Than Block-Size Key - Hash Key First"))),
    ).toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
  });

  it("FIPS 180-4: SHA-256 of 'abc'", () => {
    expect(Hex.encode(sha256(bytes("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
