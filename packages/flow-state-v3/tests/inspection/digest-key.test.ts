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

  return (await import("../cli/run.ts")).cli;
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

  it("Inspection Q4: with no key, story run, trace, and graph print no NoDigestKey warning on stderr, while flow check warns NoDigestKey once", async () => {
    const cli = await freshCli();

    const [traceOut, ran, graphed, checked] = await Promise.all([
      cli(traced("cards")),
      cli(["story", "run", "shop/card-redacted", "--project-root", project("cards")]),
      cli(["graph", "--app", "shop/cards", "--project-root", project("cards")]),
      cli(["check", "--project-root", project("cards")]),
    ]);

    expect([traceOut.code, ran.code, graphed.code, checked.code]).toEqual([0, 0, 0, 0]);
    expect(`${traceOut.stderr}${ran.stderr}${graphed.stderr}`).not.toContain("NoDigestKey");
    expect(checked.stderr).toBe("");
    expect(checked.stdout.split("NoDigestKey").length - 1).toBe(1);
    expect(checked.stdout).toContain("flow.config.ts");
    expect(checked.stdout).toContain("#xxxx");
  });

  it("Inspection Q4: with the project's key, flow check and trace emit no NoDigestKey warning", async () => {
    const cli = await freshCli();

    const [out, checked] = await Promise.all([
      cli(traced("cards-keyed")),
      cli(["check", "--project-root", project("cards-keyed")]),
    ]);

    expect(out.stderr.includes("NoDigestKey")).toBe(false);
    expect(checked.stdout.includes("NoDigestKey")).toBe(false);
    expect([out.code, checked.code]).toEqual([0, 0]);
  });
});
