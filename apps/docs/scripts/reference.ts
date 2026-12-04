// The API reference: Overview (`/reference`) plus 14 concept-grouped Markdown pages generated
// from `packages/flow-state-v3`'s TypeScript Compiler API (`typescript/unstable/sync`) and AST
// JSDoc comments across all six package entry points.
import { resolve } from "node:path";
import {
  API,
  type Checker,
  type Emitter,
  ModifierFlags,
  NodeBuilderFlags,
  type Program,
  SignatureKind,
  type Symbol as TsSymbol,
  SymbolFlags,
  type Type,
} from "typescript/unstable/sync";
import {
  isCallExpression,
  isClassDeclaration,
  isComputedPropertyName,
  isExportDeclaration,
  isExportSpecifier,
  isFunctionDeclaration,
  isGetAccessorDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isMethodDeclaration,
  isModuleBlock,
  isModuleDeclaration,
  isNamedExports,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isTypeAliasDeclaration,
  isTypeQueryNode,
  isTypeReferenceNode,
  isVariableDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from "typescript/unstable/ast";
import { repoRoot } from "./pages.ts";

const packageRoot = resolve(repoRoot, "packages/flow-state-v3");
const packageTsconfig = resolve(packageRoot, "tsconfig.json");

export type EntrypointId = "core" | "react" | "testing" | "inspect" | "persistence" | "server";

export type CategorySpec = {
  readonly heading: string;
  readonly symbols: ReadonlyArray<string>;
};

export type Route = {
  readonly id: string;
  readonly title: string;
  readonly importPath: string;
  readonly description: string;
  readonly file: string;
  readonly group: "overview" | EntrypointId;
  readonly guideLink?: string;
  readonly categories?: ReadonlyArray<CategorySpec>;
};

export type SidebarItem = {
  readonly text: string;
  readonly link?: string;
  readonly items?: Array<SidebarItem>;
};

const ENTRYPOINTS: ReadonlyArray<{
  readonly id: EntrypointId;
  readonly importPath: string;
  readonly file: string;
}> = [
  { id: "core", importPath: "flow-state", file: "src/index.ts" },
  { id: "react", importPath: "flow-state/react", file: "src/react/index.ts" },
  { id: "testing", importPath: "flow-state/testing", file: "src/host/testing/index.ts" },
  { id: "inspect", importPath: "flow-state/inspect", file: "src/host/inspect.ts" },
  { id: "persistence", importPath: "flow-state/persistence", file: "src/host/persistence.ts" },
  { id: "server", importPath: "flow-state/server", file: "src/host/server.ts" },
];

export const overviewRoute: Route = {
  id: "index",
  title: "Overview",
  importPath: "flow-state",
  description: "Entry points and conceptual API map for Flow State.",
  file: "src/index.ts",
  group: "overview",
};

// Guide links currently point to existing `.mdx` pages so `docs:build` passes dead-link checks;
// Wave 2/3 updates `core-machines`, `core-operations`, `core-domains`, `testing-property`,
// `inspect`, and `server` once the split 25-guide routes exist.
export const conceptRoutes: ReadonlyArray<Route> = [
  {
    id: "core-machines",
    title: "Machines",
    importPath: "flow-state",
    description:
      "Machine definitions, state transitions, fragments, rules, schedules, and Flow markers.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/concepts/machines",
    categories: [
      {
        heading: "Definitions & Machines",
        symbols: [
          "definition",
          "machine",
          "Flow",
          "send",
          "Definition",
          "Machine",
          "BodyTokens",
          "ScheduleDecl",
          "ScheduleDecls",
        ],
      },
      {
        heading: "Composition & Fragments",
        symbols: ["trait", "subroutine", "Trait", "Subroutine", "Placement", "EachOf"],
      },
      {
        heading: "Rules & Invariants",
        symbols: ["rules", "deny", "RuleToken", "Denial"],
      },
    ],
  },
  {
    id: "core-operations",
    title: "Operations & Feeds",
    importPath: "flow-state",
    description:
      "Reads, writes, live streams, commit outcomes, multiplex hubs, and operation contract types.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/concepts/operations",
    categories: [
      {
        heading: "Reads, Writes & Streams",
        symbols: [
          "resource",
          "transaction",
          "stream",
          "Outcome",
          "Feed",
          "OutcomeFailure",
          "OutcomeUnknown",
        ],
      },
      {
        heading: "Contract & Outcome Types",
        symbols: [
          "Resource",
          "Transaction",
          "StreamContract",
          "Ending",
          "UnknownEnding",
          "WriteEndings",
          "WriteOptions",
          "MapperContext",
          "ReadEndings",
          "ReadFailures",
          "LookupEndings",
          "PlacedEndings",
          "PlacedContext",
          "PersistOptions",
          "Attempt",
          "ReadWrite",
          "CommitOptions",
        ],
      },
      {
        heading: "Stream & Multiplex Types",
        symbols: [
          "FeedSignal",
          "CatchUpResult",
          "LiveOptions",
          "StreamContext",
          "ReconnectBackoff",
          "ReconnectConfig",
          "ReconnectScheduleSpec",
          "MultiplexConfig",
          "MultiplexConnectContext",
          "MultiplexEmit",
          "MultiplexHub",
        ],
      },
    ],
  },
  {
    id: "core-domains",
    title: "Entities & Domains",
    importPath: "flow-state",
    description:
      "Normalized entities, domain read/write/listen stores, and query filter combinators.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/concepts/operations",
    categories: [
      {
        heading: "Entities",
        symbols: [
          "entity",
          "asc",
          "desc",
          "Entity",
          "AnyEntity",
          "EntityView",
          "EntitySnapshot",
          "EntityOrder",
          "RecordOf",
          "PatchInstruction",
          "DeleteInstruction",
          "ListenInstruction",
          "EntityDeleted",
        ],
      },
      {
        heading: "Domains",
        symbols: [
          "domain",
          "read",
          "write",
          "listen",
          "Domain",
          "DomainBinding",
          "DomainReadEntry",
          "DomainWriteEntry",
          "DomainListenEntry",
          "AnswerView",
          "ReadKind",
          "WhereExpr",
        ],
      },
      {
        heading: "Where Combinators",
        symbols: [
          "and",
          "or",
          "not",
          "eq",
          "gt",
          "gte",
          "lt",
          "lte",
          "oneOf",
          "contains",
          "between",
          "overlaps",
          "isNull",
          "serverMatches",
        ],
      },
    ],
  },
  {
    id: "core-runtime",
    title: "Runtime & Actors",
    importPath: "flow-state",
    description:
      "App assembly, runtime setup, actor handles and references, guard checks, snapshots, and timers.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/concepts/app-and-runtime",
    categories: [
      {
        heading: "Apps & Runtime",
        symbols: [
          "app",
          "runtimeSetup",
          "RuntimeDefaults",
          "App",
          "AppEntry",
          "LazyEntry",
          "RuntimeSetup",
          "Runtime",
          "Unsettled",
        ],
      },
      {
        heading: "Actors & Refs",
        symbols: ["actorRef", "ActorRef", "Actor", "LocalActor", "PropsPatchOf"],
      },
      {
        heading: "Snapshots, Guards & Timers",
        symbols: ["check", "GuardOutcome", "Snapshot", "TimerView", "Timers", "TimersOf"],
      },
    ],
  },
  {
    id: "core-dom",
    title: "Rows & DOM Bridge",
    importPath: "flow-state",
    description:
      "Operation snapshot rows, handle rows, framework-agnostic DOM bindings, and live surfaces.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/tooling/presentations",
    categories: [
      {
        heading: "Snapshot Rows",
        symbols: [
          "ReadRow",
          "FeedFailure",
          "EveryStreamRow",
          "LatestStreamRow",
          "StreamRow",
          "WriteRow",
        ],
      },
      {
        heading: "Handle Rows",
        symbols: ["Row", "Built", "Kept"],
      },
      {
        heading: "DOM Bridge & Surface",
        symbols: [
          "handle",
          "connect",
          "surfaceOf",
          "Connectable",
          "DomArg",
          "DomRows",
          "DomUser",
          "Origin",
          "Surface",
        ],
      },
    ],
  },
  {
    id: "core-errors",
    title: "Errors",
    importPath: "flow-state",
    description: "Boundary FlowError values, structured diagnostics, codes, and safe formatting.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/production/errors",
    categories: [
      {
        heading: "Errors & Diagnostics",
        symbols: ["FlowError", "Diagnostic", "Code", "Classification"],
      },
      {
        heading: "Formatting",
        symbols: ["render", "renderAll", "Format"],
      },
    ],
  },
  {
    id: "react",
    title: "React",
    importPath: "flow-state/react",
    description: "Provider, SSR hydration boundary, actor hooks, and React DOM handles.",
    file: "src/react/index.ts",
    group: "react",
    guideLink: "/concepts/react",
    categories: [
      {
        heading: "Provider & Hydration",
        symbols: ["FlowProvider", "Hydrate", "FlowProviderProps", "HydrateProps"],
      },
      {
        heading: "Actor Hooks",
        symbols: ["useActorByRef", "useActor", "useView", "useOnEmit", "useNow", "UseActorOptions"],
      },
      {
        heading: "DOM Handles",
        symbols: ["handle", "Rows", "Spread", "UserProps"],
      },
    ],
  },
  {
    id: "testing-stories",
    title: "Stories & Config",
    importPath: "flow-state/testing",
    description:
      "Declarative Stories, reload forks, multi-tab primitives, project config, and store contracts.",
    file: "src/host/testing/index.ts",
    group: "testing",
    guideLink: "/tooling/stories-and-fakes",
    categories: [
      {
        heading: "Stories & Reloads",
        symbols: [
          "Story",
          "forkReloads",
          "Tab",
          "Step",
          "StoryRun",
          "MachineStory",
          "MachineStoryRun",
          "FragmentStory",
          "Cut",
          "Frame",
          "Image",
          "Reload",
          "RunFault",
          "TabLife",
          "TabLives",
          "Scripted",
          "Covering",
          "Fixture",
          "SubjectContextOf",
          "ResetValue",
          "EventOf",
        ],
      },
      {
        heading: "Steps & Words",
        symbols: [
          "Advance",
          "At",
          "CheckpointAt",
          "Cleanup",
          "ControlWord",
          "DeadlineAddress",
          "HydrationOf",
          "HydrationSource",
          "Inflight",
          "PageTransition",
          "RenderOptions",
          "ScheduleNameOf",
          "SettledHandle",
          "StoryExpect",
          "StoryRuleId",
          "StoryRulesOptions",
          "StreamWord",
          "TabOpen",
          "Together",
          "WorldWord",
        ],
      },
      {
        heading: "Story Errors",
        symbols: [
          "StoryScriptFault",
          "StoryInvalidCommand",
          "StoryFakeError",
          "SubjectAbsent",
          "AmbiguousRead",
          "InvalidDuration",
          "DuplicateFixture",
          "InvalidCommandReason",
          "FakeErrorReason",
        ],
      },
      {
        heading: "Project Config & Store Contract",
        symbols: ["defineConfig", "storeContract", "Config", "Silence", "ContractRunner"],
      },
    ],
  },
  {
    id: "testing-fakes",
    title: "Fakes & Faults",
    importPath: "flow-state/testing",
    description:
      "In-memory fake servers, streams, storage controls, fake errors, and mutation alphabets.",
    file: "src/host/testing/index.ts",
    group: "testing",
    guideLink: "/tooling/stories-and-fakes",
    categories: [
      {
        heading: "Fake Servers & Worlds",
        symbols: [
          "Fake",
          "FakeWorld",
          "Server",
          "AnyServer",
          "ServiceOf",
          "Endpoint",
          "EndpointHandle",
          "Control",
          "CallEntry",
          "CallStatus",
        ],
      },
      {
        heading: "Fake Errors",
        symbols: ["FakeLost", "FakeRefused", "FakeClosed", "FakeCleanupFailed", "FakeCleanupDied"],
      },
      {
        heading: "Store Records & Alphabet",
        symbols: [
          "MUTATION_KINDS",
          "HOST_EVENTS",
          "recordLiterals",
          "writerDecodes",
          "Batch",
          "Clear",
          "Load",
          "MutationKind",
          "HostEvent",
          "Resource",
        ],
      },
    ],
  },
  {
    id: "testing-property",
    title: "Property & Sweeps",
    importPath: "flow-state/testing",
    description:
      "Seeded property testing, fault pair sweeps, rule verdict evaluation, and coverage.",
    file: "src/host/testing/index.ts",
    group: "testing",
    guideLink: "/tooling/testing-and-invariants",
    categories: [
      {
        heading: "Property Testing & Samples",
        symbols: [
          "propertyTest",
          "generate",
          "profileTables",
          "samplesOf",
          "print",
          "PropertyTestFailed",
          "Generated",
          "Drawing",
          "Profile",
          "Span",
          "PropertyResult",
          "Failure",
          "FailureRule",
          "Samples",
        ],
      },
      {
        heading: "Fault & Reload Sweeps",
        symbols: ["pairSweep", "FAULTS", "PHASES", "Fault", "Cell", "PairSwept", "Sequences"],
      },
      {
        heading: "Verdicts & Rule Coverage",
        symbols: [
          "verdictOf",
          "storyCompiled",
          "buildRunIndex",
          "ruleCoverage",
          "Horizon",
          "StoryFailed",
          "Verdict",
          "Rule",
          "ToolingRule",
          "Expect",
          "Switch",
          "Broken",
          "RunIndex",
          "CompiledStory",
          "RuleCoverage",
          "RuleCoverageEntry",
          "RuleCoverageUnseen",
        ],
      },
    ],
  },
  {
    id: "testing-traces",
    title: "Traces & Playback",
    importPath: "flow-state/testing",
    description:
      "Trace projections, recorded evidence queries, UI playback, and live presentations.",
    file: "src/host/testing/index.ts",
    group: "testing",
    guideLink: "/tooling/presentations",
    categories: [
      {
        heading: "Evidence & Trace Projections",
        symbols: [
          "traceView",
          "evidenceOf",
          "turnsOf",
          "publishedOf",
          "TraceView",
          "TraceViewOptions",
          "TraceViewStep",
          "TraceViewSummary",
          "TraceViewCheckpoint",
          "TraceViewCheckpointActor",
          "TraceViewEvent",
          "TraceViewInstanceStep",
          "TraceViewIssueEnding",
          "TraceViewTurnMember",
          "TraceViewTurnPart",
          "TraceViewDiff",
          "TraceViewDiffEntry",
          "ViewableRun",
          "StepRange",
          "EventRecord",
          "PublishedOf",
          "Recorded",
          "JsonValue",
          "JsonPrimitive",
          "JsonRecord",
        ],
      },
      {
        heading: "Presentations & UI Playback",
        symbols: [
          "definePresentation",
          "play",
          "StoryPlayer",
          "observe",
          "frameSurface",
          "StoryFrame",
          "Presentation",
          "Playing",
          "Scene",
          "Pacing",
          "RecordedRun",
          "PlaybackReport",
          "PlaybackCode",
          "GapCause",
          "StoryFrameProps",
          "Connection",
          "Fired",
          "Observed",
          "Sends",
        ],
      },
    ],
  },
  {
    id: "inspect",
    title: "Inspect",
    importPath: "flow-state/inspect",
    description:
      "Static app models, synchronous Runtime cuts, live evidence sinks, and Trace artifacts.",
    file: "src/host/inspect.ts",
    group: "inspect",
    guideLink: "/tooling/inspection-and-cli",
    categories: [
      {
        heading: "Inspecting Runtimes & Models",
        symbols: [
          "inspect",
          "Model",
          "render",
          "ModelFormat",
          "RuntimeCut",
          "CutSchedule",
          "CutWork",
          "OperationOf",
          "PhaseTag",
        ],
      },
      {
        heading: "Live Inspector Sinks",
        symbols: [
          "attachInspector",
          "InspectorOptions",
          "InspectorAttachment",
          "InspectorBuffer",
          "InspectorRecord",
          "Digested",
          "DigestedEvidence",
        ],
      },
      {
        heading: "Evidence & Trace Files",
        symbols: [
          "trace",
          "Evidence",
          "EvidenceOf",
          "LaneFact",
          "ReportCode",
          "ActorKey",
          "AttemptId",
          "Use",
          "Channel",
          "TraceTools",
          "TraceSections",
          "TraceSummary",
          "TraceFilters",
          "TraceComparison",
          "TraceCoverage",
        ],
      },
    ],
  },
  {
    id: "persistence",
    title: "Persistence",
    importPath: "flow-state/persistence",
    description: "Store service contracts, IndexedDB and in-memory layers, and storage failures.",
    file: "src/host/persistence.ts",
    group: "persistence",
    guideLink: "/production/persistence",
    categories: [
      {
        heading: "Store Layers",
        symbols: ["layerIndexedDb", "layerMemory"],
      },
      {
        heading: "Store Service & Errors",
        symbols: ["Store", "StoreScope", "StorageFailure", "StoreWrite"],
      },
    ],
  },
  {
    id: "server",
    title: "Server",
    importPath: "flow-state/server",
    description: "Request-scoped server capture and Hydration payloads for SSR.",
    file: "src/host/server.ts",
    group: "server",
    guideLink: "/production/ssr-and-lazy",
    categories: [
      {
        heading: "Request Capture & Hydration",
        symbols: ["dehydrate", "DehydrateOptions", "Hydration"],
      },
    ],
  },
];

export const routes: ReadonlyArray<Route> = [overviewRoute, ...conceptRoutes];

export const referenceSidebar = (): Array<SidebarItem> => [
  { text: "Overview", link: "/reference" },
  {
    text: "Core",
    items: conceptRoutes
      .filter((r) => r.group === "core")
      .map((r) => ({ text: r.title, link: `/reference/${r.id}` })),
  },
  { text: "React", link: "/reference/react" },
  {
    text: "Testing",
    items: conceptRoutes
      .filter((r) => r.group === "testing")
      .map((r) => ({ text: r.title, link: `/reference/${r.id}` })),
  },
  { text: "Inspect", link: "/reference/inspect" },
  { text: "Persistence", link: "/reference/persistence" },
  { text: "Server", link: "/reference/server" },
];

export type KindBadge = "function" | "const" | "type" | "namespace" | "class";

export type ExtractedMember = {
  readonly name: string;
  readonly kind: KindBadge;
  readonly signature: string;
  readonly rawDoc: string;
};

export type ExtractedSymbol = {
  readonly name: string;
  readonly entrypoint: EntrypointId;
  readonly routeId: string;
  readonly badges: ReadonlyArray<KindBadge>;
  readonly rawDocs: ReadonlyArray<string>;
  readonly signature: string;
  readonly members: ReadonlyArray<ExtractedMember>;
};

type ExtractedCatalog = {
  readonly byRoute: ReadonlyMap<string, ReadonlyMap<string, ExtractedSymbol>>;
  readonly slugsByRouteSymbol: ReadonlyMap<string, string>;
  readonly symbolTargets: ReadonlyMap<
    string,
    ReadonlyArray<{ routeId: string; entrypoint: EntrypointId; slug: string }>
  >;
  readonly countsByEntrypoint: ReadonlyMap<EntrypointId, number>;
};

const SIG_FLAGS =
  NodeBuilderFlags.NoTruncation |
  NodeBuilderFlags.WriteArrayAsGenericType |
  NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope;

const CONCISE_FLAGS =
  NodeBuilderFlags.WriteArrayAsGenericType | NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope;

// Mirrors `github-slugger` (`rehype-slug`) for heading anchor parity.
class Slugger {
  private readonly counts = new Map<string, number>();

  slug(value: string): string {
    const base = value
      .toLowerCase()
      .replace(/[^a-z0-9 _-]/gu, "")
      .replaceAll(" ", "-");
    let candidate = base;
    let count = this.counts.get(base);

    while (this.counts.has(candidate)) {
      const next = (count ?? 0) + 1;
      this.counts.set(base, next);
      count = next;
      candidate = `${base}-${next}`;
    }

    if (!this.counts.has(base)) this.counts.set(base, 0);
    this.counts.set(candidate, 0);

    return candidate;
  }
}

const isTypeOnlyAtEntry = (
  exportSymbol: TsSymbol,
  project: { readonly program: Program },
  entrySf: SourceFile,
): boolean => {
  // Check whether every export specifier for this symbol on the entrypoint is `export type`.
  const resolved = exportSymbol.declarations
    .map((h) => h.resolve(project as never))
    .filter((n): n is Node => n !== undefined);

  if (resolved.length === 0) return false;

  const entryPath = entrySf.fileName.toLowerCase();
  const atEntry = resolved.filter((node) => {
    let cur: Node | undefined = node;
    while (cur !== undefined && cur.kind !== SyntaxKind.SourceFile) cur = cur.parent;
    const sf = cur as SourceFile | undefined;
    return sf?.fileName.toLowerCase() === entryPath;
  });

  const targetDecls = atEntry.length > 0 ? atEntry : resolved;

  return targetDecls.every((node) => {
    if (isExportSpecifier(node)) {
      if (node.isTypeOnly) return true;
      const namedExports = node.parent;
      if (namedExports !== undefined && isNamedExports(namedExports)) {
        const exportDecl = namedExports.parent;
        if (exportDecl !== undefined && isExportDeclaration(exportDecl) && exportDecl.isTypeOnly)
          return true;
      }
      return false;
    }

    if (isTypeAliasDeclaration(node) || isInterfaceDeclaration(node)) return true;

    return false;
  });
};

const stripLeadingNonJsDoc = (raw: string): string => {
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/u.test(raw[i]!)) i += 1;
    if (raw.startsWith("//", i)) {
      const nl = raw.indexOf("\n", i);
      i = nl >= 0 ? nl + 1 : raw.length;
      continue;
    }
    if (raw.startsWith("/*", i) && !raw.startsWith("/**", i)) {
      const close = raw.indexOf("*/", i + 2);
      i = close >= 0 ? close + 2 : raw.length;
      continue;
    }
    break;
  }
  return raw.slice(i).trim();
};

const jsDocsOfNode = (node: Node): ReadonlyArray<string> => {
  const hostNode = node as Node & { readonly jsDoc?: ReadonlyArray<Node> };
  const parent = node.parent as (Node & { readonly jsDoc?: ReadonlyArray<Node> }) | undefined;
  const grandParent = parent?.parent as
    | (Node & { readonly jsDoc?: ReadonlyArray<Node> })
    | undefined;
  const nodes = hostNode.jsDoc ?? parent?.jsDoc ?? grandParent?.jsDoc ?? [];

  if (nodes.length === 0) return [];

  let cur: Node | undefined = node;
  while (cur !== undefined && cur.kind !== SyntaxKind.SourceFile) cur = cur.parent;
  const sf = cur as SourceFile | undefined;

  if (sf === undefined) return [];

  return nodes
    .map((jd) => stripLeadingNonJsDoc(sf.text.slice(jd.pos, jd.end)))
    .filter((text) => text.startsWith("/**"));
};

const sourceFileOfNode = (node: Node): SourceFile | undefined => {
  let cur: Node | undefined = node;
  while (cur !== undefined && cur.kind !== SyntaxKind.SourceFile) cur = cur.parent;
  return cur as SourceFile | undefined;
};

const stripJsDocComment = (raw: string): string => {
  const inner = raw.replace(/^\/\*\*?/u, "").replace(/\*\/$/u, "");
  return inner
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/u, "").trimEnd())
    .join("\n")
    .trim();
};

const BOILERPLATE_DOC =
  /^(?:Constructors and matchers for |The decoded |.*'s Schema and constructor\.|Types under the )/u;

const selectRawDocs = (docs: ReadonlyArray<string>): ReadonlyArray<string> => {
  const unique = [...new Set(docs.map((d) => d.trim()).filter((d) => d.length > 0))];
  if (unique.length <= 1) return unique;

  const nonBoilerplate = unique.filter((raw) => !BOILERPLATE_DOC.test(stripJsDocComment(raw)));
  return nonBoilerplate.length > 0 ? nonBoilerplate : unique.slice(0, 1);
};

const formatFunctionOverloads = (
  name: string,
  valueType: Type,
  sigs: ReadonlyArray<ReturnType<Checker["getSignaturesOfType"]>[number]>,
  checker: Checker,
  emitter: Emitter,
  enclosing: SourceFile,
  declNode?: Node,
): ReadonlyArray<string> => {
  const out: Array<string> = [];

  for (const sig of sigs) {
    try {
      const sigNode = checker.signatureToSignatureDeclaration(
        sig,
        SyntaxKind.CallSignature,
        enclosing,
        SIG_FLAGS,
      );
      if (sigNode !== undefined) {
        const printed = emitter.printNode(sigNode).trim().replace(/;$/u, "");
        out.push(`declare function ${name}${printed}`);
        continue;
      }
    } catch {
      // Fallback handled below when tsgo binary AST decoder encounters deep conditional signatures.
    }

    if (
      declNode !== undefined &&
      isVariableDeclaration(declNode) &&
      declNode.initializer !== undefined
    ) {
      const init = declNode.initializer;
      if (
        isCallExpression(init) &&
        init.typeArguments !== undefined &&
        init.typeArguments.length > 0
      ) {
        const argNode = init.typeArguments[0];
        if (argNode !== undefined) {
          const printedType = emitter.printNode(argNode).trim();
          const normalized = printedType.replace(/\)\s*=>\s*/u, "): ");
          out.push(`declare function ${name}${normalized}`);
          continue;
        }
      }
    }

    out.push(`declare const ${name}: ${checker.typeToString(valueType, enclosing, SIG_FLAGS)}`);
  }

  return out;
};

const printTypeNodeSafe = (
  type: Type,
  checker: Checker,
  emitter: Emitter,
  enclosing: SourceFile | undefined,
  concise = false,
): string => {
  const flags = concise ? CONCISE_FLAGS : SIG_FLAGS;
  try {
    const tn = checker.typeToTypeNode(type, enclosing, flags);
    if (tn !== undefined) return emitter.printNode(tn).trim();
  } catch {
    // Fallback to string serialization.
  }
  return checker.typeToString(type, enclosing, flags);
};

const printTypeDeclaration = (
  name: string,
  decl: Node,
  aliased: TsSymbol | undefined,
  checker: Checker,
  emitter: Emitter,
  program: Program,
  entrySf: SourceFile,
): string => {
  if (isInterfaceDeclaration(decl)) {
    const printed = emitter.printNode(decl).trim();
    const lines = printed.split("\n");
    if (lines.length <= 80) return printed.startsWith("export ") ? printed : `export ${printed}`;
    // Keep interface members readable while removing internal symbol-keyed markers.
    const filtered = printed
      .split("\n")
      .filter((line) => !/^\s*readonly \[[A-Za-z0-9_]+\]:/u.test(line))
      .join("\n");
    return filtered.startsWith("export ") ? filtered : `export ${filtered}`;
  }

  if (isTypeAliasDeclaration(decl)) {
    const rhs = decl.type;
    const typeParams =
      decl.typeParameters !== undefined && decl.typeParameters.length > 0
        ? `<${decl.typeParameters.map((tp) => emitter.printNode(tp)).join(", ")}>`
        : "";

    // Expand `typeof Foo.Type` into the concrete decoded TypeScript type.
    if (
      aliased !== undefined &&
      (isTypeQueryNode(rhs) ||
        (rhs !== undefined && emitter.printNode(rhs).trim().endsWith(".Type")))
    ) {
      const dt = checker.getDeclaredTypeOfSymbol(aliased);
      return `export type ${name}${typeParams} = ${printTypeNodeSafe(dt, checker, emitter, undefined)};`;
    }

    // Inline aliases pointing to unexported internal package-source declarations without leaving unbound type vars.
    let curDecl = decl;
    let curRhs = rhs;
    for (let hop = 0; hop < 3; hop += 1) {
      if (curRhs === undefined || !isTypeReferenceNode(curRhs) || !isIdentifier(curRhs.typeName)) {
        break;
      }

      const targetSym = checker.getSymbolAtLocation(curRhs.typeName);
      const targetResolved =
        targetSym !== undefined && targetSym.flags & SymbolFlags.Alias
          ? checker.getAliasedSymbol(targetSym)
          : targetSym;
      const targetDecl = targetResolved?.declarations[0]?.resolve({ program } as never);
      const targetSf = targetDecl !== undefined ? sourceFileOfNode(targetDecl) : undefined;
      const inPackageSrc =
        targetSf?.fileName.toLowerCase().startsWith(`${packageRoot.toLowerCase()}/src/`) ?? false;
      const aliasedInternally = curRhs.typeName.text !== name;
      const targetInEntry =
        hop === 0 && aliasedInternally
          ? undefined
          : checker.getMemberInModuleExports(
              checker.getSymbolAtLocation(entrySf)!,
              targetResolved?.name ?? curRhs.typeName.text,
            );

      if (
        !inPackageSrc ||
        targetDecl === undefined ||
        targetDecl === curDecl ||
        targetInEntry !== undefined
      ) {
        break;
      }

      if (isTypeAliasDeclaration(targetDecl)) {
        const targetParams = targetDecl.typeParameters ?? [];
        const rhsArgs = curRhs.typeArguments ?? [];

        if (targetParams.length === 0 && rhsArgs.length === 0) {
          const targetPrinted = emitter.printNode(targetDecl.type).trim();
          // Avoid emitting a self-referential alias like `Ignore = Ignore` by stepping once more if needed.
          if (targetPrinted === name) {
            curDecl = targetDecl;
            curRhs = targetDecl.type;
            continue;
          }
          return `export type ${name}${typeParams} = ${targetPrinted};`;
        }

        if (targetParams.length > 0 && targetParams.length === rhsArgs.length) {
          const targetPrinted = emitter.printNode(targetDecl.type).trim();
          const paramPairs = targetParams.map((tp, idx) => ({
            param: tp.name.text,
            arg: emitter.printNode(rhsArgs[idx]!).trim(),
          }));
          const safe = paramPairs.every(
            ({ param }) =>
              !new RegExp(`\\b(?:in\\s+keyof|infer)\\s+${param}\\b`, "u").test(targetPrinted),
          );
          if (safe) {
            const subMap = new Map(paramPairs.map(({ param, arg }) => [param, arg]));
            const pattern = new RegExp(`\\b(${paramPairs.map((p) => p.param).join("|")})\\b`, "gu");
            const substituted = targetPrinted.replaceAll(
              pattern,
              (match) => subMap.get(match) ?? match,
            );
            return `export type ${name}${typeParams} = ${substituted};`;
          }
        }
      }

      if (
        hop === 0 &&
        aliased !== undefined &&
        isClassDeclaration(targetDecl) &&
        (decl.typeParameters?.length ?? 0) === 0
      ) {
        const dt = checker.getDeclaredTypeOfSymbol(aliased);
        const memberLines = checker
          .getPropertiesOfType(dt)
          .filter((p) => !p.name.startsWith("_") && !p.name.startsWith("~"))
          .map((p) => {
            const pt = checker.getTypeOfSymbol(p);
            const typeStr =
              pt !== undefined ? printTypeNodeSafe(pt, checker, emitter, entrySf) : "unknown";
            return `  readonly ${p.name}: ${typeStr}`;
          });
        if (memberLines.length > 0) {
          return `export type ${name}${typeParams} = {\n${memberLines.join("\n")}\n}`;
        }
      }

      break;
    }

    const printed = emitter.printNode(decl).trim();
    return printed.startsWith("export ") ? printed : `export ${printed}`;
  }

  const dt = aliased !== undefined ? checker.getDeclaredTypeOfSymbol(aliased) : undefined;
  return `export type ${name} = ${dt !== undefined ? printTypeNodeSafe(dt, checker, emitter, entrySf) : "unknown"};`;
};

const printClassDeclaration = (
  name: string,
  decl: Node,
  checker: Checker,
  emitter: Emitter,
  entrySf: SourceFile,
): string => {
  if (!isClassDeclaration(decl)) return `declare class ${name} {}`;

  const declSf = sourceFileOfNode(decl) ?? entrySf;
  const typeParams =
    decl.typeParameters !== undefined && decl.typeParameters.length > 0
      ? `<${decl.typeParameters.map((tp) => emitter.printNode(tp)).join(", ")}>`
      : "";

  const heritage =
    decl.heritageClauses !== undefined && decl.heritageClauses.length > 0
      ? ` ${decl.heritageClauses.map((h) => emitter.printNode(h).trim()).join(" ")}`
      : "";

  const memberLines: Array<string> = [];
  for (const member of decl.members) {
    if (isGetAccessorDeclaration(member)) {
      if ((member.modifierFlags & ModifierFlags.Private) !== 0) continue;
      if (isPrivateIdentifier(member.name) || isComputedPropertyName(member.name)) continue;
      const mName = emitter.printNode(member.name).trim();
      const sig = checker.getSignatureFromDeclaration(member);
      const ret = sig !== undefined ? checker.getReturnTypeOfSignature(sig) : undefined;
      const retStr =
        ret !== undefined ? printTypeNodeSafe(ret, checker, emitter, declSf) : "unknown";
      memberLines.push(`  readonly ${mName}: ${retStr}`);
    } else if (isPropertyDeclaration(member)) {
      if ((member.modifierFlags & ModifierFlags.Private) !== 0) continue;
      if (isPrivateIdentifier(member.name) || isComputedPropertyName(member.name)) continue;
      const mName = emitter.printNode(member.name).trim();
      const mType = checker.getTypeAtLocation(member);
      const typeStr =
        mType !== undefined ? printTypeNodeSafe(mType, checker, emitter, declSf) : "unknown";
      const q = member.postfixToken?.kind === SyntaxKind.QuestionToken ? "?" : "";
      memberLines.push(`  readonly ${mName}${q}: ${typeStr}`);
    } else if (isMethodDeclaration(member)) {
      if ((member.modifierFlags & ModifierFlags.Private) !== 0) continue;
      if (isPrivateIdentifier(member.name) || isComputedPropertyName(member.name)) continue;
      const mName = emitter.printNode(member.name).trim();
      const sig = checker.getSignatureFromDeclaration(member);
      if (sig !== undefined) {
        try {
          const sigNode = checker.signatureToSignatureDeclaration(
            sig,
            SyntaxKind.CallSignature,
            declSf,
            SIG_FLAGS,
          );
          if (sigNode !== undefined) {
            memberLines.push(`  ${mName}${emitter.printNode(sigNode).trim().replace(/;$/u, "")}`);
            continue;
          }
        } catch {
          // fallback
        }
      }
      memberLines.push(`  ${mName}(...args: ReadonlyArray<never>): unknown`);
    }
  }

  return memberLines.length === 0
    ? `declare class ${name}${typeParams}${heritage} {}`
    : `declare class ${name}${typeParams}${heritage} {\n${memberLines.join("\n")}\n}`;
};

const FUNCTION_PROPS = new Set([
  "apply",
  "call",
  "bind",
  "prototype",
  "length",
  "name",
  "arguments",
  "caller",
]);

const printObjectMembers = (
  ownerName: string,
  type: Type,
  checker: Checker,
  emitter: Emitter,
  enclosing: SourceFile,
  options: {
    readonly indent: string;
    readonly prefix: string;
    readonly conciseMatcherTypes: boolean;
  },
): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  for (const prop of checker.getPropertiesOfType(type)) {
    const propName = prop.name;
    if (propName.startsWith("~") || propName.startsWith("__@")) continue;
    const pt = checker.getTypeOfSymbolAtLocation(prop, enclosing);
    const sigs = checker.getSignaturesOfType(pt, SignatureKind.Call);

    if (options.conciseMatcherTypes && propName === "$is") {
      lines.push(
        `${options.indent}${options.prefix}$is: <Tag extends ${ownerName}["_tag"]>(tag: Tag) => (u: unknown) => u is Extract<${ownerName}, { readonly _tag: Tag }>`,
      );
      continue;
    }

    if (options.conciseMatcherTypes && propName === "$match") {
      lines.push(
        `${options.indent}${options.prefix}$match: Data.TaggedEnum.Constructor<${ownerName}>["$match"]`,
      );
      continue;
    }

    if (sigs.length > 0) {
      for (const sig of sigs) {
        try {
          const decl = checker.signatureToSignatureDeclaration(
            sig,
            SyntaxKind.CallSignature,
            enclosing,
            SIG_FLAGS,
          );
          if (decl !== undefined) {
            const printed = emitter.printNode(decl).trim().replace(/;$/u, "");
            lines.push(
              `${options.indent}${options.prefix}${propName}: ${printed.replace(/\):\s*/u, ") => ")}`,
            );
            continue;
          }
        } catch {
          // fallback
        }
        lines.push(
          `${options.indent}${options.prefix}${propName}: ${checker.typeToString(pt, enclosing, SIG_FLAGS)}`,
        );
      }
    } else {
      const rendered = printTypeNodeSafe(pt, checker, emitter, enclosing, false);
      if (rendered.split("\n").length > 80) {
        lines.push(
          `${options.indent}${options.prefix}${propName}: ${checker.typeToString(pt, enclosing, SIG_FLAGS)}`,
        );
      } else {
        lines.push(`${options.indent}${options.prefix}${propName}: ${rendered}`);
      }
    }
  }
  return lines;
};

const extractSymbol = (
  exportSym: TsSymbol,
  entrypoint: EntrypointId,
  routeId: string,
  entrySf: SourceFile,
  project: { readonly program: Program; readonly checker: Checker; readonly emitter: Emitter },
): ExtractedSymbol => {
  const { program, checker, emitter } = project;
  const name = exportSym.name;
  const typeOnly = isTypeOnlyAtEntry(exportSym, project, entrySf);
  const aliased =
    exportSym.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(exportSym) : exportSym;

  const decls = aliased.declarations
    .map((h) => h.resolve(project as never))
    .filter((n): n is Node => n !== undefined);

  const isClass = !typeOnly && Boolean(aliased.flags & SymbolFlags.Class);
  const isNamespace = !typeOnly && Boolean(aliased.flags & SymbolFlags.NamespaceModule);
  const hasValue = !typeOnly && Boolean(aliased.flags & SymbolFlags.Value);
  const hasType =
    typeOnly ||
    Boolean(aliased.flags & (SymbolFlags.Type | SymbolFlags.TypeAlias | SymbolFlags.Interface)) ||
    decls.some((d) => isTypeAliasDeclaration(d) || isInterfaceDeclaration(d));

  const valueType = hasValue ? checker.getTypeOfSymbol(aliased) : undefined;
  const callSigs =
    valueType !== undefined && !isClass
      ? checker.getSignaturesOfType(valueType, SignatureKind.Call)
      : [];

  // Determine kind badges cleanly.
  const badges: Array<KindBadge> = [];
  if (isClass) {
    badges.push("class");
  } else if (isNamespace) {
    badges.push("namespace");
  } else if (hasValue) {
    badges.push(callSigs.length > 0 ? "function" : "const");
    if (hasType) badges.push("type");
  } else {
    badges.push("type");
  }

  // Collect JSDoc comments across declarations (handling deduplication & boilerplate).
  const rawDocsAll: Array<string> = [];
  for (const decl of decls) {
    for (const raw of jsDocsOfNode(decl)) rawDocsAll.push(raw);
  }
  const rawDocs = selectRawDocs(rawDocsAll);

  // Build TypeScript signature blocks and sub-members.
  const signatureParts: Array<string> = [];
  const members: Array<ExtractedMember> = [];

  if (isNamespace && valueType !== undefined) {
    const nsDecl = decls.find((d) => isModuleDeclaration(d));
    const nsLines: Array<string> = [];

    if (
      nsDecl !== undefined &&
      isModuleDeclaration(nsDecl) &&
      nsDecl.body !== undefined &&
      isModuleBlock(nsDecl.body)
    ) {
      for (const stmt of nsDecl.body.statements) {
        if (isTypeAliasDeclaration(stmt) || isInterfaceDeclaration(stmt)) {
          const stmtName = stmt.name.text;
          const stmtSym = checker.getSymbolAtLocation(stmt.name);
          const printedStmt = printTypeDeclaration(
            stmtName,
            stmt,
            stmtSym,
            checker,
            emitter,
            program,
            entrySf,
          );
          nsLines.push(...printedStmt.split("\n").map((l) => `  ${l}`));
          const mDocs = jsDocsOfNode(stmt);
          members.push({
            name: `${name}.${stmtName}`,
            kind: "type",
            signature: printedStmt,
            rawDoc: mDocs[0] ?? "",
          });
        }
      }
    }

    const nsSf = (nsDecl !== undefined ? sourceFileOfNode(nsDecl) : undefined) ?? entrySf;
    const valMembers = printObjectMembers(name, valueType, checker, emitter, nsSf, {
      indent: "  ",
      prefix: "export const ",
      conciseMatcherTypes: false,
    });
    nsLines.push(...valMembers);

    signatureParts.push(`declare namespace ${name} {\n${nsLines.join("\n")}\n}`);
  } else {
    const primaryDecl = decls[0];
    const declSf =
      (primaryDecl !== undefined ? sourceFileOfNode(primaryDecl) : undefined) ?? entrySf;
    let aliasTargetToSelf: string | undefined;

    // Type part (when pure type or merged value + type).
    if (hasType && !isClass) {
      const typeDecl = decls.find((d) => isTypeAliasDeclaration(d) || isInterfaceDeclaration(d));
      if (typeDecl !== undefined) {
        if (
          isTypeAliasDeclaration(typeDecl) &&
          typeDecl.type !== undefined &&
          isTypeReferenceNode(typeDecl.type) &&
          isIdentifier(typeDecl.type.typeName) &&
          typeDecl.type.typeName.text !== name &&
          (typeDecl.type.typeArguments?.length ?? 0) === 0
        ) {
          aliasTargetToSelf = typeDecl.type.typeName.text;
        }
        signatureParts.push(
          printTypeDeclaration(name, typeDecl, aliased, checker, emitter, program, entrySf),
        );
      } else {
        const classDecl = decls.find((d) => isClassDeclaration(d));
        if (classDecl !== undefined) {
          signatureParts.push(printClassDeclaration(name, classDecl, checker, emitter, declSf));
        } else {
          const dt = checker.getDeclaredTypeOfSymbol(aliased);
          signatureParts.push(
            `export type ${name} = ${printTypeNodeSafe(dt, checker, emitter, declSf)};`,
          );
        }
      }
    }

    // Class part.
    if (isClass) {
      const classDecl = decls.find((d) => isClassDeclaration(d));
      if (classDecl !== undefined) {
        signatureParts.push(printClassDeclaration(name, classDecl, checker, emitter, declSf));
      } else {
        signatureParts.push(`declare class ${name} {}`);
      }
    }

    // Function / const value part.
    if (hasValue && !isClass && valueType !== undefined) {
      if (callSigs.length > 0) {
        const varDecl = decls.find((d) => isVariableDeclaration(d) || isFunctionDeclaration(d));
        const varSf = (varDecl !== undefined ? sourceFileOfNode(varDecl) : undefined) ?? declSf;
        signatureParts.push(
          ...formatFunctionOverloads(name, valueType, callSigs, checker, emitter, varSf, varDecl),
        );

        // Handle callable objects with attached properties (`handle`, `connect`).
        const extraProps = checker
          .getPropertiesOfType(valueType)
          .filter((p) => !FUNCTION_PROPS.has(p.name) && !p.name.startsWith("__@"));
        if (extraProps.length > 0) {
          if (!badges.includes("namespace")) badges.push("namespace");
          const nsLines: Array<string> = [];
          for (const prop of extraProps) {
            const pt = checker.getTypeOfSymbolAtLocation(prop, varSf);
            const propSigs = checker.getSignaturesOfType(pt, SignatureKind.Call);
            const propDecl = prop.declarations[0]?.resolve({ program } as never);
            const propDocs = propDecl !== undefined ? selectRawDocs(jsDocsOfNode(propDecl)) : [];
            const propSigLines: Array<string> = [];

            if (propSigs.length > 0) {
              for (const psig of propSigs) {
                try {
                  const pdecl = checker.signatureToSignatureDeclaration(
                    psig,
                    SyntaxKind.CallSignature,
                    varSf,
                    SIG_FLAGS,
                  );
                  if (pdecl !== undefined) {
                    const pstr = emitter.printNode(pdecl).trim().replace(/;$/u, "");
                    const line = `export function ${prop.name}${pstr}`;
                    nsLines.push(`  ${line}`);
                    propSigLines.push(`declare function ${name}.${prop.name}${pstr}`);
                    continue;
                  }
                } catch {
                  // fallback
                }
                const fallbackType = checker.typeToString(pt, varSf, CONCISE_FLAGS);
                nsLines.push(`  export const ${prop.name}: ${fallbackType}`);
                propSigLines.push(`declare const ${name}.${prop.name}: ${fallbackType}`);
              }
            } else {
              const renderedProp = printTypeNodeSafe(pt, checker, emitter, varSf, true);
              nsLines.push(`  export const ${prop.name}: ${renderedProp}`);
              propSigLines.push(`declare const ${name}.${prop.name}: ${renderedProp}`);
            }

            if (propDocs.length > 0) {
              members.push({
                name: `${name}.${prop.name}`,
                kind: propSigs.length > 0 ? "function" : "const",
                signature: propSigLines.join("\n"),
                rawDoc: propDocs[0]!,
              });
            }
          }
          signatureParts.push(`declare namespace ${name} {\n${nsLines.join("\n")}\n}`);
        }
      } else {
        // Non-callable const value (Schema, TaggedEnum constructor, config/helper object, tuple/set).
        const valText = printTypeNodeSafe(valueType, checker, emitter, declSf, false);
        const valLines = valText.split("\n");
        const valPropNames = new Set(checker.getPropertiesOfType(valueType).map((p) => p.name));
        const isSchemaWithType =
          hasType &&
          valPropNames.has("ast") &&
          (valPropNames.has("Type") ||
            valPropNames.has("Encoded") ||
            valPropNames.has("makeUnsafe"));
        const isTaggedEnumCtor =
          valText.includes("TaggedEnum.Constructor") ||
          valText.includes("TaggedEnum.GenericConstructor") ||
          (valText.includes("$is:") && valText.includes("$match:"));

        if (isSchemaWithType) {
          signatureParts.push(`declare const ${name}: Schema.Codec<${name}>`);
        } else if (isTaggedEnumCtor && hasType) {
          const propLines = printObjectMembers(name, valueType, checker, emitter, declSf, {
            indent: "  ",
            prefix: "readonly ",
            conciseMatcherTypes: true,
          });
          signatureParts.push(
            propLines.length > 0
              ? `declare const ${name}: {\n${propLines.join("\n")}\n}`
              : `declare const ${name}: ${checker.typeToString(valueType, declSf, CONCISE_FLAGS)}`,
          );
        } else if (valLines.length > 60) {
          const propLines = printObjectMembers(name, valueType, checker, emitter, declSf, {
            indent: "  ",
            prefix: "readonly ",
            conciseMatcherTypes: true,
          });
          signatureParts.push(
            propLines.length > 0
              ? `declare const ${name}: {\n${propLines.join("\n")}\n}`
              : `declare const ${name}: ${checker.typeToString(valueType, declSf, CONCISE_FLAGS)}`,
          );
        } else {
          signatureParts.push(`declare const ${name}: ${valText}`);
        }
      }
    }

    if (aliasTargetToSelf !== undefined) {
      const targetRegex = new RegExp(`\\b${aliasTargetToSelf}\\b`, "gu");
      for (let idx = 0; idx < signatureParts.length; idx += 1) {
        signatureParts[idx] = signatureParts[idx]!.replaceAll(targetRegex, name);
      }
    }
  }

  return {
    name,
    entrypoint,
    routeId,
    badges,
    rawDocs,
    signature: signatureParts.join("\n\n"),
    members,
  };
};

let cachedCatalog: ExtractedCatalog | undefined;

const extractCatalog = (): ExtractedCatalog => {
  if (cachedCatalog !== undefined) return cachedCatalog;

  const api = new API();
  let snap: ReturnType<API["updateSnapshot"]> | undefined;

  try {
    snap = api.updateSnapshot({ openProject: packageTsconfig });
    const project = snap.getProject(packageTsconfig);
    if (project === undefined) throw new Error(`Missing project for ${packageTsconfig}`);

    const { program, checker } = project;
    const exportsByEntrypoint = new Map<EntrypointId, ReadonlyMap<string, TsSymbol>>();
    const entrySfByEntrypoint = new Map<EntrypointId, SourceFile>();

    for (const ep of ENTRYPOINTS) {
      const full = resolve(packageRoot, ep.file);
      const sf = program.getSourceFile(full);
      if (sf === undefined) throw new Error(`Source file not found in project: ${full}`);
      const modSym = checker.getSymbolAtLocation(sf);
      if (modSym === undefined) throw new Error(`Module symbol not found for ${full}`);
      const exps = checker.getExportsOfModule(modSym);
      exportsByEntrypoint.set(ep.id, new Map(exps.map((s) => [s.name, s])));
      entrySfByEntrypoint.set(ep.id, sf);
    }

    // Validate exhaustive 1-to-1 coverage across all concept routes.
    const seenByEntrypoint = new Map<EntrypointId, Set<string>>();
    for (const ep of ENTRYPOINTS) seenByEntrypoint.set(ep.id, new Set());

    for (const route of conceptRoutes) {
      if (route.group === "overview" || route.categories === undefined) continue;
      const epExports = exportsByEntrypoint.get(route.group)!;
      const seen = seenByEntrypoint.get(route.group)!;

      for (const cat of route.categories) {
        for (const symName of cat.symbols) {
          if (!epExports.has(symName)) {
            throw new Error(
              `reference.ts: ${route.id} lists "${symName}", which is not exported by ${route.importPath}`,
            );
          }
          if (seen.has(symName)) {
            throw new Error(
              `reference.ts: "${symName}" (${route.importPath}) is assigned to more than one concept page`,
            );
          }
          seen.add(symName);
        }
      }
    }

    for (const ep of ENTRYPOINTS) {
      const epExports = exportsByEntrypoint.get(ep.id)!;
      const seen = seenByEntrypoint.get(ep.id)!;
      const missing = [...epExports.keys()].filter((name) => !seen.has(name));
      if (missing.length > 0) {
        throw new Error(
          `reference.ts: ${ep.importPath} has unassigned exports: ${missing.join(", ")}`,
        );
      }
    }

    // Extract every symbol and compute heading slugs per page matching `rehype-slug`.
    const byRoute = new Map<string, Map<string, ExtractedSymbol>>();
    const slugsByRouteSymbol = new Map<string, string>();
    const symbolTargets = new Map<
      string,
      Array<{ routeId: string; entrypoint: EntrypointId; slug: string }>
    >();

    for (const route of conceptRoutes) {
      if (route.group === "overview" || route.categories === undefined) continue;
      const epExports = exportsByEntrypoint.get(route.group)!;
      const entrySf = entrySfByEntrypoint.get(route.group)!;
      const routeSymbols = new Map<string, ExtractedSymbol>();
      const slugger = new Slugger();

      slugger.slug(route.title);

      for (const cat of route.categories) {
        slugger.slug(cat.heading);

        for (const symName of cat.symbols) {
          const sym = epExports.get(symName)!;
          const extracted = extractSymbol(sym, route.group, route.id, entrySf, project);
          routeSymbols.set(symName, extracted);

          const symSlug = slugger.slug(symName);
          slugsByRouteSymbol.set(`${route.id}:${symName}`, symSlug);

          const list = symbolTargets.get(symName) ?? [];
          list.push({ routeId: route.id, entrypoint: route.group, slug: symSlug });
          symbolTargets.set(symName, list);

          for (const member of extracted.members) {
            const memberSlug = slugger.slug(member.name);
            slugsByRouteSymbol.set(`${route.id}:${member.name}`, memberSlug);
            const mList = symbolTargets.get(member.name) ?? [];
            mList.push({ routeId: route.id, entrypoint: route.group, slug: memberSlug });
            symbolTargets.set(member.name, mList);
          }
        }
      }

      byRoute.set(route.id, routeSymbols);
    }

    const countsByEntrypoint = new Map<EntrypointId, number>(
      ENTRYPOINTS.map((ep) => [ep.id, exportsByEntrypoint.get(ep.id)!.size]),
    );

    cachedCatalog = { byRoute, slugsByRouteSymbol, symbolTargets, countsByEntrypoint };
    return cachedCatalog;
  } finally {
    snap?.dispose();
    api.close();
  }
};

export const exportedCatalog = (): ExtractedCatalog => extractCatalog();

type ParsedDoc = {
  readonly prose: string;
  readonly examples: ReadonlyArray<{ readonly title?: string; readonly code: string }>;
};

const parseRawJsDoc = (raw: string): ParsedDoc => {
  const cleaned = stripJsDocComment(raw);
  const lines = cleaned.split("\n");
  const proseLines: Array<string> = [];
  const examples: Array<{ readonly title?: string; readonly code: string }> = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const tagMatch = /^@example(?:\s+(.*))?$/u.exec(line.trim());

    if (tagMatch !== null) {
      const titleText = tagMatch[1]?.trim();
      i += 1;
      const bodyLines: Array<string> = [];
      while (i < lines.length && !/^@[a-zA-Z]+/u.test((lines[i] ?? "").trim())) {
        bodyLines.push(lines[i] ?? "");
        i += 1;
      }
      const rawBody = bodyLines.join("\n").trim().replaceAll("\\/", "/");
      const code = /^```/u.test(rawBody) ? rawBody : `\`\`\`ts\n${rawBody}\n\`\`\``;
      examples.push(
        titleText !== undefined && titleText.length > 0 ? { title: titleText, code } : { code },
      );
      continue;
    }

    proseLines.push(line);
    i += 1;
  }

  return {
    prose: proseLines.join("\n").trim(),
    examples,
  };
};

const resolveInlineLinks = (
  text: string,
  currentRouteId: string,
  currentEntrypoint: EntrypointId,
  catalog: ExtractedCatalog,
): string => {
  const resolveTarget = (rawSpec: string): string => {
    const pipeIdx = rawSpec.indexOf("|");
    const spaceIdx = rawSpec.search(/\s/u);
    const splitAt = pipeIdx >= 0 ? pipeIdx : spaceIdx;
    const target = (splitAt >= 0 ? rawSpec.slice(0, splitAt) : rawSpec).trim();
    const label = (splitAt >= 0 ? rawSpec.slice(splitAt + 1) : target).trim();

    const lookup = (name: string) => {
      const exactSame = catalog.slugsByRouteSymbol.get(`${currentRouteId}:${name}`);
      if (exactSame !== undefined) return `[\`${label}\`](#${exactSame})`;

      const candidates = catalog.symbolTargets.get(name);
      if (candidates === undefined || candidates.length === 0) return undefined;

      const preferred =
        candidates.find((c) => c.entrypoint === currentEntrypoint) ??
        candidates.find((c) => c.entrypoint === "core") ??
        candidates[0]!;

      return `[\`${label}\`](/reference/${preferred.routeId}#${preferred.slug})`;
    };

    const direct = lookup(target);
    if (direct !== undefined) return direct;

    // Dotted target like `Story.render` -> resolve parent symbol `Story`.
    const dotIdx = target.indexOf(".");
    if (dotIdx > 0) {
      const parentName = target.slice(0, dotIdx);
      const parentHit = lookup(parentName);
      if (parentHit !== undefined) return parentHit;
    }

    return `\`${label}\``;
  };

  return text.replaceAll(/\{@link\s+([^}]+)\}/gu, (_full, spec: string) => resolveTarget(spec));
};

const renderSymbol = (symbol: ExtractedSymbol, catalog: ExtractedCatalog): string => {
  const lines: Array<string> = [
    `### ${symbol.name}`,
    "",
    symbol.badges.map((b) => `\`${b}\``).join(" · "),
  ];

  const parsedDocs = symbol.rawDocs.map(parseRawJsDoc);
  const proseSections = parsedDocs
    .map((d) => resolveInlineLinks(d.prose, symbol.routeId, symbol.entrypoint, catalog))
    .filter((p) => p.length > 0);
  const examples = parsedDocs.flatMap((d) => d.examples);

  if (proseSections.length > 0) {
    lines.push("", proseSections.join("\n\n"));
  }

  lines.push("", "**Signature**", "", "```ts", symbol.signature, "```");

  if (symbol.members.length > 0) {
    for (const member of symbol.members) {
      const memberDoc = parseRawJsDoc(member.rawDoc);
      lines.push("", `#### ${member.name}`, "", `\`${member.kind}\``);
      if (memberDoc.prose.length > 0) {
        lines.push(
          "",
          resolveInlineLinks(memberDoc.prose, symbol.routeId, symbol.entrypoint, catalog),
        );
      }
      lines.push("", "**Signature**", "", "```ts", member.signature, "```");
    }
  }

  if (examples.length > 0) {
    lines.push("", examples.length === 1 ? "**Example**" : "**Examples**");
    for (const ex of examples) {
      if (ex.title !== undefined) lines.push("", `*${ex.title}*`);
      lines.push("", ex.code);
    }
  }

  return lines.join("\n");
};

export const overviewPage = (): string => {
  const catalog = extractCatalog();
  const coreRoutes = conceptRoutes.filter((r) => r.group === "core");
  const testingRoutes = conceptRoutes.filter((r) => r.group === "testing");
  const otherRoutes = conceptRoutes.filter(
    (r) => r.group === "inspect" || r.group === "persistence" || r.group === "server",
  );

  const totalExports = [...catalog.countsByEntrypoint.values()].reduce((a, b) => a + b, 0);

  const rowFor = (route: Route) => {
    const syms = [...(catalog.byRoute.get(route.id)?.keys() ?? [])];
    const keyList = syms
      .slice(0, 6)
      .map((s) => `\`${s}\``)
      .join(", ");
    const more = syms.length > 6 ? `, +${syms.length - 6} more` : "";
    return `| [${route.title}](/reference/${route.id}) | ${route.description} | ${keyList}${more} |`;
  };

  return (
    [
      "# API Reference",
      "",
      `Complete TypeScript reference for all six Flow State entry points (${totalExports} public exports across 14 concept pages).`,
      "",
      "## Core (`flow-state`)",
      "",
      '`import { ... } from "flow-state"`',
      "",
      "| Page | Covers | Key Exports |",
      "| --- | --- | --- |",
      ...coreRoutes.map(rowFor),
      "",
      "## React (`flow-state/react`)",
      "",
      '`import { ... } from "flow-state/react"`',
      "",
      "| Page | Covers | Key Exports |",
      "| --- | --- | --- |",
      ...conceptRoutes.filter((r) => r.group === "react").map(rowFor),
      "",
      "## Testing (`flow-state/testing`)",
      "",
      '`import { ... } from "flow-state/testing"`',
      "",
      "| Page | Covers | Key Exports |",
      "| --- | --- | --- |",
      ...testingRoutes.map(rowFor),
      "",
      "## Inspection, Persistence & Server",
      "",
      "| Page | Import Path | Covers | Key Exports |",
      "| --- | --- | --- | --- |",
      ...otherRoutes.map((route) => {
        const syms = [...(catalog.byRoute.get(route.id)?.keys() ?? [])];
        const keyList = syms
          .slice(0, 5)
          .map((s) => `\`${s}\``)
          .join(", ");
        const more = syms.length > 5 ? `, +${syms.length - 5} more` : "";
        return `| [${route.title}](/reference/${route.id}) | \`"${route.importPath}"\` | ${route.description} | ${keyList}${more} |`;
      }),
      "",
    ].join("\n") + "\n"
  );
};

export const referencePage = (route: Route): string => {
  if (route.group === "overview") return overviewPage();

  const catalog = extractCatalog();
  const routeSymbols = catalog.byRoute.get(route.id);

  if (routeSymbols === undefined || route.categories === undefined) {
    throw new Error(`No extracted symbols found for route ${route.id}`);
  }

  const header = [
    `# ${route.title}`,
    "",
    `\`import { ... } from "${route.importPath}"\``,
    "",
    route.guideLink !== undefined
      ? `${route.description} See the [guide](${route.guideLink}) or [API overview](/reference).`
      : `${route.description} See the [API overview](/reference).`,
  ].join("\n");

  const sections = route.categories.map((cat) => {
    const entries = cat.symbols.map((symName) => {
      const sym = routeSymbols.get(symName);
      if (sym === undefined) throw new Error(`Missing symbol ${symName} on ${route.id}`);
      return renderSymbol(sym, catalog);
    });

    return [`## ${cat.heading}`, ...entries].join("\n\n");
  });

  return [header, ...sections].join("\n\n").trimEnd() + "\n";
};
