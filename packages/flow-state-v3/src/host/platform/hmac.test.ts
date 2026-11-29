import { createHash, createHmac } from "node:crypto";
import { Hex } from "effect/encoding";
import { describe, expect, it } from "vite-plus/test";
import { hmacSha256, sha256 } from "./hmac.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

const filled = (length: number, byte: number) => new Uint8Array(length).fill(byte);

const hmacHex = (key: Uint8Array, message: Uint8Array) => Hex.encode(hmacSha256(key, message));

describe("SHA-256 answers the FIPS 180-4 vectors", () => {
  it("FIPS 180-4: 'abc'", () => {
    expect(Hex.encode(sha256(bytes("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("FIPS 180-4: the 448-bit message", () => {
    expect(
      Hex.encode(sha256(bytes("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  it("FIPS 180-4: one million 'a'", () => {
    expect(Hex.encode(sha256(filled(1_000_000, 0x61)))).toBe(
      "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
    );
  });
});

describe("HMAC-SHA-256 answers the RFC 4231 vectors", () => {
  it("RFC 4231 case 1", () => {
    expect(hmacHex(filled(20, 0x0b), bytes("Hi There"))).toBe(
      "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
    );
  });

  it("RFC 4231 case 2", () => {
    expect(hmacHex(bytes("Jefe"), bytes("what do ya want for nothing?"))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("RFC 4231 case 3", () => {
    expect(hmacHex(filled(20, 0xaa), filled(50, 0xdd))).toBe(
      "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe",
    );
  });

  it("RFC 4231 case 4", () => {
    const key = Uint8Array.from({ length: 25 }, (_, i) => i + 1);

    expect(hmacHex(key, filled(50, 0xcd))).toBe(
      "82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b",
    );
  });

  it("RFC 4231 case 5, truncated to 128 bits", () => {
    expect(hmacHex(filled(20, 0x0c), bytes("Test With Truncation")).slice(0, 32)).toBe(
      "a3b6167473100ee06e0c796c2955552b",
    );
  });

  it("RFC 4231 case 6: a key longer than the block is hashed first", () => {
    expect(
      hmacHex(filled(131, 0xaa), bytes("Test Using Larger Than Block-Size Key - Hash Key First")),
    ).toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
  });

  it("RFC 4231 case 7: a long key and long data", () => {
    const data =
      "This is a test using a larger than block-size key and a larger than block-size data. " +
      "The key needs to be hashed before being used by the HMAC algorithm.";

    expect(hmacHex(filled(131, 0xaa), bytes(data))).toBe(
      "9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2",
    );
  });
});

describe("the pure hashes give node:crypto's bytes", () => {
  it("every message length across block boundaries, under short and long keys", () => {
    const differ: Array<number> = [];

    for (let length = 0; length < 200; length += 1) {
      const message = Uint8Array.from({ length }, (_, i) => (i * 31 + length) % 256);
      const key = Uint8Array.from({ length: (length % 70) + 1 }, (_, i) => (i * 7) % 256);
      const hash = createHash("sha256").update(message).digest("hex");
      const mac = createHmac("sha256", key).update(message).digest("hex");

      if (Hex.encode(sha256(message)) !== hash || hmacHex(key, message) !== mac)
        differ.push(length);
    }

    expect(differ).toEqual([]);
  });
});
