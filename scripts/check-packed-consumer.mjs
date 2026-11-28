// Packs packages/flow-state-v3 as it is published and uses it the way a consumer does: the
// tarball is unpacked into a fresh folder's node_modules, its dependencies linked to the
// workspace's installed copies (no network), each route is imported, `flow --help` runs from the
// packed bin, and `flow check` from the packed bin checks every fixture app with no error. The
// routes and the bin are read from the packed package.json, every target must be in the tarball,
// and no packed module imports a test runner. Run after
// `nub run --filter flow-state-v3 build`; it exits 1 on the first step that fails.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "packages", "flow-state-v3");
const consumer = mkdtempSync(join(tmpdir(), "flow-packed-"));
const LINKED = ["effect", "@effect/platform-node", "oxc-parser", "react"];

const run = (what, command, args, options = {}, ok = [0]) => {
  const ran = spawnSync(command, args, { encoding: "utf8", timeout: 120_000, ...options });

  if (!ok.includes(ran.status)) {
    console.error(`packed consumer: ${what} failed (${ran.status ?? ran.signal})`);
    console.error(ran.stdout);
    console.error(ran.stderr);
    throw new Error(what);
  }

  return ran.stdout;
};

try {
  run("pack", "nub", ["pack", "--ignore-scripts", "--pack-destination", consumer], { cwd: pkg });

  const tarball = readdirSync(consumer).find((file) => file.endsWith(".tgz"));
  const installed = join(consumer, "node_modules", "flow-state-v3");

  mkdirSync(installed, { recursive: true });
  run("unpack", "tar", ["-xzf", join(consumer, tarball), "-C", installed, "--strip-components=1"]);
  writeFileSync(join(consumer, "package.json"), '{ "type": "module", "private": true }\n');

  for (const name of LINKED) {
    mkdirSync(dirname(join(consumer, "node_modules", name)), { recursive: true });
    symlinkSync(join(root, "node_modules", name), join(consumer, "node_modules", name), "dir");
  }

  const packed = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  const routes = Object.keys(packed.exports).map((key) => (key === "." ? packed.name : `${packed.name}/${key.slice(2)}`));
  const targets = [...Object.values(packed.exports).flatMap((t) => Object.values(t)), ...Object.values(packed.bin)];
  const missing = targets.filter((target) => !existsSync(join(installed, target)));

  if (missing.length > 0) throw new Error(`the tarball lacks ${missing.join(", ")}`);

  const runner = run("list packed modules", "grep", ["-rlE", '^[[:space:]]*(import|export)[^"]* from "(vitest|vite-plus[^"]*|@effect/vitest)"', join(installed, "dist")], {}, [0, 1]);

  if (runner.trim() !== "") throw new Error(`packed modules import a test runner: ${runner.trim()}`);

  const imports = routes.map(
    (route) =>
      `{ const m = await import(${JSON.stringify(route)}); if (Object.keys(m).length === 0) throw new Error(${JSON.stringify(`${route} exports nothing`)}); }`,
  ).join("\n");

  writeFileSync(join(consumer, "routes.mjs"), `${imports}\nconsole.log("routes ok");\n`);
  run("import every route", process.execPath, [join(consumer, "routes.mjs")], { cwd: consumer });

  const bin = join(installed, packed.bin.flow);
  const help = run("flow --help", bin, ["--help"], { cwd: consumer });

  if (!help.includes("check")) throw new Error("flow --help names no check command");

  const checked = run("flow check over the fixtures", bin, ["check", "--project-root", pkg], { cwd: consumer });
  const summary = checked.split("\n").find((line) => / apps? checked · \d+ errors?, /u.test(line));
  const apps = Number(/(\d+) apps? checked/u.exec(summary ?? "")?.[1] ?? 0);

  if (apps === 0) throw new Error("flow check found no apps");

  if (!summary.includes(" checked · 0 errors,")) throw new Error("flow check found errors");

  console.log(`packed consumer: ${routes.length} routes import, flow --help and flow check pass`);
  console.log(summary);
} catch (error) {
  console.error(`packed consumer: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
