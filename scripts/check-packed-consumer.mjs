// Packs packages/flow-state-v3 as it is published and verifies every route contract on the
// installed tarball: closed ESM exports, ./server condition stubbing & Vite browser tree-shaking,
// sideEffects: false, dist bundle + declaration closure isolation, strict tsc compilation with and
// without React/@types/react, removed configuration guidance, removed aliases, and CLI `flow check`.
// Accepts optional `--tarball <path>` so callers/tests can verify a pre-built or faulted tarball.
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
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as viteBuild } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(root, "packages", "flow-state-v3");
const consumer = mkdtempSync(join(tmpdir(), "flow-packed-"));
const LINKED_CORE = ["effect", "@effect/platform-node", "oxc-parser", "happy-dom", "typescript"];
const LINKED_REACT = ["react", "react-dom", "@types/react", "@types/react-dom"];

const EXPECTED_ROUTES = [".", "./inspect", "./persistence", "./react", "./server", "./testing"];

const REMOVED_SURFACES = [
  "useShallow",
  "useResource",
  "FlowUsageError",
  "FlowPersistenceError",
  "FlowDisposeError",
  "FlowStoryExecutionError",
  "registeredViews",
  "lease",
  "onDone",
  "model",
  "story",
  "final",
  "createModel",
  "after",
];

const parseArgs = (argv) => {
  const index = argv.indexOf("--tarball");
  return index >= 0 ? argv[index + 1] : undefined;
};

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

const linkPackages = (names) => {
  for (const name of names) {
    mkdirSync(dirname(join(consumer, "node_modules", name)), { recursive: true });
    symlinkSync(join(root, "node_modules", name), join(consumer, "node_modules", name), "dir");
  }
};

const collectTargetStrings = (value) => {
  if (typeof value === "string") return [value];
  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap((entry) => collectTargetStrings(entry));
  }
  return [];
};

const COMMENT_RE = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gmu;
const SPECIFIER_RE = /^(?:import|export)\s+[^\n]*?\sfrom\s+["']([^"']+)["'];?\s*$/gmu;

const resolveDts = (distDir, rel) => {
  const candidates = [rel, rel.replace(/\.mjs$/u, ".d.mts"), `${rel}.d.mts`];
  return candidates.find((candidate) => existsSync(join(distDir, candidate))) ?? rel;
};

const distClosure = (distDir, entryRel, dts) => {
  const seen = new Set();
  const externals = new Set();
  const queue = [entryRel];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);

    const text = readFileSync(join(distDir, current), "utf8").replace(COMMENT_RE, "");

    for (const match of text.matchAll(SPECIFIER_RE)) {
      const spec = match[1];
      if (spec === undefined) continue;
      if (spec.startsWith(".")) {
        const normalized = posix.normalize(posix.join(posix.dirname(current), spec));
        queue.push(dts ? resolveDts(distDir, normalized) : normalized);
      } else {
        externals.add(spec);
      }
    }
  }

  return { files: [...seen], externals: [...externals].toSorted() };
};

const assertAbsent = (label, items, forbidden) => {
  for (const fragment of forbidden) {
    if (items.some((item) => item.includes(fragment))) {
      throw new Error(`${label} pulled forbidden reference "${fragment}": ${items.join(", ")}`);
    }
  }
};

const verifyMetadata = (installed) => {
  const packed = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));

  if (packed.type !== "module")
    throw new Error(`expected package type "module", got ${packed.type}`);
  if (packed.sideEffects !== false)
    throw new Error(`expected sideEffects: false, got ${packed.sideEffects}`);

  const routeKeys = Object.keys(packed.exports ?? {}).toSorted();
  if (JSON.stringify(routeKeys) !== JSON.stringify(EXPECTED_ROUTES)) {
    throw new Error(
      `exports must expose exact closed routes ${EXPECTED_ROUTES.join(", ")}, got ${routeKeys.join(", ")}`,
    );
  }

  if (JSON.stringify(packed.bin) !== JSON.stringify({ flow: "./dist/host/cli/bin.mjs" })) {
    throw new Error(`unexpected bin: ${JSON.stringify(packed.bin)}`);
  }

  if (packed.peerDependencies?.effect !== "4.1.4") {
    throw new Error(
      `expected peerDependencies.effect "4.1.4", got ${packed.peerDependencies?.effect}`,
    );
  }
  for (const peer of ["react", "react-dom"]) {
    if (packed.peerDependencies?.[peer] !== "^18.0.0 || ^19.0.0") {
      throw new Error(
        `expected peerDependencies.${peer} "^18.0.0 || ^19.0.0", got ${packed.peerDependencies?.[peer]}`,
      );
    }
    if (packed.peerDependenciesMeta?.[peer]?.optional !== true) {
      throw new Error(`expected peerDependenciesMeta.${peer}.optional: true`);
    }
  }

  for (const [key, entry] of Object.entries(packed.exports)) {
    const entryKeys = Object.keys(entry).toSorted();
    if (JSON.stringify(entryKeys) !== JSON.stringify(["import", "types"])) {
      throw new Error(
        `route ${key} must define only types and import, got ${entryKeys.join(", ")}`,
      );
    }
    if (!String(entry.types).endsWith(".d.mts")) {
      throw new Error(`route ${key} types must be .d.mts, got ${entry.types}`);
    }
  }

  const serverImport = packed.exports["./server"].import;
  if (typeof serverImport !== "object" || serverImport === null) {
    throw new Error("./server import must be a conditional map");
  }
  const condKeys = Object.keys(serverImport);
  if (JSON.stringify(condKeys) !== JSON.stringify(["react-server", "browser", "node", "default"])) {
    throw new Error(`./server import conditions order mismatch: ${condKeys.join(", ")}`);
  }
  if (
    serverImport["react-server"] !== "./dist/host/server.mjs" ||
    serverImport.node !== "./dist/host/server.mjs" ||
    serverImport.browser !== "./dist/host/server-stub.mjs" ||
    serverImport.default !== "./dist/host/server-stub.mjs"
  ) {
    throw new Error(`unexpected ./server condition targets: ${JSON.stringify(serverImport)}`);
  }

  const targets = [
    ...Object.values(packed.exports).flatMap((t) => collectTargetStrings(t)),
    ...Object.values(packed.bin),
  ];
  const missing = targets.filter((target) => !existsSync(join(installed, target)));
  if (missing.length > 0) throw new Error(`the tarball lacks ${missing.join(", ")}`);

  return packed;
};

const verifyDistClosures = (installed) => {
  const distDir = join(installed, "dist");
  const runner = run(
    "list packed modules",
    "grep",
    [
      "-rlE",
      '^[[:space:]]*(import|export)[^"]* from "(vitest|vite-plus[^"]*|@effect/vitest)"',
      distDir,
    ],
    {},
    [0, 1],
  );
  if (runner.trim() !== "")
    throw new Error(`packed modules import a test runner: ${runner.trim()}`);

  const reactEntry = readFileSync(join(distDir, "react/index.mjs"), "utf8");
  if (!reactEntry.trimStart().startsWith('"use client"')) {
    throw new Error('packed dist/react/index.mjs must start with "use client"');
  }

  const REACT_18_EXPORTS = new Set([
    "Fragment",
    "Suspense",
    "createContext",
    "createElement",
    "useCallback",
    "useContext",
    "useEffect",
    "useId",
    "useLayoutEffect",
    "useMemo",
    "useReducer",
    "useRef",
    "useState",
    "useSyncExternalStore",
  ]);
  const reactFiles = readdirSync(distDir, { recursive: true })
    .map((entry) => String(entry))
    .filter((entry) => entry === "react/index.mjs" || /^react-shared-[^/]+\.mjs$/u.test(entry));
  for (const file of reactFiles) {
    const src = readFileSync(join(distDir, file), "utf8");
    for (const m of src.matchAll(/^import\s*\{([^}]+)\}\s*from\s*"react";/gmu)) {
      for (const spec of m[1].split(",")) {
        const imported = spec
          .trim()
          .split(/\s+as\s+/u)[0]
          ?.trim();
        if (imported && !REACT_18_EXPORTS.has(imported)) {
          throw new Error(`react runtime imports non-18+ React API "${imported}" in ${file}`);
        }
      }
    }
  }

  const rootMjs = distClosure(distDir, "index.mjs", false);
  if (JSON.stringify(rootMjs.externals) !== JSON.stringify(["effect"])) {
    throw new Error(`root index.mjs externals leaked: ${rootMjs.externals.join(", ")}`);
  }
  assertAbsent("root index.mjs", rootMjs.files, [
    "react-shared",
    "inspect-shared",
    "testing-shared",
    "cli-shared",
    "attach",
    "memory",
    "server",
  ]);

  const rootDts = distClosure(distDir, "index.d.mts", true);
  assertAbsent("root index.d.mts externals", rootDts.externals, [
    "react",
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("root index.d.mts files", rootDts.files, [
    "react-shared",
    "inspect-shared",
    "testing-shared",
    "cli-shared",
    "attach",
    "memory",
    "server",
    "internals",
  ]);

  const reactMjs = distClosure(distDir, "react/index.mjs", false);
  if (JSON.stringify(reactMjs.externals) !== JSON.stringify(["effect", "react"])) {
    throw new Error(`react/index.mjs externals mismatch: ${reactMjs.externals.join(", ")}`);
  }
  assertAbsent("react/index.mjs", reactMjs.files, [
    "inspect-shared",
    "testing-shared",
    "cli-shared",
    "attach",
    "server",
  ]);

  const reactDts = distClosure(distDir, "react/index.d.mts", true);
  assertAbsent("react/index.d.mts externals", reactDts.externals, [
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("react/index.d.mts files", reactDts.files, [
    "inspect-shared",
    "testing-shared",
    "cli-shared",
    "attach",
    "server",
    "internals",
  ]);

  const persistenceMjs = distClosure(distDir, "host/persistence.mjs", false);
  if (JSON.stringify(persistenceMjs.externals) !== JSON.stringify(["effect"])) {
    throw new Error(
      `host/persistence.mjs externals leaked: ${persistenceMjs.externals.join(", ")}`,
    );
  }
  assertAbsent("host/persistence.mjs", persistenceMjs.files, [
    "react",
    "core",
    "inspect-shared",
    "testing-shared",
    "attach",
    "server",
  ]);

  const persistenceDts = distClosure(distDir, "host/persistence.d.mts", true);
  assertAbsent("host/persistence.d.mts externals", persistenceDts.externals, [
    "react",
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("host/persistence.d.mts files", persistenceDts.files, [
    "react",
    "core",
    "inspect-shared",
    "testing-shared",
    "attach",
    "server",
    "internals",
  ]);

  const inspectMjs = distClosure(distDir, "host/inspect.mjs", false);
  assertAbsent("host/inspect.mjs externals", inspectMjs.externals, [
    "react",
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("host/inspect.mjs files", inspectMjs.files, [
    "react-shared",
    "testing-shared",
    "cli-shared",
  ]);

  const inspectDts = distClosure(distDir, "host/inspect.d.mts", true);
  assertAbsent("host/inspect.d.mts externals", inspectDts.externals, [
    "react",
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("host/inspect.d.mts files", inspectDts.files, [
    "react-shared",
    "testing-shared",
    "cli-shared",
    "internals",
  ]);

  const serverMjs = distClosure(distDir, "host/server.mjs", false);
  assertAbsent("host/server.mjs externals", serverMjs.externals, [
    "react",
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("host/server.mjs files", serverMjs.files, [
    "react-shared",
    "inspect-shared",
    "testing-shared",
    "cli-shared",
    "memory",
  ]);

  const serverDts = distClosure(distDir, "host/server.d.mts", true);
  assertAbsent("host/server.d.mts externals", serverDts.externals, [
    "react",
    "effect/testing",
    "effect/http",
    "happy-dom",
  ]);
  assertAbsent("host/server.d.mts files", serverDts.files, [
    "react-shared",
    "inspect-shared",
    "testing-shared",
    "cli-shared",
    "memory",
    "internals",
  ]);
};

const verifyNoReactConsumer = (installed, packed) => {
  const noReactScript = `
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { Effect, Layer, Schema } from "effect";

// 1. ESM-only & no deep/wildcard imports
const req = createRequire(import.meta.url);
for (const spec of ["flow-state-v3", "flow-state-v3/server", "flow-state-v3/react"]) {
  assert.throws(() => req(spec), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
}
for (const deep of [
  "flow-state-v3/src/index.ts",
  "flow-state-v3/dist/index.mjs",
  "flow-state-v3/core/catalog",
  "flow-state-v3/unknown",
]) {
  await assert.rejects(() => import(deep), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
}

// 2. Zero side effects on route imports
let sideEffects = 0;
const origTimeout = globalThis.setTimeout;
const origInterval = globalThis.setInterval;
const origFetch = globalThis.fetch;
const origAddEventListener = EventTarget.prototype.addEventListener;
globalThis.setTimeout = (...args) => { sideEffects++; return origTimeout(...args); };
globalThis.setInterval = (...args) => { sideEffects++; return origInterval(...args); };
globalThis.fetch = (...args) => { sideEffects++; return origFetch(...args); };
EventTarget.prototype.addEventListener = function (...args) { sideEffects++; return origAddEventListener.apply(this, args); };

const Root = await import("flow-state-v3");
const Persistence = await import("flow-state-v3/persistence");
const Inspect = await import("flow-state-v3/inspect");
const Testing = await import("flow-state-v3/testing");

globalThis.setTimeout = origTimeout;
globalThis.setInterval = origInterval;
globalThis.fetch = origFetch;
EventTarget.prototype.addEventListener = origAddEventListener;
assert.equal(sideEffects, 0, "importing non-react routes performed runtime side effects");

// 3. Root Attempt Schema, asc/desc, and removed surfaces
assert.equal(Schema.isSchema(Root.Attempt), true);
assert.equal(typeof Root.asc, "function");
assert.equal(typeof Root.desc, "function");
const Score = Root.entity({
  id: "Consumer/Score",
  fields: { id: Schema.String, score: Schema.Number },
  primaryKey: ["id"],
});
Score.order((r) => [Root.asc(r.score), Root.desc(r.id)]);

const decodedAttempt = Schema.decodeUnknownSync(Root.Attempt)({
  id: "att-00000000000000000000000000000001-1",
  operation: "save",
  key: { id: "k1" },
  input: { id: "k1", title: "ok" },
  retryCount: 0,
  mayHaveApplied: false,
});
assert.equal(decodedAttempt.operation, "save");

const removed = ${JSON.stringify(REMOVED_SURFACES)};
for (const ns of [Root, Persistence, Inspect, Testing]) {
  for (const name of removed) assert.equal(name in ns, false, "unexpected removed export " + name);
}
assert.equal("Store" in Persistence, true);
assert.equal("layerMemory" in Persistence, true);
assert.equal("layerIndexedDb" in Persistence, true);
assert.equal("inspect" in Inspect, true);
assert.equal("Story" in Testing, true);

// 4. InvalidConfiguration help guidance for removed config fields
const OkDef = Root.definition({ id: "Consumer/OkDef", states: ["Idle"], events: {} });
const OkMachine = Root.machine(OkDef, ({ S }) => ({ default: S.Idle, states: { Idle: {} } }));
const OkApp = Root.app({ id: "Consumer/OkApp", machines: { ok: OkMachine } });

const badCases = [
  [() => Root.runtimeSetup({ app: OkApp, storage: {} }), /persistence/iu],
  [() => Root.definition({ id: "Consumer/BadDef", states: ["Idle"], events: {}, initial: "Idle" }), /default|Flow\\.initial/iu],
  [() => Root.definition({ id: "Consumer/BadViews", states: ["Idle"], events: {}, views: {} }), /useView/iu],
  [() => Root.resource({ id: "Consumer/BadTtl", input: { id: Schema.String }, key: ["id"], services: [], staleTime: 0, gcTime: 0, lookup: () => Effect.succeed(Root.Outcome.success("ok")), ttl: 5 }), /staleTime|gcTime/iu],
  [() => Root.transaction({ id: "Consumer/BadTx", input: { id: Schema.String }, key: ["id"], concurrency: "reject", services: [], commit: () => Effect.void, onSuccess: () => undefined }), /outcomes/iu],
];
for (const [fn, pattern] of badCases) {
  let caught;
  try { fn(); } catch (err) { caught = err; }
  assert.ok(caught instanceof Root.FlowError, "expected FlowError");
  assert.equal(caught.code, "InvalidConfiguration");
  const unknown = caught.diagnostics.find((d) => d.details?.reason === "UnknownField");
  assert.match(unknown?.help ?? "", pattern);
}
console.log("no-react runtime checks ok");
`;

  writeFileSync(join(consumer, "no-react-runtime.mjs"), noReactScript);
  run(
    "verify no-react runtime contracts",
    process.execPath,
    [join(consumer, "no-react-runtime.mjs")],
    {
      cwd: consumer,
    },
  );

  // ./server conditional resolution across Node condition flags
  writeFileSync(
    join(consumer, "server-ok.mjs"),
    `import assert from "node:assert/strict";
import * as Server from "flow-state-v3/server";
import * as Root from "flow-state-v3";
assert.equal(typeof Server.dehydrate, "function");
for (const removed of ${JSON.stringify(REMOVED_SURFACES)}) assert.equal(removed in Server, false);
const Def = Root.definition({ id: "Srv/Def", states: ["Idle"], events: {} });
const Mach = Root.machine(Def, ({ S }) => ({ default: S.Idle, states: { Idle: {} } }));
const App = Root.app({ id: "Srv/App", machines: { m: Mach } });
const setup = Root.runtimeSetup({ app: App });
const h = await Server.dehydrate(setup, () => {}, { within: "100 millis" });
assert.equal(typeof h, "object");
`,
  );

  for (const condFlags of [["--conditions=node"], ["--conditions=react-server"]]) {
    run(
      `server route resolves under ${condFlags.join(" ")}`,
      process.execPath,
      [...condFlags, join(consumer, "server-ok.mjs")],
      { cwd: consumer },
    );
  }

  writeFileSync(
    join(consumer, "server-stub.mjs"),
    `import assert from "node:assert/strict";
import { FlowError } from "flow-state-v3";
let caught;
try {
  await import("flow-state-v3/server");
} catch (error) {
  caught = error;
}
assert.ok(caught instanceof FlowError, "expected FlowError from server stub");
assert.equal(caught.code, "ServerOnlyImport");
assert.equal(caught.diagnostics[0]?.classification, "Defect");
`,
  );

  for (const condFlags of [
    ["--conditions=browser"],
    ["--conditions=browser", "--conditions=node"],
  ]) {
    run(
      `server stub throws ServerOnlyImport under ${condFlags.join(" ")}`,
      process.execPath,
      [...condFlags, join(consumer, "server-stub.mjs")],
      { cwd: consumer },
    );
  }

  // CLI binary without react installed
  const bin = join(installed, packed.bin.flow);
  const help = run("flow --help (no react)", bin, ["--help"], { cwd: consumer });
  if (!help.includes("check")) throw new Error("flow --help names no check command");

  const checked = run(
    "flow check over the fixtures (no react)",
    bin,
    ["check", "--project-root", pkg],
    {
      cwd: consumer,
    },
  );
  const summary = checked.split("\n").find((line) => / apps? checked · \d+ errors?, /u.test(line));
  const apps = Number(/(\d+) apps? checked/u.exec(summary ?? "")?.[1] ?? 0);
  if (apps === 0) throw new Error("flow check found no apps");
  if (!summary.includes(" checked · 0 errors,"))
    throw new Error(`flow check found errors: ${summary}`);

  // Strict tsc compilation + isolatedDeclarations WITHOUT @types/react (skipLibCheck: false checks shipped .d.mts directly)
  writeFileSync(
    join(consumer, "consumer-no-react.ts"),
    `import { Schema } from "effect";
import { Attempt, app, asc, definition, desc, entity, machine, runtimeSetup } from "flow-state-v3";
import { Store, layerMemory } from "flow-state-v3/persistence";
import { inspect } from "flow-state-v3/inspect";
import { dehydrate, type Hydration } from "flow-state-v3/server";

const Def = definition({
  id: "Tsc/Def",
  states: ["Idle", "Busy"],
  events: { Go: { by: Schema.Number }, Fail: { attempt: Attempt } },
});

const Score = entity({
  id: "Tsc/Score",
  fields: { id: Schema.String, score: Schema.Number },
  primaryKey: ["id"],
});

export const ordering = Score.order((r) => [asc(r.score), desc(r.id)]);

const Mach = machine(Def, ({ S }) => ({
  default: S.Idle,
  states: {
    Idle: { on: { Go: { target: S.Busy } } },
    Busy: {},
  },
}));

const MyApp = app({ id: "Tsc/App", machines: { main: Mach } });
const plainSetup = runtimeSetup({ app: MyApp });
const persistedSetup = runtimeSetup({ app: MyApp, services: layerMemory() });
const rt = persistedSetup.construct();
const laneCount: number = inspect(rt).lanes.length;
const hydrated: Promise<Hydration<typeof MyApp>> = dehydrate(plainSetup, () => {}, {
  within: "100 millis",
});
void laneCount;
void hydrated;
void Store;
`,
  );

  writeFileSync(
    join(consumer, "consumer-isolated-decl.ts"),
    `import type { App, Runtime } from "flow-state-v3";
import { inspect } from "flow-state-v3/inspect";
import { dehydrate, type Hydration } from "flow-state-v3/server";
import type { RuntimeSetup } from "flow-state-v3";

export const snapshotOf = (
  setup: RuntimeSetup<never, App, false>,
): Promise<Hydration<App>> => dehydrate(setup, () => {}, { within: "100 millis" });

export const laneCountOf = (instance: Runtime<never, App>): number =>
  inspect(instance).lanes.length;
`,
  );

  writeFileSync(
    join(consumer, "tsconfig.no-react.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2023",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          lib: ["ES2023", "DOM"],
          strict: true,
          isolatedModules: true,
          noEmit: true,
          types: [],
          typeRoots: ["./node_modules/@types"],
          skipLibCheck: false,
        },
        include: ["consumer-no-react.ts"],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(consumer, "tsconfig.isolated-decl.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2023",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          lib: ["ES2023", "DOM"],
          strict: true,
          isolatedModules: true,
          isolatedDeclarations: true,
          declaration: true,
          emitDeclarationOnly: true,
          outDir: "./dts-out",
          types: [],
          typeRoots: ["./node_modules/@types"],
          skipLibCheck: false,
        },
        include: ["consumer-isolated-decl.ts"],
      },
      null,
      2,
    ),
  );

  run(
    "tsc non-react routes without @types/react (strict + isolatedModules + skipLibCheck: false)",
    process.execPath,
    [
      join(consumer, "node_modules/typescript/bin/tsc"),
      "-p",
      join(consumer, "tsconfig.no-react.json"),
    ],
    { cwd: consumer },
  );

  run(
    "tsc non-react isolatedDeclarations emission without @types/react",
    process.execPath,
    [
      join(consumer, "node_modules/typescript/bin/tsc"),
      "-p",
      join(consumer, "tsconfig.isolated-decl.json"),
    ],
    { cwd: consumer },
  );

  return summary;
};

const verifyWithReactAndBrowserBundle = async () => {
  writeFileSync(
    join(consumer, "react-runtime.mjs"),
    `import assert from "node:assert/strict";
import * as ReactRoute from "flow-state-v3/react";
assert.deepEqual(Object.keys(ReactRoute).toSorted(), [
  "FlowProvider",
  "Hydrate",
  "handle",
  "useActor",
  "useActorByRef",
  "useNow",
  "useOnEmit",
  "useView",
]);
for (const removed of ${JSON.stringify(REMOVED_SURFACES)}) {
  assert.equal(removed in ReactRoute, false, "unexpected removed export in react route: " + removed);
}
console.log("react runtime checks ok");
`,
  );
  run("verify react route exports", process.execPath, [join(consumer, "react-runtime.mjs")], {
    cwd: consumer,
  });

  // Vite client/edge bundles: sideEffects: false + browser OR default conditions cannot tree-shake used dehydrate into succeeding
  writeFileSync(
    join(consumer, "browser-entry.js"),
    `import { FlowError } from "flow-state-v3";
import { dehydrate } from "flow-state-v3/server";
export { FlowError };
export const callServer = () => dehydrate(undefined);
`,
  );

  for (const [label, conditions, outDirName] of [
    ["browser", ["browser", "module", "import"], "browser-dist"],
    ["default", ["worker", "module", "import"], "default-dist"],
  ]) {
    await viteBuild({
      root: consumer,
      logLevel: "silent",
      resolve: { conditions },
      build: {
        outDir: join(consumer, outDirName),
        emptyOutDir: true,
        minify: false,
        lib: {
          entry: join(consumer, "browser-entry.js"),
          formats: ["es"],
          fileName: () => "bundle.mjs",
        },
      },
    });

    writeFileSync(
      join(consumer, `run-${label}-bundle.mjs`),
      `import assert from "node:assert/strict";
let caught;
let BundledFlowError;
try {
  const mod = await import("./${outDirName}/bundle.mjs");
  BundledFlowError = mod.FlowError;
  mod.callServer();
} catch (error) {
  caught = error;
}
assert.ok(caught, "expected error from ${label}-bundled server stub");
if (BundledFlowError) {
  assert.ok(caught instanceof BundledFlowError, "expected BundledFlowError, got: " + String(caught));
}
assert.equal(caught.code, "ServerOnlyImport");
assert.equal(caught.diagnostics?.[0]?.classification, "Defect");
console.log("vite ${label} tree-shake stub ok");
`,
    );

    run(
      `verify Vite ${label} tree-shaking keeps ServerOnlyImport defect`,
      process.execPath,
      [join(consumer, `run-${label}-bundle.mjs`)],
      { cwd: consumer },
    );
  }

  // Strict tsc across ALL 6 routes WITH React & @types/react installed
  writeFileSync(
    join(consumer, "consumer-react.ts"),
    `import { createElement, type ReactNode } from "react";
import { Schema } from "effect";
import { Flow, app, definition, machine, runtimeSetup } from "flow-state-v3";
import { FlowProvider, Hydrate, useActor, useView } from "flow-state-v3/react";
import { Story } from "flow-state-v3/testing";
import { inspect } from "flow-state-v3/inspect";
import { layerMemory } from "flow-state-v3/persistence";
import { dehydrate, type Hydration } from "flow-state-v3/server";

const Def = definition({
  id: "ReactTsc/Def",
  states: ["Idle", "Done"],
  events: { Finish: {} },
  memory: { note: Flow.initial(Schema.String, "init") },
});

const Mach = machine(Def, ({ S }) => ({
  default: S.Idle,
  states: { Idle: { on: { Finish: { target: S.Done } } }, Done: {} },
}));

const MyApp = app({ id: "ReactTsc/App", machines: { m: Mach } });
const serverSetup = runtimeSetup({ app: MyApp });
const setup = runtimeSetup({ app: MyApp, services: layerMemory() });
const rt = setup.construct();

export const inspectRun = () => inspect(rt);
export const dehydrateRun = () => dehydrate(serverSetup, () => {}, { within: "100 millis" });
export const UseInComponent = (hydration: Hydration<typeof MyApp>): ReactNode => {
  const actor = useActor(Mach);
  const note = useView(actor, (snap) => snap.memory.note);
  return createElement(FlowProvider, { setup }, createElement(Hydrate, { payload: hydration }, note));
};
export const storyCheck = Story.app(setup, { id: "ReactTsc/Story", fixtures: [], runRules: [] });
`,
  );

  writeFileSync(
    join(consumer, "tsconfig.react.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2023",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          lib: ["ES2023", "DOM"],
          strict: true,
          isolatedModules: true,
          noEmit: true,
          skipLibCheck: false,
        },
        include: ["consumer-react.ts"],
      },
      null,
      2,
    ),
  );

  run(
    "tsc cross-route consumer with React 19 types",
    process.execPath,
    [
      join(consumer, "node_modules/typescript/bin/tsc"),
      "-p",
      join(consumer, "tsconfig.react.json"),
    ],
    { cwd: consumer },
  );
};

try {
  const prebuiltTarball = parseArgs(process.argv.slice(2));
  let tarballPath = prebuiltTarball;

  if (tarballPath === undefined) {
    run("pack", "nub", ["pack", "--ignore-scripts", "--pack-destination", consumer], { cwd: pkg });
    const packedFile = readdirSync(consumer).find((file) => file.endsWith(".tgz"));
    if (packedFile === undefined) throw new Error("nub pack produced no tarball");
    tarballPath = join(consumer, packedFile);
  }

  const installed = join(consumer, "node_modules", "flow-state-v3");
  mkdirSync(installed, { recursive: true });
  run("unpack", "tar", ["-xzf", tarballPath, "-C", installed, "--strip-components=1"]);
  writeFileSync(join(consumer, "package.json"), '{ "type": "module", "private": true }\n');

  linkPackages(LINKED_CORE);

  const packed = verifyMetadata(installed);
  verifyDistClosures(installed);
  const summary = verifyNoReactConsumer(installed, packed);

  linkPackages(LINKED_REACT);
  await verifyWithReactAndBrowserBundle();

  console.log(
    "packed consumer: all 6 closed routes, server stub, declaration isolation, strict/isolatedDeclarations tsc (with and without React), and CLI ok",
  );
  console.log(summary);
} catch (error) {
  console.error(`packed consumer: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
