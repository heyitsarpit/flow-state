import { defineConfig, type Config } from "vocs/config";
import { chalk, paper } from "./code-themes";
import { referenceSidebar, routes } from "./scripts/reference";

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

const cleanMarkdownPage = (markdown: string) => {
  const rebuilt = markdown
    .split(FENCE_BLOCK)
    .map((chunk, index) => (index % 2 === 1 ? stripShikiInFence(chunk) : stripStandaloneJsx(chunk)))
    .join("");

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

const firstSummarySentence = (markdown: string) => {
  const paragraph: Array<string> = [];
  let inFence = false;

  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();

    if (/^(?:```|~~~)/u.test(trimmed)) {
      inFence = !inFence;
      continue;
    }

    if (inFence) continue;

    if (isSummaryParagraphLine(trimmed)) {
      paragraph.push(trimmed);
      continue;
    }

    if (paragraph.length > 0) break;
  }

  const plain = plainSummaryText(paragraph.join(" "));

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

const interactiveComponents = [
  componentSummary(
    "./src/components/fragments-diagram.tsx",
    "FragmentsDiagram",
    "Interactive diagram — Composition with fragments: Deposit embeds Debounce and RetryCooldown traits alongside the VerifyCode subroutine, compiling into one flat graph.",
  ),
  componentSummary(
    "./src/components/recursive-fragments-diagram.tsx",
    "RecursiveFragmentsDiagram",
    "Interactive diagram — Recursive fragments: traits and subroutines nest arbitrarily deep while forwarding host events and typed exits up the hierarchy.",
  ),
  componentSummary(
    "./src/components/machine-stepper.tsx",
    "MachineStepper",
    "Interactive diagram — Nested states and history: step Play, Pause, Stop, and Resume on Player (OFF / ON.PLAYING / ON.PAUSED) to see S.ON.history restore the last active child.",
  ),
  componentSummary(
    "./src/components/concurrency-demo.tsx",
    "ConcurrencyDemo",
    "Interactive diagram — Write concurrency lanes: compare reject, serialize, cancel, and latest on Deposit when overlapping clicks settle, decline (REFUSED), or drop (CHECKING).",
  ),
  componentSummary(
    "./src/components/multiplex-hub-diagram.tsx",
    "MultiplexHubDiagram",
    "Interactive diagram — Multiplexed streams: multiple widgets subscribe by key over a single shared WebSocket hub, opening once and ref-counting teardown.",
  ),
  componentSummary(
    "./src/components/schedule-timeline-demo.tsx",
    "ScheduleTimelineDemo",
    "Interactive diagram — Declarative schedules: step virtual time across Debounce (300ms restartOn) and RetryCooldown (5s armOn) timers.",
  ),
  componentSummary(
    "./src/components/theme-context-demo.tsx",
    "ThemeContextDemo",
    "Interactive diagram — Cross-actor context: toggling parent Theme (AUTO / LIGHT / DARK) synchronously updates Deposit's Flow.context views.",
  ),
  componentSummary(
    "./src/components/presentation-demo.tsx",
    "PresentationDemo",
    "Interactive diagram — Story presentation playback: step through timed definePresentation scenes driving the UI directly from a Story.",
  ),
  componentSummary(
    "./src/components/persistence-tabs-demo.tsx",
    "PersistenceTabsDemo",
    "Interactive diagram — Multi-tab persistence: Tab 1 owns IndexedDB writes and recovers Restored / lostAcked across reloads while Tab 2 runs unpersisted.",
  ),
  componentSummary(
    "./src/components/writes-lanes-card.tsx",
    "WritesLanesCard",
    "Interactive card — Write concurrency lanes: trigger rapid Deposit clicks across reject, latest, serialize, and cancel lanes in parallel.",
  ),
  componentSummary(
    "./src/components/lost-reply-card.tsx",
    "LostReplyCard",
    "Interactive card — Dropped server reply: cut the wire mid-flight to move Deposit into CHECKING (Flow.uncertain) while the server holds the committed balance.",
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
    "./src/components/schedules-bar-card.tsx",
    "SchedulesBarCard",
    "Interactive card — Restarting schedule bar: press a key inside EDITING to arm and restart the 300ms Debounce countdown via restartOn.",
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
    output: {
      validation: "fail",
      components: interactiveComponents,
      transform({ index, pages }) {
        const cleanedPages: Record<string, string> = {};

        for (const [route, body] of Object.entries(pages)) {
          cleanedPages[route] = cleanMarkdownPage(body);
        }

        return {
          index: enrichLlmsIndex(index, cleanedPages),
          pages: cleanedPages,
        };
      },
    },
  },
  sidebar: [
    {
      text: "Start Here",
      items: [
        { text: "What is Flow State?", link: "/" },
        { text: "Getting Started", link: "/getting-started" },
      ],
    },
    {
      text: "Core Concepts",
      items: [
        { text: "Machines", link: "/concepts/machines" },
        { text: "App & Runtime", link: "/concepts/app-and-runtime" },
        { text: "React", link: "/concepts/react" },
        { text: "Syncing Network Data", link: "/concepts/operations" },
        { text: "Streams & Shared Sockets", link: "/concepts/streams" },
        { text: "Guards, Schedules & Invariants", link: "/concepts/guards-schedules-rules" },
        { text: "Composition: Fragments & Context", link: "/concepts/fragments-and-context" },
      ],
    },
    {
      text: "Verification & Tooling",
      items: [
        { text: "Stories & Fakes", link: "/tooling/stories-and-fakes" },
        { text: "Testing, Rules & Property Runs", link: "/tooling/testing-and-invariants" },
        { text: "Presentations & the UI Bridge", link: "/tooling/presentations" },
        { text: "Static Analysis, Inspection & the CLI", link: "/tooling/inspection-and-cli" },
      ],
    },
    {
      text: "Production & Operations",
      items: [
        { text: "Persistence, Reload & Second Tabs", link: "/production/persistence" },
        { text: "Server Rendering & Lazy Features", link: "/production/ssr-and-lazy" },
        { text: "Errors & Diagnostics", link: "/production/errors" },
      ],
    },
    {
      text: "API Reference",
      items: referenceSidebar(),
    },
  ],
});

export default config;
