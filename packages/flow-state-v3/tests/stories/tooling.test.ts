import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { Images } from "../../fixtures/draft/server/images.ts";
import * as Public from "../../src/index.ts";

// The test tooling's own rules: each row names the rule it holds the tooling to.

const PACKAGE = new URL("../../", import.meta.url);

const text = (file: string) => readFileSync(new URL(file, PACKAGE), "utf8");

describe("a fake server answers a repeated idempotency key once (Testing O3, Operations R1)", () => {
  // Every endpoint whose request carries the write's key names it as its idempotency key, so a
  // duplicated or resent request runs the handler once and hears the first answer, a failure
  // included. Not git's cancel: its key names the sync it cancels, not its own write.
  const NOT_OWN_KEY = new Set(["Git.cancel"]);

  const servers = [
    ...new Map(
      manifests
        .flatMap((m) => [...m.samples, ...m.stressSamples])
        .flatMap((s) => s.servers)
        .map(({ server }) => [server.name, server] as const),
    ).values(),
  ];

  for (const server of servers)
    it(`Testing O3: every ${server.name} endpoint whose request carries a key declares it as its idempotency key`, () => {
      const undeclared = Object.entries(server.endpoints).flatMap(([name, endpoint]) =>
        "key" in endpoint.request &&
        endpoint.idempotencyKey !== "key" &&
        !NOT_OWN_KEY.has(`${server.name}.${name}`)
          ? [name]
          : [],
      );

      expect(undeclared).toEqual([]);
    });

  // A write declared idempotent by its business key (Operations R1) is answered once per key by its
  // fake: draft's putImage is idempotent by its image, and its fake appends on a repeat today.
  it("Testing O3, Operations R1: the images fake answers putImage once per image, its business key", () => {
    expect(Images["~server"].endpoints["put"]?.idempotencyKey).toBe("image");
  });
});

describe("one lost answer, built once (Stories R9)", () => {
  it("Stories R9: the sweep and the generator lose an answer with the fake's own constructor, never a hand-built wire word", () => {
    const handBuilt = ["src/host/testing/sweep.ts", "src/host/testing/generate.ts"].filter((f) =>
      /["']lose["']|wire\(at, "drop", "response"\)/u.test(text(f)),
    );

    expect(handBuilt).toEqual([]);
  });

  it("Stories R8: tests/turn/ending-turn-commands.test.ts drives its fake server by Story and Fake words, with no module-level flag", () => {
    expect(/^const server = \{/mu.test(text("tests/turn/ending-turn-commands.test.ts"))).toBe(
      false,
    );
  });
});

describe("the generator, the sweep and the test clock keep one state each (no implicit state machine)", () => {
  it("Stories R14: generate.ts keeps no infinite sentinel for a time or a step: a timer is one tagged value", () => {
    expect(/POSITIVE_INFINITY/u.test(text("src/host/testing/generate.ts"))).toBe(false);
  });

  it("Stories R14: a sweep run's phase is one tagged value, not separate flags", () => {
    expect(/let (given|fired|stood|replayed) = /u.test(text("src/host/testing/sweep.ts"))).toBe(
      false,
    );
  });

  it("Stories R5: the test clock's cancel removes a task without a scan of the queue", () => {
    expect(/tasks\.(includes|indexOf|splice)\(/u.test(text("src/host/testing/clock.ts"))).toBe(
      false,
    );
  });
});

// Every fixture's own code, as text: what a user's app would hold.
const fixtureText = readdirSync(new URL("fixtures", PACKAGE), {
  recursive: true,
  withFileTypes: true,
})
  .filter((e) => e.isFile() && e.name.endsWith(".ts") && !e.parentPath.includes("/pending"))
  .map((e) => readFileSync(`${e.parentPath}/${e.name}`, "utf8"))
  .join("\n");

describe("fixtures first (the user's coverage rule): each built public feature appears in a fixture", () => {
  it("Fixtures: every value the package's entry exports, and every member of Flow, is used by some fixture's code", () => {
    const names = [
      ...Object.keys(Public),
      ...Object.keys(Public.Flow).map((member) => `Flow.${member}`),
    ];

    const unused = names.filter(
      (name) => !new RegExp(`\\b${name.replace(".", "\\.")}\\b`, "u").test(fixtureText),
    );

    expect(unused).toEqual([]);
  });
});
