import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MarkdownRenderer } from "vocs";
import { defineConfig, type Config } from "vocs/config";
import { chalk, paper } from "./code-themes";
import { referenceSidebar, routes } from "./scripts/reference";
import { makeRemarkExamplesInclude } from "./scripts/remark-include";
import { makeRemarkPele } from "./scripts/remark-pele";

const docsRoot = path.dirname(fileURLToPath(import.meta.url));
const remarkExamplesInclude = makeRemarkExamplesInclude(docsRoot);
const remarkPele = makeRemarkPele(docsRoot);

const referenceDescriptions = new Map(
  routes.map((route) => [
    route.id === "index" ? "/reference" : `/reference/${route.id}`,
    route.description,
  ]),
);

const stripShikiDirectives = (line: string) => {
  if (/^\s*(?:\/\/|\{\/\*)\s*\[!code\s+[^\]]+\]\s*(?:\*\/\})?\s*$/u.test(line)) return undefined;

  return line.replace(/\s*\/\/\s*\[!code\s+[^\]]+\]\s*$/u, "");
};

const FENCE_BLOCK = /(^[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?^[ \t]*(?:```|~~~)[ \t]*$)/gmu;

const stripShikiInFence = (block: string) =>
  block
    .split("\n")
    .map((line) => stripShikiDirectives(line))
    .filter((line): line is string => line !== undefined)
    .join("\n");

const stripStandaloneJsx = (prose: string) =>
  prose
    .replaceAll(/^<([A-Z][A-Za-z0-9_.]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>[ \t]*$/gmu, "")
    .replaceAll(/^<[A-Z][A-Za-z0-9_.]*(?:\s[\s\S]*?)?\/>[ \t]*$/gmu, "");

const DETAILS_DIRECTIVE_RE = /^:::details\[([^\]]+)\]\n([\s\S]*?)\n:::[ \t]*$/gmu;

const restoreDetailsHtml = (text: string) =>
  text.replaceAll(
    DETAILS_DIRECTIVE_RE,
    (_full, summary: string, body: string) =>
      `<details>\n<summary>${summary}</summary>\n${body}\n</details>`,
  );

const cleanMarkdownPage = (markdown: string) => {
  const rebuilt = restoreDetailsHtml(
    markdown
      .split(FENCE_BLOCK)
      .map((chunk, index) =>
        index % 2 === 1 ? stripShikiInFence(chunk) : stripStandaloneJsx(chunk),
      )
      .join(""),
  );

  return `${rebuilt.replaceAll(/\n{3,}/gu, "\n\n").trimEnd()}\n`;
};

const plainSummaryText = (line: string) =>
  line
    .replaceAll(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replaceAll(/`([^`]+)`/gu, "$1")
    .replaceAll(/\*\*([^*]+)\*\*/gu, "$1")
    .replaceAll(/\*([^*]+)\*/gu, "$1")
    .replaceAll(/_([^_]+)_/gu, "$1")
    .replaceAll(/\s+/gu, " ")
    .trim();

const isSummaryParagraphLine = (trimmed: string) =>
  trimmed !== "" &&
  !trimmed.startsWith("#") &&
  !trimmed.startsWith("```") &&
  !trimmed.startsWith(">") &&
  !trimmed.startsWith("-") &&
  !trimmed.startsWith("*") &&
  !trimmed.startsWith("|") &&
  !trimmed.startsWith("<") &&
  !/^\d+\.\s/u.test(trimmed);

const DIRECTIVE_BLOCK = /^(:{3,})[a-zA-Z][^\n]*\n[\s\S]*?^\1[ \t]*$/gmu;

const stripNonSummaryBlocks = (markdown: string) =>
  markdown.replaceAll(FENCE_BLOCK, "").replaceAll(DIRECTIVE_BLOCK, "");

const firstSummaryParagraph = (markdown: string) => {
  const paragraph: Array<string> = [];

  for (const line of stripNonSummaryBlocks(markdown).split("\n")) {
    const trimmed = line.trim();

    if (isSummaryParagraphLine(trimmed)) paragraph.push(trimmed);
    else if (paragraph.length > 0) break;
  }

  return paragraph.join(" ");
};

const firstSummarySentence = (markdown: string) => {
  const plain = plainSummaryText(firstSummaryParagraph(markdown));

  if (plain === "") return undefined;

  const sentence = /^(.+?[.!?])(?:\s|$)/u.exec(plain)?.[1] ?? plain;

  if (sentence.length <= 160) return sentence;

  const trimmedWord = sentence
    .slice(0, 157)
    .replace(/\s+\S*$/u, "")
    .trimEnd();

  return `${trimmedWord}...`;
};

const routeFromMdHref = (href: string) => {
  const stripped = href.replace(/\.md$/u, "");

  return stripped === "/index" ? "/" : stripped;
};

const enrichLlmsIndex = (index: string, pages: Readonly<Record<string, string>>) =>
  index
    .split("\n")
    .map((line) => {
      const match = /^- \[([^\]]+)\]\(([^)]+\.md)\)$/u.exec(line);

      if (match === null) return line;

      const label = match[1] ?? "";
      const href = match[2] ?? "";
      const route = routeFromMdHref(href);
      const summary = referenceDescriptions.get(route) ?? firstSummarySentence(pages[route] ?? "");

      return summary === undefined ? line : `- [${label}](${href}): ${summary}`;
    })
    .join("\n");

const componentSummary = (module: string, exportName: string, summary: string) => ({
  module,
  export: exportName,
  render: () => [
    {
      type: "blockquote" as const,
      children: [
        {
          type: "paragraph" as const,
          children: [{ type: "text" as const, value: summary }],
        },
      ],
    },
  ],
});

// The toggle's two diagrams and their legend lines are its children, so the Markdown page keeps
// them: the Mermaid source and the text, without the button.
const unwrapped = (module: string, exportName: string) => ({
  module,
  export: exportName,
  render: ((_props, context) => context.renderChildren()) satisfies MarkdownRenderer,
});

const interactiveComponents = [
  unwrapped("./src/components/fragments-toggle.tsx", "FragmentsToggle"),
  componentSummary(
    "./src/components/presentation-demo.tsx",
    "PresentationDemo",
    "Interactive diagram — Story presentation playback: step through timed definePresentation scenes driving the UI directly from a Story.",
  ),
  componentSummary(
    "./src/components/every-ending-card.tsx",
    "EveryEndingCard",
    "Interactive card — Every ending lands: one click plays four deposits (bank says OK, over the limit, clicked twice, reply lost) and each lands on a named state.",
  ),
  componentSummary(
    "./src/components/writes-lanes-card.tsx",
    "WritesLanesCard",
    "Interactive card — Write concurrency lanes: one click sends three fast clicks through the reject, latest, serialize and cancel lanes and tallies the charges.",
  ),
  componentSummary(
    "./src/components/lost-reply-card.tsx",
    "LostReplyCard",
    "Interactive card — Reply lost on the wire: one click plays a deposit that lands while its reply is lost; the Before shows no answer, Flow goes CHECKING then DONE.",
  ),
  componentSummary(
    "./src/components/player-history-card.tsx",
    "PlayerHistoryCard",
    "Interactive card — Nested states and history: trigger legal transitions across OFF and ON (PLAYING / PAUSED) to watch S.ON.history restore the active child.",
  ),
  componentSummary(
    "./src/components/guards-wall-card.tsx",
    "GuardsWallCard",
    "Interactive card — Named deny guards: submit an invalid PIN to watch the guard wall reject the transition and keep state unchanged.",
  ),
  componentSummary(
    "./src/components/schedules-card.tsx",
    "SchedulesCard",
    "Interactive card — The timer dies with its screen: one click deposits then leaves; the setTimeout fires after leaving, the schedule on DONE is disarmed on exit.",
  ),
  componentSummary(
    "./src/components/streams-hub-card.tsx",
    "StreamsHubCard",
    "Interactive card — Multiplexed streams: toggle watching widgets to merge per-key pipes over a single shared socket hub.",
  ),
  componentSummary(
    "./src/components/context-theme-card.tsx",
    "ContextThemeCard",
    "Interactive card — Parent-child context: toggle Theme to update dependent Flow.context views (mode and isDark) synchronously.",
  ),
  componentSummary(
    "./src/components/persistence-tabs-card.tsx",
    "PersistenceTabsCard",
    "Interactive card — Multi-tab persistence: Tab 1 owns Store persistence across reloads while Tab 2 runs unpersisted under single-writer fencing.",
  ),
  componentSummary(
    "./src/components/ssr-hydrate-card.tsx",
    "SsrHydrateCard",
    "Interactive card — Server rendering hydration: capture server state with dehydrate and restore it on the client via <Hydrate>.",
  ),
];

type HastNode = {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Array<HastNode>;
};

// RETURN_TYPE: recursive HAST text aggregation across child nodes.
const textOfHast = (node: HastNode): string =>
  node.type === "text" ? (node.value ?? "") : (node.children ?? []).map(textOfHast).join("");

const EYEBROW_RE = /^(?:When to use|Details|Gotchas|See|Signature|Examples?(?:\s+[—:-].+)?)$/u;

const isEyebrowParagraph = (node: HastNode) => {
  const kids = node.children ?? [];
  const only = kids.length === 1 ? kids[0] : undefined;

  return (
    node.type === "element" &&
    node.tagName === "p" &&
    only?.type === "element" &&
    only.tagName === "strong" &&
    EYEBROW_RE.test(textOfHast(only).trim())
  );
};

const isBadgeChild = (child: HastNode) =>
  (child.type === "element" && child.tagName === "code") ||
  (child.type === "text" && /^[\s·]*$/u.test(child.value ?? ""));

const isBadgesParagraph = (node: HastNode) => {
  const kids = node.children ?? [];

  return (
    node.type === "element" &&
    node.tagName === "p" &&
    kids.some((child) => child.type === "element" && child.tagName === "code") &&
    kids.every(isBadgeChild)
  );
};

const referenceAttrFor = (node: HastNode, prevTag = "") => {
  if (node.tagName !== "p") return undefined;

  if (prevTag === "h1") return "data-fs-ref-meta";

  if ((prevTag === "h3" || prevTag === "h4") && isBadgesParagraph(node)) return "data-fs-badges";

  if (isEyebrowParagraph(node)) return "data-fs-eyebrow";

  return undefined;
};

const markReferenceElements = (nodes: Array<HastNode>) => {
  let prevTag = "";

  for (const node of nodes) {
    if (node.type !== "element") continue;

    const attr = referenceAttrFor(node, prevTag);

    if (attr !== undefined) {
      node.properties ??= {};
      node.properties[attr] = "";
    }

    if (node.children !== undefined) markReferenceElements(node.children);

    prevTag = node.tagName ?? "";
  }
};

const rehypeReferenceAnatomy = () => (tree: HastNode, vfile: { readonly path?: string }) => {
  const filePath = (vfile.path ?? "").replaceAll("\\", "/");

  if (!filePath.includes("/pages/reference/")) return;

  if (tree.children !== undefined) markReferenceElements(tree.children);
};

const config: Config = defineConfig({
  title: "Flow State",
  description: "Sync network outcomes with frontend state management in one TypeScript runtime.",
  codeHighlight: { themes: { light: paper, dark: chalk } },
  topNav: [
    {
      text: "Guides",
      link: "/getting-started",
      match: (path) => path !== undefined && !path.startsWith("/reference"),
    },
    { text: "API Reference", link: "/reference" },
  ],
  markdown: {
    remarkPlugins: [remarkExamplesInclude, remarkPele],
    rehypePlugins: [rehypeReferenceAnatomy],
    output: {
      validation: "fail",
      components: interactiveComponents,
      transform({ index, pages }) {
        const cleanedPages: Record<string, string> = {};

        for (const [route, body] of Object.entries(pages)) {
          const cleaned = cleanMarkdownPage(body);

          if (cleaned.includes("// [!include") || cleaned.includes("// [!region")) {
            throw new Error(
              `[markdown.output] Unexpanded [!include] or [!region] marker leaked on route "${route}"`,
            );
          }

          cleanedPages[route] = cleaned;
        }

        return {
          index: enrichLlmsIndex(index, cleanedPages),
          pages: cleanedPages,
        };
      },
    },
  },
  redirects: [
    { source: "/concepts/machines", destination: "/machines/states-and-events", status: 301 },
    { source: "/concepts/operations", destination: "/network/writes", status: 301 },
    { source: "/concepts/streams", destination: "/network/streams", status: 301 },
    { source: "/concepts/guards-schedules-rules", destination: "/machines/guards", status: 301 },
    { source: "/concepts/fragments-and-context", destination: "/machines/fragments", status: 301 },
    { source: "/concepts/app-and-runtime", destination: "/apps/app-and-runtime", status: 301 },
    { source: "/concepts/react", destination: "/apps/react", status: 301 },
    {
      source: "/tooling/stories-and-fakes",
      destination: "/testing/stories-and-fakes",
      status: 301,
    },
    { source: "/tooling/testing-and-invariants", destination: "/testing/testing", status: 301 },
    { source: "/tooling/presentations", destination: "/testing/presentations", status: 301 },
    { source: "/tooling/inspection-and-cli", destination: "/testing/cli", status: 301 },
    { source: "/production/ssr-and-lazy", destination: "/production/ssr", status: 301 },
  ],
  sidebar: [
    {
      text: "Start Here",
      items: [
        { text: "What is Flow State?", link: "/" },
        { text: "Getting Started", link: "/getting-started" },
        { text: "Bank Example", link: "/bank" },
        { text: "Thinking in States", link: "/thinking-in-states" },
        { text: "Effect Basics", link: "/effect-basics" },
      ],
    },
    {
      text: "Machines",
      items: [
        { text: "States & Events", link: "/machines/states-and-events" },
        { text: "Guards", link: "/machines/guards" },
        { text: "Schedules", link: "/machines/schedules" },
        { text: "Rules", link: "/machines/rules" },
        { text: "Fragments", link: "/machines/fragments" },
      ],
    },
    {
      text: "Network Data",
      items: [
        { text: "Reads", link: "/network/reads" },
        { text: "Writes", link: "/network/writes" },
        { text: "Streams", link: "/network/streams" },
        { text: "Entities & Domains", link: "/network/domains" },
      ],
    },
    {
      text: "Apps & React",
      items: [
        { text: "App & Runtime", link: "/apps/app-and-runtime" },
        { text: "React", link: "/apps/react" },
        { text: "Context", link: "/apps/context" },
      ],
    },
    {
      text: "Testing",
      items: [
        { text: "Stories & Fakes", link: "/testing/stories-and-fakes" },
        { text: "Testing", link: "/testing/testing" },
        { text: "Presentations", link: "/testing/presentations" },
        { text: "CLI", link: "/testing/cli" },
        { text: "Inspection", link: "/testing/inspection" },
      ],
    },
    {
      text: "Production",
      items: [
        { text: "Persistence", link: "/production/persistence" },
        { text: "Server Rendering", link: "/production/ssr" },
        { text: "Privacy", link: "/production/privacy" },
        { text: "Errors", link: "/production/errors" },
      ],
    },
    {
      text: "API Reference",
      items: referenceSidebar(),
    },
  ],
});

export default config;
