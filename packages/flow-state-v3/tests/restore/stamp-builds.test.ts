import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";

// The stamp of every fixture machine, as a program built three ways prints it: the fixtures loaded
// in one order, in the reverse order, and bundled and minified. Expected result: one stamp per
// machine in all three (Records R19, The definition fingerprint: "pure, no host API", stable under
// load order and a minified build).

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(PACKAGE, "fixtures");

const fixtures = readdirSync(FIXTURES).filter((name) =>
  existsSync(join(FIXTURES, name, "index.ts")),
);

// A module path as an import names it.
const quoted = (path: string) => `"${path}"`;

// A program that loads the fixtures in the given order and prints each machine's stamp by id.
const program = (order: ReadonlyArray<string>) =>
  [
    `import { compiledOption } from ${quoted(join(PACKAGE, "src/compiled-of.ts"))};`,
    `import { stampOf } from ${quoted(join(PACKAGE, "src/core/stamp.ts"))};`,
    ...order.map(
      (name, n) => `import * as f${n} from ${quoted(join(FIXTURES, name, "index.ts"))};`,
    ),
    "const stamps = {};",
    `for (const mod of [${order.map((_, n) => `f${n}`).join(", ")}])`,
    "  for (const value of Object.values(mod))",
    "    for (const entry of Object.values(value?.app?.machines ?? {})) {",
    "      const compiled = compiledOption(entry?.machine ?? entry);",
    '      if (compiled._tag === "Some") stamps[compiled.value.id] = stampOf(compiled.value);',
    "    }",
    "console.log(JSON.stringify(Object.fromEntries(Object.entries(stamps).sort(([a], [b]) => (a < b ? -1 : 1)))));",
  ].join("\n");

const Stamps = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

const printed = (args: ReadonlyArray<string>) => {
  const done = spawnSync("bun", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });

  expect(done.stderr).toBe("");

  return Schema.decodeUnknownSync(Stamps)(done.stdout.trim());
};

const written = (dir: string, name: string, order: ReadonlyArray<string>) => {
  const file = join(dir, name);
  writeFileSync(file, program(order));

  return file;
};

describe("the definition stamp across builds (Records R19, Q4)", () => {
  it("Records R19: every fixture machine's stamp is the same under two load orders and a minified bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "flow-stamps-"));
    const forward = written(dir, "forward.ts", fixtures);
    const reverse = written(dir, "reverse.ts", fixtures.toReversed());
    const bundle = join(dir, "minified.js");

    const built = spawnSync(
      "bun",
      ["build", forward, "--minify", "--target=bun", "--outfile", bundle],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 },
    );

    expect(built.status).toBe(0);

    const stamps = printed([forward]);

    expect(Object.keys(stamps).length).toBeGreaterThan(fixtures.length);
    expect(Object.values(stamps).filter((stamp) => stamp === "")).toEqual([]);
    expect(printed([reverse])).toEqual(stamps);
    expect(printed([bundle])).toEqual(stamps);

    rmSync(dir, { recursive: true, force: true });
  });
});
