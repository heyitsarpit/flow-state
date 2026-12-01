# API Reference

Complete TypeScript reference for all six Flow State entry points (352 public exports across 14 concept pages).

## Core (`flow-state`)

`import { ... } from "flow-state"`

| Page | Covers | Key Exports |
| --- | --- | --- |
| [Machines](/reference/core-machines) | Machine definitions, state transitions, fragments, rules, schedules, and Flow markers. | `definition`, `machine`, `Flow`, `send`, `Definition`, `Machine`, +13 more |
| [Operations & Feeds](/reference/core-operations) | Reads, writes, live streams, commit outcomes, multiplex hubs, and operation contract types. | `resource`, `transaction`, `stream`, `Outcome`, `Feed`, `OutcomeFailure`, +29 more |
| [Entities & Domains](/reference/core-domains) | Normalized entities, domain read/write/listen stores, and query filter combinators. | `entity`, `Entity`, `AnyEntity`, `EntityView`, `EntitySnapshot`, `EntityOrder`, +31 more |
| [Runtime & Actors](/reference/core-runtime) | App assembly, runtime setup, actor handles and references, guard checks, snapshots, and timers. | `app`, `runtimeSetup`, `RuntimeDefaults`, `App`, `AppEntry`, `LazyEntry`, +14 more |
| [Rows & DOM Bridge](/reference/core-dom) | Operation snapshot rows, handle rows, framework-agnostic DOM bindings, and live surfaces. | `ReadRow`, `FeedFailure`, `EveryStreamRow`, `LatestStreamRow`, `StreamRow`, `WriteRow`, +12 more |
| [Errors & Diagnostics](/reference/core-errors) | Boundary FlowError values, structured diagnostics, codes, and safe formatting. | `FlowError`, `Diagnostic`, `Code`, `Classification`, `render`, `renderAll`, +1 more |

## React (`flow-state/react`)

`import { ... } from "flow-state/react"`

| Page | Covers | Key Exports |
| --- | --- | --- |
| [React](/reference/react) | Provider, SSR hydration boundary, actor hooks, and React DOM handles. | `FlowProvider`, `Hydrate`, `FlowProviderProps`, `HydrateProps`, `useActorByRef`, `useActor`, +8 more |

## Testing (`flow-state/testing`)

`import { ... } from "flow-state/testing"`

| Page | Covers | Key Exports |
| --- | --- | --- |
| [Stories & Config](/reference/testing-stories) | Declarative Stories, reload forks, multi-tab primitives, project config, and store contracts. | `Story`, `forkReloads`, `Tab`, `Step`, `StoryRun`, `MachineStory`, +49 more |
| [Fakes & Faults](/reference/testing-fakes) | In-memory fake servers, streams, storage controls, fake errors, and mutation alphabets. | `Fake`, `FakeWorld`, `Server`, `AnyServer`, `ServiceOf`, `Endpoint`, +19 more |
| [Property & Sweeps](/reference/testing-property) | Seeded property testing, fault pair sweeps, rule verdict evaluation, and coverage. | `propertyTest`, `generate`, `profileTables`, `samplesOf`, `print`, `PropertyTestFailed`, +32 more |
| [Traces & Playback](/reference/testing-traces) | Trace projections, recorded evidence queries, UI playback, and live presentations. | `traceView`, `evidenceOf`, `turnsOf`, `publishedOf`, `TraceView`, `TraceViewOptions`, +38 more |

## Inspection, Persistence & Server

| Page | Import Path | Covers | Key Exports |
| --- | --- | --- | --- |
| [Inspect](/reference/inspect) | `"flow-state/inspect"` | Static app models, synchronous Runtime cuts, live evidence sinks, and Trace artifacts. | `inspect`, `Model`, `render`, `ModelFormat`, `RuntimeCut`, +26 more |
| [Persistence](/reference/persistence) | `"flow-state/persistence"` | Store service contracts, IndexedDB and in-memory layers, and storage failures. | `layerIndexedDb`, `layerMemory`, `Store`, `StoreScope`, `StorageFailure`, +1 more |
| [Server](/reference/server) | `"flow-state/server"` | Request-scoped server capture and Hydration payloads for SSR. | `dehydrate`, `DehydrateOptions`, `Hydration` |

