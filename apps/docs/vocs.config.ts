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
