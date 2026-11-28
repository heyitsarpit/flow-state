import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vite-plus/test";

// The Story digest key (Inspection R10, Q4): with the project's key from `flow.config.ts`, two
// processes digest a Story alike; with none, each process draws its own key and the CLI warns
// once. A fresh module registry stands in for a second process: every module-level key is drawn
// again.

const DIGEST = /hmac:[0-9a-f]{64}/gu;

const project = (name: string) => fileURLToPath(new URL(`./projects/${name}`, import.meta.url));

const traced = (name: string) => [
  "trace",
  "shop/card-redacted",
  "--format",
  "json",
  "--project-root",
  project(name),
];

// The CLI as a new process would load it.
const freshCli = async () => {
  vi.resetModules();

  return (await import("../../cli/run.ts")).cli;
};

const digestsOf = (text: string) => [...text.matchAll(DIGEST)].map((match) => match[0]);

describe("the Story digest key (Inspection R10, Q4)", () => {
  it("Inspection Q4: with the project's key, two processes print the same digests", async () => {
    const first = await (await freshCli())(traced("cards-keyed"));
    const second = await (await freshCli())(traced("cards-keyed"));

    expect([first.code, second.code]).toEqual([0, 0]);
    expect(digestsOf(first.stdout).length).toBeGreaterThan(0);
    expect(digestsOf(second.stdout)).toEqual(digestsOf(first.stdout));
  });

  it("Inspection Q4: with no key, two processes print different digests", async () => {
    const first = await (await freshCli())(traced("cards"));
    const second = await (await freshCli())(traced("cards"));

    expect(digestsOf(first.stdout).length).toBeGreaterThan(0);
    expect(digestsOf(second.stdout).filter((d) => digestsOf(first.stdout).includes(d))).toEqual([]);
  });

  it("Inspection Q4: with no key, one process warns NoDigestKey once, however many runs it prints", async () => {
    const cli = await freshCli();
    const first = await cli(traced("cards"));
    const second = await cli(traced("cards"));

    expect(`${first.stderr}${second.stderr}`.split("NoDigestKey").length - 1).toBe(1);
  });

  it("Inspection Q4: with the project's key, nothing warns", async () => {
    const out = await (await freshCli())(traced("cards-keyed"));

    expect(out.stderr.includes("NoDigestKey")).toBe(false);
    expect(out.code).toBe(0);
  });
});
