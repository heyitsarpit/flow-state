// The API reference: Overview (`/reference`) plus 14 concept-grouped Markdown pages (15 total)
// generated from `packages/flow-state-v3`'s TypeScript Compiler API (`typescript/unstable/sync`)
// and AST JSDoc comments across all six package entry points.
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
  readonly guideTitle?: string;
  readonly categories?: ReadonlyArray<CategorySpec>;
  readonly signatures?: false;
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

export const conceptRoutes: ReadonlyArray<Route> = [
  {
    id: "core-machines",
    title: "Machines",
    importPath: "flow-state",
    description:
      "Machine definitions, state transitions, fragments, rules, schedules, and Flow markers.",
    file: "src/index.ts",
    group: "core",
    guideLink: "/machines/states-and-events",
    guideTitle: "States & Events",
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
    guideLink: "/network/writes",
    guideTitle: "Writes",
    signatures: false,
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
    guideLink: "/network/domains",
    guideTitle: "Entities & Domains",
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
    guideLink: "/apps/app-and-runtime",
    guideTitle: "App & Runtime",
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
    guideLink: "/testing/presentations",
    guideTitle: "Presentations",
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
    guideTitle: "Errors",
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
    guideLink: "/apps/react",
    guideTitle: "React",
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
    guideLink: "/testing/stories-and-fakes",
    guideTitle: "Stories & Fakes",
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
    guideLink: "/testing/stories-and-fakes",
    guideTitle: "Stories & Fakes",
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
    guideLink: "/testing/testing",
    guideTitle: "Testing",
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
    guideLink: "/testing/presentations",
    guideTitle: "Presentations",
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
    guideLink: "/testing/inspection",
    guideTitle: "Inspection",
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
    guideTitle: "Persistence",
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
    guideLink: "/production/ssr",
    guideTitle: "Server Rendering",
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

export type ExtractedOption = {
  readonly name: string;
  readonly optional: boolean;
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
  readonly options: ReadonlyArray<ExtractedOption>;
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

const jsDocsOfNode = (node: Node, own = false): ReadonlyArray<string> => {
  const hostNode = node as Node & { readonly jsDoc?: ReadonlyArray<Node> };
  const parent = node.parent as (Node & { readonly jsDoc?: ReadonlyArray<Node> }) | undefined;
  const grandParent = parent?.parent as
    | (Node & { readonly jsDoc?: ReadonlyArray<Node> })
    | undefined;
  const nodes = own
    ? (hostNode.jsDoc ?? [])
    : (hostNode.jsDoc ?? parent?.jsDoc ?? grandParent?.jsDoc ?? []);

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

const normalizeIndent = (text: string): string =>
  text
    .split("\n")
    .map((line) => {
      const leading = /^ +/u.exec(line)?.[0].length ?? 0;
      if (leading === 0) return line;
      const nextSpaces = leading % 4 === 0 ? (leading / 4) * 2 : leading;
      return `${" ".repeat(nextSpaces)}${line.slice(leading)}`;
    })
    .join("\n");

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
        const printed = normalizeIndent(emitter.printNode(sigNode).trim().replace(/;$/u, ""));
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
          const printedType = normalizeIndent(emitter.printNode(argNode).trim());
          const normalized = printedType.replace(/\)\s*=>\s*/u, "): ");
          out.push(`declare function ${name}${normalized}`);
          continue;
        }
      }
    }

    out.push(
      `declare const ${name}: ${normalizeIndent(checker.typeToString(valueType, enclosing, SIG_FLAGS))}`,
    );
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
    if (tn !== undefined) return normalizeIndent(emitter.printNode(tn).trim());
  } catch {
    // Fallback to string serialization.
  }
  return normalizeIndent(checker.typeToString(type, enclosing, flags));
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
    const printed = normalizeIndent(emitter.printNode(decl).trim());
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
          const targetPrinted = normalizeIndent(emitter.printNode(targetDecl.type).trim());
          // Avoid emitting a self-referential alias like `Ignore = Ignore` by stepping once more if needed.
          if (targetPrinted === name) {
            curDecl = targetDecl;
            curRhs = targetDecl.type;
            continue;
          }
          return `export type ${name}${typeParams} = ${targetPrinted};`;
        }

        if (targetParams.length > 0 && targetParams.length === rhsArgs.length) {
          const targetPrinted = normalizeIndent(emitter.printNode(targetDecl.type).trim());
          const paramPairs = targetParams.map((tp, idx) => ({
            param: tp.name.text,
            arg: normalizeIndent(emitter.printNode(rhsArgs[idx]!).trim()),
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
            return `  readonly ${p.name}: ${typeStr.replaceAll("\n", "\n  ")}`;
          });
        if (memberLines.length > 0) {
          return `export type ${name}${typeParams} = {\n${memberLines.join("\n")}\n}`;
        }
      }

      break;
    }

    const printed = normalizeIndent(emitter.printNode(decl).trim());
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
      ? ` ${normalizeIndent(decl.heritageClauses.map((h) => emitter.printNode(h).trim()).join(" "))}`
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
      memberLines.push(`  readonly ${mName}: ${retStr.replaceAll("\n", "\n  ")}`);
    } else if (isPropertyDeclaration(member)) {
      if ((member.modifierFlags & ModifierFlags.Private) !== 0) continue;
      if (isPrivateIdentifier(member.name) || isComputedPropertyName(member.name)) continue;
      const mName = emitter.printNode(member.name).trim();
      const mType = checker.getTypeAtLocation(member);
      const typeStr =
        mType !== undefined ? printTypeNodeSafe(mType, checker, emitter, declSf) : "unknown";
      const q = member.postfixToken?.kind === SyntaxKind.QuestionToken ? "?" : "";
      memberLines.push(`  readonly ${mName}${q}: ${typeStr.replaceAll("\n", "\n  ")}`);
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
            const printed = normalizeIndent(emitter.printNode(sigNode).trim().replace(/;$/u, ""));
            memberLines.push(`  ${mName}${printed.replaceAll("\n", "\n  ")}`);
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
            const printed = normalizeIndent(emitter.printNode(decl).trim().replace(/;$/u, ""));
            const arrow = printed
              .replace(/\):\s*/u, ") => ")
              .replaceAll("\n", `\n${options.indent}`);
            lines.push(`${options.indent}${options.prefix}${propName}: ${arrow}`);
            continue;
          }
        } catch {
          // fallback
        }
        const fallback = normalizeIndent(checker.typeToString(pt, enclosing, SIG_FLAGS));
        lines.push(
          `${options.indent}${options.prefix}${propName}: ${fallback.replaceAll("\n", `\n${options.indent}`)}`,
        );
      }
    } else {
      const rendered = printTypeNodeSafe(pt, checker, emitter, enclosing, false);
      if (rendered.split("\n").length > 80) {
        const fallback = normalizeIndent(checker.typeToString(pt, enclosing, SIG_FLAGS));
        lines.push(
          `${options.indent}${options.prefix}${propName}: ${fallback.replaceAll("\n", `\n${options.indent}`)}`,
        );
      } else {
        lines.push(
          `${options.indent}${options.prefix}${propName}: ${rendered.replaceAll("\n", `\n${options.indent}`)}`,
        );
      }
    }
  }
  return lines;
};

const inPackageSource = (node: Node): boolean =>
  sourceFileOfNode(node)?.fileName.toLowerCase().startsWith(`${packageRoot.toLowerCase()}/src/`) ??
  false;

const sectionsOfType = (
  type: Type,
  project: { readonly program: Program; readonly checker: Checker },
): ReadonlyArray<ExtractedOption> => {
  const { program, checker } = project;
  return checker.getPropertiesOfType(type).flatMap((prop): Array<ExtractedOption> => {
    if (prop.name.startsWith("~")) return [];
    const decl = prop.declarations[0]?.resolve({ program } as never);
    if (decl === undefined || !inPackageSource(decl)) return [];
    return [
      {
        name: prop.name,
        optional: Boolean(prop.flags & SymbolFlags.Optional),
        rawDoc: selectRawDocs(jsDocsOfNode(decl, true))[0] ?? "",
      },
    ];
  });
};

const optionsOfSignature = (
  signature: ReturnType<Checker["getSignaturesOfType"]>[number],
  project: { readonly program: Program; readonly checker: Checker },
): ReadonlyArray<ExtractedOption> => {
  const { program, checker } = project;
  const declaration = signature.declaration as
    | { resolve?: (p: never) => Node | undefined }
    | undefined;
  const resolved = declaration?.resolve?.({ program } as never);
  const first = (resolved as { readonly parameters?: ReadonlyArray<Node> } | undefined)
    ?.parameters?.[0];
  if (first === undefined) return [];

  const declared = checker.getTypeAtLocation(first);
  if (declared === undefined) return [];
  return sectionsOfType(checker.getBaseConstraintOfType(declared) ?? declared, project);
};

const optionsOf = (
  callSigs: ReadonlyArray<ReturnType<Checker["getSignaturesOfType"]>[number]>,
  project: { readonly program: Program; readonly checker: Checker },
): ReadonlyArray<ExtractedOption> => {
  const perSignature = callSigs.map((sig) => optionsOfSignature(sig, project));
  const names = [...new Set(perSignature.flat().map((o) => o.name))];
  const options = names.map((name): ExtractedOption => {
    const found = perSignature.flatMap((opts) => opts.filter((o) => o.name === name));
    return {
      name,
      optional: found.length < perSignature.length || found.some((o) => o.optional),
      rawDoc: found.find((o) => o.rawDoc.length > 0)?.rawDoc ?? "",
    };
  });
  return [...options.filter((o) => !o.optional), ...options.filter((o) => o.optional)];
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
                    const pstr = normalizeIndent(
                      emitter.printNode(pdecl).trim().replace(/;$/u, ""),
                    );
                    const line = `export function ${prop.name}${pstr}`;
                    nsLines.push(`  ${line.replaceAll("\n", "\n  ")}`);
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
    options:
      callSigs.length > 0
        ? optionsOf(callSigs, project)
        : valueType !== undefined && !isNamespace
          ? sectionsOfType(valueType, project)
          : hasType && !isClass
            ? sectionsOfType(checker.getDeclaredTypeOfSymbol(aliased), project)
            : [],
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

const findMatchingDelim = (
  text: string,
  openIdx: number,
  openCh: string,
  closeCh: string,
): number => {
  let depth = 0;
  let quote: string | undefined;

  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote !== undefined) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = undefined;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      if (closeCh === ">" && i > 0 && text[i - 1] === "=") continue;
      depth -= 1;
      if (depth === 0) return i;
    }
  }

  return -1;
};

const splitTopLevel = (text: string, sep: string): Array<string> => {
  const parts: Array<string> = [];
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let angle = 0;
  let quote: string | undefined;
  let start = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote !== undefined) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = undefined;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "(") paren += 1;
    else if (ch === ")" && paren > 0) paren -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}" && brace > 0) brace -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]" && bracket > 0) bracket -= 1;
    else if (ch === "<") angle += 1;
    else if (ch === ">" && angle > 0 && (i === 0 || text[i - 1] !== "=")) angle -= 1;
    else if (
      paren === 0 &&
      brace === 0 &&
      bracket === 0 &&
      angle === 0 &&
      text.startsWith(sep, i)
    ) {
      parts.push(text.slice(start, i).trim());
      start = i + sep.length;
      i += sep.length - 1;
    }
  }

  const tail = text.slice(start).trim();
  if (tail.length > 0 || parts.length > 0) parts.push(tail);
  return parts.filter((p) => p.length > 0);
};

const formatUnionArms = (arms: ReadonlyArray<string>, indent: string): string => {
  if (arms.length > 10 && arms.every((a) => /^"[^"]+"$/u.test(a))) {
    const lines: Array<string> = [];
    let current = `${indent}  | ${arms[0]!}`;
    for (let i = 1; i < arms.length; i += 1) {
      const candidate = `${current} | ${arms[i]!}`;
      if (candidate.length <= 72) {
        current = candidate;
      } else {
        lines.push(current);
        current = `${indent}  | ${arms[i]!}`;
      }
    }
    lines.push(current);
    return lines.join("\n");
  }

  return arms.map((arm) => `${indent}  | ${arm}`).join("\n");
};

const formatCallableLine = (line: string, indent: string): string | undefined => {
  const fnMatch =
    /^((?:declare function |export function |export const |readonly |)[A-Za-z0-9_.$]+(?:: )?)(<|\()/u.exec(
      line.slice(indent.length),
    );
  if (fnMatch === null) return undefined;

  const prefix = `${indent}${fnMatch[1]!}`;
  let idx = indent.length + fnMatch[1]!.length;
  let typeParamsRaw = "";

  if (line[idx] === "<") {
    const closeTp = findMatchingDelim(line, idx, "<", ">");
    if (closeTp < 0) return undefined;
    typeParamsRaw = line.slice(idx + 1, closeTp).trim();
    idx = closeTp + 1;
  }

  if (line[idx] !== "(") return undefined;
  const closeParams = findMatchingDelim(line, idx, "(", ")");
  if (closeParams < 0) return undefined;

  const paramsRaw = line.slice(idx + 1, closeParams).trim();
  const returnPart = line.slice(closeParams + 1).trim();

  if (line.length <= 72 && !line.includes("\n")) return line;

  const tpList = typeParamsRaw.length > 0 ? splitTopLevel(typeParamsRaw, ",") : [];
  const wrapTp =
    typeParamsRaw.length > 0 &&
    (typeParamsRaw.includes("\n") || tpList.length > 2 || typeParamsRaw.length > 56);

  const tpFormatted =
    typeParamsRaw.length === 0
      ? ""
      : wrapTp
        ? `<\n${tpList.map((tp) => `${indent}  ${tp},`).join("\n")}\n${indent}>`
        : `<${tpList.join(", ")}>`;

  const paramList = paramsRaw.length > 0 ? splitTopLevel(paramsRaw, ",") : [];
  if (paramList.length === 0) {
    return `${prefix}${tpFormatted}()${returnPart.length > 0 ? returnPart : ""}`;
  }

  // If there is one multi-line object parameter, keep `({` inline once generics are wrapped.
  if (paramList.length === 1 && paramList[0]!.includes("\n")) {
    return `${prefix}${tpFormatted}(${paramList[0]!})${returnPart}`;
  }

  const singleHeader = `${prefix}${tpFormatted}(${paramList.join(", ")})${returnPart}`;
  if (!singleHeader.includes("\n") && singleHeader.length <= 72) {
    return singleHeader;
  }

  const formattedParams = paramList
    .map((param) => {
      const p = param.replaceAll("\n", `\n${indent}  `);
      return `${indent}  ${p},`;
    })
    .join("\n");

  const formattedReturn = returnPart.startsWith("=>") ? ` ${returnPart}` : returnPart;
  return `${prefix}${tpFormatted}(\n${formattedParams}\n${indent})${formattedReturn}`;
};

const formatInlineObject = (line: string, indent: string): string | undefined => {
  const openIdx = line.indexOf("{");
  const closeIdx = line.lastIndexOf("}");
  if (openIdx < 0 || closeIdx <= openIdx) return undefined;
  const prefix = line.slice(0, openIdx);
  const suffix = line.slice(closeIdx + 1);
  if (prefix.includes("}") || suffix.includes("{")) return undefined;

  const inner = line.slice(openIdx + 1, closeIdx).trim();
  if (inner.length === 0 || inner.includes("\n")) return undefined;
  const members = splitTopLevel(inner, ";");
  if (members.length < 2) return undefined;

  const formattedMembers = members.map((m) => `${indent}  ${m};`).join("\n");
  return `${prefix}{\n${formattedMembers}\n${indent}}${suffix}`;
};

const formatSingleStatement = (block: string): string => {
  if (!block.includes("\n")) {
    if (block.length <= 72) return block;

    const eqIdx = block.indexOf(" = ");
    if (eqIdx > 0 && /^(?:export type |declare const )/u.test(block)) {
      const lhs = block.slice(0, eqIdx);
      const rawRhs = block.slice(eqIdx + 3);
      const semi = rawRhs.endsWith(";") ? ";" : "";
      const rhs = semi.length > 0 ? rawRhs.slice(0, -1).trim() : rawRhs.trim();

      const unionArms = splitTopLevel(rhs.replace(/^\|\s*/u, ""), "|");
      if (unionArms.length >= 2) {
        return `${lhs} =\n${formatUnionArms(unionArms, "")}${semi}`;
      }

      const roArrMatch = /^ReadonlyArray<([\s\S]+)>$/u.exec(rhs);
      if (roArrMatch !== null) {
        const innerArms = splitTopLevel(roArrMatch[1]!, "|");
        if (innerArms.length >= 2) {
          return `${lhs} = ReadonlyArray<\n${formatUnionArms(innerArms, "")}\n>${semi}`;
        }
      }

      const condParts = splitTopLevel(rhs, " ? ");
      if (condParts.length === 2) {
        const branchParts = splitTopLevel(condParts[1]!, " : ");
        if (branchParts.length === 2) {
          return `${lhs} =\n  ${condParts[0]}\n    ? ${branchParts[0]}\n    : ${branchParts[1]}${semi}`;
        }
      }

      const tupleMatch = /^readonly \[([\s\S]+)\]$/u.exec(rhs);
      if (tupleMatch !== null) {
        const items = splitTopLevel(tupleMatch[1]!, ",");
        if (items.length >= 2) {
          return `${lhs} = readonly [\n${items.map((it) => `  ${it},`).join("\n")}\n]${semi}`;
        }
      }
    }

    const callable = formatCallableLine(block, "");
    if (callable !== undefined) return callable;

    const obj = formatInlineObject(block, "");
    if (obj !== undefined) return obj;

    return block;
  }

  // Multi-line declaration: format overly long single lines while preserving block indentation.
  const lines = block.split("\n");
  const out: Array<string> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.length <= 78) {
      out.push(line);
      continue;
    }

    const indent = /^ */u.exec(line)?.[0] ?? "";
    const trimmed = line.slice(indent.length);

    // Multi-line callable header ending in `{` (e.g. `declare function actorRef<...>(a, b, options?: {`).
    if (trimmed.endsWith("{") && !trimmed.includes("}")) {
      const fnHead =
        /^((?:declare function |export function |readonly |)[A-Za-z0-9_.$]+(?:: )?)/u.exec(trimmed);
      if (fnHead !== null) {
        let cursor = fnHead[1]!.length;
        let tpText = "";
        if (trimmed[cursor] === "<") {
          const tpClose = findMatchingDelim(trimmed, cursor, "<", ">");
          if (tpClose > 0) {
            const tpItems = splitTopLevel(trimmed.slice(cursor + 1, tpClose), ",");
            if (tpItems.length > 2 || tpClose - cursor > 56) {
              tpText = `<\n${tpItems.map((tp) => `${indent}  ${tp},`).join("\n")}\n${indent}>`;
            } else {
              tpText = `<${tpItems.join(", ")}>`;
            }
            cursor = tpClose + 1;
          }
        }
        if (trimmed[cursor] === "(") {
          const inner = trimmed.slice(cursor + 1);
          const args = splitTopLevel(inner, ",");
          if (args.length >= 2 || (tpText.includes("\n") && args.length >= 1)) {
            const firstLines = [`${indent}${fnHead[1]!}${tpText}(`];
            for (let a = 0; a < args.length - 1; a += 1) {
              firstLines.push(`${indent}  ${args[a]!},`);
            }
            firstLines.push(`${indent}  ${args[args.length - 1]!}`);
            out.push(firstLines.join("\n"));
            continue;
          }
          if (tpText.includes("\n")) {
            out.push(`${indent}${fnHead[1]!}${tpText}(${inner}`);
            continue;
          }
        }
      }

      const tpStart = trimmed.indexOf("<");
      const parenStart = trimmed.indexOf("(");
      if (tpStart > 0 && (parenStart < 0 || tpStart < parenStart)) {
        const tpClose = findMatchingDelim(trimmed, tpStart, "<", ">");
        if (tpClose > 0) {
          const tpItems = splitTopLevel(trimmed.slice(tpStart + 1, tpClose), ",");
          if (tpItems.length > 2 || tpClose - tpStart > 56) {
            const head = trimmed.slice(0, tpStart);
            const tail = trimmed.slice(tpClose + 1);
            out.push(`${indent}${head}<`);
            for (const tp of tpItems) out.push(`${indent}  ${tp},`);
            out.push(`${indent}>${tail}`);
            continue;
          }
        }
      }
    }

    const callable = formatCallableLine(line, indent);
    if (callable !== undefined && callable !== line) {
      out.push(callable);
      continue;
    }

    out.push(line);
  }

  return out.join("\n");
};

const formatTsSignature = (sig: string): string =>
  sig
    .split("\n\n")
    .map((block) => formatSingleStatement(block))
    .join("\n\n");

// Curated concise human-readable call shapes for heavy generic builders and oversized compiler
// expansions. The full compiler-extracted TypeScript signature is always emitted directly below
// inside `<details><summary>Full TypeScript signature</summary>`.
const CONCISE_SIGNATURES: Readonly<Record<string, string>> = {
  "core-machines:definition": `declare function definition<Id extends string>(config: {
  readonly id: Id;
  readonly persist?: boolean;
  readonly states: StateTree;
  readonly events: Readonly<Record<string, EventFields>>;
  readonly internalEvents?: Readonly<Record<string, EventFields>>;
  readonly memory?: MemoryConfig;
  readonly context?: ContextConfig;
  readonly operations?: (tokens: { readonly E: EventTokens }) => OperationsMap;
  readonly schedules?: ScheduleDecls;
  readonly traits?: Readonly<Record<string, Placement>>;
  readonly emits?: EmitsConfig;
  readonly props?: PropsConfig;
}): Definition<Id>`,
  "core-machines:machine": `declare function machine<D extends AnyDefinition>(
  definition: D,
  body: (tokens: BodyTokens<D>) => MachineBody<D>,
): Machine<D, never, true>`,
  "core-machines:trait": `declare function trait<Id extends string>(
  config: {
    readonly id: Id;
    readonly hostEvents?: Readonly<Record<string, EventFields>>;
    readonly events?: Readonly<Record<string, EventFields>>;
    readonly internalEvents?: Readonly<Record<string, EventFields>>;
    readonly memory?: MemoryConfig;
    readonly operations?: (tokens: { readonly E: EventTokens }) => OperationsMap;
    readonly schedules?: ScheduleDecls;
    readonly callbacks?: Readonly<Record<string, Callback | OptionalCallback>>;
    readonly guards?: Readonly<Record<string, GuardPort | OptionalGuard>>;
    readonly traits?: Readonly<Record<string, Placement>>;
    readonly emits?: EmitsConfig;
  },
  body: (tokens: FragmentTokens) => FragmentBody,
): Trait<Id>`,
  "core-machines:subroutine": `declare function subroutine<Id extends string>(
  config: {
    readonly id: Id;
    readonly states?: StateTree;
    readonly default?: string;
    readonly hostEvents?: Readonly<Record<string, EventFields>>;
    readonly events?: Readonly<Record<string, EventFields>>;
    readonly internalEvents?: Readonly<Record<string, EventFields>>;
    readonly exits?: Readonly<Record<string, Exit>>;
    readonly callbacks?: Readonly<Record<string, Callback | OptionalCallback>>;
    readonly guards?: Readonly<Record<string, GuardPort | OptionalGuard>>;
    readonly memory?: MemoryConfig;
    readonly operations?: (tokens: { readonly E: EventTokens }) => OperationsMap;
    readonly schedules?: ScheduleDecls;
    readonly traits?: Readonly<Record<string, Placement>>;
    readonly emits?: EmitsConfig;
  },
  body: (tokens: FragmentTokens) => FragmentBody,
): Subroutine<Id>`,
  "core-machines:rules": `declare function rules<D extends AnyDefinition>(
  source: D | Machine<D>,
  build: (tokens: MachineRuleTokens<D>) => MachineRulesResult<D>,
): RulesBuild<D>`,
  "core-machines:Definition": `export type Definition<Id extends string = string> = {
  readonly id: Id;
  readonly persist: boolean;
  readonly M: MemoryTokens;
  readonly state: StateNameToken;
  readonly S: StateTokens & { readonly root: RootToken };
  readonly E: EventTokens;
  readonly O: OperationHandles;
  readonly Event: Schema.Codec<PublicEvent>;
  readonly State: Schema.Codec<LeafState, string>;
  readonly Input: Schema.Codec<Input>;
  readonly Memory: Schema.Codec<Memory>;
  readonly Snapshot: Schema.Codec<OutsideSnapshot>;
  readonly Emits: EmitsSchemas;
  readonly Props: Schema.Struct<PropsConfig>;
};`,
  "core-machines:Trait": `export type Trait<Id extends string = string> = {
  readonly id: Id;
  readonly M: MemoryTokens;
  readonly S: StateTokens;
  readonly E: EventTokens;
  readonly O: OperationHandles;
  readonly callbacks: PortTokens;
  readonly guards: GuardTokens;
  readonly each: (spec: EachOf) => Placement;
  readonly resumable: () => Placement;
  readonly resetOn: <S extends Plain>(schema: S) => Placement;
  readonly rules: (build: RulesBuildFn) => Trait<Id>;
};`,
  "core-machines:Subroutine": `export type Subroutine<Id extends string = string> = {
  readonly id: Id;
  readonly M: MemoryTokens;
  readonly S: StateTokens;
  readonly E: EventTokens;
  readonly O: OperationHandles;
  readonly exits: PortTokens;
  readonly callbacks: PortTokens;
  readonly guards: GuardTokens;
  readonly each: (spec: EachOf) => Placement;
  readonly resumable: () => Placement;
  readonly resetOn: <S extends Plain>(schema: S) => Placement;
  readonly rules: (build: RulesBuildFn) => Subroutine<Id>;
};`,
  "core-machines:Flow": `declare namespace Flow {
  export const initial: <S extends Plain>(
    schema: S,
    value: S["Type"],
  ) => Initial<S>
  export const input: <S extends Plain>(schema: S) => Input<S>
  export const private: <F>(field: F) => Private<F>
  export const uncertain: <F extends Fields>(fields: F) => Uncertain<F>
  export const context: (
    tokenOrSchema: Token | Schema,
    spec?: ContextSpec,
  ) => ContextSlot
  export const state: <C, T>(
    children: C,
    options: { readonly traits: T },
  ) => PlacedState<C, T>
  export const exit: <F extends Fields>(fields: F) => Exit<F>
  export const callback: <F extends Fields>(fields: F) => Callback<F>
  export const guard: <F extends Fields>(fields: F) => GuardPort<F>
  export const optional: (port: Callback | GuardPort) => OptionalPort
  export const entry: Entry
  export const ignore: Ignore
  export type Unknown = Data.TaggedEnum<{ ... }>
  export type NotSent = { readonly _tag: NotSentTag }
}`,
  "core-machines:Machine": `export type Machine<D extends AnyDefinition = AnyDefinition> = {
  readonly definition: D;
  readonly rules: MachineRules<D>;
};`,
  "core-operations:resource": `declare function resource<F extends Fields, A, E, R>(config: {
  readonly id: string;
  readonly input: F;
  readonly key: KeyFields<F>;
  readonly services: Services;
  readonly staleTime: Duration.Input;
  readonly gcTime: Duration.Input;
  readonly persist?: boolean;
  readonly output?: Schema.Codec<A>;
  readonly lookup: (input: StructType<F>) => Effect.Effect<A, E, R>;
}): Resource<F, A, E, R>`,
  "core-operations:transaction": `declare function transaction<F extends Fields, A, E, R, P = never>(config: {
  readonly id: string;
  readonly input: F;
  readonly key: KeyFields<F>;
  readonly concurrency: "reject" | "latest" | "serialize" | "cancel";
  readonly services: Services;
  readonly idempotency?: "attempt" | keyof F;
  readonly progress?: ProgressSchema<P>;
  readonly output?: OutputSchema<A>;
  readonly guarded?: boolean;
  readonly commit: (
    input: StructType<F>,
    context: CommitContextOf<F, KeyFields<F>, P>,
  ) => Effect.Effect<A, E, R>;
}): Transaction<F, A, E, R>`,
  "core-operations:stream": `declare function stream<In extends SchemaSpec, Out extends SchemaSpec, E, R>(config: {
  readonly id: string;
  readonly input: In;
  readonly output: Out;
  readonly key: ReadonlyArray<string>;
  readonly services: Services;
  readonly delivers: "every" | "latest";
  readonly position?: keyof SpecType<Out> & string;
  readonly subscribe: (
    input: SpecType<In>,
    cursor: { readonly from: unknown; readonly attempt: number },
  ) => Stream.Stream<SpecType<Out> | FeedSignal, E, R>;
  readonly catchUp?: (
    input: SpecType<In>,
    cursor: { readonly from: unknown; readonly next: string | undefined },
  ) => Effect.Effect<CatchUpResult<SpecType<Out>>, E, R>;
  readonly reconnect?: ReconnectConfig<E>;
  readonly idleTime?: Duration.Input;
}): StreamContract<SpecType<In>, SpecType<Out>, KeyRecord, E, R>`,
  "core-operations:Feed": `declare namespace Feed {
  export const live: <Pos = never>(
    options?: LiveOptions<Pos>,
  ) => FeedSignal<Pos>
  export const ping: FeedSignal<never>
  export const down: (reason?: string) => FeedSignal
  export const more: <A, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly next: string;
    readonly through?: Pos;
  }) => CatchUpResult<A, Pos>
  export const done: <A, Pos = never>(result: {
    readonly items: ReadonlyArray<A>;
    readonly proof?: string;
    readonly through?: Pos;
  }) => CatchUpResult<A, Pos>
  export const gone: <A, Pos = never>(result: {
    readonly reason: string;
    readonly items?: ReadonlyArray<A>;
    readonly through?: Pos;
  }) => CatchUpResult<A, Pos>
  export const callback: <A, E = never, R = never>(
    f: (queue: Queue<A, E | Done>) => Effect.Effect<unknown, E, R | Scope>,
    options?: CallbackOptions,
  ) => Stream.Stream<A, E, Exclude<R, Scope>>
  export const multiplex: <K, A, E = never, Pos = never, R = never>(
    config: MultiplexConfig<K, A, E, Pos, R>,
  ) => Effect.Effect<MultiplexHub<K, A, E, Pos>, never, Scope | Exclude<R, Scope>>
}`,
  "core-operations:Resource": `export type Resource<F extends Fields, A, E, R, Key> = {
  readonly kind: "resource";
  readonly id: string;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly services: Services;
  readonly staleTime: Duration.Input;
  readonly gcTime: Duration.Input;
  readonly lookup: (input: StructType<F>) => Effect.Effect<A, E, R>;
  readonly get: (snapshot: Snapshot, input: StructType<F>) => ReadRow<A, E> | undefined;
  readonly outcomes: (endings: ReadEndings<E, A>) => Bound;
  readonly set: (key: KeyRecord<F, Key>, value: A) => ReadWrite;
  readonly update: (
    key: KeyRecord<F, Key>,
    update: (current: Readonly<A>) => A,
  ) => ReadWrite;
};`,
  "core-operations:Transaction": `export type Transaction<F extends Fields, A, E, R, Key, P = never> = {
  readonly kind: "transaction";
  readonly id: string;
  readonly guarded: boolean;
  readonly input: Schema.Struct<F>;
  readonly key: Key;
  readonly concurrency: Concurrency;
  readonly services: Services;
  readonly idempotency: Idempotency<F>;
  readonly Attempt: AttemptSchema<F, Key>;
  readonly commit: (
    input: StructType<F>,
    context: CommitContextOf<F, Key, P>,
  ) => Effect.Effect<A, E, R>;
  readonly outcomes: (
    endings: WriteEndings<E, A>,
    options?: WriteOptions<A, StructType<F>>,
  ) => Bound;
};`,
  "core-operations:StreamContract": `export type StreamContract<I, A, K, E, R, Del, Pos, HasCatchUp> = {
  readonly kind: "stream";
  readonly id: string;
  readonly input: Schema.Codec<I, Values>;
  readonly output: Schema.Codec<A, unknown>;
  readonly key: ReadonlyArray<string>;
  readonly services: Services;
  readonly delivers: Del;
  readonly position: Option.Option<Pos>;
  readonly outcomes: (endings: StreamEndings<I, A, K, E, Pos, HasCatchUp>) => Bound;
};`,
  "core-domains:entity": `declare function entity<Id extends string, F extends Fields>(config: {
  readonly id: Id;
  readonly fields: F;
  readonly primaryKey: (keyof F & string) | ReadonlyArray<keyof F & string>;
  readonly version?: keyof F & string;
}): Entity<Id, F>`,
  "core-domains:domain": `declare function domain<Id extends string, Es extends Readonly<Record<string, AnyDomainEntry>>>(
  id: Id,
  entries: Es,
): Domain<Id, Es> & {
  readonly outcomes: (endings: DomainEndings<Es>) => DomainBinding;
}`,
  "core-domains:Entity": `export type Entity<
  Id extends string = string,
  F extends Fields = Fields,
> = {
  readonly id: Id;
  readonly Record: Schema.Codec<RecordOf<F>>;
  readonly Key: Schema.Codec<KeyRecord<F>>;
  readonly order: (terms: OrderTermsFn<F>) => EntityOrder<F>;
  readonly patch: (key: KeyInput, patch: Partial<RecordOf<F>>) => PatchInstruction;
  readonly delete: (key: KeyInput) => DeleteInstruction;
  readonly delta: (items: ReadonlyArray<DeltaOp>) => ListenInstruction;
  readonly row: (item: RecordOf<F>) => ListenInstruction;
  readonly get: (snapshot: Snapshot, key: KeyInput) => RecordOf<F> | undefined;
};`,
  "core-runtime:Snapshot": `export type Snapshot<
  D extends AnyDefinition = AnyDefinition,
  View extends "inside" | "outside" = "inside",
> = {
  readonly state: LeafState<D>;
  readonly memory: MemoryView<D, View>;
  readonly operations: SnapshotOperations<D>;
  readonly lifecycle: Lifecycle;
  readonly context: ContextOf<D>;
  readonly props: PropsOf<D>;
  readonly schedules: TimersOf<D>;
  readonly issues: ReadonlyArray<Issue>;
};`,
  "core-runtime:app": `declare function app<M extends Readonly<Record<string, AppEntry>>>(config: {
  readonly id: string;
  readonly machines: M;
}): App<M>`,
  "core-runtime:runtimeSetup": `declare function runtimeSetup<A extends App>(config: {
  readonly app: A;
  readonly services?: ServicesLayer<ServicesOf<A>>;
  readonly scope?: string;
  readonly persistence?: { readonly captureMs?: number };
  readonly repairSlots?: number;
  readonly checkReplays?: boolean;
}): RuntimeSetup<ServicesOf<A>, A>`,
  "core-runtime:GuardOutcome": `export type GuardOutcome = Data.TaggedEnum<{
  Allowed: {};
  Denied: {
    readonly reasons: ReadonlyArray<{ readonly code: string; readonly context: unknown }>;
  };
  Unhandled: {};
}>;

declare const GuardOutcome: Data.TaggedEnum.Constructor<GuardOutcome>`,
  "core-dom:ReadRow": `export type ReadRow<D = unknown, E = unknown, K = Values> = Data.TaggedEnum<{
  Pending: { key: K; data: D | undefined; predicted: boolean };
  Ready: { key: K; data: D; predicted: boolean };
  Refreshing: { key: K; data: D; predicted: boolean };
  Failure: { key: K; data: D | undefined; predicted: boolean; error: E };
  Defect: { key: K; data: D | undefined; predicted: boolean };
  Interrupted: { key: K; data: D | undefined; predicted: boolean };
}>;

declare const ReadRow: Data.TaggedEnum.Constructor<ReadRow>`,
  "core-dom:FeedFailure": `export type FeedFailure = Data.TaggedEnum<{
  Unproven: {};
  Lost: {};
  Reset: {};
  Disconnected: { reason: string };
}>;

declare const FeedFailure: Data.TaggedEnum.Constructor<FeedFailure>`,
  "core-dom:WriteRow": `export type WriteRow<D = unknown, E = unknown, P = never> = {
  readonly _tag: "Idle" | "InFlight" | "Waiting" | "Settled" | "Uncertain";
  readonly attemptId?: string;
  readonly progress?: P;
  readonly data?: D;
  readonly error?: E;
};`,
  "core-dom:handle": `declare function handle<A extends Actor>(
  actor: A | null,
  rows: DomRows<EventOfActor<A>>,
): DomUser

declare namespace handle {
  export function declare<A extends Actor>(actor: A | null, event: EventOfActor<A>): DomUser
  export function callback<A extends Actor>(
    actor: A | null,
    build: (...args: ReadonlyArray<unknown>) => EventOfActor<A> | null,
    options: { readonly sends: ReadonlyArray<EventToken>; readonly name?: string },
  ): (...args: ReadonlyArray<unknown>) => void
  export function skip(e: Event): void
  export function presenting(e: Event): boolean
}`,
  "core-errors:FlowError": `declare class FlowError extends Data.TaggedError("FlowError")<{
  readonly code: Code;
  readonly diagnostics: readonly [Diagnostic, ...Array<Diagnostic>];
  readonly cause?: unknown;
}> {
  readonly message: string;
  readonly evidence: Option.Option<ReadonlyArray<Evidence>>;
}`,
  "react:useActor": `declare function useActor<D extends AnyDefinition>(
  machine: Machine<D>,
  options?: UseActorOptions<D>,
): LocalActor<D>`,
  "react:handle": `declare function handle<A extends Actor>(
  actor: A | null,
  rows: Rows<EventOfActor<A>>,
  userProps?: UserProps,
): Spread

declare namespace handle {
  export function declare<A extends Actor>(
    actor: A | null,
    event: EventOfActor<A>,
    userProps?: UserProps,
  ): Spread
  export function callback<A extends Actor, Args extends ReadonlyArray<unknown>>(
    actor: A | null,
    build: (...args: Args) => EventOfActor<A> | null,
    options: { readonly sends: ReadonlyArray<EventToken>; readonly name?: string },
  ): (...args: Args) => void
  export function useCallback<A extends Actor, Args extends ReadonlyArray<unknown>>(
    actor: A | null,
    build: (...args: Args) => EventOfActor<A> | null,
    options: { readonly sends: ReadonlyArray<EventToken>; readonly name?: string },
  ): (...args: Args) => void
  export function skip(e: React.SyntheticEvent | Event): void
  export function presenting(e: React.SyntheticEvent | Event): boolean
}`,
  "react:handle.callback": `declare function handle.callback<A extends Actor, Args extends ReadonlyArray<unknown>>(
  actor: A | null,
  build: (...args: Args) => EventOfActor<A> | null,
  options: {
    readonly sends: ReadonlyArray<EventToken>;
    readonly name?: string;
  },
): (...args: Args) => void`,
  "react:handle.useCallback": `declare function handle.useCallback<A extends Actor, Args extends ReadonlyArray<unknown>>(
  actor: A | null,
  build: (...args: Args) => EventOfActor<A> | null,
  options: {
    readonly sends: ReadonlyArray<EventToken>;
    readonly name?: string;
  },
): (...args: Args) => void`,
  "testing-stories:Story": `declare const Story: {
  readonly app: <R, A extends App>(
    setup: RuntimeSetup<R, A>,
    options: {
      readonly id: string;
      readonly fixtures: ReadonlyArray<Fixture>;
      readonly runRules: ReadonlyArray<Rule>;
      readonly world?: ReadonlyArray<WorldWord | StreamWord>;
    },
  ) => Story<never, DefsOf<A>, RuleIdsOfApp<A>>;

  readonly machine: <D extends AnyDefinition>(
    machine: Machine<D>,
    options: MachineOptions<D>,
  ) => MachineStory<never, D>;

  readonly fragment: <F extends Trait | Subroutine>(
    fragment: F,
    options: {
      readonly id: string;
      readonly runRules: ReadonlyArray<Rule>;
    },
  ) => FragmentStory<F>;
}`,
  "testing-stories:forkReloads": `declare function forkReloads<Names extends string, Ds extends AnyDefinition, E>(
  story: Scripted<Names, Ds, Cut<Ds>>,
  visit: (
    at: number,
    fork: (reload: Reload, rest: ReadonlyArray<Step>) => Effect.Effect<StoryRun<never, Ds>, RunFault>,
  ) => Effect.Effect<void, E>,
): Effect.Effect<StoryRun<Names, Ds, Cut<Ds>>, E | RunFault, never>`,
  "testing-stories:Step": `export type Step<Names extends string = string> = {
  readonly _tag: string;
  // Ensure, Create, Send, Advance, Together, Checkpoint, Reload, Tab, Render, Hydrate, World, ...
};`,
  "testing-fakes:Fake": `declare const Fake: {
  readonly server: <T, E, C = Record<never, never>, L = never>(
    name: string,
    config: {
      readonly truth: Schema.Codec<T, unknown>;
      readonly initial: T;
      readonly endpoints: E;
      readonly controls?: C;
      readonly lost: () => L;
    },
  ) => Server<T, E, C, L>;

  readonly call: <T, F extends Fields, S extends Schema.Top, X extends Schema.Top>(config: {
    readonly request: F;
    readonly success: S;
    readonly failure: X;
    readonly idempotencyKey?: keyof F & string;
    readonly handle: (truth: T, request: StructType<F>) => {
      readonly truth: T;
      readonly exit: Exit.Exit<S["Type"], X["Type"]>;
    };
  }) => Endpoint<T, F, S, X>;

  readonly control: <T, F extends Fields>(
    fields: F,
    apply: (truth: T, input: StructType<F>) => T,
  ) => Control<T, F>;

  readonly stream: <I, A, K, E, R>(
    contract: StreamContract<I, A, K, E, R>,
  ) => FakeStreamHandle<A, K, E, R>;

  readonly http: (
    server: AnyServer,
    routes: Record<string, Route>,
  ) => Layer.Layer<HttpClient.HttpClient, never, FakeWorld>;
  readonly storage: { layer: () => Layer.Layer<Store, never, StoreScope>; /* ... */ };
  readonly locks: { lose: (tab?: Tab) => WorldWord; absent: () => WorldWord };
  readonly network: { offline: () => WorldWord; online: () => WorldWord };
  readonly world: Layer.Layer<FakeWorld, never, never>;
  readonly Lost: typeof FakeLost;
  readonly Refused: typeof FakeRefused;
  readonly Closed: typeof FakeClosed;
}`,
  "testing-property:propertyTest": `declare function propertyTest<R extends string, Ds extends AnyDefinition>(
  fixtures: Samples<Ds> | ReadonlyArray<Samples<Ds>>,
  options: {
    readonly profile: Profile;
    readonly properties: ReadonlyArray<Rule<R, Ds>>;
    readonly seeds: ReadonlyArray<number>;
    readonly quietWithin?: Duration.Input;
  },
): Promise<PropertyResult<Ds, R>>`,
  "testing-property:verdictOf": `declare function verdictOf<Ds extends AnyDefinition>(
  run: Recorded<Ds>,
  options: {
    readonly runRules: ReadonlyArray<Rule<string, Ds>>;
    readonly expectBroken?: ReadonlyArray<RuleToken>;
    readonly off?: ReadonlyArray<RuleToken>;
  },
): Verdict`,
  "testing-property:PropertyTestFailed": `declare class PropertyTestFailed extends Data.TaggedError("PropertyTestFailed")<{
  readonly profile: Profile;
  readonly seed: number;
  readonly failures: ReadonlyArray<Failure>;
  readonly shrunk?: StoryRun;
}> {
  readonly message: string;
}`,
  "testing-property:StoryFailed": `declare class StoryFailed extends Data.TaggedError("StoryFailed")<{
  readonly verdict: Verdict;
  readonly run: StoryRun;
}> {
  readonly message: string;
}`,
  "testing-traces:traceView": `declare function traceView<Names extends string = never, Ds extends AnyDefinition = AnyDefinition>(
  run: ViewableRun<Names, Ds>,
  options?: TraceViewOptions,
): TraceView<Names, Ds>`,
  "testing-traces:evidenceOf": `declare function evidenceOf<Ds extends AnyDefinition, T extends AppToken<Ds>>(
  run: Recorded<Ds>,
  token: T,
  options?: { readonly actor?: ActorRef<DefinitionOf<Ds, T>> },
): ReadonlyArray<EvidenceRecord>`,
  "testing-traces:turnsOf": `declare function turnsOf<Ds extends AnyDefinition, T extends AppToken<Ds>>(
  run: Recorded<Ds>,
  token: T,
  options?: { readonly actor?: ActorRef<DefinitionOf<Ds, T>> },
): ReadonlyArray<TurnRecord>`,
  "testing-traces:TraceViewEvent": `export type TraceViewEvent = {
  readonly kind: string;
  readonly step: number;
  readonly actor?: string;
  readonly summary: string;
};`,
  "inspect:Model": `export type Model = {
  readonly kind: "flow-state/model";
  readonly version: 1;
  readonly appId: string;
  readonly entries: ReadonlyArray<ModelEntry>;
  readonly machines: ReadonlyArray<ModelMachine>;
  readonly contracts: ReadonlyArray<ModelContract>;
  readonly domains: ReadonlyArray<ModelDomain>;
  readonly sends: ReadonlyArray<ModelSend>;
  readonly findings: ReadonlyArray<Diagnostic>;
  readonly appFingerprint: string;
};

declare const Model: Schema.Codec<Model>`,
  "inspect:RuntimeCut": `export type RuntimeCut<Ds extends AnyDefinition = AnyDefinition> = {
  readonly sequence: number;
  readonly now: number;
  readonly lifecycle: RuntimeLifecycle;
  readonly actors: ReadonlyArray<CutActor<Ds>>;
  readonly lanes: ReadonlyArray<CutLane>;
  readonly owed: ReadonlyArray<CutOwed>;
  readonly timers: ReadonlyArray<CutTimer>;
  readonly uses: ReadonlyArray<CutUse>;
};`,
  "inspect:Evidence": `export type Evidence = Data.TaggedEnum<{
  // Turn, Delivered, Denied, Unhandled, Emitted, Claimed, Settled, Restored, Report, ...
}>;

declare const Evidence: Schema.Codec<Evidence>`,
};

const countTypeParamsInSignature = (sig: string): number => {
  let maxTp = 0;
  for (const decl of sig.split("\n\n")) {
    const firstLine = decl.split("\n")[0] ?? "";
    const tpIdx = firstLine.indexOf("<");
    const parenIdx = firstLine.indexOf("(");
    const eqIdx = firstLine.indexOf(" = ");
    if (tpIdx > 0 && (parenIdx < 0 || tpIdx < parenIdx) && (eqIdx < 0 || tpIdx < eqIdx)) {
      const closeTp = findMatchingDelim(decl, tpIdx, "<", ">");
      if (closeTp > tpIdx) {
        const count = splitTopLevel(decl.slice(tpIdx + 1, closeTp), ",").length;
        if (count > maxTp) maxTp = count;
      }
    }
  }
  return maxTp;
};

const summarizeLargeSignature = (formatted: string): string => {
  const lines = formatted.split("\n");
  const head = lines[0] ?? "";
  if (lines.length <= 28) return formatted;
  const openBrace = formatted.indexOf("{");
  if (openBrace >= 0) {
    const headerLine = formatted.slice(0, openBrace + 1);
    const bodyPreview = lines
      .slice(1, 9)
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    return `${headerLine}\n${bodyPreview.join("\n")}\n  // ... full shape below\n}`;
  }
  return `${head}\n  // ... ${lines.length} lines (expand full signature below)`;
};

const renderSignatureSection = (routeSymbolKey: string, rawSignature: string): Array<string> => {
  const formattedFull = formatTsSignature(rawSignature);
  const curated = CONCISE_SIGNATURES[routeSymbolKey];

  if (curated !== undefined) {
    return [
      "**Signature**",
      "",
      "```ts",
      curated,
      "```",
      "",
      "<details>",
      "<summary>Full TypeScript signature</summary>",
      "",
      "```ts",
      formattedFull,
      "```",
      "",
      "</details>",
    ];
  }

  const singleLineTooLong = rawSignature
    .split("\n\n")
    .some((decl) => decl.split("\n")[0]!.length > 180 && countTypeParamsInSignature(decl) > 2);
  const lineCount = formattedFull.split("\n").length;
  const isEnumUnion = /^export type (?:Code|Classification|Format)\b/u.test(formattedFull);

  if (!isEnumUnion && (singleLineTooLong || lineCount > 34)) {
    const concise = summarizeLargeSignature(formattedFull);
    if (concise !== formattedFull) {
      return [
        "**Signature**",
        "",
        "```ts",
        concise,
        "```",
        "",
        "<details>",
        "<summary>Full TypeScript signature</summary>",
        "",
        "```ts",
        formattedFull,
        "```",
        "",
        "</details>",
      ];
    }
  }

  return ["**Signature**", "", "```ts", formattedFull, "```"];
};

type ParsedDoc = {
  readonly prose: string;
  readonly returns: string;
  readonly see: ReadonlyArray<string>;
  readonly examples: ReadonlyArray<{ readonly title?: string; readonly code: string }>;
};

const parseRawJsDoc = (raw: string): ParsedDoc => {
  const cleaned = stripJsDocComment(raw);
  const lines = cleaned.split("\n");
  const proseLines: Array<string> = [];
  const see: Array<string> = [];
  const returns: Array<string> = [];
  const examples: Array<{ readonly title?: string; readonly code: string }> = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const exampleMatch = /^@example(?:\s+(.*))?$/u.exec(line.trim());

    if (exampleMatch !== null) {
      const titleText = exampleMatch[1]?.trim();
      i += 1;
      const bodyLines: Array<string> = [];
      let fences = 0;
      while (i < lines.length && !/^@[a-zA-Z]+/u.test((lines[i] ?? "").trim())) {
        const bodyLine = lines[i] ?? "";
        bodyLines.push(bodyLine);
        i += 1;
        if (bodyLine.trim().startsWith("```")) fences += 1;
        if (fences === 2) break;
      }
      const rawBody = bodyLines.join("\n").trim().replaceAll("\\/", "/");
      const code = /^```/u.test(rawBody) ? rawBody : `\`\`\`ts\n${rawBody}\n\`\`\``;
      examples.push(
        titleText !== undefined && titleText.length > 0 ? { title: titleText, code } : { code },
      );
      continue;
    }

    const returnsMatch = /^@returns?\s+(.*)$/u.exec(line.trim());
    if (returnsMatch !== null) {
      const parts: Array<string> = [returnsMatch[1]?.trim() ?? ""];
      i += 1;
      while (i < lines.length && !/^@[a-zA-Z]+/u.test((lines[i] ?? "").trim())) {
        const cont = (lines[i] ?? "").trim();
        if (cont.length === 0) break;
        parts.push(cont);
        i += 1;
      }
      returns.push(parts.join(" ").trim());
      continue;
    }

    const seeMatch = /^@see\s+(.*)$/u.exec(line.trim());
    if (seeMatch !== null) {
      const firstPart = seeMatch[1]?.trim() ?? "";
      i += 1;
      const extra: Array<string> = firstPart.length > 0 ? [firstPart] : [];
      while (i < lines.length && !/^@[a-zA-Z]+/u.test((lines[i] ?? "").trim())) {
        const cont = (lines[i] ?? "").trim();
        if (cont.length === 0) {
          i += 1;
          break;
        }
        extra.push(cont);
        i += 1;
      }
      const joined = extra.join(" ").trim();
      if (joined.length > 0) see.push(joined);
      continue;
    }

    proseLines.push(line);
    i += 1;
  }

  return {
    prose: proseLines.join("\n").trim(),
    returns: returns.join(" "),
    see,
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
  const seeEntries = parsedDocs
    .flatMap((d) => d.see)
    .map((s) => resolveInlineLinks(s, symbol.routeId, symbol.entrypoint, catalog));
  const examples = parsedDocs.flatMap((d) => d.examples);

  if (proseSections.length > 0) {
    lines.push("", proseSections.join("\n\n"));
  }

  if (seeEntries.length > 0) {
    lines.push("", "**See**", "", ...seeEntries.map((entry) => `- ${entry}`));
  }

  lines.push("", ...renderSignatureSection(`${symbol.routeId}:${symbol.name}`, symbol.signature));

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
      if (memberDoc.see.length > 0) {
        lines.push(
          "",
          "**See**",
          "",
          ...memberDoc.see.map(
            (s) => `- ${resolveInlineLinks(s, symbol.routeId, symbol.entrypoint, catalog)}`,
          ),
        );
      }
      lines.push(
        "",
        ...renderSignatureSection(`${symbol.routeId}:${member.name}`, member.signature),
      );
      if (memberDoc.examples.length > 0) {
        for (const ex of memberDoc.examples) {
          lines.push("", ex.title !== undefined ? `**Example — ${ex.title}**` : "**Example**");
          lines.push("", ex.code);
        }
      }
    }
  }

  if (examples.length > 0) {
    for (const ex of examples) {
      lines.push("", ex.title !== undefined ? `**Example — ${ex.title}**` : "**Example**");
      lines.push("", ex.code);
    }
  }

  return lines.join("\n");
};

const renderEntry = (symbol: ExtractedSymbol, catalog: ExtractedCatalog) => {
  const linked = (text: string) =>
    resolveInlineLinks(text, symbol.routeId, symbol.entrypoint, catalog);
  const parsed = symbol.rawDocs.map(parseRawJsDoc);
  const prose = parsed
    .map((d) => d.prose)
    .filter((p) => p.length > 0)
    .join("\n\n");
  const split = prose.search(/\n\s*\n/u);
  const summary = split < 0 ? prose : prose.slice(0, split);
  const after = split < 0 ? "" : prose.slice(split).trim();
  const whenAt = after.search(/^\*\*When to use\*\*$/mu);
  const whenEnd = whenAt < 0 ? -1 : after.slice(whenAt + 1).search(/^\*\*[^*\n]+\*\*$/mu);
  const whenToUse =
    whenAt < 0
      ? ""
      : (whenEnd < 0 ? after.slice(whenAt) : after.slice(whenAt, whenAt + 1 + whenEnd)).trim();
  const rest = (whenAt < 0 ? after : after.replace(whenToUse, "")).trim();
  const examples = parsed.flatMap((d) => d.examples);
  const see = parsed.flatMap((d) => d.see);
  const returns = parsed
    .map((d) => d.returns)
    .filter((r) => r.length > 0)
    .join(" ");
  const kind = symbol.badges.map((b) => `\`${b}\``).join(" · ");

  const exampleLines = examples.flatMap((ex) => [
    "",
    ex.title !== undefined ? `**Example — ${ex.title}**` : "**Example**",
    "",
    ex.code,
  ]);

  const optionLines = symbol.options.flatMap((option) => {
    const doc = parseRawJsDoc(option.rawDoc);
    return [
      "",
      `#### \`${option.name}\`${option.optional ? " _optional_" : ""}`,
      ...(doc.prose.length > 0 ? ["", linked(doc.prose)] : []),
      ...doc.examples.flatMap((ex) => ["", ex.code]),
    ];
  });

  const memberLines = symbol.members.flatMap((member) => {
    const doc = parseRawJsDoc(member.rawDoc);
    return [
      "",
      `#### ${member.name}`,
      ...(doc.prose.length > 0 ? ["", linked(doc.prose)] : []),
      ...doc.examples.flatMap((ex) => [
        "",
        ex.title !== undefined ? `**Example — ${ex.title}**` : "**Example**",
        "",
        ex.code,
      ]),
    ];
  });

  return [
    `### ${symbol.name}`,
    "",
    kind,
    ...(summary.length > 0 ? ["", linked(summary)] : []),
    ...(whenToUse.length > 0 ? ["", linked(whenToUse)] : []),
    ...exampleLines,
    ...optionLines,
    ...(returns.length > 0 ? ["", "**Returns**", "", linked(returns)] : []),
    ...memberLines,
    ...(rest.length > 0 ? ["", linked(rest)] : []),
    ...(see.length > 0 ? ["", "**See**", "", ...see.map((entry) => `- ${linked(entry)}`)] : []),
  ].join("\n");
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
      `\`${totalExports} exports\` · \`6 entry points\` · \`15 pages\``,
      "",
      "Complete TypeScript reference for all six Flow State entry points.",
      "",
      "---",
      "",
      "## Core (`flow-state`)",
      "",
      '`import { ... } from "flow-state"`',
      "",
      "| Page | Covers | Key Exports |",
      "| --- | --- | --- |",
      ...coreRoutes.map(rowFor),
      "",
      "---",
      "",
      "## React (`flow-state/react`)",
      "",
      '`import { ... } from "flow-state/react"`',
      "",
      "| Page | Covers | Key Exports |",
      "| --- | --- | --- |",
      ...conceptRoutes.filter((r) => r.group === "react").map(rowFor),
      "",
      "---",
      "",
      "## Testing (`flow-state/testing`)",
      "",
      '`import { ... } from "flow-state/testing"`',
      "",
      "| Page | Covers | Key Exports |",
      "| --- | --- | --- |",
      ...testingRoutes.map(rowFor),
      "",
      "---",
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

  const guideLabel = route.guideTitle ?? "guide";

  const header = [
    `# ${route.title}`,
    "",
    route.guideLink !== undefined
      ? `${route.description} See the [${guideLabel}](${route.guideLink}) guide or [API overview](/reference).`
      : `${route.description} See the [API overview](/reference).`,
  ].join("\n");

  const sections = route.categories.map((cat) => {
    const entries = cat.symbols.map((symName) => {
      const sym = routeSymbols.get(symName);
      if (sym === undefined) throw new Error(`Missing symbol ${symName} on ${route.id}`);
      const documented = sym.options.every((option) => option.rawDoc.length > 0);
      return route.signatures === false && documented && sym.options.length > 0
        ? renderEntry(sym, catalog)
        : renderSymbol(sym, catalog);
    });

    return [`## ${cat.heading}`, entries.join("\n\n---\n\n")].join("\n\n");
  });

  return [header, ...sections].join("\n\n---\n\n").trimEnd() + "\n";
};
