import { defineConfig, type Config } from "vocs/config";
import { chalk, paper } from "./code-themes";
import { routes } from "./scripts/reference";

const config: Config = defineConfig({
  title: "Flow State",
  description: "Sync network outcomes with frontend state management in one TypeScript runtime.",
  codeHighlight: { themes: { light: paper, dark: chalk } },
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
        { text: "Events, guards & timers", link: "/02-machines/02-events-guards-and-timers" },
        { text: "Context, fragments & rules", link: "/02-machines/03-context-fragments-and-rules" },
        { text: "Reads, writes & honest endings", link: "/04-data/01-reads-and-writes" },
        { text: "Streams & shared sockets", link: "/04-data/02-streams" },
      ],
    },
    {
      text: "Verification & Tooling",
      items: [
        { text: "Stories & fakes", link: "/08-testing/01-stories-and-fakes" },
        { text: "Reloads, hydration & tabs", link: "/08-testing/02-reloads-hydration-and-tabs" },
        {
          text: "Rules, property tests & traces",
          link: "/08-testing/03-rules-generated-runs-and-traces",
        },
        {
          text: "Inspection & sensitive values",
          link: "/09-inspect/01-inspect-and-sensitive-values",
        },
        { text: "The flow CLI", link: "/09-inspect/02-command-line" },
      ],
    },
    {
      text: "Production & Operations",
      items: [
        { text: "Persist, restore & forget", link: "/05-persistence/01-persist-and-restore" },
        { text: "SSR dehydrate & hydrate", link: "/06-server/01-dehydrate-and-hydrate" },
        { text: "Lazy machines", link: "/06-server/02-lazy-machines" },
        { text: "FlowError & Diagnostic", link: "/10-errors/01-flow-errors-and-diagnostics" },
        { text: "Error codes", link: "/errors" },
      ],
    },
    {
      text: "API Reference",
      items: routes.map((route) => ({ text: route.title, link: `/reference/${route.id}` })),
    },
  ],
});

export default config;
