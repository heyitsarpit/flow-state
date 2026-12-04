import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Layer, Predicate, Result, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import * as Root from "../../src/index.ts";
import * as InspectRoute from "../../src/host/inspect.ts";
import * as PersistenceRoute from "../../src/host/persistence.ts";
import * as ServerRoute from "../../src/host/server.ts";
import * as TestingRoute from "../../src/host/testing/index.ts";
import * as ReactRoute from "../../src/react/index.ts";
import { loose } from "../../src/test/loose.ts";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const ImportTarget = Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]);

const ExportEntry = Schema.Struct({
  types: Schema.String,
  import: ImportTarget,
});

const PackageJson = Schema.Struct({
  sideEffects: Schema.optionalKey(Schema.Boolean),
  exports: Schema.Record(Schema.String, ExportEntry),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })),
  ),
});

const readPackageJson = () =>
  Schema.decodeUnknownSync(PackageJson)(
    JSON.parse(readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")),
  );

const RELATIVE_RE = /^\s*(?:import|export)\s+[\s\S]*?\sfrom\s+["']([^"']+)["']/gmu;
const SPECIFIER_RE = /^(?:import|export)\s+[^\n]*?\sfrom\s+["']([^"']+)["'];?\s*$/gmu;

const resolveDts = (distDir: string, rel: string) => {
  const candidates = [rel, rel.replace(/\.mjs$/u, ".d.mts"), `${rel}.d.mts`];

  return candidates.find((candidate) => existsSync(path.join(distDir, candidate))) ?? rel;
};

const collectClosure = (
  baseDir: string,
  entryRel: string,
  pattern: RegExp,
  resolveRelative: (dir: string, next: string) => string,
) => {
  const seen = new Set<string>();
  const externals = new Set<string>();
  const queue = [entryRel];

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined || seen.has(current)) continue;
    seen.add(current);

    const text = readFileSync(path.join(baseDir, current), "utf8");

    for (const match of text.matchAll(pattern)) {
      const spec = match[1];

      if (spec === undefined) continue;

      if (spec.startsWith(".")) {
        const normalized = path.posix.normalize(path.posix.join(path.posix.dirname(current), spec));
        queue.push(resolveRelative(baseDir, normalized));
      } else {
        externals.add(spec);
      }
    }
  }

  return { files: [...seen], externals: [...externals] };
};

const sourceClosure = (entryRel: string) =>
  collectClosure(path.join(PKG_ROOT, "src"), entryRel, RELATIVE_RE, (_dir, next) => next);

const distClosure = (entryRel: string, dts: boolean) =>
  collectClosure(path.join(PKG_ROOT, "dist"), entryRel, SPECIFIER_RE, (dir, next) =>
    dts ? resolveDts(dir, next) : next,
  );

const thrownFlowError = (fn: () => void) => {
  try {
    fn();
  } catch (error) {
    return error instanceof Root.FlowError ? error : undefined;
  }

  return undefined;
};

describe("package route contracts and installed form metadata (Package O1-O3)", () => {
  it("Package O1, O2: package.json declares sideEffects: false, closed ESM server conditions with browser winning over node, effect 4.1.4, and optional react 18 || 19", () => {
    const pkg = readPackageJson();

    expect(pkg.sideEffects).toBe(false);
    expect(pkg.peerDependencies["effect"]).toBe("4.1.4");
    expect(pkg.peerDependencies["react"]).toBe("^18.0.0 || ^19.0.0");
    expect(pkg.peerDependencies["react-dom"]).toBe("^18.0.0 || ^19.0.0");
    expect(pkg.peerDependenciesMeta?.["react"]?.optional).toBe(true);
    expect(pkg.peerDependenciesMeta?.["react-dom"]?.optional).toBe(true);

    const serverImport = pkg.exports["./server"]?.import;
    expect(serverImport !== undefined && !Predicate.isString(serverImport)).toBe(true);

    if (serverImport !== undefined && !Predicate.isString(serverImport)) {
      const keys = Object.keys(serverImport);
      expect(keys).toEqual(["react-server", "browser", "node", "default"]);
      expect(keys.indexOf("browser") < keys.indexOf("node")).toBe(true);
      expect(serverImport["react-server"]).toBe("./dist/host/server.mjs");
      expect(serverImport["node"]).toBe("./dist/host/server.mjs");
      expect(serverImport["browser"]).toBe("./dist/host/server-stub.mjs");
      expect(serverImport["default"]).toBe("./dist/host/server-stub.mjs");
    }
  });

  it("Package O1; Operations O3: root exports Attempt as a Schema value alongside asc and desc builders", () => {
    expect(Schema.isSchema(Root.Attempt)).toBe(true);
    expect(Predicate.isFunction(Root.asc)).toBe(true);
    expect(Predicate.isFunction(Root.desc)).toBe(true);

    const decoded = Schema.decodeUnknownResult(Root.Attempt)({
      id: "att-00000000000000000000000000000001-1",
      operation: "save",
      key: { id: "k1" },
      input: { id: "k1", title: "ok" },
      retryCount: 0,
      mayHaveApplied: false,
    });

    expect(Result.isSuccess(decoded)).toBe(true);

    const badId = Schema.decodeUnknownResult(Root.Attempt)({
      id: "not-valid",
      operation: "save",
      key: {},
      input: {},
      retryCount: 0,
      mayHaveApplied: false,
    });

    expect(Result.isFailure(badId)).toBe(true);

    const AttemptDef = Root.definition({
      id: "PkgRoute/AttemptDef",
      states: ["Idle"],
      events: { Retry: { attempt: Root.Attempt } },
      memory: { last: Schema.optionalKey(Root.Attempt) },
    });

    expect(AttemptDef.id).toBe("PkgRoute/AttemptDef");

    const Score = Root.entity({
      id: "PkgRoute/Score",
      fields: { id: Schema.String, score: Schema.Number },
      primaryKey: ["id"],
    });

    expect(() => Score.order((r) => [Root.asc(r.score), Root.desc(r.id)])).not.toThrow();
    expect(() => Score.order((r) => loose([Root.asc(r.score)]))).toThrow(Root.FlowError);
  });

  it("Package O3: removed surfaces and separate error classes have no alias or export on any route", () => {
    const removed = [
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

    const routeNamespaces: ReadonlyArray<Readonly<Record<string, unknown>>> = [
      Root,
      ReactRoute,
      TestingRoute,
      InspectRoute,
      PersistenceRoute,
      ServerRoute,
    ];

    for (const ns of routeNamespaces) {
      const keys = Object.keys(ns);

      for (const name of removed) expect(keys).not.toContain(name);
    }
  });

  it("Package O3: removed or unknown configuration fields throw InvalidConfiguration naming the replacement in help text", () => {
    const OkDef = Root.definition({ id: "Pkg/OkDef", states: ["Idle"], events: {} });

    const OkMachine = Root.machine(OkDef, ({ S }) => ({
      default: S.Idle,
      states: { Idle: {} },
    }));

    const OkApp = Root.app({ id: "Pkg/OkApp", machines: { ok: OkMachine } });

    const cases: ReadonlyArray<readonly [() => void, RegExp]> = [
      [() => Root.runtimeSetup(loose({ app: OkApp, storage: {} })), /persistence/iu],
      [
        () =>
          Root.definition(
            loose({ id: "Pkg/BadDef", states: ["Idle"], events: {}, initial: "Idle" }),
          ),
        /default|Flow\.initial/iu,
      ],
      [
        () => {
          const BadMachine = Root.machine(OkDef, () =>
            loose({ default: OkDef.S.Idle, states: { Idle: {} }, initial: OkDef.S.Idle }),
          );

          const rt = Root.runtimeSetup({
            app: Root.app({ id: "Pkg/BadMachineApp", machines: { m: BadMachine } }),
            services: Layer.empty,
          }).construct();

          // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- synchronous configuration check test
          Effect.runSync(rt.ready());
        },
        /\bdefault\b/iu,
      ],
      [
        () =>
          Root.resource(
            loose({
              id: "Pkg/BadResTtl",
              input: { id: Schema.String },
              key: ["id"],
              services: [],
              staleTime: 0,
              gcTime: 0,
              lookup: () => Effect.succeed(Root.Outcome.success("ok")),
              ttl: 5,
            }),
          ),
        /staleTime|gcTime/iu,
      ],
      [
        () =>
          Root.resource(
            loose({
              id: "Pkg/BadResCache",
              input: { id: Schema.String },
              key: ["id"],
              services: [],
              staleTime: 0,
              gcTime: 0,
              lookup: () => Effect.succeed(Root.Outcome.success("ok")),
              cacheTime: 5,
            }),
          ),
        /gcTime/iu,
      ],
      [
        () =>
          Root.transaction(
            loose({
              id: "Pkg/BadTx",
              input: { id: Schema.String },
              key: ["id"],
              concurrency: "reject",
              services: [],
              commit: () => Effect.void,
              onSuccess: () => undefined,
            }),
          ),
        /outcomes/iu,
      ],
      [
        () =>
          Root.definition(
            loose({ id: "Pkg/BadDefViews", states: ["Idle"], events: {}, views: {} }),
          ),
        /useView/iu,
      ],
    ];

    for (const [runCase, expectedHelp] of cases) {
      const error = thrownFlowError(runCase);
      expect(error?.code).toBe("InvalidConfiguration");

      const unknown = error?.diagnostics.find((d) => d.details["reason"] === "UnknownField");
      expect(expectedHelp.test(unknown?.help ?? "")).toBe(true);
    }
  });

  it("Package O1: root, persistence, inspect, and server source graphs keep testing/react/inspect isolated", () => {
    const rootClosure = sourceClosure("index.ts");
    expect(rootClosure.externals).toEqual(["effect"]);
    expect(
      rootClosure.files.some((f) =>
        /(?:^|\/)(?:testing|inspect|trace|indexeddb|server)\b/u.test(f),
      ),
    ).toBe(false);

    const persistenceClosure = sourceClosure("host/persistence.ts");
    expect(persistenceClosure.externals).toEqual(["effect"]);

    const serverClosure = sourceClosure("host/server.ts");
    expect(serverClosure.externals).toEqual(["effect"]);
    expect(
      serverClosure.files.some((f) =>
        /(?:^|\/)(?:testing|inspect\b|inspect-read|inspect-model|inspect-cut|trace|indexeddb)\b/u.test(
          f,
        ),
      ),
    ).toBe(false);

    const inspectClosure = sourceClosure("host/inspect.ts");
    expect(
      inspectClosure.externals.filter((e) => e !== "effect" && !e.startsWith("effect/")),
    ).toEqual([]);
    expect(inspectClosure.externals).not.toContain("react");
    expect(inspectClosure.externals).not.toContain("react-dom/client");
    expect(inspectClosure.externals).not.toContain("happy-dom");
    expect(inspectClosure.externals).not.toContain("effect/testing");
    expect(inspectClosure.externals).not.toContain("effect/http");
    expect(inspectClosure.files.some((f) => f.startsWith("host/testing/"))).toBe(false);
  });

  it("Package O1, O3: built dist bundles and declaration closures never pull react, testing, or inspect into isolated routes", () => {
    if (!existsSync(path.join(PKG_ROOT, "dist/index.d.mts"))) return;

    const rootMjs = distClosure("index.mjs", false);
    expect(rootMjs.externals).toEqual(["effect"]);

    const rootDts = distClosure("index.d.mts", true);
    expect(rootDts.externals).not.toContain("react");
    expect(rootDts.externals).not.toContain("effect/testing");
    expect(rootDts.externals).not.toContain("effect/http");
    expect(rootDts.externals).not.toContain("happy-dom");
    expect(rootDts.files.some((f) => f.includes("inspect"))).toBe(false);

    const reactDts = distClosure("react/index.d.mts", true);
    expect(reactDts.externals).not.toContain("effect/testing");
    expect(reactDts.externals).not.toContain("effect/http");
    expect(reactDts.files.some((f) => f.includes("inspect"))).toBe(false);

    const persistenceDts = distClosure("host/persistence.d.mts", true);
    expect(persistenceDts.externals).not.toContain("react");
    expect(persistenceDts.files.some((f) => f.includes("inspect"))).toBe(false);

    const inspectDts = distClosure("host/inspect.d.mts", true);
    expect(inspectDts.externals).not.toContain("react");
    expect(inspectDts.externals).not.toContain("effect/testing");
    expect(inspectDts.externals).not.toContain("effect/http");

    const serverDts = distClosure("host/server.d.mts", true);
    expect(serverDts.externals).not.toContain("react");
    expect(serverDts.externals).not.toContain("effect/testing");
    expect(serverDts.externals).not.toContain("effect/http");
    expect(serverDts.files.some((f) => f.includes("inspect"))).toBe(false);
  });
});
