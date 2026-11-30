// The docs' packed example check (`nub run test:docs-packed`): the library is built and packed as
// published, installed as `flow-state` into a fresh consumer folder beside links to the workspace's
// own dependencies, and the example pages are copied in unchanged. Every page is then type-checked
// against the packed types and run against the packed code, by the same prove.ts the default suite
// uses. Out of the default suite: it builds the library.
//
// A plant must make the run fail, so each proves its gate can:
//   --plant example-type     a type error in an example page
//   --plant packed-runtime   the packed code no longer exports `actorRef`
//   --plant packed-types     the packed types no longer export `actorRef`
//
//   node apps/docs/prove/packed.ts [--plant example-type|packed-runtime|packed-types]
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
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

const docs = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(docs, "..", "..");
const pkg = join(root, "packages", "flow-state-v3");
const LINKED = [
  "effect",
  "@effect/platform-node",
  "oxc-parser",
  "react",
  "react-dom",
  "happy-dom",
  "@types/node",
  "@types/react",
  "@types/react-dom",
];

const args = process.argv.slice(2);
const plant = args.includes("--plant") ? (args[args.indexOf("--plant") + 1] ?? "") : "";
const PLANTS = ["", "example-type", "packed-runtime", "packed-types"];

if (!PLANTS.includes(plant)) throw new Error(`no plant ${plant}`);

const run = (what: string, command: string, argv: ReadonlyArray<string>, cwd: string) => {
  const ran = spawnSync(command, argv, { cwd, encoding: "utf8", timeout: 5 * 60 * 1000 });

  if (ran.status !== 0) {
    console.error(ran.stdout.slice(-4000));
    console.error(ran.stderr.slice(-4000));
    console.error(`docs packed: ${what} failed (${ran.status ?? ran.signal})`);
    process.exit(1);
  }

  return ran.stdout;
};

// A plant applied once to one file, found exactly once, or the run stops: a plant that did not
// apply proves nothing.
const planted = (file: string, from: string, to: string) => {
  const text = readFileSync(file, "utf8");
  const found = text.split(from).length - 1;

  if (found !== 1) {
    console.error(`docs packed: plant ${plant}: ${from} is in ${file} ${found} times`);
    process.exit(2);
  }

  writeFileSync(file, text.replace(from, to));
  console.log(`docs packed: planted ${plant}`);
};

const consumer = mkdtempSync(join(tmpdir(), "flow-docs-packed-"));

try {
  run("library build", "nub", ["run", "--filter", "flow-state-v3", "build"], root);
  run("pack", "nub", ["pack", "--ignore-scripts", "--pack-destination", consumer], pkg);

  const tarball = readdirSync(consumer).find((file) => file.endsWith(".tgz"));

  if (tarball === undefined) throw new Error("the pack wrote no tarball");

  const installed = join(consumer, "node_modules", "flow-state");

  mkdirSync(installed, { recursive: true });
  run(
    "unpack",
    "tar",
    ["-xzf", join(consumer, tarball), "-C", installed, "--strip-components=1"],
    consumer,
  );

  for (const name of LINKED) {
    const from = join(root, "node_modules", name);

    if (!existsSync(from)) continue;

    mkdirSync(dirname(join(consumer, "node_modules", name)), { recursive: true });
    symlinkSync(from, join(consumer, "node_modules", name), "dir");
  }

  cpSync(join(docs, "examples"), join(consumer, "examples"), { recursive: true });
  rmSync(join(consumer, "examples", "tsconfig.json"));
  mkdirSync(join(consumer, "scripts"));
  mkdirSync(join(consumer, "prove"));
  cpSync(join(docs, "scripts", "pages.ts"), join(consumer, "scripts", "pages.ts"));
  cpSync(join(docs, "prove", "prove.ts"), join(consumer, "prove", "prove.ts"));
  cpSync(join(docs, "prove", "packed-run.ts"), join(consumer, "prove", "packed-run.ts"));

  // The workspace's compiler options, without its source paths: `flow-state` resolves to the
  // installed package through its exports.
  const base = JSON.parse(readFileSync(join(root, "tsconfig.base.json"), "utf8")) as {
    compilerOptions: Record<string, unknown>;
  };
  const { paths: _paths, plugins: _plugins, ...options } = base.compilerOptions;

  writeFileSync(
    join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...options,
        noEmit: true,
        declaration: false,
        declarationMap: false,
        noUnusedLocals: false,
        allowImportingTsExtensions: true,
        types: ["node", "react"],
      },
      include: ["examples/**/*.ts", "examples/**/*.tsx", "prove/*.ts", "scripts/*.ts"],
    }),
  );
  writeFileSync(join(consumer, "package.json"), '{ "type": "module", "private": true }\n');

  if (plant === "example-type")
    appendFileSync(
      join(consumer, "examples", "01-start", "01-start.ts"),
      '\nexport const planted: number = "x"\n',
    );

  if (plant === "packed-runtime")
    planted(
      join(installed, "dist", "index.mjs"),
      " actorRef, and, app, between,",
      " and, app, between,",
    );

  if (plant === "packed-types")
    planted(
      join(installed, "dist", "index.d.mts"),
      " actorRef, and, app, between,",
      " and, app, between,",
    );

  run("type-check", join(root, "node_modules", ".bin", "tsc"), ["-p", "tsconfig.json"], consumer);
  console.log("docs packed: the examples type-check against the packed types");
  console.log(run("run", "bun", ["prove/packed-run.ts"], consumer).trimEnd());
  console.log("docs packed: the examples run against the packed code");
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
